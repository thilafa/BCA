import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { HudFrame, ShipFrame, WarnState } from '@shared/telemetry'
import { WARNING_IDS } from '@shared/telemetry'
import { createFanout } from '../../src/main/telemetry/fanout'

function frame(speed: number, warn: WarnState = 'nominal', over: Partial<ShipFrame> = {}): HudFrame {
  const warnings = Object.fromEntries(WARNING_IDS.map((id) => [id, 'nominal'])) as Record<(typeof WARNING_IDS)[number], WarnState>
  warnings.thr = warn
  return {
    actor: null,
    ship: {
      name: null, className: null, speed, heading: 10, altitude: 5, radarAltitude: null, verticalSpeed: null,
      g: null, gMax: null, hydrogen: null, quantumFuel: null, boost: null, landed: false, gear: 'retracted',
      vtol: 'retracted', doorsOpen: false, doorsLocked: false, lights: false,
      power: { all: true, shields: true, thrusters: true, weapons: false },
      assists: { decoupled: false, gSafe: true, proximity: false, esp: false },
      warnings, shields: null, hull: null, masterMode: 'scm', quantum: null,
      ...over
    }
  }
}

beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
})

describe('createFanout', () => {
  it('at most one frame per 100 ms when nothing discrete changes', () => {
    const send = vi.fn()
    const f = createFanout({ send })
    let last: HudFrame | null = null
    for (let i = 0; i < 20; i++) {
      last = frame(i)
      f.push(last)
      vi.advanceTimersByTime(50)
    }
    expect(send.mock.calls.length).toBeGreaterThanOrEqual(10)
    expect(send.mock.calls.length).toBeLessThanOrEqual(11)
    expect(send.mock.calls.at(-1)![0]).toBe(last)
  })

  it('a warning change goes out at once', () => {
    const send = vi.fn()
    const f = createFanout({ send })
    f.push(frame(1))
    vi.advanceTimersByTime(10)
    const b = frame(2, 'major')
    f.push(b)
    expect(send).toHaveBeenCalledTimes(2)
    expect(send.mock.calls[1]![0]).toBe(b)
  })

  it('null goes out at once and is not repeated by the timer', () => {
    const send = vi.fn()
    const f = createFanout({ send })
    f.push(frame(1))
    vi.advanceTimersByTime(10)
    f.push(frame(2))
    expect(send).toHaveBeenCalledTimes(1)
    f.push(null)
    expect(send).toHaveBeenCalledTimes(2)
    expect(send.mock.calls[1]![0]).toBeNull()
    vi.advanceTimersByTime(500)
    expect(send).toHaveBeenCalledTimes(2)
  })

  it('a null is not sent again while the last thing sent was null', () => {
    const send = vi.fn()
    const f = createFanout({ send })
    f.push(null)
    f.push(null)
    vi.advanceTimersByTime(500)
    f.push(null)
    expect(send).toHaveBeenCalledTimes(1)
    f.push(frame(1))
    f.push(null)
    expect(send).toHaveBeenCalledTimes(3)
  })

  it('dispose cancels the pending send', () => {
    const send = vi.fn()
    const f = createFanout({ send })
    f.push(frame(1))
    f.push(frame(2))
    f.dispose()
    vi.advanceTimersByTime(500)
    f.push(frame(3, 'major'))
    expect(send).toHaveBeenCalledTimes(1)
  })
})
