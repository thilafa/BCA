// Stop advance (spec 2026-12-08) pieces shared by Route and Hold: the departure cards, the LEFT AT lines, UNDO and
// its passing notice. Existing banner and button styles only.
import { useState } from 'react'
import { NOTHING_TO_UNDO } from '@shared/protocol'
import { Tip } from '../../help/Tip'
import { CONFIRMATION_BANNER_MS, useAutoHide, useDismissed } from '../banners'
import { messageOf } from '../manifest/manifestModel'
import { departureText, leftAtText, type LeftAt, type OpenDeparture } from './stopAdvanceModel'

export interface DepartureCardsProps {
  departures: OpenDeparture[]
  nameOf: (id: string) => string
  busy: boolean
  /** DONE: the stop's batch as planned (by amount when it is not the next stop) */
  onDone: (d: OpenDeparture) => void
  /** PARTIAL: the FINISH check on ADJUST for that stop */
  onPartial: (d: OpenDeparture) => void
  /** NOT DONE: the work stays pending; the card goes */
  onNotDone: (d: OpenDeparture) => void
}

/**
 * YOU LEFT <STOP> · <n> SCU NOT RECORDED (pending: it stays until DONE, PARTIAL or NOT DONE answers it; nothing is
 * recorded on its own). One per place the game log saw the ship leave with work not recorded.
 */
export function DepartureCards({ departures, nameOf, busy, onDone, onPartial, onNotDone }: DepartureCardsProps): React.JSX.Element | null {
  if (departures.length === 0) return null
  return (
    <>
      {departures.map((d) => {
        const text = departureText(nameOf(d.place), d.pending)
        return (
          <div key={d.place} className="banner amber departure-card" role="alert" aria-label={text.title}>
            <span className="departure-text">
              <Tip help="route.departure">
                <strong>{text.title}</strong>
              </Tip>
              <span className="banner-note">{text.note}</span>
            </span>
            <span className="departure-actions">
              {/* only work that can be done there now is recorded by DONE; else PARTIAL / NOT DONE (SA-R15) */}
              {d.workable > 0 && (
                <button type="button" className="primary touch-target" disabled={busy} onClick={() => onDone(d)}>
                  DONE
                </button>
              )}
              <button type="button" className="touch-target" disabled={busy} onClick={() => onPartial(d)}>
                PARTIAL
              </button>
              <button type="button" className="touch-target" disabled={busy} onClick={() => onNotDone(d)}>
                NOT DONE
              </button>
            </span>
          </div>
        )
      })}
    </>
  )
}

/** LEFT AT <PLACE> · <n> SCU (pending: DISMISS until it changes): what a finished visit left at its place (SA-R7). */
export function LeftAtLines({ lines, nameOf }: { lines: LeftAt[]; nameOf: (id: string) => string }): React.JSX.Element | null {
  const pending = useDismissed('stop-left', Object.fromEntries(lines.map((l) => [l.place, String(l.scu)])))
  const shown = lines.filter((l) => !pending.isDismissed(l.place))
  if (shown.length === 0) return null
  return (
    <>
      {shown.map((l) => (
        <div key={l.place} className="banner amber" role="status">
          <span>{leftAtText(nameOf(l.place), l.scu)}</span>
          <button type="button" className="touch-target" onClick={() => pending.dismiss(l.place)}>
            DISMISS
          </button>
        </div>
      ))}
    </>
  )
}

/**
 * UNDO on Route and Hold (spec §3.3): the server's UNDO (the last user change, from any device). NOTHING TO UNDO is a
 * passing notice (UndoNotice); a refusal goes to the screen's error banner.
 */
export function useUndo(undo: () => Promise<void>, onError: (text: string) => void): { run: () => void; busy: boolean; info: string | null; clearInfo: () => void } {
  const [busy, setBusy] = useState(false)
  const [info, setInfo] = useState<string | null>(null)
  const run = (): void => {
    setBusy(true)
    setInfo(null)
    undo()
      .catch((e: unknown) => {
        const text = messageOf(e)
        if (text === NOTHING_TO_UNDO) setInfo(text)
        else onError(text)
      })
      .finally(() => setBusy(false))
  }
  return { run, busy, info, clearInfo: () => setInfo(null) }
}

/** NOTHING TO UNDO (confirmation: CONFIRMATION_BANNER_MS + ✕). */
export function UndoNotice({ text, onDismiss }: { text: string | null; onDismiss: () => void }): React.JSX.Element | null {
  useAutoHide(text !== null, CONFIRMATION_BANNER_MS, onDismiss, text)
  if (text === null) return null
  return (
    <div className="banner notice" role="status">
      <span>{text}</span>
      <button type="button" className="touch-target" aria-label="Dismiss notice" onClick={onDismiss}>
        ✕
      </button>
    </div>
  )
}

/** The UNDO button itself. */
export function UndoButton({ onUndo, busy }: { onUndo: () => void; busy: boolean }): React.JSX.Element {
  return (
    <Tip help="stops.undo" button>
      <button type="button" className="touch-target undo-button" disabled={busy} onClick={onUndo}>
        UNDO
      </button>
    </Tip>
  )
}
