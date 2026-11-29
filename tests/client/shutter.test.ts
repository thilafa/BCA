// The camera-shutter sound (spec 2026-11-29 §3.2 and the owner's brief: a quiet "tch-tch"): Web Audio only, no audio file. jsdom has no Web Audio, so a fake
// AudioContext records what the synth builds and schedules.
import { describe, expect, it, vi } from 'vitest'
import { createShutter, SHUTTER_GAP_SECONDS, SHUTTER_VOLUME } from '../../src/client/shutter'

interface Started {
  kind: 'noise' | 'click'
  start: number
  stop: number
}

class FakeParam {
  value = 0
  setValueAtTime = vi.fn(() => this)
  linearRampToValueAtTime = vi.fn(() => this)
  exponentialRampToValueAtTime = vi.fn(() => this)
}

class FakeNode {
  connected: unknown[] = []
  connect(to: unknown): unknown {
    this.connected.push(to)
    return to
  }
}

class FakeContext {
  state: 'running' | 'suspended' = 'running'
  currentTime = 10
  sampleRate = 48000
  destination = new FakeNode()
  started: Started[] = []
  filters: { type: string; frequency: FakeParam }[] = []
  resume = vi.fn(async () => {
    this.state = 'running'
    this.currentTime = 20
  })
  gains: (FakeNode & { gain: FakeParam })[] = []
  createGain(): FakeNode & { gain: FakeParam } {
    const g = Object.assign(new FakeNode(), { gain: new FakeParam() })
    this.gains.push(g)
    return g
  }
  createBiquadFilter(): FakeNode & { type: string; frequency: FakeParam; Q: FakeParam } {
    const f = Object.assign(new FakeNode(), { type: 'lowpass', frequency: new FakeParam(), Q: new FakeParam() })
    this.filters.push(f)
    return f
  }
  createBuffer(_channels: number, length: number, _rate: number): { length: number; getChannelData(): Float32Array } {
    const data = new Float32Array(length)
    return { length, getChannelData: () => data }
  }
  createBufferSource(): FakeNode & { buffer: unknown; start(t: number): void; stop(t: number): void } {
    return this.source('noise')
  }
  createOscillator(): FakeNode & { type: string; frequency: FakeParam; start(t: number): void; stop(t: number): void } {
    return Object.assign(this.source('click'), { type: 'sine', frequency: new FakeParam() })
  }
  private source(kind: Started['kind']): FakeNode & { buffer: unknown; start(t: number): void; stop(t: number): void } {
    const entry: Started = { kind, start: NaN, stop: NaN }
    this.started.push(entry)
    return Object.assign(new FakeNode(), {
      buffer: null,
      start: (t: number) => void (entry.start = t),
      stop: (t: number) => void (entry.stop = t)
    })
  }
}

describe('shutter sound', () => {
  it('is two short clicks, opening then closing 50-80 ms apart, each band-passed noise with a short decay', () => {
    const ctx = new FakeContext()
    const play = createShutter(() => ctx as unknown as AudioContext)
    play()
    expect(SHUTTER_GAP_SECONDS).toBeGreaterThanOrEqual(0.05)
    expect(SHUTTER_GAP_SECONDS).toBeLessThanOrEqual(0.08)
    const noises = ctx.started.filter((s) => s.kind === 'noise')
    expect(noises).toHaveLength(2)
    expect(noises[1]!.start - noises[0]!.start).toBeCloseTo(SHUTTER_GAP_SECONDS, 5)
    expect(ctx.started.some((s) => s.kind === 'click')).toBe(true)
    expect(ctx.filters.map((f) => f.type)).toEqual(['bandpass', 'bandpass'])
    for (const s of ctx.started) {
      expect(s.start).toBeGreaterThanOrEqual(ctx.currentTime)
      // each part is short: no long noise tail
      expect(s.stop - s.start).toBeLessThanOrEqual(0.03)
    }
    // the whole "tch-tch" is over in about a tenth of a second
    expect(Math.max(...ctx.started.map((s) => s.stop))).toBeLessThanOrEqual(ctx.currentTime + 0.12)
  })

  it('is quiet: one volume constant, low peak, sets the level of the gain that reaches the speakers', () => {
    expect(SHUTTER_VOLUME).toBeGreaterThanOrEqual(0.12)
    expect(SHUTTER_VOLUME).toBeLessThanOrEqual(0.2)
    const ctx = new FakeContext()
    createShutter(() => ctx as unknown as AudioContext)()
    const master = ctx.gains.filter((g) => g.connected.includes(ctx.destination))
    expect(master).toHaveLength(1)
    expect(master[0]!.gain.setValueAtTime).toHaveBeenCalledWith(SHUTTER_VOLUME, expect.any(Number))
    // every part feeds that gain at a level of at most 1
    for (const g of ctx.gains.filter((g) => g !== master[0])) {
      for (const [level] of g.gain.setValueAtTime.mock.calls as unknown as [number][]) expect(level).toBeLessThanOrEqual(1)
    }
  })

  it('creates one AudioContext, on the first capture, and reuses it', () => {
    const ctx = new FakeContext()
    const make = vi.fn(() => ctx as unknown as AudioContext)
    const play = createShutter(make)
    expect(make).not.toHaveBeenCalled()
    play()
    play()
    expect(make).toHaveBeenCalledTimes(1)
    expect(ctx.started.filter((s) => s.kind === 'noise')).toHaveLength(4)
  })

  it('a context that starts suspended (no user gesture yet) is resumed, and the sound plays once it runs', async () => {
    const ctx = new FakeContext()
    ctx.state = 'suspended'
    const play = createShutter(() => ctx as unknown as AudioContext)
    play()
    expect(ctx.resume).toHaveBeenCalledTimes(1)
    expect(ctx.started).toEqual([])
    await vi.waitFor(() => expect(ctx.started.length).toBeGreaterThan(0))
    for (const s of ctx.started) expect(s.start).toBeGreaterThanOrEqual(20)
  })

  it('without Web Audio (or when it fails) nothing is played and nothing throws', () => {
    expect(() => createShutter(() => null)()).not.toThrow()
    const broken = createShutter(() => {
      throw new Error('no audio device')
    })
    expect(() => broken()).not.toThrow()
    const rejecting = new FakeContext()
    rejecting.state = 'suspended'
    rejecting.resume.mockRejectedValueOnce(new Error('blocked'))
    expect(() => createShutter(() => rejecting as unknown as AudioContext)()).not.toThrow()
  })
})
