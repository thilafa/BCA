import { keyStates } from '@core/flight/hudModel'
import type { Half, KeyId, Tri } from '@shared/telemetry'
import { sameRecord, useTelemetrySelector } from '../../flight/useTelemetry'
import { Icon, type IconName } from './icons'
import { classes, useControl, usePressMotion, type ControlPress } from './useControl'

/** One half of a split keycap: its label and the half it sends (R22). */
export interface PairHalf {
  label: string
  half: 'on' | 'off'
}

export interface KeySpec {
  id: KeyId
  icon: IconName
  legend: string
  /** The key's two explicit actions, shown when its state is unavailable (§5.6), the first on top; `null` for a toggle-only key. */
  pair: [PairHalf, PairHalf] | null
}

const ON_OFF: [PairHalf, PairHalf] = [
  { label: 'ON', half: 'on' },
  { label: 'OFF', half: 'off' }
]

/** The deck's keys as the prototype draws them, with the pair each takes in its "state unavailable" form. */
export const KEYS: Record<KeyId, KeySpec> = {
  all: { id: 'all', icon: 'zap', legend: 'ALL', pair: ON_OFF },
  shld: { id: 'shld', icon: 'shield', legend: 'SHLD', pair: ON_OFF },
  thr: { id: 'thr', icon: 'flame', legend: 'THR', pair: ON_OFF },
  wpn: { id: 'wpn', icon: 'cross', legend: 'WPN', pair: ON_OFF },
  gear: { id: 'gear', icon: 'gear', legend: 'GEAR', pair: [{ label: 'UP', half: 'off' }, { label: 'DOWN', half: 'on' }] },
  vtol: { id: 'vtol', icon: 'vtol', legend: 'VTOL', pair: ON_OFF },
  doors: { id: 'doors', icon: 'door', legend: 'DOORS', pair: [{ label: 'OPEN', half: 'on' }, { label: 'CLOSE', half: 'off' }] },
  locks: { id: 'locks', icon: 'lock', legend: 'LOCKS', pair: [{ label: 'LOCK', half: 'on' }, { label: 'UNLOCK', half: 'off' }] },
  lights: { id: 'lights', icon: 'bulb', legend: 'LIGHTS', pair: ON_OFF },
  dcpl: { id: 'dcpl', icon: 'split', legend: 'DCPL', pair: ON_OFF },
  gsafe: { id: 'gsafe', icon: 'gauge', legend: 'G-SAFE', pair: ON_OFF },
  prox: { id: 'prox', icon: 'waves', legend: 'PROX', pair: ON_OFF },
  esp: { id: 'esp', icon: 'target', legend: 'ESP', pair: null }
}

/** Every key's reported state; the record keeps its reference while no key changes, so the deck renders only then. */
export function useKeyStates(): Record<KeyId, Tri> {
  return useTelemetrySelector((f) => keyStates(f?.ship ?? null), sameRecord)
}

/**
 * One keycap drawn with the state the game reports: lit `on`, dark `off`, with the prototype's icon, legend and
 * lamp bar (the skin decides which show). Pressable when main allows it (else disabled, same look, D5): a press
 * sends the half opposite to the lamp it shows (R22) and sinks while held; pending, it is amber and pulses.
 * With `null` the key never guesses: it takes its "state unavailable" form, the pair of request buttons (§5.6).
 */
export function Key({ id, state, icon, legend, pair }: KeySpec & { state: Tri }): React.JSX.Element {
  const control = useControl(id)
  if (state === null) return <RequestSlot id={id} legend={legend} halves={pair ?? [{ label: legend }]} control={control} />
  return <KeyCap id={id} state={state} icon={icon} legend={legend} control={control} />
}

function KeyCap({ id, state, icon, legend, control }: { id: KeyId; state: boolean; icon: IconName; legend: string; control: ControlPress }): React.JSX.Element {
  const motion = usePressMotion(control.enabled)
  return (
    <button
      type="button"
      className={classes('key', control.pending && 'pend', motion.down && 'down')}
      data-id={id}
      data-s={control.pending ? 'amber' : state ? 'on' : 'off'}
      aria-pressed={state}
      disabled={!control.enabled}
      onClick={() => void control.press(state ? 'off' : 'on')}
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

/**
 * The "state unavailable" form (§5.6, R10): a split keycap in the key family, at the key's size and baseline, its
 * two explicit actions as stacked unlit halves (the first on top) like the NAV / SCM rocker's, under the key's
 * legend as a small label inside the bezel (R13: POWER would otherwise be four identical ON / OFF keys); a
 * toggle-only key is a single keycap with its legend, sent without a half. No lamp, no `data-s`. The group is named
 * after the key; pending, it pulses (`.pend`).
 */
export function RequestSlot({ id, legend, halves, control }: { id: string; legend: string; halves: { label: string; half?: Half }[]; control: ControlPress }): React.JSX.Element {
  const single = halves.length === 1
  return (
    <div className={classes('keyslot', single && 'single', control.pending && 'pend')} data-id={id} role="group" aria-label={legend}>
      {!single && (
        <span className="legend" aria-hidden="true">
          {legend}
        </span>
      )}
      {halves.map(({ label, half }) => (
        <SlotHalf key={label} label={label} onPress={() => void control.press(half)} enabled={control.enabled} />
      ))}
    </div>
  )
}

function SlotHalf({ label, enabled, onPress }: { label: string; enabled: boolean; onPress: () => void }): React.JSX.Element {
  const motion = usePressMotion(enabled)
  return (
    <button type="button" className={motion.down ? 'down' : undefined} disabled={!enabled} onClick={onPress} {...motion.handlers}>
      {label}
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
