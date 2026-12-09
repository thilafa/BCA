import { useEffect, useRef, useState } from 'react'
import type { Location } from '@core/data/reference'
import { codeOf } from '@core/model/commodityCodes'
import type { PastStopView } from '@core/model/pastStops'
import type { StopRecord } from '@core/model/types'
import { Tip } from '../../help/Tip'
import { CargoMark } from '../CargoMark'
import { doneStopText } from '../manifest/runsModel'
import { afterText, lineText } from './pastStopText'

const SHOW_KEY = 'bca.routeShowDone'

/** whether this device shows the done stops (shown unless the owner hid them; localStorage can be unavailable) */
function storedShow(): boolean {
  try {
    return localStorage.getItem(SHOW_KEY) !== 'hidden'
  } catch {
    return true
  }
}

export interface DoneStopsProps {
  /** the run's completed stops, in completion order */
  stops: StopRecord[]
  locationById: ReadonlyMap<string, Location>
  /** the open done stop (its position in run.stops), per device screen state; null: none */
  openIndex: number | null
  /** opens that done stop, or closes it when it is the open one */
  onToggle(index: number): void
  /** the open stop's view (pastStopView of openIndex); null: nothing to show */
  view: PastStopView | null
  /** the cargo marks (commodityCodes) */
  marks: ReadonlyMap<string, string>
  onShowInHold(view: PastStopView): void
  /**
   * OPEN on the map (past stops P10): show the list if it was hidden and scroll that stop's row into view; a new
   * object for every request
   */
  reveal?: { index: number } | null
  /** the reveal was carried out (shown and scrolled): the opener lets it go, so a remount does not do it again */
  onRevealed?(): void
  /** the stop visits REOPEN can take back (SA-R8); absent: none */
  reopenable?: readonly string[]
  /** REOPEN on an open done stop: its visit id */
  onReopen?(id: string): void
  busy?: boolean
}

/**
 * The run's completed stops above the remaining ones (Polish 4): compact, muted, struck-through rows in completion
 * order, `✓ 13:02 · RAT'S NEST — PICK 149 SCU`, under a HIDE DONE (n) / SHOW DONE (n) toggle remembered per device.
 * Each row is a button that opens the stop in place (past stops §5.1): its movements, what became of the cargo picked
 * up there, and SHOW IN HOLD. Done stops carry no stop number (P8).
 */
export function DoneStops({ stops, locationById, openIndex, onToggle, view, marks, onShowInHold, reveal = null, onRevealed, reopenable = [], onReopen, busy = false }: DoneStopsProps): React.JSX.Element | null {
  const [show, setShow] = useState(storedShow)
  // P10: a stop opened from the map is shown (this time only, the choice is kept) and scrolled to, once its row is drawn
  const items = useRef(new Map<number, HTMLLIElement>())
  const pending = useRef<number | null>(null)
  useEffect(() => {
    if (reveal === null) return
    pending.current = reveal.index
    setShow(true)
  }, [reveal])
  useEffect(() => {
    if (pending.current === null || !show) return
    items.current.get(pending.current)?.scrollIntoView?.({ block: 'nearest' })
    pending.current = null
    onRevealed?.()
  })
  if (stops.length === 0) return null
  const toggle = (): void => {
    const next = !show
    setShow(next)
    try {
      localStorage.setItem(SHOW_KEY, next ? 'shown' : 'hidden')
    } catch {
      // the choice then lasts until the screen closes
    }
  }
  // a row is open only while its view exists: a stop gone after UNDO shows closed until the screen drops it
  const openView = view !== null && view.index === openIndex ? view : null
  return (
    <section className="done-stops" aria-label="DONE STOPS">
      <button type="button" className="done-toggle touch-target" aria-expanded={show} onClick={toggle}>
        {show ? 'HIDE' : 'SHOW'} DONE ({stops.length})
      </button>
      {show && (
        <ol className="done-list">
          {stops.map((s, i) => {
            const open = openView !== null && openView.index === i
            const detailId = `done-detail-${i}`
            return (
              <li
                key={`${i}-${s.at}`}
                className="done-item"
                ref={(el) => {
                  if (el) items.current.set(i, el)
                  else items.current.delete(i)
                }}
              >
                <button
                  type="button"
                  className="done-row touch-target mono"
                  aria-expanded={open}
                  aria-controls={open ? detailId : undefined}
                  onClick={() => onToggle(i)}
                >
                  <span className="done-text">{doneStopText(s, locationById)}</span>
                  <span className="done-chevron" aria-hidden="true">
                    {open ? '⌄' : '›'}
                  </span>
                </button>
                {open && openView !== null && (
                  <DoneDetail
                    id={detailId}
                    view={openView}
                    locationById={locationById}
                    marks={marks}
                    onShowInHold={onShowInHold}
                    onReopen={s.id !== undefined && onReopen && reopenable.includes(s.id) ? () => onReopen(s.id!) : undefined}
                    busy={busy}
                  />
                )}
              </li>
            )
          })}
        </ol>
      )}
    </section>
  )
}

interface DoneDetailProps {
  id: string
  view: PastStopView
  locationById: ReadonlyMap<string, Location>
  marks: ReadonlyMap<string, string>
  onShowInHold(view: PastStopView): void
  /** REOPEN: given only while this stop's visit can still be taken back (SA-R8) */
  onReopen?: () => void
  busy?: boolean
}

/** an open done stop: one line per movement, the AFTER line, then SHOW IN HOLD when the stop loaded known objectives */
function DoneDetail({ id, view, locationById, marks, onShowInHold, onReopen, busy = false }: DoneDetailProps): React.JSX.Element {
  const after = view.after.map((a) => afterText(a, codeOf(marks, a.commodity), locationById)).filter((t) => t !== '')
  return (
    <div id={id} className="done-detail">
      {view.lines.map((l, k) => (
        <div key={k} className="done-line">
          <span className="done-side label">{l.side === 'pick' ? 'PICK' : 'DROP'}</span>
          {l.commodity !== null && <CargoMark mark={codeOf(marks, l.commodity)} commodity={l.commodity} />}
          <span className="mono">{lineText(l, locationById)}</span>
        </div>
      ))}
      {after.length > 0 && <p className="done-after mono">AFTER: {after.join(' · ')}</p>}
      {view.objectiveIds.length > 0 && (
        <button type="button" className="done-show touch-target" onClick={() => onShowInHold(view)}>
          SHOW IN HOLD
        </button>
      )}
      {onReopen && (
        <Tip help="stops.reopen" button>
          <button type="button" className="done-show touch-target" disabled={busy} onClick={onReopen}>
            REOPEN
          </button>
        </Tip>
      )}
    </div>
  )
}
