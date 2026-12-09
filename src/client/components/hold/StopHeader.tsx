import type { Location } from '@core/data/reference'
import type { PlanStop } from '@core/plan/buildPlan'
import { ElevatorBadge } from '../ElevatorBadge'

export interface StopHeaderProps {
  stops: PlanStop[]
  /** the stop shown */
  index: number
  /** the stop the owner is at or heading to; later stops are a preview */
  nextIndex: number
  locationById: Map<string, Location>
  /** the place of a stop held in place of the next stop (§5.7): the first position names it, marked HELD */
  heldAt?: string | null
  onSelect: (index: number) => void
  /**
   * ▶ on the next stop: STOP DONE behind the FINISH check (spec stop-advance §3.1); absent (a held stop, just
   * confirmed), ▶ only previews the stop after it
   */
  onFinish?: () => void
}

/**
 * STOP n / N, the location, its system, a strip of the remaining stops and arrows to browse them. ◀ is view only; ▶ on
 * the next stop finishes it (behind the FINISH check), on a preview it previews the stop after. Every stop in the
 * strip is still ahead: only the one on view is marked, never earlier ones as done (spec §2.6).
 */
export function StopHeader({ stops, index, nextIndex, locationById, heldAt = null, onSelect, onFinish }: StopHeaderProps): React.JSX.Element {
  const stop = stops[index]!
  const preview = index !== nextIndex
  // the held stop stands in the next stop's place; later positions show the route as it is
  const held = !preview && heldAt !== null
  const shownId = held ? heldAt : stop.locationId
  const location = locationById.get(shownId)
  const finishes = !preview && onFinish !== undefined
  return (
    <header className="stop-header panel">
      <button type="button" className="touch-target" aria-label="Previous stop (view only)" title="VIEW ONLY" disabled={index <= nextIndex} onClick={() => onSelect(index - 1)}>
        ◀
      </button>
      <div className="stop-heading">
        <span className="label mono">
          STOP {index + 1} / {stops.length}
          {preview && <span className="preview-tag">PREVIEW</span>}
          {held && <span className="preview-tag">HELD</span>}
        </span>
        <strong className="stop-heading-name">{location?.name ?? shownId}</strong>
        <span className="label">{location?.system?.toUpperCase() ?? 'UNKNOWN SYSTEM'}</span>
      </div>
      <ol className="stop-strip" aria-label="Stops">
        {stops.map((s, i) => (
          <li key={`${i}-${s.locationId}`} className={i === index ? 'on' : ''} aria-current={i === index ? 'step' : undefined} />
        ))}
      </ol>
      {/* the elevator is the route stop's: not shown for another place held in its position */}
      {shownId === stop.locationId && <ElevatorBadge has={stop.hasElevator} />}
      <button
        type="button"
        className="touch-target"
        aria-label={finishes ? 'Finish this stop' : 'Next stop'}
        disabled={!finishes && index >= stops.length - 1}
        onClick={() => (finishes ? onFinish!() : onSelect(index + 1))}
      >
        ▶
      </button>
    </header>
  )
}
