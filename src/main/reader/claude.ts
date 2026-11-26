import Anthropic from '@anthropic-ai/sdk'
import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod'
import type { RawRead, Reader } from '../../core/reader/types'
import { READ_TIMEOUT_MS, ReaderFailed, ReaderRefused, ReaderUnavailable, toReaderError, withDeadline, type EngineDeps } from './errors'
import { buildPrompt, ContractReadSchema, toRawRead, type ContractRead } from './prompt'

/**
 * The Messages request. It goes through the beta namespace for server-side refusal fallbacks: when the
 * model declines for policy reasons the API retries on its default fallback model inside the same call.
 * Thinking is left at the model default (claude-opus-5-5 rejects a disabled thinking config), with low effort.
 */
function buildRequest(model: string, png: Uint8Array, hints: { locations: string[]; commodities: string[] }) {
  const prompt = buildPrompt(hints)
  return {
    model,
    max_tokens: 4096,
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default' as const,
    output_config: { format: betaZodOutputFormat(ContractReadSchema), effort: 'low' as const },
    system: prompt.system,
    messages: [
      {
        role: 'user' as const,
        content: [
          { type: 'image' as const, source: { type: 'base64' as const, media_type: 'image/png' as const, data: Buffer.from(png).toString('base64') } },
          { type: 'text' as const, text: prompt.text }
        ]
      }
    ]
  }
}
export type ClaudeRequest = ReturnType<typeof buildRequest>

/** The part of the SDK client the engine uses; tests inject a fake. */
export interface ClaudeClient {
  parse(request: ClaudeRequest, options: { signal: AbortSignal }): Promise<{ stop_reason: string | null; parsed_output: ContractRead | null }>
}

/** `apiKey` undefined lets the SDK resolve credentials itself (ANTHROPIC_API_KEY). */
function sdkClient(apiKey: string | undefined): ClaudeClient {
  const client = new Anthropic({ ...(apiKey !== undefined ? { apiKey } : {}), timeout: READ_TIMEOUT_MS, maxRetries: 1 })
  return { parse: (request, options) => client.beta.messages.parse(request, options) }
}

export interface ClaudeReader extends Reader {
  /** why read() would throw ReaderUnavailable, or null when the engine can be used */
  unavailableReason(): string | null
}

export function createClaudeReader(deps: EngineDeps & { createClient?: (apiKey: string | undefined) => ClaudeClient }): ClaudeReader {
  const env = deps.env ?? process.env
  const createClient = deps.createClient ?? sdkClient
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
      try {
        const client = createClient(key ?? undefined)
        const request = buildRequest(deps.settings().claudeModel, png, hints)
        const response = await withDeadline((signal) => client.parse(request, { signal }))
        if (response.stop_reason === 'refusal') throw new ReaderRefused('CLAUDE DECLINED TO READ THIS IMAGE')
        if (response.parsed_output === null) throw new ReaderFailed(`CLAUDE ANSWER DID NOT MATCH THE SCHEMA (stop reason: ${response.stop_reason})`)
        return toRawRead(response.parsed_output)
      } catch (e) {
        throw toReaderError(e, (x) => x instanceof Anthropic.APIConnectionTimeoutError, [key, envKey()])
      }
    }
  }
}
