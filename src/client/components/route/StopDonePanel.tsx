import { useEffect, useRef, useState } from 'react'
import { boxTotal, splitIntoBoxes, stopDoneProblem, stopDoneSummary, type StopDoneRow } from '@core/plan/stopDone'
import { selectOnFocusProps } from '../selectOnFocus'
import { useEscClose } from '../../nav/escClaim'
import { Tip } from '../../help/Tip'

export interface StopDonePanelProps {
  /** the stop's name */
  place: string
  /** what a GAME LOG line covers, when it opened the panel ("GAME LOG: PICKUP · CX-2291") */
  scopeText?: string | null
  rows: StopDoneRow[]
  /** opened on the ADJUST SCU list (the map card's SCU HERE?) */
  startAdjusting?: boolean
  busy: boolean
  /** CONFIRM STOP would record nothing at all: said in amber, and it waits (never an empty batch) */
  nothingToRecord?: boolean
  /** null: DONE AS PLANNED; else CONFIRM & NEXT with the owner's amounts by row key */
  onConfirm: (values: Record<string, number> | null) => void
  /** Esc, and CANCEL on the ADJUST list: closes, nothing recorded */
  onCancel: () => void
  /** SKIP: moves the view on without recording; the stop stays pending (absent: CANCEL stands in) */
  onSkip?: () => void
  /** the actions answer only this long after the check opens, so a double tap never confirms (SA-R9) */
  armMs?: number
}

type Mode = 'total' | 'boxes'

/** what the panel says when CONFIRM STOP would record nothing */
export const NOTHING_TO_RECORD_HERE = 'NOTHING TO RECORD AT THIS STOP'

interface RowEntry {
  total: string
  counts: Record<number, number>
}

const valueOf = (entry: RowEntry, mode: Mode): number => (mode === 'total' ? (entry.total.trim() === '' ? NaN : Number(entry.total)) : boxTotal(entry.counts))

/**
 * The Route screen's STOP DONE panel (Polish 3). It says what CONFIRM STOP records (`PICK 149 SCU · 7 BOX (EST)`,
 * `DROP —`); ADJUST SCU lists each pickup leg and drop to enter what really moved, as a total in SCU or as box
 * counts per size (a toggle), the total live; problems in amber hold CONFIRM & NEXT back. CANCEL changes nothing.
 */
export function StopDonePanel({ place, scopeText = null, rows, startAdjusting = false, busy, nothingToRecord = false, onConfirm, onCancel, onSkip, armMs = 0 }: StopDonePanelProps): React.JSX.Element {
  const [adjusting, setAdjusting] = useState(startAdjusting)
  // SA-R9: armed a moment after opening, so the tap that opened it (or a second one) never lands on an action
  const [armed, setArmed] = useState(armMs <= 0)
  useEffect(() => {
    if (armMs <= 0) return
    const timer = setTimeout(() => setArmed(true), armMs)
    return () => clearTimeout(timer)
  }, [armMs])
  const idle = busy || !armed
  useEscClose(onCancel)
  const [mode, setMode] = useState<Mode>('total')
  const [entries, setEntries] = useState<Record<string, RowEntry>>(() =>
    Object.fromEntries(rows.map((r) => [r.key, { total: String(r.initial), counts: splitIntoBoxes(r.initial, r.sizes) }]))
  )
  const summary = stopDoneSummary(rows)
  const entryOf = (r: StopDoneRow): RowEntry => entries[r.key] ?? { total: String(r.initial), counts: splitIntoBoxes(r.initial, r.sizes) }
  const set = (key: string, entry: RowEntry): void => setEntries((e) => ({ ...e, [key]: entry }))
  /** the toggle carries each row's amount over: a total becomes boxes (largest first), boxes their total */
  const switchTo = (next: Mode): void => {
    if (next === mode) return
    setEntries((e) =>
      Object.fromEntries(
        rows.map((r) => {
          const entry = e[r.key] ?? entryOf(r)
          const v = valueOf(entry, mode)
          return [r.key, next === 'boxes' ? { ...entry, counts: splitIntoBoxes(Number.isFinite(v) ? v : 0, r.sizes) } : { ...entry, total: String(boxTotal(entry.counts)) }]
        })
      )
    )
    setMode(next)
  }
  // M1: what CONFIRM STOP would record must be recordable too (a typed SCU HERE? amount over the leg is not)
  const planProblems = [...new Set([...rows.flatMap((r) => stopDoneProblem(r, r.initial) ?? []), ...(nothingToRecord ? [NOTHING_TO_RECORD_HERE] : [])])]
  // M6: an inline panel, so the focus moves to its first action as it opens
  const first = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (armed) first.current?.focus()
  }, [armed])
  const problems = rows.map((r) => stopDoneProblem(r, valueOf(entryOf(r), mode)))
  const blocked = problems.some((p) => p !== null)
  const confirmAdjusted = (): void => {
    if (blocked) return
    onConfirm(Object.fromEntries(rows.map((r) => [r.key, valueOf(entryOf(r), mode)])))
  }

  return (
    <section className="stop-done-panel panel" role="dialog" aria-label="STOP DONE">
      <header className="stop-done-head">
        <span className="label">FINISH {place.toUpperCase()}?</span>
        {scopeText && <span className="label stop-done-scope">{scopeText}</span>}
      </header>
      {!adjusting ? (
        <>
          <p className="stop-done-summary mono">
            <SummaryLine text={summary.pick} />
            <SummaryLine text={summary.drop} />
          </p>
          {planProblems.map((p) => (
            <p key={p} className="amber stop-done-problem">
              {p}
            </p>
          ))}
          <div className="stop-done-actions sticky-actions">
            <Tip help="stops.finish" button>
              <button ref={first} type="button" className="primary touch-target" disabled={idle || planProblems.length > 0} onClick={() => onConfirm(null)}>
                DONE AS PLANNED
              </button>
            </Tip>
            {rows.length > 0 && (
              <button type="button" className="touch-target" disabled={idle} onClick={() => setAdjusting(true)}>
                ADJUST
              </button>
            )}
            <button type="button" className="touch-target" onClick={onSkip ?? onCancel}>
              {onSkip ? 'SKIP' : 'CANCEL'}
            </button>
          </div>
        </>
      ) : (
        <>
          <div className="segmented stop-done-mode" role="group" aria-label="Enter as">
            <button type="button" className={`touch-target ${mode === 'total' ? 'on' : ''}`} aria-pressed={mode === 'total'} onClick={() => switchTo('total')}>
              SCU TOTAL
            </button>
            <button type="button" className={`touch-target ${mode === 'boxes' ? 'on' : ''}`} aria-pressed={mode === 'boxes'} onClick={() => switchTo('boxes')}>
              BOX COUNT
            </button>
          </div>
          <ul className="stop-done-rows">
            {rows.map((r, i) => {
              const entry = entryOf(r)
              const name = `${r.side === 'pick' ? 'PICK' : 'DROP'} ${r.commodity}`
              return (
                <li key={r.key} className="stop-done-row" role="group" aria-label={name}>
                  <span className="stop-done-row-title">
                    <span className="label">{name}</span>
                    <span className="mono stop-done-planned">
                      PLANNED {r.planned} SCU{r.estimated && <span className="amber"> (EST)</span>} · {r.title}
                    </span>
                  </span>
                  {mode === 'total' ? (
                    <label className="stop-done-total">
                      <input
                        type="text"
                        inputMode="numeric"
                        className="mono touch-target"
                        aria-label={`${name} SCU`}
                        value={entry.total}
                        onChange={(e) => set(r.key, { ...entry, total: e.target.value })}
                        {...selectOnFocusProps}
                      />
                      <span className="label">SCU</span>
                    </label>
                  ) : (
                    <div className="stop-done-boxes">
                      {r.sizes.map((size) => {
                        const n = entry.counts[size] ?? 0
                        const count = (to: number): void => set(r.key, { ...entry, counts: { ...entry.counts, [size]: Math.max(0, to) } })
                        return (
                          <span key={size} className="stop-done-size mono">
                            <button type="button" className="touch-target" aria-label={`Fewer ${size} SCU boxes`} disabled={n === 0} onClick={() => count(n - 1)}>
                              −
                            </button>
                            <span className="stop-done-count">
                              {n} × {size}
                            </span>
                            <button type="button" className="touch-target" aria-label={`More ${size} SCU boxes`} onClick={() => count(n + 1)}>
                              +
                            </button>
                          </span>
                        )
                      })}
                      <span className="mono stop-done-sum">= {boxTotal(entry.counts)} SCU</span>
                      {/* M5: a known amount moves real boxes: the counts set the total, the planned boxes are recorded */}
                      {!r.legAmount && <span className="label stop-done-note">THE PLANNED BOXES MAKING THIS TOTAL ARE RECORDED</span>}
                    </div>
                  )}
                  {problems[i] && <p className="amber stop-done-problem">{problems[i]}</p>}
                </li>
              )
            })}
          </ul>
          <div className="stop-done-actions sticky-actions">
            <button type="button" className="primary touch-target" disabled={idle || blocked} onClick={confirmAdjusted}>
              CONFIRM &amp; NEXT
            </button>
            <button type="button" className="touch-target" onClick={onCancel}>
              CANCEL
            </button>
          </div>
        </>
      )}
    </section>
  )
}


/** a summary side; an estimate's (EST) in amber, so the tap that records it names it (SA-R5) */
function SummaryLine({ text }: { text: string }): React.JSX.Element {
  const est = text.endsWith(' (EST)')
  return <span>{est ? <>{text.slice(0, -' (EST)'.length)} <span className="amber">(EST)</span></> : text}</span>
}
