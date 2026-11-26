import type { Location } from '@core/data/reference'
import type { PlanView } from '@core/plan/buildPlan'
import { ElevatorBadge } from '../ElevatorBadge'
import { sumScu } from './routeModel'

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
}

export function RouteHeader({ plan, locationById, manual, busy, emptyText, onStopDone, onAuto, onManual }: RouteHeaderProps): React.JSX.Element {
  const next = plan.nextStop
  return (
    <header className="route-header panel">
      <div className="next-stop">
        <span className="label">NEXT STOP</span>
        {next ? (
          <>
            <strong className="next-name">{locationById.get(next.locationId)?.name ?? next.locationId}</strong>
            <span className="mono">
              PICK {next.picks.length} ({sumScu(next.picks)} SCU) · DROP {next.drops.length} ({sumScu(next.drops)} SCU)
            </span>
            <ElevatorBadge has={next.hasElevator} />
          </>
        ) : (
          <strong className="next-name">{emptyText}</strong>
        )}
      </div>
      <div className="route-totals mono">
        <span>{plan.stopCount} STOPS</span>
        <span>{plan.travelGm.toFixed(1)} Gm</span>
        <span>{METHOD_LABEL[plan.method]}</span>
      </div>
      <button type="button" className="primary touch-target stop-done" disabled={!next || busy} onClick={onStopDone}>
        STOP DONE
      </button>
      <div className="segmented order-toggle" role="group" aria-label="Order mode">
        <button type="button" className={`touch-target ${manual ? '' : 'on'}`} aria-pressed={!manual} onClick={onAuto}>
          AUTO-ORDER
        </button>
        <button type="button" className={`touch-target ${manual ? 'on' : ''}`} aria-pressed={manual} onClick={onManual} disabled={plan.stops.length === 0}>
          MANUAL
        </button>
      </div>
    </header>
  )
}
