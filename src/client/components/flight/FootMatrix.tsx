import type { ReactNode } from 'react'
import { footCells } from '@core/flight/footModel'
import { initialLogFlight } from '@core/log/flightLog'
import type { FootCellId, FootCellState } from '@shared/telemetry'
import { useBca } from '../../BcaProvider'
import { sameRecord, useTelemetrySelector } from '../../flight/useTelemetry'
import { classes } from './useControl'
import { endAnimation, useLit } from './useLit'

const two = (a: string, b: string): ReactNode => (
  <>
    {a}
    <br />
    {b}
  </>
)

// the prototype's on-foot matrix (its `matrixF`), 6×2 in FOOT_CELL_IDS order, with each label's size
const CELLS: [FootCellId, ReactNode, '' | 'one' | 'two'][] = [
  ['eva', 'EVA', ''],
  ['armistice', 'ARMISTICE', 'one'],
  ['noAir', 'NO AIR', 'two'],
  ['radiation', two('RADIA', 'TION'), 'two'],
  ['tooHot', two('TOO', 'HOT'), 'two'],
  ['tooCold', two('TOO', 'COLD'), 'two'],
  ['lowOxygen', two('LOW', 'OXYGEN'), 'two'],
  ['hungry', 'HUNGRY', 'one'],
  ['thirsty', 'THIRSTY', 'one'],
  ['drunk', 'DRUNK', 'one'],
  ['wanted', 'WANTED', 'one'],
  ['downed', 'DOWNED', 'one']
]

const NO_LOG = initialLogFlight()

/** The cell's look: green `info` for a lit status cell, amber `minor`, red `major`; dark when clear or unknown. */
const LOOK: Record<FootCellState, string> = { on: 'info', minor: 'minor', major: 'major', off: '', na: '' }
const warningLit = (s: FootCellState): boolean => s === 'minor' || s === 'major'
const statusLit = (s: FootCellState): boolean => s === 'on'
const STATUS_CELLS = new Set<FootCellId>(['eva', 'armistice'])

/**
 * WARNINGS · STATUS on foot: the 6×2 matrix of footCells, each cell carrying its state in `data-state`. A warning
 * that lights flashes once and a status cell that lights blooms once, never for what is already lit when the tab
 * opens. Renders only when the cells record changes, never per frame.
 */
export function FootMatrix(): React.JSX.Element {
  const { flight } = useBca()
  const log = flight?.log ?? NO_LOG
  const cells = useTelemetrySelector((f) => footCells(f?.actor ?? null, log), sameRecord)
  const lit = useLit<FootCellState>()
  return (
    <div className="matrix m6">
      {CELLS.map(([id, label, size]) => {
        const state = cells[id]
        const status = STATUS_CELLS.has(id)
        const once = lit(id, state, status ? statusLit : warningLit) ? (status ? 'bloom' : 'flash') : null
        return (
          <div key={id} className={classes('cell', size, LOOK[state], once)} data-id={id} data-state={state} onAnimationEnd={once ? endAnimation(once) : undefined}>
            {label}
          </div>
        )
      })}
    </div>
  )
}
