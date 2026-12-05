import { useRef, type AnimationEvent, type ReactNode } from 'react'
import { statusCells } from '@core/flight/hudModel'
import { initialLogFlight } from '@core/log/flightLog'
import type { CellId, Tri, WarningId, WarnState } from '@shared/telemetry'
import { useBca } from '../../BcaProvider'
import { useTelemetrySelector } from '../../flight/useTelemetry'

type WarnCell = WarnState | 'na'
type StatusCell = 'on' | 'off' | 'na'

// the prototype's matrix order: the ten warnings, a gap, the five status cells
const WARNINGS: [WarningId, string][] = [
  ['pwr', 'PWR'],
  ['thr', 'THR'],
  ['shld', 'SHLD'],
  ['wpn', 'WPN'],
  ['cool', 'COOL'],
  ['qdrv', 'QDRV'],
  ['radr', 'RADR'],
  ['prox', 'PROX'],
  ['hit', 'HIT'],
  ['misl', 'MISL']
]
const STATUS: [CellId, ReactNode, 'one' | 'two'][] = [
  ['landed', 'LANDED', 'one'],
  [
    'gearDown',
    <>
      GEAR
      <br />
      DOWN
    </>,
    'two'
  ],
  [
    'doorsOpen',
    <>
      DOORS
      <br />
      OPEN
    </>,
    'two'
  ],
  [
    'qtActive',
    <>
      QT
      <br />
      ACTIVE
    </>,
    'two'
  ],
  ['armistice', 'ARMISTICE', 'one']
]

const NO_LOG = initialLogFlight()

/** The prototype's cell look for a state: amber `minor`, red `major`, dimmer `off`, green `info`; dark otherwise. */
const WARN_CLASS: Record<WarnCell, string> = { nominal: '', na: '', off: 'off', minor: 'minor', minorFlashing: 'minor', major: 'major', majorFlashing: 'major' }
const litWarning = (s: WarnCell): boolean => WARN_CLASS[s] !== '' && s !== 'off'
const statusOf = (t: Tri): StatusCell => (t === null ? 'na' : t ? 'on' : 'off')

/** Same keys with the same values (or both null): the selector keeps its reference and the matrix does not render. */
function sameRecord<T extends Record<string, unknown>>(a: T | null, b: T | null): boolean {
  if (a === b) return true
  if (a === null || b === null) return false
  const ka = Object.keys(a)
  return ka.length === Object.keys(b).length && ka.every((k) => Object.is(a[k], b[k]))
}

/**
 * Remembers each cell's last state and whether its current state lit it (dark → lit), which plays the one-shot
 * animation; the flag drops when the state changes again or the animation ends. The state a cell has when first
 * seen never animates: opening the tab does not replay alarms already lit (the prototype's `booted`).
 */
function useLit<S extends string>(): (id: string, state: S, lit: (s: S) => boolean) => boolean {
  const prev = useRef<Record<string, S>>({})
  const flags = useRef<Record<string, boolean>>({})
  return (id, state, isLit) => {
    const was = prev.current[id]
    if (was !== state) {
      flags.current[id] = was !== undefined && isLit(state) && !isLit(was)
      prev.current[id] = state
    }
    return flags.current[id] === true
  }
}

const endAnimation = (cls: string) => (e: AnimationEvent<HTMLDivElement>) => e.currentTarget.classList.remove(cls)

/**
 * WARNINGS · STATUS: the 8×2 matrix. Warning cells carry the game's state in `data-state` (`*Flashing` keeps
 * flashing by CSS) and flash once when newly lit; status cells read `on` / `off` / `na` and bloom once when lit.
 * Renders only when the warnings record or the cells record changes, never per frame.
 */
export function WarningMatrix(): React.JSX.Element {
  const { flight } = useBca()
  const log = flight?.log ?? NO_LOG
  const warnings = useTelemetrySelector((f) => f?.ship?.warnings ?? null, sameRecord)
  const cells = useTelemetrySelector((f) => statusCells(f, log), sameRecord)
  const warnLit = useLit<WarnCell>()
  const statusLit = useLit<StatusCell>()
  return (
    <div className="matrix">
      {WARNINGS.map(([id, label]) => {
        const state: WarnCell = warnings?.[id] ?? 'na'
        const flash = warnLit(id, state, litWarning)
        return (
          <div key={id} className={`cell ${WARN_CLASS[state]}${flash ? ' flash' : ''}`} data-id={id} data-state={state} onAnimationEnd={endAnimation('flash')}>
            {label}
          </div>
        )
      })}
      <div className="cell none" />
      {STATUS.map(([id, label, size]) => {
        const state = statusOf(cells[id])
        const bloom = statusLit(id, state, (s) => s === 'on')
        return (
          <div key={id} className={`cell ${size}${state === 'on' ? ' info' : ''}${bloom ? ' bloom' : ''}`} data-id={id} data-state={state} onAnimationEnd={endAnimation('bloom')}>
            {label}
          </div>
        )
      })}
    </div>
  )
}
