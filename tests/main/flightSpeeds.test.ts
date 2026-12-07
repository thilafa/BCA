import { describe, expect, it, vi } from 'vitest'
import type { ShipSpeeds } from '@core/data/reference'
import { shipSpeedsByClass } from '@core/data/shipSpeeds'
import type { TelemetryFrame } from '@shared/telemetry'
import { initialLogFlight } from '../../src/core/log/flightLog'
import { createFlightSpeeds } from '../../src/main/telemetry/flightSpeeds'
import { createLiveFrame } from '../../src/main/telemetry/liveFrame'

const IRONCLAD: ShipSpeeds = { className: 'DRAK_Ironclad', name: 'Ironclad', scm: 110, boost: 290, max: 900 }
const C2: ShipSpeeds = { className: 'CRUS_Starlifter_C2', name: 'C2 Hercules Starlifter', scm: 160, boost: 320, max: 950 }
const TABLE = shipSpeedsByClass([IRONCLAD, C2])

const frame = (className: string | null): TelemetryFrame => ({ ship: { className } as never, actor: null, changed: [] })

/** the wiring index.ts does: the live frame, the log state, and a broadcast only when the matched ship changes */
function harness() {
  const live = createLiveFrame()
  const speeds = createFlightSpeeds(TABLE)
  const changed = vi.fn()
  let log = initialLogFlight()
  const sync = (): void => {
    if (speeds.update(live.current()?.ship?.className ?? null, log.shipClass)) changed()
  }
  return {
    speeds,
    changed,
    status(state: 'connected' | 'waiting') {
      live.status(state)
      sync()
    },
    frame(className: string | null) {
      live.frame(frame(className))
      sync()
    },
    log(shipClass: string | null) {
      log = { ...log, shipClass }
      sync()
    }
  }
}

describe('createFlightSpeeds', () => {
  it('starts with no ship and reports no change for nothing', () => {
    const h = harness()
    expect(h.speeds.current()).toBeNull()
    h.status('connected')
    expect(h.changed).not.toHaveBeenCalled()
  })

  it('a frame with a new class name changes the speeds exactly once; the same ship again changes nothing', () => {
    const h = harness()
    h.status('connected')
    h.frame('CRUS_Starlifter_C2')
    expect(h.changed).toHaveBeenCalledTimes(1)
    expect(h.speeds.current()).toEqual(C2)
    for (let i = 0; i < 10; i++) h.frame('CRUS_Starlifter_C2')
    expect(h.changed).toHaveBeenCalledTimes(1)
    h.frame('DRAK_Ironclad')
    expect(h.changed).toHaveBeenCalledTimes(2)
    expect(h.speeds.current()).toEqual(IRONCLAD)
  })

  it('a casing change of the same ship is not a change', () => {
    const h = harness()
    h.status('connected')
    h.frame('DRAK_Ironclad')
    h.frame('drak_ironclad')
    expect(h.changed).toHaveBeenCalledTimes(1)
  })

  it('the telemetry ship disappearing falls back to the log ship, then to nothing', () => {
    const h = harness()
    h.log('DRAK_Ironclad')
    expect(h.changed).toHaveBeenCalledTimes(1)
    expect(h.speeds.current()).toEqual(IRONCLAD)
    h.status('connected')
    h.frame('CRUS_Starlifter_C2')
    expect(h.speeds.current()).toEqual(C2)
    expect(h.changed).toHaveBeenCalledTimes(2)
    h.status('waiting') // the stream drops: the live frame is gone
    expect(h.speeds.current()).toEqual(IRONCLAD)
    expect(h.changed).toHaveBeenCalledTimes(3)
    h.log(null)
    expect(h.speeds.current()).toBeNull()
    expect(h.changed).toHaveBeenCalledTimes(4)
  })

  it('a ship the table does not know is no ship: frames of it change nothing after the first', () => {
    const h = harness()
    h.status('connected')
    h.frame('ANVL_Unknown')
    expect(h.speeds.current()).toBeNull()
    expect(h.changed).not.toHaveBeenCalled()
    h.frame('DRAK_Ironclad')
    h.frame('ANVL_Unknown')
    expect(h.changed).toHaveBeenCalledTimes(2)
    expect(h.speeds.current()).toBeNull()
  })
})
