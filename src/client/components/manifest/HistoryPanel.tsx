import { useEffect, useState } from 'react'
import type { Location } from '@core/data/reference'
import { contractEarning } from '@core/model/run'
import type { ArchivedRun, RunSummary } from '@core/model/types'
import { messageOf } from './manifestModel'
import { archivedCargoText, auecText, dateText, doneStopText, durationText, finishedText, hasCarriedStops, newestFirst, runLabel } from './runsModel'

export interface HistoryPanelProps {
  /** a summary of every archived run, oldest first (the snapshot's historyIndex) */
  index: RunSummary[]
  /** one run in full, from the PC (history.run); null when it has no such run */
  fetchRun: (id: string) => Promise<ArchivedRun | null>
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
function RunDetail({ run, locationById }: { run: ArchivedRun; locationById: HistoryPanelProps['locationById'] }): React.JSX.Element {
  return (
    <div className="history-run" role="group" aria-label={`RUN ${dateText(run.startedAt)}`}>
      <span className="label">
        {dateText(run.startedAt)} · {runLabel(run)}
      </span>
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
      {/* M8: the run's stops also moved cargo of contracts that stayed active (archived with a later run) */}
      {hasCarriedStops(run) && <p className="label">+ STOPS OF CONTRACTS STILL ACTIVE</p>}
    </div>
  )
}

type Opened = { id: string; run: ArchivedRun | null; error: string | null }

/** HISTORY (Polish 4): the archived runs newest first, from their summaries; one opens in full, fetched from the PC. */
export function HistoryPanel({ index, fetchRun, locationById, onClose }: HistoryPanelProps): React.JSX.Element {
  const [open, setOpen] = useState<Opened | null>(null)
  const openId = open?.id ?? null
  // the open run's totals: a late payment changes them, and the detail is fetched again (a snapshot alone does not)
  const totalsKey = openId === null ? '' : JSON.stringify(index.find((r) => r.id === openId)?.totals ?? null)
  useEffect(() => {
    if (openId === null) return
    let live = true
    fetchRun(openId).then(
      (run) => live && setOpen({ id: openId, run, error: run ? null : 'NO SUCH RUN' }),
      (e: unknown) => live && setOpen({ id: openId, run: null, error: messageOf(e) })
    )
    return () => {
      live = false
    }
  }, [openId, totalsKey, fetchRun])
  return (
    <section className="history panel" aria-label="HISTORY">
      <div className="history-head">
        <h2 className="label">HISTORY</h2>
        <button type="button" className="touch-target" aria-label="Close history" onClick={onClose}>
          ✕
        </button>
      </div>
      {open ? (
        <>
          <button type="button" className="touch-target history-back" onClick={() => setOpen(null)}>
            ‹ ALL RUNS
          </button>
          {open.run && <RunDetail run={open.run} locationById={locationById} />}
          {open.error && (
            <p className="amber" role="alert">
              RUN NOT LOADED: {open.error}
            </p>
          )}
          {!open.run && !open.error && <p className="label">LOADING…</p>}
        </>
      ) : index.length === 0 ? (
        <p className="label">NO ARCHIVED RUNS YET · ARCHIVE RUN MOVES A FINISHED RUN HERE</p>
      ) : (
        <ul className="history-list">
          {newestFirst(index).map((r) => (
            <li key={r.id}>
              <button type="button" className="history-row touch-target" aria-label={`Open run ${dateText(r.startedAt)}`} onClick={() => setOpen({ id: r.id, run: null, error: null })}>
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
