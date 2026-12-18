// Slice 4 sound (spec §9): the PC window plays what main asks for (`flight.sound`): a key press is Kenney's click1
// sample, a confirmation the synth relay, a request the synth soft tone, a new warning the synth chime. A tablet plays
// nothing unless its own LOCAL SOUND switch is on, and then only its own presses. FLIGHT SOUNDS OFF silences all.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render } from '@testing-library/react'
import { initialLogFlight } from '@core/log/flightLog'
import { CONTROL_IDS, type FlightActions } from '@shared/telemetry'
import type { PublicSettings, ServerMsg } from '@shared/protocol'
import { BcaConnection } from '../../src/client/connection'
import { useBca } from '../../src/client/BcaProvider'
import { ShipView } from '../../src/client/components/flight/ShipView'
import { FlightScreen } from '../../src/client/screens/FlightScreen'
import { createFlightSound, LOCAL_SOUND_KEY, readLocalSound, writeLocalSound } from '../../src/client/flight/sound'
import notices from '../../THIRD_PARTY_NOTICES.md?raw'
import { bcaApi, fakeTelemetry, FLIGHT_SETTINGS, shipFrame } from './bcaFixtures'

const shared = vi.hoisted(() => ({ played: [] as string[], made: 0 }))
vi.mock('../../src/client/BcaProvider', () => ({ useBca: vi.fn() }))
vi.mock('../../src/client/flight/sound', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../src/client/flight/sound')>()
  // the app-wide player is a recorder here; createFlightSound stays real
  return {
    ...real,
    flightSound: () => {
      shared.made++
      return { play: (s: string) => shared.played.push(s) }
    }
  }
})

/** A Web Audio context that records the nodes it made and the ones that were started. */
class FakeContext {
  state = 'running'
  currentTime = 0
  sampleRate = 8000
  destination = {}
  made: string[] = []
  started: string[] = []
  decoded = 0
  resume = vi.fn(() => Promise.resolve())
  private node(kind: string) {
    this.made.push(kind)
    const param = () => ({ value: 0, setValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn() })
    return {
      type: '',
      buffer: null as unknown,
      frequency: param(),
      gain: param(),
      playbackRate: param(),
      connect: vi.fn(),
      start: () => this.started.push(kind),
      stop: vi.fn()
    }
  }
  createOscillator = () => this.node('oscillator')
  createGain = () => this.node('gain')
  createBiquadFilter = () => this.node('filter')
  createBufferSource = () => this.node('source')
  createBuffer = (_ch: number, n: number) => ({ getChannelData: () => new Float32Array(n) })
  decodeAudioData = (b: ArrayBuffer) => {
    this.decoded = b.byteLength
    return Promise.resolve({ duration: 0.05 })
  }
}

const flush = () => act(async () => undefined)

beforeEach(() => {
  shared.played = []
  shared.made = 0
  vi.stubGlobal(
    'fetch',
    vi.fn(() => Promise.resolve({ ok: true, arrayBuffer: () => Promise.resolve(new ArrayBuffer(16)) }))
  )
  try {
    localStorage.removeItem(LOCAL_SOUND_KEY)
  } catch {
    // no storage
  }
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('createFlightSound', () => {
  it('press: fetches and decodes click1, then starts one buffer source with it', async () => {
    const ctx = new FakeContext()
    const snd = createFlightSound(() => ctx as unknown as AudioContext)
    snd.unlock()
    await flush()
    expect(fetch).toHaveBeenCalledWith('/sounds/click1.wav')
    expect(ctx.decoded).toBe(16)
    snd.play('press')
    expect(ctx.started).toEqual(['source'])
    expect(ctx.made).not.toContain('oscillator')
  })

  it('warning: the chime is two oscillators', () => {
    const ctx = new FakeContext()
    createFlightSound(() => ctx as unknown as AudioContext).play('warning')
    expect(ctx.started).toEqual(['oscillator', 'oscillator'])
  })

  it('confirm is the relay (two noise bursts and a tone); request the soft tone (a tone and a burst)', () => {
    const ctx = new FakeContext()
    const snd = createFlightSound(() => ctx as unknown as AudioContext)
    snd.play('confirm')
    expect([...ctx.started].sort()).toEqual(['oscillator', 'source', 'source'])
    ctx.started = []
    snd.play('request')
    expect([...ctx.started].sort()).toEqual(['oscillator', 'source'])
  })

  it('a suspended context is resumed and plays nothing yet', () => {
    const ctx = new FakeContext()
    ctx.state = 'suspended'
    createFlightSound(() => ctx as unknown as AudioContext).play('warning')
    expect(ctx.resume).toHaveBeenCalled()
    expect(ctx.started).toEqual([])
  })

  it('without Web Audio nothing throws', () => {
    vi.stubGlobal('AudioContext', undefined)
    const snd = createFlightSound()
    expect(() => {
      snd.unlock()
      for (const s of ['press', 'confirm', 'request', 'warning'] as const) snd.play(s)
    }).not.toThrow()
    const broken = createFlightSound(() => {
      throw new Error('audio blocked')
    })
    expect(() => broken.play('warning')).not.toThrow()
  })
})

class MockSocket {
  static last: MockSocket
  readyState = 0
  onopen: (() => void) | null = null
  onclose: (() => void) | null = null
  onmessage: ((e: { data: string }) => void) | null = null
  constructor() {
    MockSocket.last = this
  }
  send(): void {}
  close(): void {}
  receive(msg: ServerMsg): void {
    this.onmessage?.({ data: JSON.stringify(msg) })
  }
}

function connection(local: boolean, sounds: boolean, inject = true) {
  const play = vi.fn()
  const c = new BcaConnection({ pageUrl: 'http://localhost:5173/', WebSocketImpl: MockSocket as unknown as typeof WebSocket, ...(inject ? { sound: { play } } : {}) })
  c.connect()
  const s = MockSocket.last
  s.readyState = 1
  s.onopen?.()
  s.receive({ type: 'session', local } as ServerMsg)
  const settings = { flight: { ...FLIGHT_SETTINGS, sounds } } as unknown as PublicSettings
  s.receive({ type: 'snapshot', state: null, plan: null, settings, ships: [], locations: [], bodies: [] } as unknown as ServerMsg)
  return { c, s, play }
}

describe('flight.sound on the connection', () => {
  it('the PC plays every sound main asks for, without notifying snapshot listeners', () => {
    const { c, s, play } = connection(true, true)
    const listener = vi.fn()
    c.subscribe(listener)
    s.receive({ type: 'flight.sound', sound: 'press' })
    s.receive({ type: 'flight.sound', sound: 'warning' })
    expect(play.mock.calls).toEqual([['press'], ['warning']])
    expect(listener).not.toHaveBeenCalled()
  })

  it('FLIGHT SOUNDS off: nothing plays', () => {
    const { s, play } = connection(true, false)
    s.receive({ type: 'flight.sound', sound: 'confirm' })
    expect(play).not.toHaveBeenCalled()
  })

  it('a tablet ignores flight.sound, even with LOCAL SOUND on', () => {
    writeLocalSound(true)
    const { s, play } = connection(false, true)
    s.receive({ type: 'flight.sound', sound: 'request' })
    expect(play).not.toHaveBeenCalled()
  })
})

// the first press of a session must not be silent: the player (its sample fetched, its unlock listeners on) is made
// before any sound is asked for
describe('the player is made early', () => {
  it('the PC makes it as soon as it learns FLIGHT SOUNDS is on, before any flight.sound', () => {
    connection(true, true, false)
    expect(shared.made).toBeGreaterThan(0)
    expect(shared.played).toEqual([])
  })

  it('not with FLIGHT SOUNDS off, nor on a tablet', () => {
    connection(true, false, false)
    connection(false, true, false)
    expect(shared.made).toBe(0)
  })

  const openTab = (local: boolean, sounds = true) => {
    const settings = { flight: { ...FLIGHT_SETTINGS, sounds } } as unknown as PublicSettings
    vi.mocked(useBca).mockReturnValue(bcaApi({ telemetry: fakeTelemetry(null), local, settings }))
    render(<FlightScreen />)
  }

  it('a tablet with LOCAL SOUND on makes it when the FLIGHT tab opens', () => {
    writeLocalSound(true)
    openTab(false)
    expect(shared.made).toBeGreaterThan(0)
    expect(shared.played).toEqual([])
  })

  it('a tablet without LOCAL SOUND, or with FLIGHT SOUNDS off, does not', () => {
    openTab(false)
    cleanup()
    writeLocalSound(true)
    openTab(false, false)
    expect(shared.made).toBe(0)
  })
})

describe('LOCAL SOUND (this tablet)', () => {
  const ALL_ON: FlightActions = { allowed: true, available: [...CONTROL_IDS], pending: [] }
  function pressLights(local: boolean, sounds = true) {
    const flightAction = vi.fn().mockResolvedValue({ ok: true })
    const flight = { telemetry: { state: 'connected' as const, port: 2942, build: null, changed: [], error: null }, passphrase: { source: 'profile' as const, profileMiss: null, unreadable: false }, log: initialLogFlight(), speeds: null, actions: ALL_ON }
    const settings = { flight: { ...FLIGHT_SETTINGS, sounds } } as unknown as PublicSettings
    vi.mocked(useBca).mockReturnValue(bcaApi({ telemetry: fakeTelemetry({ ship: shipFrame({ lights: false }), actor: null }), flight, local, flightAction, settings }))
    render(<ShipView />)
    fireEvent.click(document.querySelector<HTMLElement>('.deck [data-id="lights"]')!)
    return flightAction
  }

  it('is off by default and remembered by this browser', () => {
    expect(readLocalSound()).toBe(false)
    writeLocalSound(true)
    expect(readLocalSound()).toBe(true)
    writeLocalSound(false)
    expect(readLocalSound()).toBe(false)
  })

  it('storage refused: off, and switching does not throw', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('denied')
    })
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('denied')
    })
    expect(readLocalSound()).toBe(false)
    expect(() => writeLocalSound(true)).not.toThrow()
    vi.restoreAllMocks()
  })

  it('a tablet without LOCAL SOUND plays nothing for its press', async () => {
    const sent = pressLights(false)
    await flush()
    expect(sent).toHaveBeenCalledTimes(1)
    expect(shared.played).toEqual([])
  })

  it('a tablet with LOCAL SOUND plays its own accepted press', async () => {
    writeLocalSound(true)
    const sent = pressLights(false)
    await flush()
    expect(sent).toHaveBeenCalledTimes(1)
    expect(shared.played).toEqual(['press'])
  })

  it('LOCAL SOUND on but FLIGHT SOUNDS off: nothing', async () => {
    writeLocalSound(true)
    const sent = pressLights(false, false)
    await flush()
    expect(sent).toHaveBeenCalledTimes(1)
    expect(shared.played).toEqual([])
  })

  it('the PC never plays its own press locally (main sends it the sound)', async () => {
    writeLocalSound(true)
    const sent = pressLights(true)
    await flush()
    expect(sent).toHaveBeenCalledTimes(1)
    expect(shared.played).toEqual([])
  })
})

it('THIRD_PARTY_NOTICES credits the press sample: Kenney UI Audio, CC0', () => {
  expect(notices).toMatch(/## Kenney UI Audio/)
  expect(notices).toContain('src/client/public/sounds/click1.wav')
  expect(notices).toMatch(/CC0/)
})
