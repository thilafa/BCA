import { useState } from 'react'
import { EARN_SCOPES, earningsFor, type EarnClock, type EarnScope } from '@core/model/earnings'
import type { AppState, RunSummary } from '@core/model/types'
import { qtText, type QtResolved } from '@core/plan/qt'
import { auecText, dateText, durationText } from './runsModel'

const SCOPE_KEY = 'bca.earnScope'

/** the scope this device showed last (THIS RUN by default; localStorage can be unavailable) */
function storedScope(): EarnScope {
  try {
    const raw = localStorage.getItem(SCOPE_KEY)
    return EARN_SCOPES.find((s) => s.scope === raw)?.scope ?? 'run'
  } catch {
    return 'run'
  }
}

/** what ARCHIVE RUN asks before it sends */
export const ARCHIVE_QUESTION = 'ARCHIVE THIS RUN? COMPLETED, FAILED AND ABANDONED CONTRACTS MOVE TO HISTORY; ACTIVE ONES STAY.'

export interface EarningsSummaryProps {
  state: AppState
  /** a summary of every archived run, oldest first (the snapshot's historyIndex): ALL TIME, and THIS RUN between runs */
  index: RunSummary[]
  /** ARCHIVE RUN is still the latest user command: the banner's UNDO reverts it (else the banner goes) */
  undoableArchive: boolean
  clock: EarnClock
  /** the selected ship's QT estimate (≈ minutes flown); null: none from the PC yet */
  qt: QtResolved | null
  /** sends ARCHIVE RUN; resolves to the rejection text, or null when it was archived */
  onArchive: () => Promise<string | null>
  /** UNDO right after an archive */
  onUndo: () => void
  onOpenHistory: () => void
  /** a command is on its way */
  busy?: boolean
}

/** one card: its label, its value (and unit), and a line under it */
function Card({ label, children, sub }: { label: string; children: React.ReactNode; sub?: React.ReactNode }): React.JSX.Element {
  return (
    <div className="earn-card" role="group" aria-label={label}>
      <span className="label">{label}</span>
      <span className="earn-value mono">{children}</span>
      {sub !== undefined && <span className="earn-sub mono">{sub}</span>}
    </div>
  )
}

/** the ≈ of an estimate, amber */
const Approx = (): React.JSX.Element => <span className="amber">≈ </span>

/**
 * The Manifest's earnings summary (Polish 4): THIS RUN / SINCE BCA OPENED / TODAY / ALL TIME, one row of cards
 * (EARNED, STILL TO EARN, DELIVERED, TIME, FLOWN) that wraps on a tablet, ARCHIVE RUN (asked inline, then UNDO) and
 * HISTORY. Paid amounts read green; a reward counted without the log's payment reads ≈ in amber.
 */
export function EarningsSummary({ state, index, undoableArchive, clock, qt, onArchive, onUndo, onOpenHistory, busy = false }: EarningsSummaryProps): React.JSX.Element {
  const [scope, setScope] = useState<EarnScope>(storedScope)
  const [asking, setAsking] = useState(false)
  const [archived, setArchived] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const e = earningsFor(state, scope, clock, qt, index)
  // THIS RUN between runs (no contract active since the last archive): the last archived run, or nothing yet
  const last = index[index.length - 1]
  const between = scope === 'run' && state.run === null ? (last ? `LAST RUN · ${dateText(last.startedAt)}` : 'NO RUN YET') : null

  const choose = (next: EarnScope): void => {
    setScope(next)
    try {
      localStorage.setItem(SCOPE_KEY, next)
    } catch {
      // the choice then lasts until the screen closes
    }
  }
  const archive = async (): Promise<void> => {
    const rejected = await onArchive()
    setAsking(false)
    if (rejected) setError(rejected)
    else setArchived(true)
  }
  const perHour = e.perHour === null ? '—' : `${auecText(e.perHour)} aUEC/H`
  const qtMin = e.qtS === null ? null : qtText(e.qtS)

  return (
    <section className="earn-summary panel" aria-label="EARNINGS">
      <div className="earn-head">
        <div className="segmented earn-scopes" role="group" aria-label="EARNINGS SCOPE">
          {EARN_SCOPES.map((s) => (
            <button key={s.scope} type="button" className="touch-target" aria-pressed={scope === s.scope} onClick={() => choose(s.scope)}>
              {s.label}
            </button>
          ))}
        </div>
        <div className="earn-actions">
          <button type="button" className="touch-target" onClick={onOpenHistory}>
            HISTORY
          </button>
          <button
            type="button"
            className="primary touch-target"
            disabled={busy}
            onClick={() => {
              setError(null)
              setArchived(false)
              setAsking(true)
            }}
          >
            ARCHIVE RUN
          </button>
        </div>
      </div>
      {between !== null && <p className="label earn-between">{between}</p>}
      <div className="earn-cards">
        <Card label="EARNED" sub={e.earnedEstimated ? <span className="amber">≈ INCLUDES REWARDS NOT PAID YET</span> : undefined}>
          {e.earnedEstimated && <Approx />}
          <b className={e.earnedEstimated || e.earned === 0 ? '' : 'paid'}>{auecText(e.earned)}</b>
          <span className="unit"> aUEC</span>
        </Card>
        <Card label="STILL TO EARN" sub={e.toEarnUnknown > 0 ? <span className="amber">+ {e.toEarnUnknown} WITHOUT A REWARD</span> : undefined}>
          <b>{auecText(e.toEarn)}</b>
          <span className="unit"> aUEC</span>
        </Card>
        <Card label="DELIVERED">
          <b>{e.scu}</b>
          <span className="unit"> SCU</span> · <b>{e.boxes}</b>
          <span className="unit"> BOX</span>
        </Card>
        <Card
          label="TIME"
          sub={
            <>
              {e.earnedEstimated && e.perHour !== null && <Approx />}
              {perHour}
            </>
          }
        >
          <b>{durationText(e.ms)}</b>
        </Card>
        <Card
          label="FLOWN"
          sub={
            <>
              {qtMin !== null && (
                <>
                  {qt?.learned ? '≈ ' : <Approx />}
                  {qtMin} QT ·{' '}
                </>
              )}
              {e.stops} {e.stops === 1 ? 'STOP' : 'STOPS'}
            </>
          }
        >
          <b>{e.gm.toFixed(1)}</b>
          <span className="unit"> Gm</span>
        </Card>
      </div>
      {asking && (
        <div className="banner notice earn-confirm" role="alertdialog" aria-label="ARCHIVE RUN">
          <span>{ARCHIVE_QUESTION}</span>
          <button type="button" className="primary touch-target" disabled={busy} onClick={() => void archive()}>
            ARCHIVE
          </button>
          <button type="button" className="touch-target" onClick={() => setAsking(false)}>
            CANCEL
          </button>
        </div>
      )}
      {/* I3: only while the archive is still what UNDO reverts */}
      {archived && undoableArchive && (
        <div className="banner notice" role="status">
          <span>RUN ARCHIVED</span>
          <button
            type="button"
            className="touch-target"
            onClick={() => {
              setArchived(false)
              onUndo()
            }}
          >
            UNDO
          </button>
        </div>
      )}
      {error && (
        <div className="banner amber" role="alert">
          <span>{error}</span>
        </div>
      )}
    </section>
  )
}
