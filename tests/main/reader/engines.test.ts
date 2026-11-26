import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ReaderSettings } from '../../../src/shared/protocol'
import { createClaudeReader, type ClaudeClient } from '../../../src/main/reader/claude'
import { ReaderFailed, ReaderRefused, ReaderTimeout, ReaderUnavailable } from '../../../src/main/reader/errors'
import { createOpenAIReader, type OpenAIClient } from '../../../src/main/reader/openai'
import { buildPrompt, type ContractRead } from '../../../src/main/reader/prompt'

const CLAUDE_KEY = 'sk-ant-api03-SECRETSECRETSECRET'
const OPENAI_KEY = 'sk-proj-SECRETSECRETSECRET'
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3])
const PNG_B64 = Buffer.from(PNG).toString('base64')
const HINTS = { locations: ['  Baijini Point ', 'Seraphim Station', 'baijini point'], commodities: ['Agricium', ' Laranite'] }

const field = (text: string | null, confidence = 0.95) => ({ text, confidence })
const PARSED: ContractRead = {
  title: field('Covalex Shipping: Local Delivery'),
  issuer: field(null, 0),
  reward: field('184,250'),
  maxBoxSize: field('16', 0.6),
  objectives: [{ commodity: field('Agricium'), scu: field('0/64'), pickup: field(null, 0.1), destination: field('Baijini Point', 1.7) }]
}

const settings = (over: Partial<ReaderSettings> = {}): (() => ReaderSettings) => () => ({
  provider: 'claude',
  claudeModel: 'claude-opus-5-5',
  openaiModel: 'gpt-test-model',
  ...over
})
const secrets = (keys: Partial<Record<'claude' | 'openai', string>> = {}) => ({ get: (p: 'claude' | 'openai') => keys[p] ?? null })

/** a promise that only settles when the request's abort signal fires, like an SDK call that hangs */
const hang = (signal: AbortSignal): Promise<never> =>
  new Promise((_, reject) => signal.addEventListener('abort', () => reject(new Error('aborted'))))

afterEach(() => vi.useRealTimers())

describe('Claude engine', () => {
  const claudeOk = () => vi.fn<ClaudeClient['parse']>(async () => ({ stop_reason: 'end_turn', parsed_output: PARSED }))

  it('sends the image block before the text, the schema, the model and the limits', async () => {
    const parse = claudeOk()
    const createClient = vi.fn((_apiKey?: string): ClaudeClient => ({ parse }))
    const reader = createClaudeReader({ secrets: secrets({ claude: CLAUDE_KEY }), settings: settings({ claudeModel: 'claude-haiku-5-5' }), env: {}, createClient })
    await reader.read(PNG, HINTS)

    expect(createClient).toHaveBeenCalledWith(CLAUDE_KEY)
    const [req, opts] = parse.mock.calls[0]
    expect(req.model).toBe('claude-haiku-5-5')
    expect(req.max_tokens).toBe(4096)
    expect(req.output_config.effort).toBe('low')
    expect(req.output_config.format.type).toBe('json_schema')
    expect(JSON.stringify(req.output_config.format.schema)).toContain('objectives')
    expect(req).not.toHaveProperty('thinking')
    expect(req).not.toHaveProperty('temperature')
    expect(req.betas).toEqual(['server-side-fallback-2026-07-01'])
    expect(req.fallbacks).toBe('default')
    const content = req.messages[0].content
    expect(content[0]).toEqual({ type: 'image', source: { type: 'base64', media_type: 'image/png', data: PNG_B64 } })
    expect(content[1].type).toBe('text')
    expect(content[1].type === 'text' && content[1].text).toContain('Seraphim Station')
    expect(opts.signal).toBeInstanceOf(AbortSignal)
  })

  it('returns the read with nulls passed through and confidence keyed by field path', async () => {
    const reader = createClaudeReader({ secrets: secrets({ claude: CLAUDE_KEY }), settings: settings(), env: {}, createClient: () => ({ parse: claudeOk() }) })
    const raw = await reader.read(PNG, HINTS)
    expect(raw.title).toBe('Covalex Shipping: Local Delivery')
    expect(raw.issuer).toBeNull()
    expect(raw.objectives).toEqual([{ commodity: 'Agricium', scu: '0/64', pickup: null, destination: 'Baijini Point' }])
    expect(raw.confidence['maxBoxSize']).toBe(0.6)
    expect(raw.confidence['objectives.0.scu']).toBe(0.95)
    expect(raw.confidence['objectives.0.destination']).toBe(1) // clamped to 0..1
  })

  it('uses the SDK credential resolution when only ANTHROPIC_API_KEY is set', async () => {
    const createClient = vi.fn((_apiKey?: string): ClaudeClient => ({ parse: claudeOk() }))
    const reader = createClaudeReader({ secrets: secrets(), settings: settings(), env: { ANTHROPIC_API_KEY: CLAUDE_KEY }, createClient })
    expect(await reader.available()).toBe(true)
    await reader.read(PNG, HINTS)
    expect(createClient).toHaveBeenCalledWith(undefined)
  })

  it('is unavailable with no key and no env, and read throws ReaderUnavailable', async () => {
    const createClient = vi.fn()
    const reader = createClaudeReader({ secrets: secrets(), settings: settings(), env: { ANTHROPIC_API_KEY: '' }, createClient })
    expect(await reader.available()).toBe(false)
    expect(reader.unavailableReason()).toMatch(/KEY/)
    await expect(reader.read(PNG, HINTS)).rejects.toBeInstanceOf(ReaderUnavailable)
    expect(createClient).not.toHaveBeenCalled()
  })

  it('throws ReaderRefused on a refusal stop reason', async () => {
    const parse = vi.fn<ClaudeClient['parse']>(async () => ({ stop_reason: 'refusal', parsed_output: null }))
    const reader = createClaudeReader({ secrets: secrets({ claude: CLAUDE_KEY }), settings: settings(), env: {}, createClient: () => ({ parse }) })
    await expect(reader.read(PNG, HINTS)).rejects.toBeInstanceOf(ReaderRefused)
  })

  it('throws ReaderFailed when the response did not match the schema', async () => {
    const parse = vi.fn<ClaudeClient['parse']>(async () => ({ stop_reason: 'max_tokens', parsed_output: null }))
    const reader = createClaudeReader({ secrets: secrets({ claude: CLAUDE_KEY }), settings: settings(), env: {}, createClient: () => ({ parse }) })
    await expect(reader.read(PNG, HINTS)).rejects.toBeInstanceOf(ReaderFailed)
  })

  it('throws ReaderTimeout after 20 s and aborts the request', async () => {
    vi.useFakeTimers()
    let signal: AbortSignal | undefined
    const parse = vi.fn<ClaudeClient['parse']>((_req, opts) => {
      signal = opts.signal
      return hang(opts.signal)
    })
    const reader = createClaudeReader({ secrets: secrets({ claude: CLAUDE_KEY }), settings: settings(), env: {}, createClient: () => ({ parse }) })
    const result = reader.read(PNG, HINTS)
    const settled = expect(result).rejects.toBeInstanceOf(ReaderTimeout)
    await vi.advanceTimersByTimeAsync(19_999)
    expect(signal?.aborted).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    await settled
    expect(signal?.aborted).toBe(true)
  })

  it('never puts the key in an error message, from the app or the environment', async () => {
    for (const [keys, env] of [
      [{ claude: CLAUDE_KEY }, {}],
      [{}, { ANTHROPIC_API_KEY: CLAUDE_KEY }]
    ] as const) {
      const parse = vi.fn<ClaudeClient['parse']>(async () => {
        throw new Error(`401 invalid x-api-key: ${CLAUDE_KEY} (key ${CLAUDE_KEY})`)
      })
      const reader = createClaudeReader({ secrets: secrets(keys), settings: settings(), env, createClient: () => ({ parse }) })
      const error = await reader.read(PNG, HINTS).catch((e: unknown) => e)
      expect(error).toBeInstanceOf(ReaderFailed)
      expect(String((error as Error).message)).toContain('401')
      expect(JSON.stringify({ message: (error as Error).message, stack: (error as Error).stack, cause: (error as Error).cause })).not.toContain('SECRETSECRET')
    }
  })
})

describe('OpenAI engine', () => {
  const reply = (message: { parsed: ContractRead | null; refusal: string | null }) => ({ choices: [{ message }] })
  const openaiOk = () => vi.fn<OpenAIClient['parse']>(async () => reply({ parsed: PARSED, refusal: null }))

  it('sends the image (as a data URL) before the text with a strict JSON schema and the model from settings', async () => {
    const parse = openaiOk()
    const createClient = vi.fn((_apiKey?: string): OpenAIClient => ({ parse }))
    const reader = createOpenAIReader({ secrets: secrets({ openai: OPENAI_KEY }), settings: settings(), env: {}, createClient })
    const raw = await reader.read(PNG, HINTS)

    expect(createClient).toHaveBeenCalledWith(OPENAI_KEY)
    const [req, opts] = parse.mock.calls[0]
    expect(req.model).toBe('gpt-test-model')
    expect(req.response_format.type).toBe('json_schema')
    expect(req.response_format.json_schema.strict).toBe(true)
    expect(JSON.stringify(req.response_format.json_schema.schema)).toContain('objectives')
    const user = req.messages[1]
    expect(user.role).toBe('user')
    const content = user.content as { type: string; image_url?: { url: string }; text?: string }[]
    expect(content[0]).toEqual({ type: 'image_url', image_url: { url: `data:image/png;base64,${PNG_B64}` } })
    expect(content[1].type).toBe('text')
    expect(content[1].text).toContain('Agricium')
    expect(opts.signal).toBeInstanceOf(AbortSignal)
    expect(raw.issuer).toBeNull()
    expect(raw.objectives[0].pickup).toBeNull()
  })

  it('is unavailable without an OpenAI model, and says so', async () => {
    const reader = createOpenAIReader({ secrets: secrets({ openai: OPENAI_KEY }), settings: settings({ openaiModel: null }), env: {}, createClient: vi.fn() })
    expect(await reader.available()).toBe(false)
    expect(reader.unavailableReason()).toBe('SET AN OPENAI MODEL IN SETTINGS')
    await expect(reader.read(PNG, HINTS)).rejects.toThrow('SET AN OPENAI MODEL IN SETTINGS')
  })

  it('is unavailable with no key and no env; OPENAI_API_KEY makes it available', async () => {
    const none = createOpenAIReader({ secrets: secrets(), settings: settings(), env: {}, createClient: vi.fn() })
    expect(await none.available()).toBe(false)
    await expect(none.read(PNG, HINTS)).rejects.toBeInstanceOf(ReaderUnavailable)
    const env = createOpenAIReader({ secrets: secrets(), settings: settings(), env: { OPENAI_API_KEY: OPENAI_KEY }, createClient: vi.fn() })
    expect(await env.available()).toBe(true)
  })

  it('throws ReaderRefused when the model refuses', async () => {
    const parse = vi.fn<OpenAIClient['parse']>(async () => reply({ parsed: null, refusal: 'I cannot help with that.' }))
    const reader = createOpenAIReader({ secrets: secrets({ openai: OPENAI_KEY }), settings: settings(), env: {}, createClient: () => ({ parse }) })
    await expect(reader.read(PNG, HINTS)).rejects.toBeInstanceOf(ReaderRefused)
  })

  it('throws ReaderTimeout after 20 s', async () => {
    vi.useFakeTimers()
    const parse = vi.fn<OpenAIClient['parse']>((_req, opts) => hang(opts.signal))
    const reader = createOpenAIReader({ secrets: secrets({ openai: OPENAI_KEY }), settings: settings(), env: {}, createClient: () => ({ parse }) })
    const settled = expect(reader.read(PNG, HINTS)).rejects.toBeInstanceOf(ReaderTimeout)
    await vi.advanceTimersByTimeAsync(20_000)
    await settled
  })

  it('never puts the key in an error message', async () => {
    const parse = vi.fn<OpenAIClient['parse']>(async () => {
      throw new Error(`Incorrect API key provided: ${OPENAI_KEY}`)
    })
    const reader = createOpenAIReader({ secrets: secrets({ openai: OPENAI_KEY }), settings: settings(), env: {}, createClient: () => ({ parse }) })
    const error = await reader.read(PNG, HINTS).catch((e: unknown) => e)
    expect(error).toBeInstanceOf(ReaderFailed)
    expect(JSON.stringify({ message: (error as Error).message, stack: (error as Error).stack })).not.toContain('SECRETSECRET')
  })
})

describe('prompt', () => {
  it('tells the model to return null instead of guessing and to copy numbers as printed', () => {
    const { system } = buildPrompt(HINTS)
    expect(system).toMatch(/null/)
    expect(system).toMatch(/never guess/i)
    expect(system).toMatch(/exactly as printed/i)
  })

  it('lists the hint names trimmed and de-duplicated, and caps the list size', () => {
    const { text } = buildPrompt(HINTS)
    expect(text).toContain('Baijini Point; Seraphim Station')
    expect(text.match(/baijini point/gi)).toHaveLength(1)
    expect(text).toContain('Agricium; Laranite')

    const many = Array.from({ length: 5000 }, (_, i) => `Location number ${i}`)
    expect(buildPrompt({ locations: many, commodities: many }).text.length).toBeLessThan(20_000)
  })
})
