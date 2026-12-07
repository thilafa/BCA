import type { ReactNode } from 'react'
import { statusCells } from '@core/flight/hudModel'
import { initialLogFlight } from '@core/log/flightLog'
import type { CellId, Tri, WarningId, WarnState } from '@shared/telemetry'
import { useBca } from '../../BcaProvider'
import { sameRecord, useTelemetrySelector } from '../../flight/useTelemetry'
import { endAnimation, useLit } from './useLit'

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
