import { describe, expect, it } from 'vitest'
import { ALL_ACTIONS, CONTROLS, actionFor, expectedState } from '@core/flight/actions'
import { CONTROL_IDS, KEY_IDS } from '@shared/telemetry'

/** Spec §5.6 key table: id → [on action, off action]. */
const EXPLICIT: Record<string, [string, string]> = {
  all: ['v_power_set_on', 'v_power_set_off'],
  shld: ['v_power_set_shields_on', 'v_power_set_shields_off'],
  thr: ['v_power_set_thrusters_on', 'v_power_set_thrusters_off'],
  wpn: ['v_power_set_weapons_on', 'v_power_set_weapons_off'],
  gear: ['v_deploy_landing_system', 'v_retract_landing_system'],
  vtol: ['v_vtol_on', 'v_vtol_off'],
  doors: ['v_open_all_doors', 'v_close_all_doors'],
  locks: ['v_lock_all_doors', 'v_unlock_all_doors'],
  lights: ['v_lights_on', 'v_lights_off'],
  dcpl: ['v_ifcs_vector_decoupling_on', 'v_ifcs_vector_decoupling_off'],
  gsafe: ['v_ifcs_gsafe_on', 'v_ifcs_gsafe_off'],
  prox: ['v_ifcs_proximity_assist_on', 'v_ifcs_proximity_assist_off']
}

describe('the control table', () => {
  it('has exactly the control ids, the keys first', () => {
    expect(Object.keys(CONTROLS)).toEqual([...CONTROL_IDS])
    expect(CONTROL_IDS.slice(0, KEY_IDS.length)).toEqual([...KEY_IDS])
  })

  it('names the spec table actions', () => {
    for (const [id, [on, off]] of Object.entries(EXPLICIT)) {
      expect(CONTROLS[id as keyof typeof CONTROLS]).toEqual({ kind: 'explicit', on, off })
    }
    expect(CONTROLS.esp).toEqual({ kind: 'toggle', action: 'v_ifcs_toggle_esp' })
    expect(CONTROLS.mode).toEqual({ kind: 'mode' })
    expect(CONTROLS.fltready).toEqual({ kind: 'request', action: 'v_flightready' })
    expect(CONTROLS.atc).toEqual({ kind: 'request', action: 'v_atc_request' })
    expect(CONTROLS.dock).toEqual({ kind: 'request', action: 'v_toggle_docking_request' })
    expect(CONTROLS.hail).toEqual({ kind: 'request', action: 'v_target_hail' })
    expect(CONTROLS.ping).toEqual({ kind: 'request', action: 'v_invoke_ping', holdable: true })
    expect(CONTROLS.engage).toEqual({ kind: 'toggle', action: 'v_toggle_qdrive_engagement' })
    expect(CONTROLS.eject).toEqual({ kind: 'request', action: 'v_eject', guarded: true })
    expect(CONTROLS.exit).toEqual({ kind: 'request', action: 'v_emergency_exit', guarded: true })
  })

  it('guards only eject and exit; only ping is holdable', () => {
    const guarded = CONTROL_IDS.filter((id) => 'guarded' in CONTROLS[id])
    const holdable = CONTROL_IDS.filter((id) => 'holdable' in CONTROLS[id])
    expect(guarded).toEqual(['eject', 'exit'])
    expect(holdable).toEqual(['ping'])
  })

  it('lists every action and never self destruct', () => {
    const expected = [
      ...Object.values(EXPLICIT).flat(),
      'v_ifcs_toggle_esp', 'v_master_mode_set_nav', 'v_master_mode_set_scm', 'v_flightready', 'v_atc_request',
      'v_toggle_docking_request', 'v_target_hail', 'v_invoke_ping', 'v_toggle_qdrive_engagement', 'v_eject',
      'v_emergency_exit'
    ]
    expect([...ALL_ACTIONS].sort()).toEqual([...expected].sort())
    for (const a of ALL_ACTIONS) expect(a).not.toContain('self_destruct')
  })
})

describe('actionFor', () => {
  it('sends the explicit action opposite to a known state', () => {
    for (const [id, [on, off]] of Object.entries(EXPLICIT)) {
      expect(actionFor(id, true)).toBe(off)
      expect(actionFor(id, false)).toBe(on)
    }
  })

  it('lets the pressed half choose when the state is unknown, and refuses without a half', () => {
    for (const [id, [on, off]] of Object.entries(EXPLICIT)) {
      expect(actionFor(id, null, 'on')).toBe(on)
      expect(actionFor(id, null, 'off')).toBe(off)
      expect(actionFor(id, null)).toBeNull()
    }
    // GEAR DOWN, DOORS OPEN and LOCKS LOCK are the `on` half
    expect(actionFor('gear', null, 'on')).toBe('v_deploy_landing_system')
    expect(actionFor('doors', null, 'on')).toBe('v_open_all_doors')
    expect(actionFor('locks', null, 'on')).toBe('v_lock_all_doors')
  })

  it('ignores a nav/scm half on an explicit key', () => {
    expect(actionFor('lights', null, 'nav')).toBeNull()
    expect(actionFor('lights', null, 'scm')).toBeNull()
  })

  it('sends the mode of the pressed half whatever the state', () => {
    expect(actionFor('mode', 'scm', 'nav')).toBe('v_master_mode_set_nav')
    expect(actionFor('mode', 'nav', 'scm')).toBe('v_master_mode_set_scm')
    expect(actionFor('mode', null, 'nav')).toBe('v_master_mode_set_nav')
    expect(actionFor('mode', null, 'scm')).toBe('v_master_mode_set_scm')
    expect(actionFor('mode', null)).toBeNull()
    expect(actionFor('mode', null, 'on')).toBeNull()
  })

  it('sends toggles and requests once, whatever the state or half', () => {
    expect(actionFor('esp', true)).toBe('v_ifcs_toggle_esp')
    expect(actionFor('esp', null, 'off')).toBe('v_ifcs_toggle_esp')
    expect(actionFor('engage', null)).toBe('v_toggle_qdrive_engagement')
    expect(actionFor('ping', null)).toBe('v_invoke_ping')
    expect(actionFor('eject', null)).toBe('v_eject')
    expect(actionFor('exit', null)).toBe('v_emergency_exit')
    expect(actionFor('fltready', null)).toBe('v_flightready')
  })

  it('refuses unknown ids, action names as ids and prototype keys', () => {
    expect(actionFor('self_destruct', null, 'on')).toBeNull()
    expect(actionFor('v_self_destruct', null, 'on')).toBeNull()
    expect(actionFor('v_lights_on', null, 'on')).toBeNull()
    expect(actionFor('__proto__', null, 'on')).toBeNull()
    expect(actionFor('constructor', null, 'on')).toBeNull()
    expect(actionFor('toString', null, 'on')).toBeNull()
    expect(actionFor('', null, 'on')).toBeNull()
  })
})

describe('expectedState', () => {
  it('is the state the explicit action sets', () => {
    expect(expectedState('lights', 'v_lights_on')).toBe(true)
    expect(expectedState('lights', 'v_lights_off')).toBe(false)
    expect(expectedState('gear', 'v_deploy_landing_system')).toBe(true)
    expect(expectedState('locks', 'v_unlock_all_doors')).toBe(false)
  })

  it('is the mode set', () => {
    expect(expectedState('mode', 'v_master_mode_set_nav')).toBe('nav')
    expect(expectedState('mode', 'v_master_mode_set_scm')).toBe('scm')
  })

  it('is null for toggles, requests, unknown ids and foreign actions', () => {
    expect(expectedState('esp', 'v_ifcs_toggle_esp')).toBeNull()
    expect(expectedState('engage', 'v_toggle_qdrive_engagement')).toBeNull()
    expect(expectedState('ping', 'v_invoke_ping')).toBeNull()
    expect(expectedState('lights', 'v_deploy_landing_system')).toBeNull()
    expect(expectedState('__proto__', 'v_lights_on')).toBeNull()
    expect(expectedState('nope', 'v_lights_on')).toBeNull()
  })
})
