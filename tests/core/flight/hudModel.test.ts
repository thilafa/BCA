import { describe, expect, it } from 'vitest'
import {
  discreteSignature,
  engageReady,
  initialContext,
  keyStates,
  masterMode,
  quantumDestination,
  statusCells,
  stepContext,
  wantedContext,
  warningRaised
} from '@core/flight/hudModel'
import { normalise } from '@core/telemetry/normalise'
import type { ActorView, HudFrame, LogFlightState, ShipFrame, WarnState } from '@shared/telemetry'
import { KEY_IDS } from '@shared/telemetry'
import { FLYING, encodeFrame } from '../../builders/telemetry'

function ship(over: Partial<ShipFrame> = {}): ShipFrame {
  return {
    name: null, className: null, speed: 100, heading: 10, altitude: 5, radarAltitude: null, verticalSpeed: null,
    g: null, gMax: null, hydrogen: null, quantumFuel: null, boost: null, landed: false, gear: 'retracted',
    vtol: 'retracted', doorsOpen: false, doorsLocked: false, lights: false,
    power: { all: true, shields: true, thrusters: true, weapons: false },
    assists: { decoupled: false, gSafe: true, proximity: false, esp: false },
    warnings: null, shields: null, hull: null, masterMode: 'scm', quantum: null,
    ...over
  }
}

function actor(over: Partial<ActorView> = {}): ActorView {
  return {
    locomotion: 'seated', health: null, oxygen: null, hunger: null, thirst: null, bodyTemperature: null,
    heartRate: null, intoxication: null, wallet: null, crimeStat: null,
    outside: { temperature: null, radiation: null, breathable: null, gravity: null, pressure: null },
    jurisdiction: null, place: null, crewRole: null, armistice: null, ...over
  }
}

function log(over: Partial<LogFlightState> = {}): LogFlightState {
  return {
    armistice: null, jurisdiction: null, monitored: null, shipClass: null,
    quantum: { destination: null, calibrating: false, arrivedAt: null },
    hangarGrantedAt: null, crimeStatRaisedAt: null, ...over
  }
}

const seated: HudFrame = { ship: ship(), actor: actor() }
const onFoot: HudFrame = { ship: ship(), actor: actor({ locomotion: 'onFoot' }) }

describe('keyStates', () => {
  it('reads a full ship frame', () => {
    const k = keyStates(ship({ gear: 'deploying' }))
    expect(k).toMatchObject({ all: false, shld: true, thr: true, wpn: false, gear: true, vtol: false })
  })
  it('treats retracting as not deployed and deployed as deployed', () => {
    expect(keyStates(ship({ gear: 'retracting', vtol: 'deployed' }))).toMatchObject({ gear: false, vtol: true })
  })
  it('lights ALL only when shields, thrusters and weapons are on', () => {
    const on = { all: true, shields: true, thrusters: true, weapons: true }
    expect(keyStates(ship({ power: on })).all).toBe(true)
  })
  it('is unavailable when one member is', () => {
    expect(keyStates(ship({ power: { all: true, shields: true, thrusters: true, weapons: null } })).all).toBeNull()
  })
  it('is unavailable when one member is unavailable and another is off', () => {
    expect(keyStates(ship({ power: { all: null, shields: false, thrusters: true, weapons: null } })).all).toBeNull()
  })
  it('maps decoupled to dcpl', () => {
    const assists = { decoupled: true, gSafe: null, proximity: null, esp: null }
    expect(keyStates(ship({ assists }))).toMatchObject({ dcpl: true, gsafe: null })
  })
  it('has every key null without a frame', () => {
    const k = keyStates(null)
    expect(KEY_IDS.every((id) => k[id] === null)).toBe(true)
  })
})

describe('a LIVE-shaped frame', () => {
  const f = normalise(encodeFrame(FLYING))
  const withVtol = structuredClone(FLYING) as { vehicle: { state: { flight: { state: Record<string, unknown> } } } }
  withVtol.vehicle.state.flight.state.vtol = 'VEHICLE_COMPONENT_DEPLOYMENT_STATE_RETRACTED'
  it('has no master mode and follows the log for QT ACTIVE', () => {
    expect(f.ship!.masterMode).toBeNull()
    expect(masterMode(f.ship)).toBeNull()
    const l = log({ quantum: { destination: 'Yela', calibrating: false, arrivedAt: null } })
    expect(statusCells(f, l).qtActive).toBe(true)
    expect(statusCells(f, log()).qtActive).toBe(false)
  })
  it('knows power, gear, vtol, lights and assists', () => {
    const k = keyStates(normalise(encodeFrame(withVtol)).ship)
    for (const id of ['all', 'shld', 'thr', 'wpn', 'gear', 'vtol', 'lights', 'dcpl', 'gsafe', 'prox', 'esp'] as const) {
      expect(k[id], id).not.toBeNull()
    }
  })
})

describe('masterMode', () => {
  it('maps stealth to null', () => {
    expect(masterMode(ship({ masterMode: 'stealth' }))).toBeNull()
    expect(masterMode(ship({ masterMode: 'nav' }))).toBe('nav')
    expect(masterMode(null)).toBeNull()
  })
})

describe('statusCells', () => {
  it('with no frame takes cells from the log or null', () => {
    expect(statusCells(null, log())).toEqual({
      landed: null, gearDown: null, doorsOpen: null, qtActive: false, armistice: null
    })
    expect(statusCells(null, log({ armistice: true })).armistice).toBe(true)
  })
  it('QT ACTIVE follows the log destination, then clears on arrival', () => {
    const set = log({ quantum: { destination: 'Hurston', calibrating: false, arrivedAt: null } })
    expect(statusCells(null, set).qtActive).toBe(true)
    const arrived = log({ quantum: { destination: null, calibrating: false, arrivedAt: 'x' } })
    expect(statusCells(null, arrived).qtActive).toBe(false)
  })
  it('QT ACTIVE follows telemetry quantum when present', () => {
    const q = (state: 'idle' | 'traveling'): HudFrame => ({
      ship: ship({ quantum: { state, spool: 0, calibration: 0, destination: null, etaSeconds: null } }),
      actor: null
    })
    const l = log({ quantum: { destination: 'Hurston', calibrating: false, arrivedAt: null } })
    expect(statusCells(q('idle'), l).qtActive).toBe(false)
    expect(statusCells(q('traveling'), log()).qtActive).toBe(true)
  })
  it('armistice prefers telemetry over the log', () => {
    expect(statusCells({ ship: null, actor: actor({ armistice: false }) }, log({ armistice: true })).armistice).toBe(false)
    expect(statusCells({ ship: null, actor: actor({ armistice: null }) }, log({ armistice: true })).armistice).toBe(true)
  })
  it('reads landed, gear and doors from the ship', () => {
    const c = statusCells({ ship: ship({ landed: true, gear: 'deployed', doorsOpen: true }), actor: null }, log())
    expect(c).toMatchObject({ landed: true, gearDown: true, doorsOpen: true })
  })
})

describe('quantumDestination', () => {
  it('prefers telemetry, then the log', () => {
    const l = log({ quantum: { destination: 'Log', calibrating: false, arrivedAt: null } })
    const s = ship({ quantum: { state: 'idle', spool: 0, calibration: 0, destination: 'Tlm', etaSeconds: null } })
    expect(quantumDestination(s, l)).toBe('Tlm')
    expect(quantumDestination(ship(), l)).toBe('Log')
    expect(quantumDestination(null, log())).toBeNull()
  })
})

describe('context', () => {
  it('wants ship when seated with a ship, foot when walking, nothing without an actor', () => {
    expect(wantedContext(seated)).toBe('ship')
    expect(wantedContext({ ship: null, actor: actor() })).toBeNull()
    expect(wantedContext(onFoot)).toBe('foot')
    expect(wantedContext({ ship: null, actor: actor({ locomotion: 'eva' }) })).toBe('foot')
    expect(wantedContext({ ship: ship(), actor: null })).toBeNull()
    expect(wantedContext(null)).toBeNull()
  })
  it('holds 2 s before switching', () => {
    let s = initialContext()
    s = stepContext(s, seated, 0)
    expect(s.shown).toBe('ship')
    s = stepContext(s, onFoot, 100)
    s = stepContext(s, seated, 1500)
    expect(stepContext(s, seated, 3000).shown).toBe('ship')
    s = stepContext(s, onFoot, 4000)
    expect(stepContext(s, onFoot, 5999).shown).toBe('ship')
    s = stepContext(s, onFoot, 5999)
    expect(stepContext(s, onFoot, 6000).shown).toBe('foot')
  })
  it('restarts the hold after a gap with no opinion', () => {
    let s = stepContext(initialContext(), onFoot, 0)
    s = stepContext(s, { ship: null, actor: null }, 30000)
    s = stepContext(s, onFoot, 60000)
    expect(s.shown).toBe('ship')
    expect(stepContext(s, onFoot, 61999).shown).toBe('ship')
    expect(stepContext(s, onFoot, 62000).shown).toBe('foot')
  })
  it('keeps the shown context on a frame with no actor', () => {
    let s = stepContext(stepContext(initialContext(), onFoot, 0), onFoot, 2000)
    expect(s.shown).toBe('foot')
    s = stepContext(s, { ship: null, actor: null }, 9000)
    expect(s.shown).toBe('foot')
  })
})

describe('discreteSignature', () => {
  it('ignores speed, heading and altitude', () => {
    const a: HudFrame = { ship: ship({ speed: 1, heading: 2, altitude: 3 }), actor: actor() }
    const b: HudFrame = { ship: ship({ speed: 900, heading: 200, altitude: 4000 }), actor: actor() }
    expect(discreteSignature(a)).toBe(discreteSignature(b))
  })
  it('notices a warning change', () => {
    const w = (pwr: WarnState): HudFrame => ({
      ship: ship({
        warnings: {
          pwr, wpn: 'nominal', thr: 'nominal', shld: 'nominal', cool: 'nominal',
          qdrv: 'nominal', radr: 'nominal', prox: 'nominal', hit: 'nominal', misl: 'nominal'
        }
      }),
      actor: null
    })
    expect(discreteSignature(w('nominal'))).not.toBe(discreteSignature(w('minor')))
  })
  it('notices armistice, master mode and quantum state', () => {
    const base = discreteSignature(seated)
    expect(discreteSignature({ ship: ship(), actor: actor({ armistice: true }) })).not.toBe(base)
    expect(discreteSignature({ ship: ship({ masterMode: 'nav' }), actor: actor() })).not.toBe(base)
    const q = (state: 'idle' | 'traveling', destination: string | null): HudFrame => ({
      ship: ship({ quantum: { state, spool: 0, calibration: 0, destination, etaSeconds: null } }),
      actor: actor()
    })
    expect(discreteSignature(q('idle', null))).not.toBe(discreteSignature(q('traveling', null)))
    expect(discreteSignature(q('idle', null))).not.toBe(discreteSignature(q('idle', 'Yela')))
  })
  it('notices a gear or locomotion change and a missing ship', () => {
    expect(discreteSignature(seated)).not.toBe(discreteSignature(onFoot))
    expect(discreteSignature(seated)).not.toBe(discreteSignature({ ship: ship({ gear: 'deployed' }), actor: actor() }))
    expect(discreteSignature(null)).not.toBe(discreteSignature(seated))
  })
})

describe('engageReady', () => {
  const q = (state: 'off' | 'idle' | 'aligning' | 'traveling' | 'cooldown', spool: number, calibration: number) => ship({ quantum: { state, spool, calibration, destination: null, etaSeconds: null } })
  it('is true only aligned with both ratios full (the green key); never without a ship or a quantum reading', () => {
    expect(engageReady(q('aligning', 1, 1))).toBe(true)
    expect(engageReady(q('aligning', 1, 0.99))).toBe(false)
    expect(engageReady(q('aligning', 0.5, 1))).toBe(false)
    expect(engageReady(q('idle', 1, 1))).toBe(false)
    expect(engageReady(q('traveling', 1, 1))).toBe(false)
    expect(engageReady(q('cooldown', 1, 1))).toBe(false)
    expect(engageReady(ship({ quantum: null }))).toBe(false)
    expect(engageReady(null)).toBe(false)
  })
})

describe('warningRaised', () => {
  const quiet = Object.fromEntries(['pwr', 'wpn', 'thr', 'shld', 'cool', 'qdrv', 'radr', 'prox', 'hit', 'misl'].map((k) => [k, 'nominal'])) as Record<string, WarnState>
  const w = (over: Record<string, WarnState>) => ({ ...quiet, ...over }) as NonNullable<ShipFrame['warnings']>
  it('is true when a warning goes from nominal or off to minor or major, flashing or not', () => {
    for (const to of ['minor', 'minorFlashing', 'major', 'majorFlashing'] as const) {
      expect(warningRaised(w({}), w({ hit: to }))).toBe(true)
      expect(warningRaised(w({ hit: 'off' }), w({ hit: to }))).toBe(true)
    }
  })
  it('is false for no change, a warning that stays lit or worsens, one that clears, or a missing side', () => {
    expect(warningRaised(w({}), w({}))).toBe(false)
    expect(warningRaised(w({ hit: 'minor' }), w({ hit: 'major' }))).toBe(false)
    expect(warningRaised(w({ hit: 'major' }), w({ hit: 'majorFlashing' }))).toBe(false)
    expect(warningRaised(w({ hit: 'major' }), w({}))).toBe(false)
    expect(warningRaised(null, w({ hit: 'major' }))).toBe(false)
    expect(warningRaised(w({}), null)).toBe(false)
  })

  it('treats an unavailable lamp as unknown: no chime into or out of it (I4)', () => {
    const na = (id: string) => ({ ...w({}), [id]: null }) as NonNullable<ShipFrame['warnings']>
    expect(warningRaised(na('hit'), w({ hit: 'major' }))).toBe(false)
    expect(warningRaised(w({}), na('hit'))).toBe(false)
    expect(warningRaised(na('hit'), w({ pwr: 'major' }))).toBe(true)
  })
})
