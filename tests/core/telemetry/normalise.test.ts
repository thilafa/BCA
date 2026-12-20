import { describe, expect, it } from 'vitest'
import { INTOXICATION_MAX, READ_MESSAGES, normalise } from '@core/telemetry/normalise'
import { messageType } from '@core/telemetry/schema'
import { FLYING, FLYING_50, encodeFrame, over, withUnknownField } from '../../builders/telemetry'

const INSTRUMENTS = ['vehicle', 'state', 'flight', 'instruments']

describe('normalise', () => {
  it('maps a flying ship', () => {
    const f = normalise(encodeFrame(FLYING))
    expect(f.ship).toMatchObject({
      className: 'CRUS_Starlifter_C2',
      speed: 217,
      heading: 66,
      gear: 'retracted',
      lights: true,
      power: { all: true, shields: true, thrusters: true, weapons: false },
      assists: { decoupled: false, gSafe: true }
    })
    expect(f.ship!.warnings!.thr).toBe('minor')
    expect(f.ship!.warnings!.hit).toBe('major')
    expect(f.changed).toEqual([])
  })

  it('maps the rest of the flight readings', () => {
    const f = normalise(encodeFrame(FLYING))
    expect(f.ship).toMatchObject({
      name: 'Starlifter C2',
      altitude: 1200,
      radarAltitude: 800,
      verticalSpeed: -2,
      g: 1.5,
      gMax: 12,
      hydrogen: 0.75,
      quantumFuel: 0.5,
      boost: { engaged: false, reserves: 1 },
      landed: false,
      vtol: null,
      doorsOpen: false,
      doorsLocked: true,
      assists: { proximity: true, esp: true }
    })
    expect(f.ship!.warnings).toMatchObject({ qdrv: 'off', pwr: 'nominal' })
    expect(f.actor).toBeNull()
  })

  it('gives null, not zero, for the sub-messages a vehicle state leaves out', () => {
    const f = normalise(encodeFrame(FLYING))
    expect(f.ship).toMatchObject({ shields: null, hull: null, masterMode: null, quantum: null })
  })

  it('gives null for every reading of an absent sub-message', () => {
    const f = normalise(encodeFrame({ vehicle: { state: { name: '', class_name: '' } } }))
    expect(f.ship).toMatchObject({
      name: null,
      className: null,
      speed: null,
      g: null,
      boost: null,
      landed: null,
      gear: null,
      vtol: null,
      doorsOpen: null,
      doorsLocked: null,
      lights: false,
      power: { all: null, shields: null, thrusters: null, weapons: null },
      assists: { decoupled: null, gSafe: null, proximity: null, esp: null },
      warnings: null
    })
  })

  it('gives null for an assist whose Availability is absent', () => {
    const f = normalise(encodeFrame({ vehicle: { state: { flight: { settings: { ifcs_esp: { enabled: true } } } } } }))
    expect(f.ship!.assists).toEqual({ decoupled: null, gSafe: null, proximity: null, esp: true })
  })

  it('reads an assist from its setting (enabled), not from active, which drops during quantum travel (T1)', () => {
    const settings = {
      ifcs_coupled: { enabled: true, active: false },
      ifcs_g_safe: { enabled: true, active: false },
      ifcs_proximity_assist: { enabled: true, active: false },
      ifcs_esp: { enabled: true, active: false }
    }
    const on = normalise(encodeFrame({ vehicle: { state: { flight: { settings } } } }))
    expect(on.ship!.assists).toEqual({ decoupled: false, gSafe: true, proximity: true, esp: true })
    const off = Object.fromEntries(Object.keys(settings).map((k) => [k, { enabled: false, active: true }]))
    const f = normalise(encodeFrame({ vehicle: { state: { flight: { settings: off } } } }))
    expect(f.ship!.assists).toEqual({ decoupled: true, gSafe: false, proximity: false, esp: false })
  })

  it('reads altitude, quantum fuel and hull as unknown when the game leaves them out, 0 when it sends 0 (SDK presence)', () => {
    const ship = (frame: Record<string, unknown>) => normalise(encodeFrame(frame)).ship!
    const state = (FLYING_50.vehicle as { state: Record<string, unknown> }).state
    const flight = state.flight as Record<string, unknown>
    const instruments = flight.instruments as Record<string, unknown>
    const { altitude: _a, quantum_fuel: _q, ...bare } = instruments
    const { health: _h, ...noHealth } = state
    const out = ship({ vehicle: { state: { ...noHealth, flight: { ...flight, instruments: bare } } } })
    expect(out).toMatchObject({ altitude: null, quantumFuel: null, hull: null })
    const zero = ship({ vehicle: { state: { ...state, health: 0, flight: { ...flight, instruments: { ...instruments, altitude: 0, quantum_fuel: 0 } } } } })
    expect(zero).toMatchObject({ altitude: 0, quantumFuel: 0, hull: 0 })
    expect(ship(FLYING_50)).toMatchObject({ quantumFuel: 0.5, hull: 0.87 })
  })

  it('reads an outside temperature at or below -273 °C (vacuum, first frames) as unknown (T4)', () => {
    const temp = (external_temperature: number) =>
      normalise(encodeFrame({ actor: { environment: { external_temperature, breathable_atmosphere: true } } })).actor!.outside.temperature
    expect(temp(-273.15)).toBeNull()
    expect(temp(-273)).toBeNull()
    expect(temp(-272.9)).toBe(-272.9)
    expect(temp(21)).toBe(21)
  })

  it('reads an unspecified or absent lamp of a present annunciator as unavailable, never off (I4)', () => {
    const f = normalise(encodeFrame({ vehicle: { state: { annunciators: { pwr: 'ANNUNCIATOR_STATE_MAJOR_FLASHING', wpn: 'ANNUNCIATOR_STATE_UNSPECIFIED', qdrv: 'ANNUNCIATOR_STATE_OFF' } } } }))
    expect(f.ship!.warnings).toMatchObject({ pwr: 'majorFlashing', wpn: null, thr: null, qdrv: 'off' })
    expect(f.changed).toEqual([])
  })

  it('reads an unknown annunciator value as unavailable for that lamp and reports the message as changed (I4)', () => {
    const f = normalise(encodeFrame({ vehicle: { state: { annunciators: { pwr: 99, hit: 'ANNUNCIATOR_STATE_MAJOR_ON', qdrv: 'ANNUNCIATOR_STATE_OFF' } } } }))
    expect(f.ship!.warnings).toMatchObject({ pwr: null, hit: 'major', qdrv: 'off' })
    expect(f.changed).toEqual(['VehicleAnnunciator'])
  })

  it('reports an unknown annunciator value alongside other changed messages, sorted and once', () => {
    const bytes = withUnknownField(encodeFrame(over(FLYING, {})), INSTRUMENTS, 99)
    const state = normalise(bytes)
    expect(state.changed).toEqual(['VehicleFlightInstruments'])
    const both = structuredClone(FLYING) as { vehicle: { state: { annunciators: Record<string, unknown> } } }
    both.vehicle.state.annunciators.pwr = 99
    both.vehicle.state.annunciators.cool = 42
    const f = normalise(withUnknownField(encodeFrame(both as unknown as Record<string, unknown>), INSTRUMENTS, 99))
    expect(f.changed).toEqual(['VehicleAnnunciator', 'VehicleFlightInstruments'])
    expect(f.ship!.warnings).toMatchObject({ pwr: null, cool: null, thr: 'minor' })
  })

  it('treats an unspecified enum as null', () => {
    const f = normalise(
      encodeFrame({ vehicle: { state: { doors: { open_state: 'DOOR_OPEN_STATE_OPENED' }, flight: { state: { vtol: 0 } } } } })
    )
    expect(f.ship).toMatchObject({ doorsOpen: true, doorsLocked: null, vtol: null })
  })

  it('nulls a changed message and keeps the rest', () => {
    const f = normalise(withUnknownField(encodeFrame(FLYING), INSTRUMENTS, 42))
    expect(f.changed).toEqual(['VehicleFlightInstruments'])
    expect(f.ship).toMatchObject({ speed: null, heading: null, hydrogen: null, lights: true, gear: 'retracted' })
  })

  it('nulls only the readings taken directly from a changed container', () => {
    const f = normalise(withUnknownField(encodeFrame(FLYING), ['vehicle', 'state'], 99))
    expect(f.changed).toEqual(['VehicleState'])
    expect(f.ship).toMatchObject({ name: null, className: null, lights: null, speed: 217, gear: 'retracted' })
  })

  it('keeps the g meter when only its container changed, nulls it when the Gauge itself changed', () => {
    const container = normalise(withUnknownField(encodeFrame(FLYING), INSTRUMENTS, 42))
    expect(container.ship).toMatchObject({ g: 1.5, gMax: 12, speed: null })
    const gauge = normalise(withUnknownField(encodeFrame(FLYING), [...INSTRUMENTS, 'g_meter'], 42))
    expect(gauge.changed).toEqual(['Gauge'])
    expect(gauge.ship).toMatchObject({ g: null, gMax: null, speed: 217 })
  })

  it('ignores unknown fields in messages it does not read', () => {
    const clean = normalise(encodeFrame(FLYING))
    for (const path of [['vehicle', 'state', 'flight'], ['vehicle']]) {
      const f = normalise(withUnknownField(encodeFrame(FLYING), path, 99))
      expect(f.changed).toEqual([])
      expect(f.ship).toEqual(clean.ship)
      expect(f.actor).toEqual(clean.actor)
    }
  })

  it('lists only message types that exist in the schema, once each', () => {
    expect(new Set(READ_MESSAGES).size).toBe(READ_MESSAGES.length)
    for (const name of READ_MESSAGES) expect(() => messageType(name)).not.toThrow()
    expect(READ_MESSAGES).toContain('VehicleFlightInstruments')
    expect(READ_MESSAGES).not.toContain('TelemetryStreamResponse')
  })

  it('nulls the assists when an Availability changed', () => {
    const f = normalise(withUnknownField(encodeFrame(FLYING), ['vehicle', 'state', 'flight', 'settings', 'ifcs_esp'], 77))
    expect(f.changed).toEqual(['Availability'])
    expect(f.ship!.assists).toEqual({ decoupled: null, gSafe: null, proximity: null, esp: null })
  })

  it('treats sentinels and bad floats as unavailable', () => {
    const f = normalise(encodeFrame(over(FLYING, { altitude: 3.4e38, radar_altitude: NaN, speed: Infinity })))
    expect(f.ship).toMatchObject({ altitude: null, radarAltitude: null, speed: null })
  })

  it('handles a frame with no vehicle and a gauge with max 0', () => {
    const f = normalise(
      encodeFrame({
        actor: {
          vitals: { health: { current: 5, max: 0 }, oxygen: { current: 80, max: 100 } },
          state: { locomotion: 1, uec_balance: 1284500 }
        }
      })
    )
    expect(f.ship).toBeNull()
    expect(f.actor).toMatchObject({ health: null, oxygen: 0.8, locomotion: 'onFoot', crewRole: null, wallet: 1284500, armistice: null, jurisdiction: null, place: null })
  })

  it('clamps vitals and maps the rest of the actor', () => {
    const f = normalise(
      encodeFrame({
        actor: {
          vitals: {
            hunger: { current: 150, max: 100 },
            thirst: { current: -5, max: 100 },
            body_temperature: { current: 36.5, max: 45 },
            heart_rate: 72,
            gravity: 9.5,
            pressure: 101,
            intoxication_level: 0
          },
          state: {
            locomotion: 'ACTOR_LOCOMOTION_STATE_SEATED',
            crew_role: 'ACTOR_CREW_ROLE_PILOT',
            crime_stat: 2,
            location: {
              hierarchy: [
                { id: 'stanton', display_name: 'Stanton' },
                { id: 'hurston', display_name: 'Hurston' },
                { id: 'lorville', display_name: 'Lorville' }
              ],
              jurisdiction: { id: 'u', display_name: 'United Empire of Earth' },
              armistice_zone: true
            }
          },
          environment: { external_temperature: 21, ambient_radiation_rate: 0.1, breathable_atmosphere: true }
        }
      })
    )
    expect(f.actor).toEqual({
      locomotion: 'seated',
      crewRole: 'pilot',
      health: null,
      oxygen: null,
      hunger: 1,
      thirst: 0,
      bodyTemperature: 36.5,
      heartRate: 72,
      intoxication: 0,
      wallet: 0,
      crimeStat: 2,
      outside: { temperature: 21, radiation: 0.1, breathable: true, gravity: 9.5, pressure: 101 },
      jurisdiction: 'United Empire of Earth',
      place: 'Lorville',
      armistice: true
    })
  })

  it('reads the intoxication level (0 sober to 3 overdosed) as a ratio, clamped; unknown without vitals', () => {
    const at = (vitals: Record<string, unknown> | undefined) => normalise(encodeFrame({ actor: { vitals, state: { locomotion: 1 } } })).actor!.intoxication
    expect(INTOXICATION_MAX).toBe(3)
    expect(at({ intoxication_level: 0, heart_rate: 70 })).toBe(0)
    expect(at({ intoxication_level: 1 })).toBeCloseTo(1 / 3)
    expect(at({ intoxication_level: 2 })).toBeCloseTo(2 / 3)
    expect(at({ intoxication_level: 3 })).toBe(1)
    expect(at({ intoxication_level: 9 })).toBe(1)
    expect(at({ intoxication_level: -1 })).toBe(0)
    expect(at(undefined)).toBeNull()
  })

  it('reads the crime stat as a number, 0 included, from any actor state', () => {
    const at = (state: Record<string, unknown>) => normalise(encodeFrame({ actor: { state } })).actor!.crimeStat
    expect(at({ crime_stat: 0, player_name: 'Pilot' })).toBe(0)
    expect(at({ locomotion: 'ACTOR_LOCOMOTION_STATE_ON_FOOT', uec_balance: 10 })).toBe(0)
    expect(at({ crime_stat: 3 })).toBe(3)
    expect(normalise(encodeFrame({ actor: { vitals: { heart_rate: 70 } } })).actor!.crimeStat).toBeNull()
  })

  it('reads an absent location as null', () => {
    const f = normalise(encodeFrame({ actor: { state: { crime_stat: 0 } } }))
    expect(f.actor).toMatchObject({ crimeStat: 0, jurisdiction: null, armistice: null })
    expect(f.actor!.outside).toEqual({ temperature: null, radiation: null, breathable: null, gravity: null, pressure: null })
  })

  it('nulls actor readings of a changed message', () => {
    const bytes = withUnknownField(
      encodeFrame({ actor: { vitals: { oxygen: { current: 1, max: 2 }, gravity: 9 }, environment: { breathable_atmosphere: true } } }),
      ['actor', 'vitals', 'oxygen'],
      55
    )
    const f = normalise(bytes)
    expect(f.changed).toEqual(['Gauge'])
    expect(f.actor).toMatchObject({ oxygen: null })
    expect(f.actor!.outside).toMatchObject({ gravity: 9, breathable: true })
  })

  it('maps shields, hull, master mode and quantum travel', () => {
    const f = normalise(encodeFrame(FLYING_50))
    expect(f.ship).toMatchObject({
      hull: 0.87,
      quantumFuel: 0.5,
      masterMode: 'scm',
      shields: { level: 0.8, faces: [1, 0.86, 1, 0.41] },
      quantum: { state: 'idle', spool: 0, calibration: 0, destination: 'Everus Harbor', etaSeconds: null }
    })
  })

  it('rejects bytes that are not a frame', () => {
    expect(() => normalise(new Uint8Array([0xff, 0xff, 0xff, 0xff]))).toThrow('NOT A TELEMETRY FRAME')
  })
})
