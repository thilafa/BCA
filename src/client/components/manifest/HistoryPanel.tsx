import { useState } from 'react'
import type { Location } from '@core/data/reference'
import { contractEarning } from '@core/model/run'
import type { ArchivedRun } from '@core/model/types'
import { archivedCargoText, auecText, dateText, doneStopText, durationText, finishedText, newestFirst, runLabel } from './runsModel'

export interface HistoryPanelProps {
  history: ArchivedRun[]
  locationById: ReadonlyMap<string, Location>
  onClose: () => void
}

/** an earned amount: green when paid, ≈ in amber when it counts a reward without the log's payment */
function Earned({ amount, estimated }: { amount: number; estimated: boolean }): React.JSX.Element {
  return (
    <span className="mono">
      {estimated && <span className="amber">≈ </span>}
      <span className={estimated || amount === 0 ? '' : 'paid'}>{auecText(amount)}</span> aUEC
    </span>
  )
}

/** one archived run opened: its contracts, then its stops with their times (no map: the stop list tells the path) */
function RunDetail({ run, locationById, onBack }: { run: ArchivedRun; locationById: HistoryPanelProps['locationById']; onBack: () => void }): React.JSX.Element {
  return (
    <div className="history-run" role="group" aria-label={`RUN ${dateText(run.startedAt)}`}>
      <div className="history-head">
        <button type="button" className="touch-target" onClick={onBack}>
          ‹ ALL RUNS
        </button>
        <span className="label">
          {dateText(run.startedAt)} · {runLabel(run)}
        </span>
      </div>
      <h3 className="label">CONTRACTS</h3>
      {run.contracts.length === 0 && <p className="label">NONE FINISHED IN THIS RUN</p>}
      <ul className="history-contracts">
        {run.contracts.map((c) => {
          const earned = contractEarning(c)
          return (
            <li key={c.id} className="history-contract">
              <span className="mono ellipsis" title={c.title}>
                {c.title}
              </span>
              <span className={`status ${c.status === 'completed' ? 'done' : ''}`.trim()}>{finishedText(c.status)}</span>
              {earned ? <Earned amount={earned.amount} estimated={earned.estimated} /> : <span className="mono">—</span>}
              <span className="history-cargo mono">{archivedCargoText(c)}</span>
            </li>
          )
        })}
      </ul>
      <h3 className="label">STOPS</h3>
      {run.stops.length === 0 && <p className="label">NO STOPS RECORDED</p>}
      <ol className="done-list">
        {run.stops.map((s, i) => (
          <li key={`${i}-${s.at}`} className="done-row mono">
            {doneStopText(s, locationById)}
          </li>
        ))}
      </ol>
    </div>
  )
}

/** HISTORY (Polish 4): the archived runs newest first; one opens its contracts and stops. */
export function HistoryPanel({ history, locationById, onClose }: HistoryPanelProps): React.JSX.Element {
  const [open, setOpen] = useState<string | null>(null)
  const run = open === null ? undefined : history.find((r) => r.id === open)
  return (
    <section className="history panel" aria-label="HISTORY">
      <div className="history-head">
        <h2 className="label">HISTORY</h2>
        <button type="button" className="touch-target" aria-label="Close history" onClick={onClose}>
          ✕
        </button>
      </div>
      {run ? (
        <RunDetail run={run} locationById={locationById} onBack={() => setOpen(null)} />
      ) : history.length === 0 ? (
        <p className="label">NO ARCHIVED RUNS YET · ARCHIVE RUN MOVES A FINISHED RUN HERE</p>
      ) : (
        <ul className="history-list">
          {newestFirst(history).map((r) => (
            <li key={r.id}>
              <button type="button" className="history-row touch-target" aria-label={`Open run ${dateText(r.startedAt)}`} onClick={() => setOpen(r.id)}>
                <span className="history-date mono">{dateText(r.startedAt)}</span>
                <span className="history-label">{runLabel(r)}</span>
                <Earned amount={r.totals.earned} estimated={r.totals.earnedEstimated > 0} />
                <span className="mono">{r.totals.scu} SCU</span>
                <span className="mono">{durationText(r.totals.ms)}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
