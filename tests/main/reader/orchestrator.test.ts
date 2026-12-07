import { resolve } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { loadReferenceData } from '@core/data/load'
import { emptyState, type AppState } from '@core/model/types'
import type { RawRead, Reader } from '@core/reader/types'
import type { ReaderProvider } from '@shared/protocol'
import { ReaderFailed, ReaderMisconfigured, ReaderRefused, ReaderTimeout, ReaderUnavailable } from '../../../src/main/reader/engine'
import { engineOrder, failedRead, readContract, type OrchestratorDeps } from '../../../src/main/reader/orchestrator'

const ref = loadReferenceData(resolve(__dirname, '../../../data/reference'))
const PNG = new Uint8Array([1, 2, 3])

const RAW: RawRead = {
  title: 'Covalex Shipping: Local Delivery',
  issuer: null,
  reward: '184,250',
  maxBoxSize: '16',
  objectives: [{ commodity: 'Agricium', scu: '0/64', pickup: 'Baijini Point', destination: 'Seraphim Station' }],
  confidence: { title: 0.99, reward: 0.99, maxBoxSize: 0.99 }
}

type Engine = Reader['id']

function fakeEngine(id: Engine, behavior: { available?: boolean; read?: () => Promise<RawRead> } = {}) {
  return {
    id,
    available: vi.fn(async () => behavior.available ?? true),
    read: vi.fn<Reader['read']>(behavior.read ?? (async () => ({ ...RAW, ...(id === 'paddle' ? {} : { model: `${id}-served` }) })))
  }
}

function setup(provider: ReaderProvider, over: Partial<Record<Engine, ReturnType<typeof fakeEngine>>> = {}, state: AppState = emptyState()) {
  const engines = { claude: fakeEngine('claude'), openai: fakeEngine('openai'), paddle: fakeEngine('paddle'), ...over }
  let t = 1000
  const deps: OrchestratorDeps = {
    engines,
    provider: () => provider,
    ref,
    state: () => state,
    now: () => (t += 250),
    newId: () => 'read-1',
    clock: () => new Date('2026-11-26T10:00:00Z')
  }
  return { engines, deps }
}

const failing = (error: Error) => () => Promise.reject(error)

describe('engineOrder', () => {
  it('puts the configured AI first with OCR as the fallback; ocr is OCR alone', () => {
    expect(engineOrder('claude')).toEqual(['claude', 'paddle'])
    expect(engineOrder('openai')).toEqual(['openai', 'paddle'])
    expect(engineOrder('ocr')).toEqual(['paddle'])
  })
})

describe('readContract', () => {
  it('uses the configured AI when it succeeds, normalized and matched, with the served model and the time taken', async () => {
    const state = emptyState()
    state.contracts.c1 = { id: 'c1', title: 'Covalex Shipping: Local Delivery', status: 'active', objectives: [] } as unknown as AppState['contracts'][string]
    const { engines, deps } = setup('claude', {}, state)
    const result = await readContract(PNG, deps)

    expect(engines.paddle.read).not.toHaveBeenCalled()
    expect(engines.claude.read).toHaveBeenCalledWith(PNG, {
      locations: ref.locations.map((l) => l.name),
      commodities: ref.commodities.map((c) => c.name)
    })
    expect(result).toMatchObject({
      id: 'read-1',
      at: '2026-11-26T10:00:00.000Z',
      engine: 'claude',
      model: 'claude-served',
      ms: 250,
      matchedContractId: 'c1'
    })
    expect(result.fields.reward).toBe(184250)
    expect(result.fields.objectives[0]).toMatchObject({ commodity: 'Agricium', scuTotal: 64 })
    expect(result.error).toBeUndefined()
  })

  it('checks the box size against the selected ship', async () => {
    const small = ref.ships.find((s) => s.containerSizes.length > 0 && !s.containerSizes.includes(16))!
    const state = { ...emptyState(), shipName: small.name }
    const result = await readContract(PNG, setup('claude', {}, state).deps)
    expect(result.fields.maxBoxSize).toBeNull()
    expect(result.fields.uncertain).toContain('maxBoxSize')
  })

  const placeholder: RawRead = { ...RAW, objectives: [{ ...RAW.objectives[0]!, pickup: 'location' }] }
  const readPlaceholder = (at: string) => {
    const state: AppState = { ...emptyState(), currentLocation: 'Everus Harbor', currentLocationSet: { origin: 'log', at } }
    return readContract(PNG, setup('claude', { claude: fakeEngine('claude', { read: async () => placeholder }) }, state).deps)
  }

  it("resolves the game's location placeholder to where the owner is, set within 30 minutes of the read", async () => {
    const result = await readPlaceholder('2026-11-26T09:31:00Z')
    expect(result.fields.objectives[0]).toMatchObject({ pickupId: 'Everus Harbor', rawPickup: 'location' })
    expect(result.fields.uncertain).not.toContain('objectives.0.pickup')
  })

  it('never resolves the placeholder from a stale location: the read behaves as if the location were unknown', async () => {
    const stale = await readPlaceholder('2026-11-26T09:29:00Z')
    const unknown = await readContract(PNG, setup('claude', { claude: fakeEngine('claude', { read: async () => placeholder }) }).deps)
    expect(stale.fields.objectives[0]!.pickupId).not.toBe('Everus Harbor')
    expect(stale.fields).toEqual(unknown.fields)
    expect(stale.error).toEqual(unknown.error)
  })

  it('a location with no record of when it was set does not resolve the placeholder', async () => {
    const state: AppState = { ...emptyState(), currentLocation: 'Everus Harbor' }
    const result = await readContract(PNG, setup('claude', { claude: fakeEngine('claude', { read: async () => placeholder }) }, state).deps)
    expect(result.fields.objectives[0]!.pickupId).not.toBe('Everus Harbor')
  })

  for (const provider of ['claude', 'openai'] as const) {
    for (const error of [new ReaderUnavailable('no key'), new ReaderRefused('declined'), new ReaderTimeout('slow'), new ReaderFailed('HTTP 500')]) {
      it(`${provider}: ${error.name} falls back to OCR and is reported by name only`, async () => {
        const { engines, deps } = setup(provider, { [provider]: fakeEngine(provider, { read: failing(error) }) })
        const result = await readContract(PNG, deps)
        expect(engines[provider].read).toHaveBeenCalledTimes(1)
        expect(engines.paddle.read).toHaveBeenCalledTimes(1)
        expect(result.engine).toBe('paddle')
        expect(result.model).toBeNull()
        expect(result.error).toBe(`${provider}: ${error.name}`)
        expect(result.fields.reward).toBe(184250)
      })
    }
  }

  it('an unexpected error counts as ReaderFailed and its message is not passed on', async () => {
    const thrown = new Error('socket hang up sk-ant-SECRETSECRET')
    const { deps } = setup('claude', { claude: fakeEngine('claude', { read: failing(thrown) }) })
    const onEngineError = vi.fn()
    const result = await readContract(PNG, { ...deps, onEngineError })
    expect(result.error).toBe('claude: ReaderFailed')
    expect(JSON.stringify(result)).not.toContain('SECRET')
    expect(onEngineError).toHaveBeenCalledWith('claude', thrown)
  })

  it('an AI engine gets the image fitted for the AI; OCR gets the crop as captured', async () => {
    const fitted = new Uint8Array([9, 9])
    const prepareAiImage = vi.fn(() => fitted)
    const claude = fakeEngine('claude', { read: failing(new ReaderFailed('x')) })
    const { engines, deps } = setup('claude', { claude })
    await readContract(PNG, { ...deps, prepareAiImage })
    expect(prepareAiImage).toHaveBeenCalledWith(PNG)
    expect(engines.claude.read).toHaveBeenCalledWith(fitted, expect.anything())
    expect(engines.paddle.read).toHaveBeenCalledWith(PNG, expect.anything())
  })

  it('an image that cannot be fitted for the AI is not sent: the AI counts as failed and OCR reads', async () => {
    const { engines, deps } = setup('claude')
    const result = await readContract(PNG, {
      ...deps,
      prepareAiImage: () => {
        throw new ReaderFailed('IMAGE TOO LARGE FOR THE AI')
      }
    })
    expect(engines.claude.read).not.toHaveBeenCalled()
    expect(result.engine).toBe('paddle')
    expect(result.error).toBe('claude: ReaderFailed')
  })

  it('the ocr provider never touches an AI engine', async () => {
    const { engines, deps } = setup('ocr')
    const result = await readContract(PNG, deps)
    for (const ai of [engines.claude, engines.openai]) {
      expect(ai.available).not.toHaveBeenCalled()
      expect(ai.read).not.toHaveBeenCalled()
    }
    expect(result.engine).toBe('paddle')
    expect(result.error).toBeUndefined()
  })

  it('skips an unavailable AI engine and says so, so the owner knows the AI did not run', async () => {
    const { engines, deps } = setup('claude', { claude: fakeEngine('claude', { available: false }) })
    const result = await readContract(PNG, deps)
    expect(engines.claude.read).not.toHaveBeenCalled()
    expect(result.engine).toBe('paddle')
    expect(result.fields.reward).toBe(184250)
    expect(result.error).toBe('claude: ReaderUnavailable')
  })

  it("passes on the engine's note after any engine problems", async () => {
    const empty: RawRead = { title: null, issuer: null, reward: null, maxBoxSize: null, objectives: [], confidence: {}, note: 'NOTHING RECOGNIZED — CHECK THE CROP' }
    const { deps } = setup('openai', {
      openai: fakeEngine('openai', { read: failing(new ReaderTimeout('slow')) }),
      paddle: fakeEngine('paddle', { read: async () => empty })
    })
    const result = await readContract(PNG, deps)
    expect(result.engine).toBe('paddle')
    expect(result.error).toBe('openai: ReaderTimeout; NOTHING RECOGNIZED — CHECK THE CROP')
  })

  it('an engine the owner has to set up says what to set, and OCR still reads', async () => {
    const { engines, deps } = setup('claude', { claude: fakeEngine('claude', { read: failing(new ReaderMisconfigured('CLAUDE KEY NEEDS A WORKSPACE ID — SET IT IN SETTINGS')) }) })
    const result = await readContract(PNG, deps)
    expect(engines.paddle.read).toHaveBeenCalled()
    expect(result.engine).toBe('paddle')
    expect(result.fields.reward).toBe(184250)
    expect(result.error).toBe('CLAUDE KEY NEEDS A WORKSPACE ID — SET IT IN SETTINGS')
  })

  it('notes an AI read without objectives', async () => {
    const { deps } = setup('claude', { claude: fakeEngine('claude', { read: async () => ({ ...RAW, objectives: [] }) }) })
    const result = await readContract(PNG, deps)
    expect(result.engine).toBe('claude')
    expect(result.fields.uncertain).toContain('objectives')
    expect(result.error).toBe('NO OBJECTIVE RECOGNIZED — CHECK THE READ')
  })

  it('notes a destination the game did not name', async () => {
    const placeholder: RawRead = { ...RAW, objectives: [{ ...RAW.objectives[0]!, destination: 'DestinationAddress' }] }
    const { deps } = setup('ocr', { paddle: fakeEngine('paddle', { read: async () => placeholder }) })
    const result = await readContract(PNG, deps)
    expect(result.fields.objectives[0]!.destinationId).toBeNull()
    expect(result.error).toBe('GAME DID NOT NAME THE DESTINATION')
  })

  it('an engine whose availability check throws is skipped', async () => {
    const claude = fakeEngine('claude')
    claude.available.mockRejectedValue(new Error('boom'))
    const { deps } = setup('claude', { claude })
    expect((await readContract(PNG, deps)).engine).toBe('paddle')
    expect(claude.read).not.toHaveBeenCalled()
  })

  it('when nothing reads: empty fields and every engine in the error, skipped ones as unavailable', async () => {
    const { deps } = setup('openai', {
      openai: fakeEngine('openai', { read: failing(new ReaderTimeout('slow')) }),
      paddle: fakeEngine('paddle', { available: false })
    })
    const result = await readContract(PNG, deps)
    expect(result).toMatchObject({
      engine: 'paddle',
      model: null,
      matchedContractId: null,
      fields: { title: null, reward: null, maxBoxSize: null, objectives: [], uncertain: [] },
      error: 'openai: ReaderTimeout; paddle: ReaderUnavailable'
    })
  })
})

describe('failedRead', () => {
  it('is an empty result carrying the error, attributed to the first engine of the provider', () => {
    const { deps } = setup('openai')
    expect(failedRead('SET THE GAME TO BORDERLESS WINDOWED', deps)).toEqual({
      id: 'read-1',
      at: '2026-11-26T10:00:00.000Z',
      engine: 'openai',
      model: null,
      ms: 0,
      fields: { title: null, reward: null, maxBoxSize: null, objectives: [], uncertain: [] },
      matchedContractId: null,
      error: 'SET THE GAME TO BORDERLESS WINDOWED'
    })
  })
})
