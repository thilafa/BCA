import OpenAI from 'openai'
import { zodResponseFormat } from 'openai/helpers/zod'
import type { RawRead, Reader } from '../../core/reader/types'
import { imageMediaType, READ_TIMEOUT_MS, ReaderFailed, ReaderRefused, ReaderUnavailable, toReaderError, withDeadline, type EngineDeps } from './engine'
import { buildPrompt, ContractReadSchema, toRawRead, type ContractRead } from './prompt'

/** A Chat Completions request with a strict JSON-schema response format; the image goes before the text. */
function buildRequest(model: string, image: Uint8Array, hints: { locations: string[]; commodities: string[] }) {
  const prompt = buildPrompt(hints)
  return {
    model,
    response_format: zodResponseFormat(ContractReadSchema, 'contract_read'),
    messages: [
      { role: 'system' as const, content: prompt.system },
      {
        role: 'user' as const,
        content: [
          { type: 'image_url' as const, image_url: { url: `data:${imageMediaType(image)};base64,${Buffer.from(image).toString('base64')}` } },
          { type: 'text' as const, text: prompt.text }
        ]
      }
    ]
  }
}
export type OpenAIRequest = ReturnType<typeof buildRequest>

/** The part of the SDK client the engine uses; tests inject a fake. */
export interface OpenAIClient {
  parse(
    request: OpenAIRequest,
    options: { signal: AbortSignal }
  ): Promise<{ model: string; choices: { message: { parsed: ContractRead | null; refusal?: string | null } }[] }>
}

/** `apiKey` undefined lets the SDK read OPENAI_API_KEY itself. */
function sdkClient(apiKey: string | undefined): OpenAIClient {
  const client = new OpenAI({ ...(apiKey !== undefined ? { apiKey } : {}), timeout: READ_TIMEOUT_MS, maxRetries: 1 })
  return { parse: (request, options) => client.chat.completions.parse(request, options) }
}

export interface OpenAIReader extends Reader {
  /** why read() would throw ReaderUnavailable, or null when the engine can be used */
  unavailableReason(): string | null
}

export function createOpenAIReader(deps: EngineDeps & { createClient?: (apiKey: string | undefined) => OpenAIClient }): OpenAIReader {
  const env = deps.env ?? process.env
  const createClient = deps.createClient ?? sdkClient
  const appKey = (): string | null => deps.secrets.get('openai')
  const envKey = (): string | null => env.OPENAI_API_KEY || null

  const unavailableReason = (): string | null => {
    if (appKey() === null && envKey() === null) return 'NO OPENAI API KEY: SET ONE IN SETTINGS OR IN OPENAI_API_KEY'
    if (deps.settings().openaiModel === null) return 'SET AN OPENAI MODEL IN SETTINGS'
    return null
  }

  return {
    id: 'openai',
    unavailableReason,
    available: async () => unavailableReason() === null,
    async read(png, hints): Promise<RawRead> {
      const reason = unavailableReason()
      const model = deps.settings().openaiModel
      if (reason !== null || model === null) throw new ReaderUnavailable(reason ?? 'SET AN OPENAI MODEL IN SETTINGS')
      const key = appKey()
      try {
        const client = createClient(key ?? undefined)
        const response = await withDeadline((signal) => client.parse(buildRequest(model, png, hints), { signal }))
        const message = response.choices[0]?.message
        if (message?.refusal) throw new ReaderRefused('OPENAI DECLINED TO READ THIS IMAGE')
        if (!message?.parsed) throw new ReaderFailed('OPENAI ANSWER DID NOT MATCH THE SCHEMA')
        return { ...toRawRead(message.parsed), model: response.model }
      } catch (e) {
        throw toReaderError(e, (x) => x instanceof OpenAI.APIConnectionTimeoutError, [key, envKey()])
      }
    }
  }
}
