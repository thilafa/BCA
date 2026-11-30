import type { Location } from '@core/data/reference'
import type { LogHint, LogNote } from '@core/log/stopConfirm'
import type { PlanView } from '@core/plan/buildPlan'
import { qtText, type QtEstimate } from '@core/plan/qt'
import { Tip } from '../../help/Tip'
import { useDismissed } from '../banners'
import { ElevatorBadge } from '../ElevatorBadge'
import { stopColor } from '../manifest/manifestModel'
import { LogHintLines } from './LogHintLines'
import { logNoteText, startSource, sumScu } from './routeModel'
import { useNow } from './useNow'

const METHOD_LABEL: Record<PlanView['method'], string> = { exact: 'EXACT', heuristic: 'HEURISTIC', manual: 'MANUAL', empty: '—' }

export interface RouteHeaderProps {
  plan: PlanView
  locationById: Map<string, Location>
  manual: boolean
  busy: boolean
  /** shown instead of the next stop when the plan has none */
  emptyText: string
  onStopDone: () => void
  onAuto: () => void
  onManual: () => void
  /** the next stop's GAME LOG lines (Polish 2 §1) */
  logHints?: LogHint[]
  onConfirmHint?: (hint: LogHint) => void
  /** the game log's completions that belong to no stop: muted notes, nothing to tap (Polish 2 §1) */
  logNotes?: LogNote[]
  /** where the route starts (Polish 3): its name (null: not set) and who set it (AppState.currentLocationSet) */
  start?: { name: string | null; set: { origin: 'log' | 'user'; at: string } | null }
  /** START NOT SET · SET: opens the START row's picker */
  onSetStart?: () => void
  /** the remaining route's estimated quantum travel time (Polish 3) */
  qtTotal?: QtEstimate | null
  /** a leg has no estimate: the total is a lower bound (≈ 8+ MIN) */
  qtPartial?: boolean
}

/** The next stop, the run's totals and the order controls; red banners while cargo is off the grid. */
export function RouteHeader(props: RouteHeaderProps): React.JSX.Element {
  const { plan } = props
  // route warnings: DISMISS hides one on this device until it changes (useDismissed)
  const live: Record<string, string> = {}
  if (plan.offGridScu > 0) live.offGrid = String(plan.offGridScu)
  if (plan.overflowForced) live.overflow = props.manual ? 'manual' : 'auto'
  const pending = useDismissed('route-header', live)
  const dismiss = (key: string): React.JSX.Element => (
    <button type="button" className="touch-target" onClick={() => pending.dismiss(key)}>
      DISMISS
    </button>
  )
  return (
    <>
      <RouteHeaderBody {...props} />
      {plan.offGridScu > 0 && !pending.isDismissed('offGrid') && (
        <div className="banner red" role="alert">
          <span>OFF-GRID — DROP FIRST</span>
          {dismiss('offGrid')}
        </div>
      )}
      {plan.overflowForced && !pending.isDismissed('overflow') && (
        <div className="banner red" role="alert">
          <span>NO ROUTE WITHOUT LOADING OVER THE GRID</span>
          {/* in MANUAL mode the owner's order is the cause, not the absence of a route */}
          {props.manual && <span className="banner-note">YOUR ORDER LOADS OVER THE GRID</span>}
          {dismiss('overflow')}
        </div>
      )}
    </>
  )
}

function RouteHeaderBody({ plan, locationById, manual, busy, emptyText, onStopDone, onAuto, onManual, logHints = [], onConfirmHint, logNotes = [], start, onSetStart, qtTotal = null, qtPartial = false }: RouteHeaderProps): React.JSX.Element {
  const next = plan.nextStop
  return (
    <header className={`route-header panel${logHints.length + logNotes.length > 0 ? ' has-log' : ''}`}>
      <div className="next-stop">
        <span className="label">NEXT STOP</span>
        {next ? (
          <>
            <span className="next-title">
              <strong className="next-name" title={locationById.get(next.locationId)?.name ?? next.locationId}>
                {locationById.get(next.locationId)?.name ?? next.locationId}
              </strong>
              {start && start.name !== null && <StartFrom name={start.name} set={start.set} />}
            </span>
            {start && start.name === null && <StartNotSet onSetStart={onSetStart} />}
            <span className="chip-row mono">
              <span className={`chip-pick ${next.picks.length === 0 ? 'zero' : ''}`.trim()} title={`PICK ${next.picks.length} (${sumScu(next.picks)} SCU)`}>
                PICK {next.picks.length} ({sumScu(next.picks)} SCU)
              </span>
              <span
                className={`chip-drop ${next.drops.length === 0 ? 'zero' : ''}`.trim()}
                style={next.drops.length > 0 ? ({ '--tag': stopColor(next) } as React.CSSProperties) : undefined}
                title={`DROP ${next.drops.length} (${sumScu(next.drops)} SCU)`}
              >
                DROP {next.drops.length} ({sumScu(next.drops)} SCU)
              </span>
            </span>
            <ElevatorBadge has={next.hasElevator} />
          </>
        ) : (
          <strong className="next-name">{emptyText}</strong>
        )}
      </div>
      <div className="route-totals mono">
        <span className="total">
          <span className="total-value">{plan.stopCount}</span> <span className="total-label label">STOPS</span>
        </span>
        <span className="total">
          <span className="total-value">
            {plan.travelGm.toFixed(1)} <span className="run-unit">Gm</span>
          </span>
          <span className="total-label label">DISTANCE</span>
        </span>
        <span className="total">
          <Tip help="route.method">
            <span className="total-value">{METHOD_LABEL[plan.method]}</span>
          </Tip>{' '}
          <span className="total-label label">ROUTE</span>
        </span>
        {qtTotal && (
          <span className="total qt-total" title={qtTotal.learned ? 'Estimated from your own jumps with this ship' : 'Default estimate: no jumps learned for this ship yet'}>
            <span className="total-value">
              {qtTotal.learned ? '≈' : <span className="amber">≈</span>} {qtText(qtTotal.seconds, qtPartial)}
            </span>{' '}
            <span className="total-label label">QT</span>
          </span>
        )}
      </div>
      <Tip help="route.stopDone" button>
        <button type="button" className="primary touch-target stop-done" disabled={!next || busy} onClick={onStopDone}>
          STOP DONE
        </button>
      </Tip>
      <div className="segmented order-toggle" role="group" aria-label="Order mode">
        <Tip help="route.autoOrder" button>
          <button type="button" className={`touch-target ${manual ? '' : 'on'}`} aria-pressed={!manual} onClick={onAuto}>
            AUTO-ORDER
          </button>
        </Tip>
        <Tip help="route.manual" button>
          <button type="button" className={`touch-target ${manual ? 'on' : ''}`} aria-pressed={manual} onClick={onManual} disabled={plan.stops.length === 0}>
            MANUAL
          </button>
        </Tip>
      </div>
      {next && onConfirmHint && <LogHintLines hints={logHints} busy={busy} onConfirm={onConfirmHint} />}
      {logNotes.length > 0 && (
        <div className="log-notes">
          {logNotes.map((note) => (
            <p key={note.keys.join(' ')} className="log-note" title={note.commodities.join(' · ')}>
              {logNoteText(note)}
            </p>
          ))}
        </div>
      )}
    </header>
  )
}

/**
 * Under the next stop's name, muted: FROM <START> and how the start was set (the log's age, refreshed each minute,
 * amber CHECK START past 30 minutes; SET BY YOU) (Polish 3).
 */
function StartFrom({ name, set }: { name: string; set: { origin: 'log' | 'user'; at: string } | null }): React.JSX.Element {
  const source = startSource(set, useNow())
  const sourceText = source?.origin === 'user' ? ' · SET BY YOU' : source?.origin === 'log' && source.age !== null ? ` · ${source.age}${source.stale ? ' · CHECK START' : ''}` : ''
  return (
    <span className="next-from label" title={`FROM ${name.toUpperCase()}${sourceText}`}>
      FROM {name.toUpperCase()}
      {source?.origin === 'user' && ' · SET BY YOU'}
      {source?.origin === 'log' && source.age !== null && (source.stale ? <span className="amber"> · {source.age} · CHECK START</span> : ` · ${source.age}`)}
    </span>
  )
}

/**
 * Next to the next stop's name: amber START NOT SET and a 56 px SET, which opens the START row's picker. Beside
 * the name, not under it, so the header row (already 56 px for STOP DONE) keeps its height (Polish 3).
 */
function StartNotSet({ onSetStart }: { onSetStart?: () => void }): React.JSX.Element {
  return (
    <span className="next-from start-unset label">
      <span className="amber">START NOT SET</span>
      {' · '}
      <button type="button" className="touch-target start-set" aria-label="SET START" onClick={onSetStart}>
        SET
      </button>
    </span>
  )
}
