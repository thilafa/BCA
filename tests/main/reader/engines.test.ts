import Anthropic from '@anthropic-ai/sdk'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ReaderSettings } from '../../../src/shared/protocol'
import { CLAUDE_NEEDS_WORKSPACE, CLAUDE_WORKSPACE_REJECTED, createClaudeReader, sdkClient, type ClaudeClient, type ClaudeResponse } from '../../../src/main/reader/claude'
import { ReaderFailed, ReaderMisconfigured, ReaderRefused, ReaderTimeout, ReaderUnavailable } from '../../../src/main/reader/engine'
import { createOpenAIReader, type OpenAIClient } from '../../../src/main/reader/openai'
import { buildPrompt, type ContractRead } from '../../../src/main/reader/prompt'

const CLAUDE_KEY = 'sk-ant-api03-SECRETSECRETSECRET'
const OPENAI_KEY = 'sk-proj-SECRETSECRETSECRET'
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3])
const PNG_B64 = Buffer.from(PNG).toString('base64')
/** what fitForAi sends when a PNG crop is too big */
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3])
const JPEG_B64 = Buffer.from(JPEG).toString('base64')
const HINTS = { locations: ['  Baijini Point ', 'Seraphim Station', 'baijini point'], commodities: ['Agricium', ' Laranite'] }

const field = (text: string | null, confidence = 0.95) => ({ text, confidence })
const PARSED: ContractRead = {
  title: field('Covalex Shipping: Local Delivery'),
  issuer: field(null, 0),
  reward: field('184,250'),
  maxBoxSize: field('16', 0.6),
  objectives: [{ commodity: field('Agricium'), scu: field('0/64'), pickups: [], destination: field('Baijini Point', 1.7) }]
}

const settings = (over: Partial<ReaderSettings> = {}): (() => ReaderSettings) => () => ({
  provider: 'claude',
  claudeModel: 'claude-opus-5-5',
  claudeWorkspaceId: null,
  openaiModel: 'gpt-test-model',
  ...over
})
const secrets = (keys: Partial<Record<'claude' | 'openai', string>> = {}) => ({ get: (p: 'claude' | 'openai') => keys[p] ?? null })

/** a promise that only settles when the request's abort signal fires, like an SDK call that hangs */
const hang = (signal: AbortSignal): Promise<never> =>
  new Promise((_, reject) => signal.addEventListener('abort', () => reject(new Error('aborted'))))

afterEach(() => vi.useRealTimers())

describe('Claude engine', () => {
  const answer = (content: ClaudeResponse['content'], over: Partial<ClaudeResponse> = {}): ClaudeResponse => ({
    model: 'claude-opus-5-5',
    stop_reason: 'end_turn',
    content,
    ...over
  })
  const text = (t: string) => ({ type: 'text', text: t })
  const fallback = (to: string) => ({ type: 'fallback', from: { model: 'claude-opus-5-5' }, to: { model: to } })
  const claudeOk = (parsed: ContractRead = PARSED) => vi.fn<ClaudeClient['create']>(async () => answer([text(JSON.stringify(parsed))]))
  const engine = (create: ClaudeClient['create'], keys: Partial<Record<'claude' | 'openai', string>> = { claude: CLAUDE_KEY }, env: NodeJS.ProcessEnv = {}) =>
    createClaudeReader({ secrets: secrets(keys), settings: settings(), env, createClient: () => ({ create }) })

  it('sends the image block before the text, the schema, the model and the limits', async () => {
    const create = claudeOk()
    const createClient = vi.fn((_apiKey?: string, _workspaceId?: string | null): ClaudeClient => ({ create }))
    const reader = createClaudeReader({ secrets: secrets({ claude: CLAUDE_KEY }), settings: settings(), env: {}, createClient })
    await reader.read(PNG, HINTS)

    expect(createClient).toHaveBeenCalledWith(CLAUDE_KEY, null)
    const [req, opts] = create.mock.calls[0]
    expect(req.model).toBe('claude-opus-5-5')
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

  it('labels a JPEG (a crop re-encoded to fit the size limit) as image/jpeg', async () => {
    const create = claudeOk()
    await engine(create).read(JPEG, HINTS)
    const [req] = create.mock.calls[0]
    expect(req.messages[0].content[0]).toEqual({ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: JPEG_B64 } })
  })

  it.each([
    ['claude-opus-5-5', true],
    ['claude-sonnet-5-5', true],
    ['claude-haiku-5-5', false]
  ])('%s: server-side fallback beta and param sent: %s', async (claudeModel, sent) => {
    const create = claudeOk()
    const reader = createClaudeReader({ secrets: secrets({ claude: CLAUDE_KEY }), settings: settings({ claudeModel }), env: {}, createClient: () => ({ create }) })
    await reader.read(PNG, HINTS)
    const [req] = create.mock.calls[0]
    expect(req.model).toBe(claudeModel)
    if (sent) {
      expect(req.betas).toEqual(['server-side-fallback-2026-07-01'])
      expect(req.fallbacks).toBe('default')
    } else {
      // Claude Haiku has no server-side fallback: the API must not get the param
      expect(req).not.toHaveProperty('betas')
      expect(req).not.toHaveProperty('fallbacks')
    }
  })

  it('returns the read with nulls passed through, confidence keyed by field path and the model that answered', async () => {
    const raw = await engine(claudeOk()).read(PNG, HINTS)
    expect(raw.title).toBe('Covalex Shipping: Local Delivery')
    expect(raw.issuer).toBeNull()
    expect(raw.objectives).toEqual([{ commodity: 'Agricium', scu: '0/64', pickup: null, pickups: [], destination: 'Baijini Point' }])
    expect(raw.confidence['maxBoxSize']).toBe(0.6)
    expect(raw.confidence['objectives.0.scu']).toBe(0.95)
    expect(raw.confidence['objectives.0.destination']).toBe(1) // clamped to 0..1
    expect(raw.model).toBe('claude-opus-5-5')
  })

  it('maps each pickup of an objective with its own confidence, in order', async () => {
    const parsed: ContractRead = {
      ...PARSED,
      objectives: [
        {
          ...PARSED.objectives[0]!,
          pickups: [
            { location: field('Baijini Point', 0.9), scu: field('20', 0.7) },
            { location: field('Port Tressler', 0.85), scu: field(null, 0) }
          ]
        }
      ]
    }
    const raw = await engine(claudeOk(parsed)).read(PNG, HINTS)
    expect(raw.objectives[0]!.pickups).toEqual([
      { location: 'Baijini Point', scu: '20' },
      { location: 'Port Tressler', scu: null }
    ])
    expect(raw.confidence['objectives.0.pickups.0.location']).toBe(0.9)
    expect(raw.confidence['objectives.0.pickups.0.scu']).toBe(0.7)
    expect(raw.confidence['objectives.0.pickups.1.location']).toBe(0.85)
  })

  it('the prompt asks for the pickup list and says amounts are usually not shown', () => {
    const { system } = buildPrompt(HINTS)
    expect(system).toMatch(/pickups/)
    expect(system).toMatch(/usually not shown/)
  })

  it("reads the answer after a fallback hop, ignoring the declining model's partial text, and reports the model that answered", async () => {
    const create = vi.fn<ClaudeClient['create']>(async () =>
      answer([text("I can't help with"), fallback('claude-opus-4-8'), text(JSON.stringify(PARSED))])
    )
    const raw = await engine(create).read(PNG, HINTS)
    expect(raw.title).toBe('Covalex Shipping: Local Delivery')
    expect(raw.model).toBe('claude-opus-4-8')
  })

  it('reports the fallback model from the usage iterations when the turn went to it without a fallback block', async () => {
    const usage = { iterations: [{ type: 'fallback_message', model: 'claude-opus-4-8' }] }
    const create = vi.fn<ClaudeClient['create']>(async () => answer([text(JSON.stringify(PARSED))], { usage }))
    expect((await engine(create).read(PNG, HINTS)).model).toBe('claude-opus-4-8')
  })

  it('throws ReaderFailed, without the key, when the final answer is not valid JSON or does not match the schema', async () => {
    for (const final of [`{"title": "${CLAUDE_KEY}`, JSON.stringify({ title: CLAUDE_KEY })]) {
      const create = vi.fn<ClaudeClient['create']>(async () => answer([text(JSON.stringify(PARSED)), fallback('claude-opus-4-8'), text(final)]))
      const error = await engine(create).read(PNG, HINTS).catch((e: unknown) => e)
      expect(error).toBeInstanceOf(ReaderFailed)
      expect(JSON.stringify({ message: (error as Error).message, stack: (error as Error).stack })).not.toContain('SECRETSECRET')
    }
  })

  it('throws ReaderFailed when there is no answer text', async () => {
    const create = vi.fn<ClaudeClient['create']>(async () => answer([], { stop_reason: 'max_tokens' }))
    await expect(engine(create).read(PNG, HINTS)).rejects.toBeInstanceOf(ReaderFailed)
  })

  it('uses the SDK credential resolution when only ANTHROPIC_API_KEY is set', async () => {
    const createClient = vi.fn((_apiKey?: string, _workspaceId?: string | null): ClaudeClient => ({ create: claudeOk() }))
    const reader = createClaudeReader({ secrets: secrets(), settings: settings(), env: { ANTHROPIC_API_KEY: CLAUDE_KEY }, createClient })
    expect(await reader.available()).toBe(true)
    await reader.read(PNG, HINTS)
    expect(createClient).toHaveBeenCalledWith(undefined, null)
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
    const create = vi.fn<ClaudeClient['create']>(async () => answer([text("I can't help with")], { stop_reason: 'refusal' }))
    await expect(engine(create).read(PNG, HINTS)).rejects.toBeInstanceOf(ReaderRefused)
  })

  it('throws ReaderTimeout after 20 s and aborts the request', async () => {
    vi.useFakeTimers()
    let signal: AbortSignal | undefined
    const create = vi.fn<ClaudeClient['create']>((_req, opts) => {
      signal = opts.signal
      return hang(opts.signal)
    })
    const settled = expect(engine(create).read(PNG, HINTS)).rejects.toBeInstanceOf(ReaderTimeout)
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
      const create = vi.fn<ClaudeClient['create']>(async () => {
        throw new Error(`401 invalid x-api-key: ${CLAUDE_KEY} (key ${CLAUDE_KEY})`)
      })
      const error = await engine(create, keys, env).read(PNG, HINTS).catch((e: unknown) => e)
      expect(error).toBeInstanceOf(ReaderFailed)
      expect(String((error as Error).message)).toContain('401')
      expect(JSON.stringify({ message: (error as Error).message, stack: (error as Error).stack, cause: (error as Error).cause })).not.toContain('SECRETSECRET')
    }
  })
})

describe('Claude workspace', () => {
  const NOT_SCOPED = {
    type: 'error',
    error: { type: 'invalid_request_error', message: 'This API key is not scoped to a workspace. Requests must include the anthropic-workspace-id header.' }
  }
  const ok = { id: 'msg_1', type: 'message', role: 'assistant', model: 'claude-opus-5-5', stop_reason: 'end_turn', content: [{ type: 'text', text: '{}' }], usage: { input_tokens: 1, output_tokens: 1 } }
  const answered = (): ClaudeResponse => ({ model: 'claude-opus-5-5', stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify(PARSED) }] })

  it('passes the workspace id from settings to the client', async () => {
    const createClient = vi.fn((_apiKey?: string, _workspaceId?: string | null): ClaudeClient => ({ create: async () => answered() }))
    const reader = createClaudeReader({ secrets: secrets({ claude: CLAUDE_KEY }), settings: settings({ claudeWorkspaceId: 'wrkspc_01Test' }), env: {}, createClient })
    await reader.read(PNG, HINTS)
    expect(createClient).toHaveBeenCalledWith(CLAUDE_KEY, 'wrkspc_01Test')
  })

  it('the SDK client sends it as the anthropic-workspace-id header, and sends none when it is not set', async () => {
    const sent: Headers[] = []
    const fetch = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      sent.push(new Headers(init?.headers))
      return new Response(JSON.stringify(ok), { status: 200, headers: { 'content-type': 'application/json' } })
    })
    const request = { model: 'claude-opus-5-5', max_tokens: 16, messages: [{ role: 'user', content: 'hi' }] } as unknown as Parameters<ClaudeClient['create']>[0]
    await sdkClient(CLAUDE_KEY, 'wrkspc_01Test', { fetch }).create(request, { signal: new AbortController().signal })
    await sdkClient(CLAUDE_KEY, null, { fetch }).create(request, { signal: new AbortController().signal })
    expect(sent[0]!.get('anthropic-workspace-id')).toBe('wrkspc_01Test')
    expect(sent[1]!.has('anthropic-workspace-id')).toBe(false)
  })

  it('a key that needs a workspace is ReaderMisconfigured with the banner text, never the key', async () => {
    const create = vi.fn<ClaudeClient['create']>(async () => {
      throw Anthropic.APIError.generate(400, NOT_SCOPED, `400 ${JSON.stringify(NOT_SCOPED)} ${CLAUDE_KEY}`, new Headers())
    })
    const reader = createClaudeReader({ secrets: secrets({ claude: CLAUDE_KEY }), settings: settings(), env: {}, createClient: () => ({ create }) })
    const error = await reader.read(PNG, HINTS).catch((e: unknown) => e)
    expect(error).toBeInstanceOf(ReaderMisconfigured)
    expect((error as Error).message).toBe('CLAUDE KEY NEEDS A WORKSPACE ID — SET IT IN SETTINGS')
    expect(CLAUDE_NEEDS_WORKSPACE).toBe((error as Error).message)
    expect(JSON.stringify({ message: (error as Error).message, stack: (error as Error).stack, cause: (error as Error).cause })).not.toContain('SECRETSECRET')
  })

  it('with a workspace id set, a workspace error says the id was rejected', async () => {
    for (const [status, body] of [
      [400, NOT_SCOPED],
      [404, { type: 'error', error: { type: 'not_found_error', message: 'Workspace wrkspc_01Bad not found' } }],
      [403, { type: 'error', error: { type: 'permission_error', message: 'This API key cannot access the requested workspace' } }]
    ] as const) {
      const create = vi.fn<ClaudeClient['create']>(async () => {
        throw Anthropic.APIError.generate(status, body, undefined, new Headers())
      })
      const reader = createClaudeReader({ secrets: secrets({ claude: CLAUDE_KEY }), settings: settings({ claudeWorkspaceId: 'wrkspc_01Bad' }), env: {}, createClient: () => ({ create }) })
      const error = await reader.read(PNG, HINTS).catch((e: unknown) => e)
      expect(error).toBeInstanceOf(ReaderMisconfigured)
      expect((error as Error).message).toBe('CLAUDE REJECTED THE WORKSPACE ID — CHECK SETTINGS')
      expect(CLAUDE_WORKSPACE_REJECTED).toBe((error as Error).message)
    }
  })

  it('any other bad request stays a ReaderFailed', async () => {
    const other = { type: 'error', error: { type: 'invalid_request_error', message: 'max_tokens: too large' } }
    const create = vi.fn<ClaudeClient['create']>(async () => {
      throw Anthropic.APIError.generate(400, other, undefined, new Headers())
    })
    const reader = createClaudeReader({ secrets: secrets({ claude: CLAUDE_KEY }), settings: settings(), env: {}, createClient: () => ({ create }) })
    expect(await reader.read(PNG, HINTS).catch((e: unknown) => e)).toBeInstanceOf(ReaderFailed)
  })

  it('an unexpected error that echoes the workspace id never carries it (the message reaches the log)', async () => {
    const create = vi.fn<ClaudeClient['create']>(async () => {
      throw new Error('500 upstream failed for anthropic-workspace-id: wrkspc_01Private')
    })
    const reader = createClaudeReader({ secrets: secrets({ claude: CLAUDE_KEY }), settings: settings({ claudeWorkspaceId: 'wrkspc_01Private' }), env: {}, createClient: () => ({ create }) })
    const error = await reader.read(PNG, HINTS).catch((e: unknown) => e)
    expect(error).toBeInstanceOf(ReaderFailed)
    expect((error as Error).message).toContain('500 upstream failed')
    expect(JSON.stringify({ message: (error as Error).message, stack: (error as Error).stack })).not.toContain('wrkspc_01Private')
  })
})

describe('OpenAI engine', () => {
  const reply = (message: { parsed: ContractRead | null; refusal: string | null }) => ({ model: 'gpt-test-model-2026-01-01', choices: [{ message }] })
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
    expect(raw.model).toBe('gpt-test-model-2026-01-01')
  })

  it('labels a JPEG (a crop re-encoded to fit the size limit) as image/jpeg', async () => {
    const parse = openaiOk()
    const reader = createOpenAIReader({ secrets: secrets({ openai: OPENAI_KEY }), settings: settings(), env: {}, createClient: () => ({ parse }) })
    await reader.read(JPEG, HINTS)
    const content = parse.mock.calls[0]![0].messages[1].content as { type: string; image_url?: { url: string } }[]
    expect(content[0]).toEqual({ type: 'image_url', image_url: { url: `data:image/jpeg;base64,${JPEG_B64}` } })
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

  it('never puts the key in an error message, from the app or the environment', async () => {
    for (const [keys, env] of [
      [{ openai: OPENAI_KEY }, {}],
      [{}, { OPENAI_API_KEY: OPENAI_KEY }]
    ] as const) {
      const parse = vi.fn<OpenAIClient['parse']>(async () => {
        throw new Error(`Incorrect API key provided: ${OPENAI_KEY}`)
      })
      const reader = createOpenAIReader({ secrets: secrets(keys), settings: settings(), env, createClient: () => ({ parse }) })
      const error = await reader.read(PNG, HINTS).catch((e: unknown) => e)
      expect(error).toBeInstanceOf(ReaderFailed)
      expect(JSON.stringify({ message: (error as Error).message, stack: (error as Error).stack, cause: (error as Error).cause })).not.toContain('SECRETSECRET')
    }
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
