// The action gate: the only path from a client's press to TriggerGameAction (spec §5.6). Each anti-goal is pinned
// here: nothing the owner did not press, nothing twice, and v_self_destruct unreachable.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createActionGate, type ActionGate } from '../../src/main/telemetry/actionGate'
import { ACTIONS_OFF, ACTION_GUARDED_LOCAL_ONLY, ACTION_PENDING, ACTION_QUEUE_FULL, ACTION_UNAVAILABLE, ACTION_UNKNOWN, type FlightSound } from '@shared/protocol'
import type { HudFrame, ShipFrame } from '@shared/telemetry'
import { ALL_ACTIONS } from '@core/flight/actions'
import { normalise } from '@core/telemetry/normalise'
import { encodeFrame, FLYING_50, withUnknownField } from '../builders/telemetry'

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
const frame = (over: Partial<ShipFrame> = {}): HudFrame => ({ ship: ship(over), actor: null })
const quantum = (state: 'idle' | 'aligning' | 'traveling', spool: number, calibration: number): Partial<ShipFrame> => ({ quantum: { state, spool, calibration, destination: null, etaSeconds: null } })
/** a 5.0 vehicle state whose drive is ready to engage */
const READY_50: Record<string, unknown> = (() => {
  const f = structuredClone(FLYING_50) as { vehicle: { state: { quantum_travel: Record<string, unknown> } } }
  Object.assign(f.vehicle.state.quantum_travel, { state: 'QUANTUM_TRAVEL_STATE_ALIGNING', spool_ratio: 1, calibration_ratio: 1 })
  return f as unknown as Record<string, unknown>
})()

let calls: { action: string; holdMs: number | null }[]
let replies: ((status: string) => void)[]
let sounds: FlightSound[]
let changes: number
let listed: string[] | null
let gate: ActionGate
/** the trigger answers at once with `answer`, or waits (`null`) until the test answers through `replies` */
let answer: string | null

beforeEach(() => {
  vi.useFakeTimers()
  calls = []
  replies = []
  sounds = []
  changes = 0
  listed = [...ALL_ACTIONS]
  answer = 'OK'
  gate = createActionGate({
    trigger: (action, holdMs) => {
      calls.push({ action, holdMs })
      return answer === null ? new Promise((res) => replies.push(res)) : Promise.resolve(answer)
    },
    listActions: () => Promise.resolve(listed),
    now: () => Date.now(),
    setTimer: (fn, ms) => setTimeout(fn, ms),
    clearTimer: (t) => clearTimeout(t),
    onChange: () => (changes += 1),
    onSound: (s) => sounds.push(s)
  })
})
afterEach(() => {
  vi.useRealTimers()
})

const PC = { local: true }
const LAN = { local: false }
const settle = async (): Promise<void> => {
  await vi.advanceTimersByTimeAsync(0)
}

describe('the action gate refuses', () => {
  it('everything while the setting is off', async () => {
    await gate.connected()
    expect(gate.press({ id: 'gear', half: 'on', ...PC }, false, frame())).toBe(ACTIONS_OFF)
    await vi.advanceTimersByTimeAsync(5000)
    expect(calls).toEqual([])
    expect(gate.view(false)).toEqual({ allowed: false, available: [], pending: [] })
  })

  it('everything, forever, when the game has no action list (LIVE 4.10)', async () => {
    listed = null
    await gate.connected()
    for (const id of ['gear', 'ping', 'mode', 'eject']) expect(gate.press({ id, half: 'nav', ...PC }, true, frame())).toBe(ACTION_UNAVAILABLE)
    await vi.advanceTimersByTimeAsync(10_000)
    expect(calls).toEqual([])
    expect(gate.view(true).available).toEqual([])
  })

  it('everything before the list arrived', async () => {
    expect(gate.press({ id: 'gear', half: 'on', ...PC }, true, frame())).toBe(ACTION_UNAVAILABLE)
    await vi.advanceTimersByTimeAsync(5000)
    expect(calls).toEqual([])
  })

  it('a control whose actions the game did not all list', async () => {
    listed = ['v_deploy_landing_system', 'v_master_mode_set_nav', 'v_invoke_ping']
    await gate.connected()
    expect(gate.press({ id: 'gear', half: 'on', ...PC }, true, frame())).toBe(ACTION_UNAVAILABLE)
    expect(gate.press({ id: 'mode', half: 'nav', ...PC }, true, frame())).toBe(ACTION_UNAVAILABLE)
    expect(gate.view(true).available).toEqual(['ping'])
    expect(gate.press({ id: 'ping', ...PC }, true, frame())).toBeNull()
    await settle()
    expect(calls).toEqual([{ action: 'v_invoke_ping', holdMs: null }])
  })

  it('an unknown id, an action name as id, self_destruct and prototype keys, and logs them', async () => {
    await gate.connected()
    for (const id of ['nope', 'v_deploy_landing_system', 'self_destruct', 'v_self_destruct', '__proto__', 'toString', 'constructor']) {
      expect(gate.press({ id, ...PC }, true, frame())).toBe(ACTION_UNKNOWN)
    }
    await vi.advanceTimersByTimeAsync(5000)
    expect(calls).toEqual([])
    expect(gate.log().map((e) => [e.id, e.action, e.result])).toEqual([
      ['nope', '', ACTION_UNKNOWN],
      ['v_deploy_landing_system', '', ACTION_UNKNOWN],
      ['self_destruct', '', ACTION_UNKNOWN],
      ['v_self_destruct', '', ACTION_UNKNOWN],
      ['__proto__', '', ACTION_UNKNOWN],
      ['toString', '', ACTION_UNKNOWN],
      ['constructor', '', ACTION_UNKNOWN]
    ])
  })

  it('a half that does not belong to the control', async () => {
    await gate.connected()
    expect(gate.press({ id: 'gear', half: 'nav', ...PC }, true, frame({ gear: null }))).toBe(ACTION_UNKNOWN)
    expect(gate.press({ id: 'mode', half: 'on', ...PC }, true, frame())).toBe(ACTION_UNKNOWN)
    await settle()
    expect(calls).toEqual([])
  })

  it('a state-bearing press without its half (R22): explicit keys, the mode rocker, ESP with a reading', async () => {
    await gate.connected()
    expect(gate.press({ id: 'gear', ...PC }, true, frame({ gear: 'retracted' }))).toBe(ACTION_UNAVAILABLE)
    expect(gate.press({ id: 'gear', ...PC }, true, frame({ gear: null }))).toBe(ACTION_UNAVAILABLE)
    expect(gate.press({ id: 'mode', ...PC }, true, frame())).toBe(ACTION_UNAVAILABLE)
    expect(gate.press({ id: 'esp', ...PC }, true, frame())).toBe(ACTION_UNAVAILABLE)
    await settle()
    expect(calls).toEqual([])
    expect(gate.log().map((e) => [e.id, e.result])).toEqual([
      ['gear', ACTION_UNAVAILABLE],
      ['gear', ACTION_UNAVAILABLE],
      ['mode', ACTION_UNAVAILABLE],
      ['esp', ACTION_UNAVAILABLE]
    ])
  })

  it('ESP without a reading is the single request form: no half needed, a half ignored', async () => {
    await gate.connected()
    const noEsp = { assists: { decoupled: false, gSafe: true, proximity: false, esp: null } }
    expect(gate.press({ id: 'esp', ...PC }, true, frame(noEsp))).toBeNull()
    await vi.advanceTimersByTimeAsync(3000)
    expect(gate.press({ id: 'esp', half: 'on', ...PC }, true, frame(noEsp))).toBeNull()
    await settle()
    expect(calls.map((c) => c.action)).toEqual(['v_ifcs_toggle_esp', 'v_ifcs_toggle_esp'])
  })

  it('a mode half equal to the active mode, logged with the pressed half', async () => {
    await gate.connected()
    expect(gate.press({ id: 'mode', half: 'scm', ...PC }, true, frame({ masterMode: 'scm' }))).toBe(ACTION_UNAVAILABLE)
    await settle()
    expect(calls).toEqual([])
    expect(gate.log().at(-1)).toMatchObject({ id: 'mode', action: 'v_master_mode_set_scm', result: ACTION_UNAVAILABLE })
  })

  it('a half the reported state already shows: the owner pressed DOWN, the gear is down', async () => {
    await gate.connected()
    expect(gate.press({ id: 'gear', half: 'on', ...PC }, true, frame({ gear: 'deployed' }))).toBe(ACTION_UNAVAILABLE)
    await settle()
    expect(calls).toEqual([])
    // the log names what was pressed (deploy), not its opposite
    expect(gate.log().at(-1)).toMatchObject({ id: 'gear', action: 'v_deploy_landing_system', result: ACTION_UNAVAILABLE })
  })

  it('a stale second press after the first was confirmed (R22): GEAR', async () => {
    await gate.connected()
    expect(gate.press({ id: 'gear', half: 'on', ...PC }, true, frame({ gear: 'retracted' }))).toBeNull()
    await settle()
    gate.frame(frame({ gear: 'deploying' })) // confirmed: pending clears
    expect(gate.view(true).pending).toEqual([])
    // the tablet still showed the UP lamp, so it means DOWN too
    expect(gate.press({ id: 'gear', half: 'on', ...LAN }, true, frame({ gear: 'deploying' }))).toBe(ACTION_UNAVAILABLE)
    await vi.advanceTimersByTimeAsync(1000)
    expect(calls).toHaveLength(1)
  })

  it('a stale second press after the first was confirmed (R22): ESP', async () => {
    await gate.connected()
    const esp = (on: boolean) => ({ assists: { decoupled: false, gSafe: true, proximity: false, esp: on } })
    expect(gate.press({ id: 'esp', half: 'on', ...PC }, true, frame(esp(false)))).toBeNull()
    await settle()
    gate.frame(frame(esp(true)))
    expect(gate.view(true).pending).toEqual([])
    expect(gate.press({ id: 'esp', half: 'on', ...LAN }, true, frame(esp(true)))).toBe(ACTION_UNAVAILABLE)
    await vi.advanceTimersByTimeAsync(1000)
    expect(calls).toHaveLength(1)
    expect(gate.log().at(-1)).toMatchObject({ id: 'esp', action: 'v_ifcs_toggle_esp', result: ACTION_UNAVAILABLE })
  })

  it('eject and exit from a LAN device', async () => {
    await gate.connected()
    expect(gate.press({ id: 'eject', ...LAN }, true, frame())).toBe(ACTION_GUARDED_LOCAL_ONLY)
    expect(gate.press({ id: 'exit', ...LAN }, true, frame())).toBe(ACTION_GUARDED_LOCAL_ONLY)
    await settle()
    expect(calls).toEqual([])
    expect(gate.press({ id: 'eject', ...PC }, true, frame())).toBeNull()
    await settle()
    expect(calls).toEqual([{ action: 'v_eject', holdMs: null }])
  })

  it('ENGAGE unless the drive is ready (aligned, spool and calibration full)', async () => {
    await gate.connected()
    expect(gate.press({ id: 'engage', ...PC }, true, frame(quantum('aligning', 1, 0.5)))).toBe(ACTION_UNAVAILABLE)
    expect(gate.press({ id: 'engage', ...PC }, true, frame(quantum('idle', 1, 1)))).toBe(ACTION_UNAVAILABLE)
    expect(gate.press({ id: 'engage', ...PC }, true, frame(quantum('traveling', 1, 1)))).toBe(ACTION_UNAVAILABLE)
    await settle()
    expect(calls).toEqual([])
    expect(gate.press({ id: 'engage', ...PC }, true, frame(quantum('aligning', 1, 1)))).toBeNull()
    await settle()
    expect(calls.map((c) => c.action)).toEqual(['v_toggle_qdrive_engagement'])
  })

  it('ENGAGE without a frame, a ship or a quantum reading (I2): nothing is sent, from the PC or a LAN client', async () => {
    await gate.connected()
    for (const from of [PC, LAN]) {
      expect(gate.press({ id: 'engage', ...from }, true, null)).toBe(ACTION_UNAVAILABLE)
      expect(gate.press({ id: 'engage', ...from }, true, { ship: null, actor: null })).toBe(ACTION_UNAVAILABLE)
      expect(gate.press({ id: 'engage', ...from }, true, frame({ quantum: null }))).toBe(ACTION_UNAVAILABLE)
    }
    await vi.advanceTimersByTimeAsync(5000)
    expect(calls).toEqual([])
    expect(gate.view(true).pending).toEqual([])
  })

  it('ENGAGE when the quantum message changed (schema mismatch): its reading is unavailable, nothing is sent (I2)', async () => {
    await gate.connected()
    const changed = normalise(withUnknownField(encodeFrame(READY_50), ['vehicle', 'state', 'quantum_travel'], 99))
    expect(changed.changed).toEqual(['VehicleQuantumTravel'])
    expect(gate.press({ id: 'engage', ...LAN }, true, { ship: changed.ship, actor: null })).toBe(ACTION_UNAVAILABLE)
    await vi.advanceTimersByTimeAsync(5000)
    expect(calls).toEqual([])
    // the same frame without the unknown field is ready: the refusal came from the mismatch
    const intact = normalise(encodeFrame(READY_50))
    expect(gate.press({ id: 'engage', ...LAN }, true, { ship: intact.ship, actor: null })).toBeNull()
  })
})

describe('a queued ENGAGE is checked again just before it leaves (I1)', () => {
  const ready = (destination: string | null = 'Everus Harbor') => frame({ quantum: { state: 'aligning', spool: 1, calibration: 1, destination, etaSeconds: null } })

  it('travel started before its turn: never sent, logged SKIPPED, pending cleared', async () => {
    await gate.connected()
    expect(gate.press({ id: 'atc', ...PC }, true, ready())).toBeNull() // sent at once
    expect(gate.press({ id: 'engage', ...PC }, true, ready())).toBeNull() // waits for the 250 ms spacing
    gate.frame(frame({ quantum: { state: 'traveling', spool: 1, calibration: 1, destination: 'Everus Harbor', etaSeconds: 30 } }))
    await vi.advanceTimersByTimeAsync(5000)
    expect(calls.map((c) => c.action)).toEqual(['v_atc_request'])
    expect(gate.log().find((e) => e.id === 'engage')).toMatchObject({ action: 'v_toggle_qdrive_engagement', result: 'SKIPPED' })
    expect(gate.view(true).pending).not.toContain('engage')
  })

  it('no longer aligning, spool or calibration below full, or the quantum reading gone: never sent', async () => {
    await gate.connected()
    const notReady = [
      frame({ quantum: { state: 'idle', spool: 1, calibration: 1, destination: 'Everus Harbor', etaSeconds: null } }),
      frame({ quantum: { state: 'aligning', spool: 0.6, calibration: 1, destination: 'Everus Harbor', etaSeconds: null } }),
      frame({ quantum: { state: 'aligning', spool: 1, calibration: 0.4, destination: 'Everus Harbor', etaSeconds: null } }),
      frame({ quantum: null }),
      null
    ]
    for (const next of notReady) {
      gate.press({ id: 'atc', ...PC }, true, ready())
      expect(gate.press({ id: 'engage', ...PC }, true, ready())).toBeNull()
      gate.frame(next)
      await vi.advanceTimersByTimeAsync(3000)
    }
    expect(calls.map((c) => c.action)).toEqual(Array(notReady.length).fill('v_atc_request'))
    expect(gate.log().filter((e) => e.id === 'engage').map((e) => e.result)).toEqual(Array(notReady.length).fill('SKIPPED'))
  })

  it('the destination changed since the press: never sent', async () => {
    await gate.connected()
    gate.press({ id: 'atc', ...PC }, true, ready())
    expect(gate.press({ id: 'engage', ...PC }, true, ready('Everus Harbor'))).toBeNull()
    gate.frame(ready('Port Tressler'))
    await vi.advanceTimersByTimeAsync(3000)
    expect(calls.map((c) => c.action)).toEqual(['v_atc_request'])
    expect(gate.log().find((e) => e.id === 'engage')).toMatchObject({ result: 'SKIPPED' })
  })

  it('still ready at its turn: sent once', async () => {
    await gate.connected()
    gate.press({ id: 'atc', ...PC }, true, ready())
    gate.press({ id: 'engage', ...PC }, true, ready())
    gate.frame(ready())
    await vi.advanceTimersByTimeAsync(3000)
    expect(calls.map((c) => c.action)).toEqual(['v_atc_request', 'v_toggle_qdrive_engagement'])
  })
})

describe('the action gate sends', () => {
  it("the pressed half's own action, once, with a press sound", async () => {
    await gate.connected()
    expect(gate.press({ id: 'gear', half: 'on', ...LAN }, true, frame({ gear: 'retracted' }))).toBeNull()
    await settle()
    expect(calls).toEqual([{ action: 'v_deploy_landing_system', holdMs: null }])
    expect(sounds).toEqual(['press'])
    expect(gate.view(true).pending).toEqual(['gear'])
    expect(gate.log()).toEqual([{ at: expect.any(String), id: 'gear', action: 'v_deploy_landing_system', result: 'OK', from: 'lan' }])
  })

  it('the pressed half when the state is unknown, and the mode half pressed', async () => {
    await gate.connected()
    expect(gate.press({ id: 'doors', half: 'off', ...PC }, true, frame({ doorsOpen: null }))).toBeNull()
    expect(gate.press({ id: 'mode', half: 'nav', ...PC }, true, frame({ masterMode: null }))).toBeNull()
    await vi.advanceTimersByTimeAsync(250)
    expect(calls.map((c) => c.action)).toEqual(['v_close_all_doors', 'v_master_mode_set_nav'])
  })

  it('a second press while pending is refused: one trigger only (a double tap, or the tablet and the PC together)', async () => {
    await gate.connected()
    expect(gate.press({ id: 'gear', half: 'on', ...PC }, true, frame())).toBeNull()
    expect(gate.press({ id: 'gear', half: 'on', ...LAN }, true, frame())).toBe(ACTION_PENDING)
    await vi.advanceTimersByTimeAsync(1000)
    expect(gate.press({ id: 'gear', half: 'on', ...PC }, true, frame())).toBe(ACTION_PENDING)
    await vi.advanceTimersByTimeAsync(1000)
    expect(calls).toHaveLength(1)
    expect(sounds).toEqual(['press'])
  })

  it('leaves pending when telemetry reports the new state, with the confirm sound', async () => {
    await gate.connected()
    gate.press({ id: 'gear', half: 'on', ...PC }, true, frame({ gear: 'retracted' }))
    await settle()
    gate.frame(frame({ gear: 'retracted' }))
    expect(gate.view(true).pending).toEqual(['gear'])
    const before = changes
    gate.frame(frame({ gear: 'deployed' }))
    expect(gate.view(true).pending).toEqual([])
    expect(sounds).toEqual(['press', 'confirm'])
    expect(changes).toBe(before + 1)
  })

  it('a toggle (ESP) leaves pending when its state flips; one press, one sound for its result: the confirm only', async () => {
    await gate.connected()
    gate.press({ id: 'esp', half: 'on', ...PC }, true, frame({ assists: { decoupled: false, gSafe: true, proximity: false, esp: false } }))
    await settle()
    expect(calls).toEqual([{ action: 'v_ifcs_toggle_esp', holdMs: null }])
    expect(sounds).toEqual(['press'])
    gate.frame(frame({ assists: { decoupled: false, gSafe: true, proximity: false, esp: true } }))
    expect(gate.view(true).pending).toEqual([])
    expect(sounds).toEqual(['press', 'confirm'])
  })

  it('a toggle without a reading (ESP unknown, ENGAGE) plays the request sound on its OK', async () => {
    await gate.connected()
    gate.press({ id: 'esp', ...PC }, true, frame({ assists: { decoupled: false, gSafe: true, proximity: false, esp: null } }))
    await settle()
    expect(calls).toEqual([{ action: 'v_ifcs_toggle_esp', holdMs: null }])
    expect(sounds).toEqual(['press', 'request'])
  })

  it('without a confirmation, pending clears at 3 s and nothing is retried', async () => {
    await gate.connected()
    gate.press({ id: 'doors', half: 'on', ...PC }, true, frame({ doorsOpen: false }))
    await vi.advanceTimersByTimeAsync(2999)
    expect(gate.view(true).pending).toEqual(['doors'])
    await vi.advanceTimersByTimeAsync(1)
    expect(gate.view(true).pending).toEqual([])
    await vi.advanceTimersByTimeAsync(30_000)
    expect(calls).toHaveLength(1)
    expect(sounds).toEqual(['press'])
  })

  it('a late OK after cancel or a disconnect plays no request sound', async () => {
    answer = null
    await gate.connected()
    gate.press({ id: 'atc', ...PC }, true, frame())
    await settle()
    gate.cancel()
    replies[0]!('OK')
    await settle()
    expect(sounds).toEqual(['press'])
    await vi.advanceTimersByTimeAsync(3000)
    gate.press({ id: 'hail', ...PC }, true, frame())
    await settle()
    gate.disconnected()
    replies[1]!('OK')
    await settle()
    expect(sounds).toEqual(['press', 'press'])
    expect(gate.log().map((e) => e.result)).toEqual(['OK', 'OK'])
  })

  it('a request is pending for 3 s too, and its OK plays the request sound', async () => {
    await gate.connected()
    gate.press({ id: 'atc', ...PC }, true, frame())
    await settle()
    expect(sounds).toEqual(['press', 'request'])
    expect(gate.press({ id: 'atc', ...PC }, true, frame())).toBe(ACTION_PENDING)
    await vi.advanceTimersByTimeAsync(3000)
    expect(gate.press({ id: 'atc', ...PC }, true, frame())).toBeNull()
    await settle()
    expect(calls.map((c) => c.action)).toEqual(['v_atc_request', 'v_atc_request'])
  })

  it('spaces actions 250 ms apart: two keys 100 ms apart, the second goes at 250 ms', async () => {
    await gate.connected()
    gate.press({ id: 'gear', half: 'on', ...PC }, true, frame())
    await vi.advanceTimersByTimeAsync(100)
    gate.press({ id: 'lights', half: 'on', ...PC }, true, frame())
    await vi.advanceTimersByTimeAsync(149)
    expect(calls.map((c) => c.action)).toEqual(['v_deploy_landing_system'])
    expect(gate.view(true).pending).toEqual(['gear', 'lights'])
    await vi.advanceTimersByTimeAsync(1)
    expect(calls.map((c) => c.action)).toEqual(['v_deploy_landing_system', 'v_lights_on'])
  })

  it('at most four wait: the fifth queued is refused', async () => {
    await gate.connected()
    expect(gate.press({ id: 'gear', half: 'on', ...PC }, true, frame())).toBeNull() // sent at once
    for (const id of ['vtol', 'doors', 'locks', 'lights']) expect(gate.press({ id, half: 'on', ...PC }, true, frame())).toBeNull()
    expect(gate.press({ id: 'dcpl', half: 'on', ...PC }, true, frame())).toBe(ACTION_QUEUE_FULL)
    expect(gate.view(true).pending).not.toContain('dcpl')
    await vi.advanceTimersByTimeAsync(1000)
    expect(calls.map((c) => c.action)).toEqual(['v_deploy_landing_system', 'v_vtol_on', 'v_open_all_doors', 'v_lock_all_doors', 'v_lights_on'])
  })

  it('a disconnect drops what is queued (never sent later), clears pending and the list', async () => {
    await gate.connected()
    gate.press({ id: 'gear', half: 'on', ...PC }, true, frame())
    gate.press({ id: 'lights', half: 'on', ...PC }, true, frame())
    gate.disconnected()
    expect(gate.view(true)).toEqual({ allowed: true, available: [], pending: [] })
    await vi.advanceTimersByTimeAsync(10_000)
    expect(calls.map((c) => c.action)).toEqual(['v_deploy_landing_system'])
    expect(gate.log().find((e) => e.id === 'lights')).toMatchObject({ action: 'v_lights_on', result: 'DROPPED' })
    expect(gate.press({ id: 'gear', half: 'on', ...PC }, true, frame())).toBe(ACTION_UNAVAILABLE)
  })

  it('cancel (the setting turned off) drops the queue and pending but keeps the list', async () => {
    await gate.connected()
    gate.press({ id: 'gear', half: 'on', ...PC }, true, frame())
    gate.press({ id: 'lights', half: 'on', ...PC }, true, frame())
    gate.cancel()
    expect(gate.view(true).pending).toEqual([])
    await vi.advanceTimersByTimeAsync(10_000)
    expect(calls).toHaveLength(1)
    expect(gate.view(true).available.length).toBeGreaterThan(0)
  })

  it('a list arriving after the stream dropped is ignored', async () => {
    let resolve: (names: string[] | null) => void = () => {}
    const slow = createActionGate({
      trigger: () => Promise.resolve('OK'),
      listActions: () => new Promise((res) => (resolve = res)),
      now: () => Date.now(),
      setTimer: (fn, ms) => setTimeout(fn, ms),
      clearTimer: (t) => clearTimeout(t),
      onChange: () => {},
      onSound: () => {}
    })
    const connecting = slow.connected()
    slow.disconnected()
    resolve([...ALL_ACTIONS])
    await connecting
    expect(slow.view(true).available).toEqual([])
  })

  it('a refusal status clears pending at once and is logged', async () => {
    answer = 'RATE_LIMITED'
    await gate.connected()
    gate.press({ id: 'gear', half: 'on', ...PC }, true, frame())
    await settle()
    expect(gate.view(true).pending).toEqual([])
    expect(gate.log().at(-1)).toMatchObject({ id: 'gear', action: 'v_deploy_landing_system', result: 'RATE_LIMITED', from: 'pc' })
    expect(sounds).toEqual(['press'])
  })

  it('a late reply does not touch a newer press of the same control', async () => {
    answer = null
    await gate.connected()
    gate.press({ id: 'gear', half: 'on', ...PC }, true, frame())
    await vi.advanceTimersByTimeAsync(3000) // first press times out, its reply still outstanding
    gate.press({ id: 'gear', half: 'on', ...PC }, true, frame())
    await settle()
    replies[0]!('FAILED')
    await settle()
    expect(gate.view(true).pending).toEqual(['gear'])
    expect(calls).toHaveLength(2)
  })

  it('a queued action whose state arrived meanwhile is not sent', async () => {
    await gate.connected()
    gate.press({ id: 'gear', half: 'on', ...PC }, true, frame())
    gate.press({ id: 'lights', half: 'on', ...PC }, true, frame({ lights: false }))
    gate.frame(frame({ lights: true })) // switched on in the game before BCA's turn came
    await vi.advanceTimersByTimeAsync(1000)
    expect(calls.map((c) => c.action)).toEqual(['v_deploy_landing_system'])
    expect(gate.log().find((e) => e.id === 'lights')).toMatchObject({ result: 'SKIPPED' })
  })

  it('the log keeps the last 200 entries', async () => {
    await gate.connected()
    for (let i = 0; i < 205; i++) gate.press({ id: `x${i}`, ...PC }, true, frame())
    const log = gate.log()
    expect(log).toHaveLength(200)
    expect(log[0]!.id).toBe('x5')
    expect(log.at(-1)!.id).toBe('x204')
  })

  it('cuts a long unknown id in the log', async () => {
    gate.press({ id: 'a'.repeat(500), ...PC }, true, frame())
    expect(gate.log()[0]!.id).toHaveLength(40)
  })

  it('ping: a tap sends no hold, a hold of 3500 ms sends 2000; other controls drop holdMs', async () => {
    await gate.connected()
    gate.press({ id: 'ping', ...PC }, true, frame())
    await vi.advanceTimersByTimeAsync(3000)
    gate.press({ id: 'ping', holdMs: 3500, ...PC }, true, frame())
    await vi.advanceTimersByTimeAsync(3000)
    gate.press({ id: 'ping', holdMs: 800, ...PC }, true, frame())
    await vi.advanceTimersByTimeAsync(3000)
    gate.press({ id: 'lights', half: 'on', holdMs: 1500, ...PC }, true, frame())
    await settle()
    expect(calls).toEqual([
      { action: 'v_invoke_ping', holdMs: null },
      { action: 'v_invoke_ping', holdMs: 2000 },
      { action: 'v_invoke_ping', holdMs: 800 },
      { action: 'v_lights_on', holdMs: null }
    ])
  })

  it('calls listActions once per connection', async () => {
    const list = vi.fn(() => Promise.resolve([...ALL_ACTIONS]))
    const g = createActionGate({
      trigger: () => Promise.resolve('OK'),
      listActions: list,
      now: () => Date.now(),
      setTimer: (fn, ms) => setTimeout(fn, ms),
      clearTimer: (t) => clearTimeout(t),
      onChange: () => {},
      onSound: () => {}
    })
    await g.connected()
    g.press({ id: 'gear', half: 'on', ...PC }, true, frame())
    await vi.advanceTimersByTimeAsync(5000)
    expect(list).toHaveBeenCalledTimes(1)
  })

  it('never sends v_self_destruct, whatever is pressed', async () => {
    await gate.connected()
    const ids = ['gear', 'mode', 'eject', 'exit', 'ping', 'self_destruct', 'v_self_destruct', 'engage', 'all']
    for (const id of ids) for (const half of [undefined, 'on', 'off', 'nav', 'scm', 'self_destruct']) {
      gate.press({ id, half, ...PC }, true, frame({ gear: null, power: { all: null, shields: null, thrusters: null, weapons: null } }))
      await vi.advanceTimersByTimeAsync(3000)
    }
    expect(calls.length).toBeGreaterThan(0)
    expect(calls.every((c) => ALL_ACTIONS.has(c.action) && c.action !== 'v_self_destruct')).toBe(true)
  })
})
