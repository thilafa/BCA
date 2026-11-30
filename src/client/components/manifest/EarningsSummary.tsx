import { useEffect, useRef, useState } from 'react'
import { CONFIRMATION_BANNER_MS, ErrorBanner, useAutoHide } from '../banners'
import { EARN_SCOPES, earningsFor, type EarnClock, type EarnScope } from '@core/model/earnings'
import type { AppState, RunSummary } from '@core/model/types'
import { qtText, type QtResolved } from '@core/plan/qt'
import { Tip } from '../../help/Tip'
import type { HelpId } from '../../help/helpText'
import { auecText, dateText, durationText } from './runsModel'

const SCOPE_KEY = 'bca.earnScope'
/** this device shows EARNINGS collapsed ('1', the default) or expanded ('0') */
export const EARN_COLLAPSED_KEY = 'bca.earnCollapsed'

const SCOPE_HELP: Record<EarnScope, HelpId> = {
  run: 'earn.scope.run',
  opened: 'earn.scope.opened',
  today: 'earn.scope.today',
  all: 'earn.scope.all'
}

/** the scope this device showed last (THIS RUN by default; localStorage can be unavailable) */
function storedScope(): EarnScope {
  try {
    const raw = localStorage.getItem(SCOPE_KEY)
    return EARN_SCOPES.find((s) => s.scope === raw)?.scope ?? 'run'
  } catch {
    return 'run'
  }
}

/** collapsed unless this device expanded it last (localStorage can be unavailable) */
function storedCollapsed(): boolean {
  try {
    return localStorage.getItem(EARN_COLLAPSED_KEY) !== '0'
  } catch {
    return true
  }
}

/** how long the RUN ARCHIVED · UNDO banner stays */
export const RUN_ARCHIVED_BANNER_MS = CONFIRMATION_BANNER_MS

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

/** one card: its label (with its help), its value (and unit), and a line under it */
function Card({ label, help, children, sub }: { label: string; help: HelpId; children: React.ReactNode; sub?: React.ReactNode }): React.JSX.Element {
  return (
    <div className="earn-card" role="group" aria-label={label}>
      <span className="label">
        <Tip help={help}>
          <span>{label}</span>
        </Tip>
      </span>
      <span className="earn-value mono">{children}</span>
      {sub !== undefined && <span className="earn-sub mono">{sub}</span>}
    </div>
  )
}

/** one stat of the collapsed line: its small label and its value */
function Stat({ label, children }: { label: string; children: React.ReactNode }): React.JSX.Element {
  return (
    <span className="earn-stat">
      <span className="label">{label}</span>
      <span className="earn-stat-value mono">{children}</span>
    </span>
  )
}

/** the ≈ of an estimate, amber */
const Approx = (): React.JSX.Element => <span className="amber">≈ </span>

/**
 * The Manifest's earnings summary (Polish 4): THIS RUN / SINCE BCA OPENED / TODAY / ALL TIME, one row of cards
 * (EARNED, STILL TO EARN, DELIVERED, TIME, FLOWN) that wraps on a tablet, ARCHIVE RUN (asked inline, then UNDO) and
 * HISTORY. Paid amounts read green; a reward counted without the log's payment reads ≈ in amber.
 * Polish 6: it collapses to one THIS RUN line (EARNED, TIME, FLOWN), collapsed by default and remembered per device;
 * the banners (the ARCHIVE question, RUN ARCHIVED · UNDO, errors) show under it in both states.
 */
export function EarningsSummary({ state, index, undoableArchive, clock, qt, onArchive, onUndo, onOpenHistory, busy = false }: EarningsSummaryProps): React.JSX.Element {
  const [scope, setScope] = useState<EarnScope>(storedScope)
  const [collapsed, setCollapsed] = useState(storedCollapsed)
  const [asking, setAsking] = useState(false)
  const [archived, setArchived] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // the RUN ARCHIVED banner goes by itself (the Manifest's bottom-bar UNDO still reverts the archive)
  useAutoHide(archived, RUN_ARCHIVED_BANNER_MS, () => setArchived(false))
  // the toggle is a new button in each state: a keyboard toggle (a click with no pointer, from the focused toggle)
  // gives the focus to the new one
  const toggleRef = useRef<HTMLButtonElement>(null)
  const refocus = useRef(false)
  useEffect(() => {
    if (!refocus.current) return
    refocus.current = false
    toggleRef.current?.focus()
  }, [collapsed])
  // the collapsed line is always THIS RUN, whatever scope the expanded view shows
  const shown: EarnScope = collapsed ? 'run' : scope
  const e = earningsFor(state, shown, clock, qt, index)
  // THIS RUN between runs (no contract active since the last archive): the last archived run, or nothing yet
  const last = index[index.length - 1]
  const between = shown === 'run' && state.run === null ? (last ? `LAST RUN · ${dateText(last.startedAt)}` : 'NO RUN YET') : null

  const choose = (next: EarnScope): void => {
    setScope(next)
    try {
      localStorage.setItem(SCOPE_KEY, next)
    } catch {
      // the choice then lasts until the screen closes
    }
  }
  const collapse = (next: boolean): void => {
    setCollapsed(next)
    try {
      localStorage.setItem(EARN_COLLAPSED_KEY, next ? '1' : '0')
    } catch {
      // the state then lasts until the screen closes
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
  const earned = (
    <>
      {e.earnedEstimated && <Approx />}
      <b className={e.earnedEstimated || e.earned === 0 ? '' : 'paid'}>{auecText(e.earned)}</b>
      <span className="unit"> aUEC</span>
    </>
  )

  const toggle = (
    <Tip help="earn.toggle" button>
      <button
        ref={toggleRef}
        type="button"
        className="touch-target earn-toggle"
        aria-label={collapsed ? 'EXPAND EARNINGS' : 'COLLAPSE EARNINGS'}
        aria-expanded={!collapsed}
        onClick={(ev) => {
          // the collapsed line's own click expands it: this click is the toggle's alone
          ev.stopPropagation()
          refocus.current = ev.detail === 0 && document.activeElement === ev.currentTarget
          collapse(!collapsed)
        }}
      >
        {collapsed ? '▾' : '▴'}
      </button>
    </Tip>
  )

  const banners = (
    <>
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
          <button type="button" className="touch-target" aria-label="Dismiss notice" onClick={() => setArchived(false)}>
            ✕
          </button>
        </div>
      )}
      <ErrorBanner text={error} tone="amber" onDismiss={() => setError(null)} />
    </>
  )

  if (collapsed) {
    return (
      <section className="earn-summary panel collapsed" aria-label="EARNINGS">
        {/* the whole line expands the panel; the toggle is its keyboard and screen-reader way */}
        <div className="earn-bar" onClick={() => collapse(false)}>
          <span className="label earn-bar-run">THIS RUN</span>
          {/* between runs: the one text that ellipsizes */}
          {between !== null && (
            <span className="label earn-bar-between" title={`THIS RUN · ${between}`}>
              {` · ${between}`}
            </span>
          )}
          {/* the stats: one row, and a stat that does not fit drops whole (FLOWN, then TIME); the toggle stays outside */}
          <div className="earn-bar-line">
            <Stat label="EARNED">{earned}</Stat>
            <Stat label="TIME">{durationText(e.ms)}</Stat>
            <Stat label="FLOWN">
              {e.gm.toFixed(1)}
              <span className="unit"> Gm</span>
            </Stat>
          </div>
          {toggle}
        </div>
        {banners}
      </section>
    )
  }

  return (
    <section className="earn-summary panel" aria-label="EARNINGS">
      <div className="earn-head">
        <div className="segmented earn-scopes" role="group" aria-label="EARNINGS SCOPE">
          {EARN_SCOPES.map((s) => (
            <Tip key={s.scope} help={SCOPE_HELP[s.scope]} button>
              <button type="button" className="touch-target" aria-pressed={scope === s.scope} onClick={() => choose(s.scope)}>
                {s.label}
              </button>
            </Tip>
          ))}
        </div>
        <div className="earn-actions">
          <Tip help="earn.history" button>
            <button type="button" className="touch-target" onClick={onOpenHistory}>
              HISTORY
            </button>
          </Tip>
          <Tip help="earn.archive" button>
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
          </Tip>
          {toggle}
        </div>
      </div>
      {between !== null && <p className="label earn-between">{between}</p>}
      <div className="earn-cards">
        <Card label="EARNED" help="earn.earned" sub={e.earnedEstimated ? <span className="amber">≈ INCLUDES REWARDS NOT PAID YET</span> : undefined}>
          {earned}
        </Card>
        <Card label="STILL TO EARN" help="earn.toEarn" sub={e.toEarnUnknown > 0 ? <span className="amber">+ {e.toEarnUnknown} WITHOUT A REWARD</span> : undefined}>
          <b>{auecText(e.toEarn)}</b>
          <span className="unit"> aUEC</span>
        </Card>
        <Card label="DELIVERED" help="earn.delivered">
          <b>{e.scu}</b>
          <span className="unit"> SCU</span> · <b>{e.boxes}</b>
          <span className="unit"> BOX</span>
        </Card>
        <Card
          label="TIME"
          help="earn.time"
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
          help="earn.flown"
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
      {banners}
    </section>
  )
}
