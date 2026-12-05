import type { ControlId, Half, Tri } from '@shared/telemetry'

/**
 * The closed table of controls and their game actions (spec §5.6). Main sends only what it finds here, so an action
 * the table does not name, `v_self_destruct` among them, cannot be sent by any client.
 *
 * `explicit`: a pair of set actions; `on` is the half the keycap labels ON, DOWN (gear), OPEN (doors) or LOCK (locks).
 * `mode`: the NAV / SCM rocker, each half its own action. `toggle`: the game offers only a toggle, sent once.
 * `request`: a one-shot request; `holdable` may carry a hold time, `guarded` needs the client's hold and the PC window.
 */
export type Control =
  | { kind: 'explicit'; on: string; off: string }
  | { kind: 'mode' }
  | { kind: 'toggle'; action: string }
  | { kind: 'request'; action: string; holdable?: true; guarded?: true }

const MODE_ACTIONS = { nav: 'v_master_mode_set_nav', scm: 'v_master_mode_set_scm' } as const

const explicit = (on: string, off: string): Control => ({ kind: 'explicit', on, off })

export const CONTROLS: Record<ControlId, Control> = {
  all: explicit('v_power_set_on', 'v_power_set_off'),
  shld: explicit('v_power_set_shields_on', 'v_power_set_shields_off'),
  thr: explicit('v_power_set_thrusters_on', 'v_power_set_thrusters_off'),
  wpn: explicit('v_power_set_weapons_on', 'v_power_set_weapons_off'),
  gear: explicit('v_deploy_landing_system', 'v_retract_landing_system'),
  vtol: explicit('v_vtol_on', 'v_vtol_off'),
  doors: explicit('v_open_all_doors', 'v_close_all_doors'),
  locks: explicit('v_lock_all_doors', 'v_unlock_all_doors'),
  lights: explicit('v_lights_on', 'v_lights_off'),
  dcpl: explicit('v_ifcs_vector_decoupling_on', 'v_ifcs_vector_decoupling_off'),
  gsafe: explicit('v_ifcs_gsafe_on', 'v_ifcs_gsafe_off'),
  prox: explicit('v_ifcs_proximity_assist_on', 'v_ifcs_proximity_assist_off'),
  esp: { kind: 'toggle', action: 'v_ifcs_toggle_esp' },
  mode: { kind: 'mode' },
  fltready: { kind: 'request', action: 'v_flightready' },
  atc: { kind: 'request', action: 'v_atc_request' },
  dock: { kind: 'request', action: 'v_toggle_docking_request' },
  hail: { kind: 'request', action: 'v_target_hail' },
  ping: { kind: 'request', action: 'v_invoke_ping', holdable: true },
  engage: { kind: 'toggle', action: 'v_toggle_qdrive_engagement' },
  eject: { kind: 'request', action: 'v_eject', guarded: true },
  exit: { kind: 'request', action: 'v_emergency_exit', guarded: true }
}

/** Every action name in the table. */
export const ALL_ACTIONS: ReadonlySet<string> = new Set(
  Object.values(CONTROLS).flatMap((c) => {
    switch (c.kind) {
      case 'explicit':
        return [c.on, c.off]
      case 'mode':
        return [MODE_ACTIONS.nav, MODE_ACTIONS.scm]
      default:
        return [c.action]
    }
  })
)

/** The table entry for an id a client sent, or null; prototype keys (`__proto__`, `toString`) are not controls. */
export function controlFor(id: string): Control | null {
  return Object.hasOwn(CONTROLS, id) ? CONTROLS[id as ControlId] : null
}

/**
 * The action to send for a press: explicit over toggle. With a known state the explicit action opposite to it; with
 * an unknown state the pressed half chooses, and nothing is sent without one. Mode always follows the half pressed.
 * Toggles and requests send their one action. Null means the press is refused.
 */
export function actionFor(id: string, state: Tri | 'nav' | 'scm' | null, half?: Half): string | null {
  const control = controlFor(id)
  if (!control) return null
  switch (control.kind) {
    case 'explicit':
      if (state === true) return control.off
      if (state === false) return control.on
      if (half === 'on') return control.on
      if (half === 'off') return control.off
      return null
    case 'mode':
      return half === 'nav' || half === 'scm' ? MODE_ACTIONS[half] : null
    default:
      return control.action
  }
}

/** The state telemetry should report once the action took, used to leave pending; null when nothing is awaited. */
export function expectedState(id: string, action: string): Tri | 'nav' | 'scm' | null {
  const control = controlFor(id)
  if (!control) return null
  switch (control.kind) {
    case 'explicit':
      if (action === control.on) return true
      if (action === control.off) return false
      return null
    case 'mode':
      if (action === MODE_ACTIONS.nav) return 'nav'
      if (action === MODE_ACTIONS.scm) return 'scm'
      return null
    default:
      return null
  }
}
