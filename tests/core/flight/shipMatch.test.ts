import { describe, expect, it } from 'vitest'
import type { ShipSpeeds } from '@core/data/reference'
import { shipSpeedsByClass } from '@core/data/shipSpeeds'
import { matchShipSpeeds } from '@core/flight/shipMatch'

const IRONCLAD: ShipSpeeds = { className: 'DRAK_Ironclad', name: 'Ironclad', scm: 110, boost: 290, max: 900 }
const C2: ShipSpeeds = { className: 'CRUS_Starlifter_C2', name: 'C2 Hercules Starlifter', scm: 160, boost: 320, max: 950 }
const TABLE = shipSpeedsByClass([IRONCLAD, C2])

describe('matchShipSpeeds', () => {
  it('matches the telemetry class first', () => {
    expect(matchShipSpeeds('CRUS_Starlifter_C2', 'DRAK_Ironclad', TABLE)).toEqual(C2)
  })

  it('falls back to the log class when the telemetry class is unknown or missing', () => {
    expect(matchShipSpeeds('ANVL_Unknown', 'DRAK_Ironclad', TABLE)).toEqual(IRONCLAD)
    expect(matchShipSpeeds(null, 'DRAK_Ironclad', TABLE)).toEqual(IRONCLAD)
  })

  it('is null when neither class is in the table', () => {
    expect(matchShipSpeeds('ANVL_Unknown', 'MISC_Other', TABLE)).toBeNull()
    expect(matchShipSpeeds(null, null, TABLE)).toBeNull()
    expect(matchShipSpeeds('DRAK_Ironclad', null, new Map())).toBeNull()
  })

  it('ignores case but never prefixes or variants', () => {
    expect(matchShipSpeeds('drak_IRONCLAD', null, TABLE)).toEqual(IRONCLAD)
    expect(matchShipSpeeds('DRAK_Ironclad_Assault', null, TABLE)).toBeNull()
    expect(matchShipSpeeds('DRAK_Ironclad_Assault', 'DRAK_Ironclad_Assault', TABLE)).toBeNull()
    expect(matchShipSpeeds('DRAK_Ironcla', null, TABLE)).toBeNull()
  })
})
