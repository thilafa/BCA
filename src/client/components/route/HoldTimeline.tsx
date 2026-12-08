import type { PlanStop } from '@core/plan/buildPlan'
import { loadText } from './routeModel'

export interface HoldTimelineProps {
  stops: PlanStop[]
  /** null when no ship is selected */
  capacity: number | null
}

const clamp01 = (n: number): number => Math.min(1, Math.max(0, n))

/** empty bars shown with no stops, so the box keeps its layout when the first contract arrives */
const PLACEHOLDER_BARS = 4

/**
 * A compact row of equal-width bars, one per stop: how full the hold is after that stop, stop number
 * below. The tooltip gives the load (its range when estimates are involved); a stop whose worst case
 * would not fit is outlined amber (MAY NOT FIT). The box is always present: with no stops it shows 4 empty dashed
 * bars, and with no ship selected NO SHIP SELECTED takes the bars' place (never an extra row).
 */
export function HoldTimeline({ stops, capacity }: HoldTimelineProps): React.JSX.Element {
  return (
    <section className="hold-timeline" aria-label="Hold timeline">
      <h2 className="label">HOLD AFTER EACH STOP</h2>
      {capacity === null ? (
        <p className="label amber hold-noship">NO SHIP SELECTED</p>
      ) : (
        <ol className="hold-bars">
          {stops.length === 0 &&
            Array.from({ length: PLACEHOLDER_BARS }, (_, i) => (
              <li key={`placeholder-${i}`} className="hold-bar placeholder" data-testid="hold-bar-placeholder" aria-hidden="true">
                <span className="hold-track" />
                <span className="hold-index mono">{i + 1}</span>
                <span className="hold-pct mono">—</span>
              </li>
            ))}
          {stops.map((s, i) => {
            const pct = clamp01(s.loadPct)
            const flag = s.flags.includes('near-full') ? 'near-full' : s.flags.includes('near-empty') ? 'near-empty' : ''
            return (
              <li
                key={`${i}-${s.locationId}`}
                className={['hold-bar', flag, s.mayNotFit ? 'may-not-fit' : ''].filter(Boolean).join(' ')}
                data-testid="hold-bar"
                title={`Stop ${i + 1}: ${loadText(s)} / ${capacity} SCU${s.mayNotFit ? ' · MAY NOT FIT' : ''}`}
              >
                <span className="hold-track">
                  <span className="hold-fill" style={{ height: `${pct * 100}%` }} />
                </span>
                <span className="hold-index mono">{i + 1}</span>
                <span className="hold-pct mono">{Math.round(pct * 100)}%</span>
              </li>
            )
          })}
        </ol>
      )}
    </section>
  )
}
