import Anthropic, { type ClientOptions } from '@anthropic-ai/sdk'
import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod'
import type { RawRead, Reader } from '../../core/reader/types'
import {
  imageMediaType,
  READ_TIMEOUT_MS,
  ReaderFailed,
  ReaderMisconfigured,
  ReaderRefused,
  ReaderUnavailable,
  toReaderError,
  withDeadline,
  type EngineDeps
} from './engine'
import { buildPrompt, ContractReadSchema, toRawRead, type ContractRead } from './prompt'

/** whether the model has a server-side fallback (Haiku does not, and the API rejects the param for it) */
const supportsFallback = (model: string): boolean => !model.startsWith('claude-haiku-')

/**
 * The Messages request. It goes through the beta namespace for server-side refusal fallbacks: when the
 * model declines for policy reasons the API retries on its default fallback model inside the same call.
 * Claude Haiku has no server-side fallback, so it gets neither the beta nor the param.
 * Thinking is left at the model default (claude-opus-5-5 rejects a disabled thinking config), with low effort.
 */
function buildRequest(model: string, image: Uint8Array, hints: { locations: string[]; commodities: string[] }) {
  const prompt = buildPrompt(hints)
  return {
    model,
    max_tokens: 4096,
    ...(supportsFallback(model) ? { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' as const } : {}),
    output_config: { format: betaZodOutputFormat(ContractReadSchema), effort: 'low' as const },
    system: prompt.system,
    messages: [
      {
        role: 'user' as const,
        content: [
          { type: 'image' as const, source: { type: 'base64' as const, media_type: imageMediaType(image), data: Buffer.from(image).toString('base64') } },
          { type: 'text' as const, text: prompt.text }
        ]
      }
    ]
  }
}
export type ClaudeRequest = ReturnType<typeof buildRequest>

/** The part of a Messages response the engine reads (the SDK's BetaMessage fits). */
export interface ClaudeResponse {
  model: string
  stop_reason: string | null
  /** text blocks, and a `fallback` block (with the model it switched `to`) at each hop where a model declined */
  content: { type: string; text?: string; to?: { model: string } }[]
  /** a `fallback_message` entry (with its model) marks a response served by a fallback model */
  usage?: { input_tokens?: number; output_tokens?: number; iterations?: { type: string; model?: string | null }[] | null }
}

/** The part of the SDK client the engine uses; tests inject a fake. */
export interface ClaudeClient {
  create(request: ClaudeRequest, options: { signal: AbortSignal }): Promise<ClaudeResponse>
}

/**
 * `apiKey` undefined lets the SDK resolve credentials itself (ANTHROPIC_API_KEY). A key that is not scoped to a
 * workspace needs `workspaceId`, sent with every request as the anthropic-workspace-id header (the SDK's
 * `defaultHeaders`). `options.fetch` replaces the SDK's fetch (tests).
 */
export function sdkClient(apiKey: string | undefined, workspaceId: string | null, options: Pick<ClientOptions, 'fetch'> = {}): ClaudeClient {
  const client = new Anthropic({
    ...(apiKey !== undefined ? { apiKey } : {}),
    ...(workspaceId !== null ? { defaultHeaders: { 'anthropic-workspace-id': workspaceId } } : {}),
    ...options,
    timeout: READ_TIMEOUT_MS,
    maxRetries: 1
  })
  return { create: (request, options) => client.beta.messages.create(request, options) }
}

/** The banner text when the key needs a workspace id the settings do not give. */
export const CLAUDE_NEEDS_WORKSPACE = 'CLAUDE KEY NEEDS A WORKSPACE ID — SET IT IN SETTINGS'

/** The banner text when the API turns down the workspace id the settings give. */
export const CLAUDE_WORKSPACE_REJECTED = 'CLAUDE REJECTED THE WORKSPACE ID — CHECK SETTINGS'

/**
 * The owner-facing reason for a workspace error, or null for any other error. Without a workspace id it is the
 * API's 400 for a key not scoped to a workspace; with one, any 400/403/404 about the workspace means the id was
 * turned down. These errors have no stable code, so their messages are matched.
 */
function workspaceProblem(e: unknown, workspaceId: string | null): string | null {
  if (!(e instanceof Anthropic.APIError) || ![400, 403, 404].includes(e.status ?? 0)) return null
  const message = e.apiMessage ?? e.message
  if (workspaceId === null) return e.status === 400 && /not scoped to a workspace|anthropic-workspace-id/i.test(message) ? CLAUDE_NEEDS_WORKSPACE : null
  return /workspace/i.test(message) ? CLAUDE_WORKSPACE_REJECTED : null
}

/** the last element matching `p` (Array#findLast needs ES2023; the project targets ES2022) */
const lastOf = <T>(xs: readonly T[], p: (x: T) => boolean): T | undefined => [...xs].reverse().find(p)

/**
 * The answer: the last text block after the last `fallback` block (or the last text block when no model
 * declined), validated against the schema. A declining model's partial text before the switch is ignored —
 * the SDK's `parse` would try to parse it as JSON too and fail the whole read, so the engine parses itself.
 */
function contractRead(content: ClaudeResponse['content']): ContractRead {
  const answer = lastOf(content, (b) => b.type === 'text' || b.type === 'fallback')
  if (answer?.type !== 'text' || answer.text === undefined) throw new ReaderFailed('CLAUDE GAVE NO ANSWER')
  let json: unknown
  try {
    json = JSON.parse(answer.text)
  } catch {
    throw new ReaderFailed('CLAUDE ANSWER IS NOT VALID JSON')
  }
  const parsed = ContractReadSchema.safeParse(json)
  if (!parsed.success) throw new ReaderFailed('CLAUDE ANSWER DID NOT MATCH THE SCHEMA')
  return parsed.data
}

/**
 * The model that served the response. The `fallback_message` usage entry is the API's served-by signal (it
 * covers turns routed to the fallback without a visible hop); the last `fallback` block names the model it
 * switched to; otherwise the requested model answered and `model` names it.
 */
function servedModel(response: ClaudeResponse): string {
  const fromUsage = lastOf(response.usage?.iterations ?? [], (i) => i.type === 'fallback_message')?.model
  const fromBlock = lastOf(response.content, (b) => b.type === 'fallback')?.to?.model
  return fromUsage ?? fromBlock ?? response.model
}

export interface ClaudeReader extends Reader {
  /** why read() would throw ReaderUnavailable, or null when the engine can be used */
  unavailableReason(): string | null
}

export function createClaudeReader(deps: EngineDeps & { createClient?: (apiKey: string | undefined, workspaceId: string | null) => ClaudeClient }): ClaudeReader {
  const env = deps.env ?? process.env
  const createClient = deps.createClient ?? ((apiKey: string | undefined, workspaceId: string | null) => sdkClient(apiKey, workspaceId))
  const appKey = (): string | null => deps.secrets.get('claude')
  const envKey = (): string | null => env.ANTHROPIC_API_KEY || null

  const unavailableReason = (): string | null =>
    appKey() === null && envKey() === null ? 'NO CLAUDE API KEY: SET ONE IN SETTINGS OR IN ANTHROPIC_API_KEY' : null

  return {
    id: 'claude',
    unavailableReason,
    available: async () => unavailableReason() === null,
    async read(png, hints): Promise<RawRead> {
      const reason = unavailableReason()
      if (reason !== null) throw new ReaderUnavailable(reason)
      const key = appKey()
      const settings = deps.settings()
      try {
        const client = createClient(key ?? undefined, settings.claudeWorkspaceId)
        const request = buildRequest(settings.claudeModel, png, hints)
        const response = await withDeadline((signal) => client.create(request, { signal }))
        // with fallbacks a refusal here means every model in the chain declined
        if (response.stop_reason === 'refusal') throw new ReaderRefused('CLAUDE DECLINED TO READ THIS IMAGE')
        return { ...toRawRead(contractRead(response.content)), model: servedModel(response) }
      } catch (e) {
        const workspace = workspaceProblem(e, settings.claudeWorkspaceId)
        if (workspace !== null) throw new ReaderMisconfigured(workspace)
        // the workspace id is never logged either: the message of an unexpected error reaches the main-process log
        throw toReaderError(e, (x) => x instanceof Anthropic.APIConnectionTimeoutError, [key, envKey(), settings.claudeWorkspaceId])
      }
    }
  }
}
