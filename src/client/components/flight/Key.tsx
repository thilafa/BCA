import { keyStates } from '@core/flight/hudModel'
import type { KeyId, Tri } from '@shared/telemetry'
import { sameRecord, useTelemetrySelector } from '../../flight/useTelemetry'
import { Icon, type IconName } from './icons'
import { classes, useControl, usePressMotion } from './useControl'

export interface KeySpec {
  id: KeyId
  icon: IconName
  legend: string
}

/** The deck's keys as the prototype draws them. */
export const KEYS: Record<KeyId, KeySpec> = {
  all: { id: 'all', icon: 'zap', legend: 'ALL' },
  shld: { id: 'shld', icon: 'shield', legend: 'SHLD' },
  thr: { id: 'thr', icon: 'flame', legend: 'THR' },
  wpn: { id: 'wpn', icon: 'cross', legend: 'WPN' },
  gear: { id: 'gear', icon: 'gear', legend: 'GEAR' },
  vtol: { id: 'vtol', icon: 'vtol', legend: 'VTOL' },
  doors: { id: 'doors', icon: 'door', legend: 'DOORS' },
  locks: { id: 'locks', icon: 'lock', legend: 'LOCKS' },
  lights: { id: 'lights', icon: 'bulb', legend: 'LIGHTS' },
  dcpl: { id: 'dcpl', icon: 'split', legend: 'DCPL' },
  gsafe: { id: 'gsafe', icon: 'gauge', legend: 'G-SAFE' },
  prox: { id: 'prox', icon: 'waves', legend: 'PROX' },
  esp: { id: 'esp', icon: 'target', legend: 'ESP' }
}

/** Every key's reported state; the record keeps its reference while no key changes, so the deck renders only then. */
export function useKeyStates(): Record<KeyId, Tri> {
  return useTelemetrySelector((f) => keyStates(f?.ship ?? null), sameRecord)
}

/**
 * One keycap drawn with the state the game reports: lit `on`, dark `off`, with the prototype's icon, legend and
 * lamp bar (the skin decides which show). Pressable when main allows it (else disabled, same look, D5): a press
 * sends the half opposite to the lamp it shows (R22) and sinks while held; pending, it is amber and pulses.
 * With `null` the key never guesses (§5.6): it keeps the off look with a dimmer legend (`data-s="na"`) and is inert,
 * since BCA cannot know which explicit action the owner means.
 */
export function Key({ id, state, icon, legend }: KeySpec & { state: Tri }): React.JSX.Element {
  const control = useControl(id)
  const enabled = control.enabled && state !== null
  const motion = usePressMotion(enabled)
  return (
    <button
      type="button"
      className={classes('key', control.pending && 'pend', motion.down && 'down')}
      data-id={id}
      data-s={control.pending ? 'amber' : state === null ? 'na' : state ? 'on' : 'off'}
      aria-pressed={state ?? undefined}
      disabled={!enabled}
      onClick={() => {
        if (state !== null) void control.press(state ? 'off' : 'on')
      }}
      {...motion.handlers}
    >
      <span className="cap">
        <Icon name={icon} />
        <span className="legend">{legend}</span>
        <i className="lampbar" />
      </span>
    </button>
  )
}

/** The keys of one deck panel in order, each with its reported state. */
export function Keys({ ids }: { ids: readonly KeyId[] }): React.JSX.Element {
  const states = useKeyStates()
  return (
    <>
      {ids.map((id) => (
        <Key key={id} {...KEYS[id]} state={states[id]} />
      ))}
    </>
  )
}
