import type { PlanStop } from '@core/plan/buildPlan'

export interface HoldTimelineProps {
  stops: PlanStop[]
  /** null when no ship is selected */
  capacity: number | null
}

const clamp01 = (n: number): number => Math.min(1, Math.max(0, n))

/** A compact row of equal-width bars, one per stop: how full the hold is after that stop, stop number below. */
export function HoldTimeline({ stops, capacity }: HoldTimelineProps): React.JSX.Element {
  return (
    <section className="hold-timeline" aria-label="Hold timeline">
      <h2 className="label">HOLD AFTER EACH STOP</h2>
      <ol className="hold-bars">
        {stops.map((s, i) => {
          const pct = capacity === null ? 0 : clamp01(s.loadPct)
          const flag = s.flags.includes('near-full') ? 'near-full' : s.flags.includes('near-empty') ? 'near-empty' : ''
          return (
            <li
              key={`${i}-${s.locationId}`}
              className={`hold-bar ${flag}`.trim()}
              data-testid="hold-bar"
              title={capacity === null ? `Stop ${i + 1}` : `Stop ${i + 1}: ${s.loadAfter} / ${capacity} SCU`}
            >
              <span className="hold-track">
                <span className="hold-fill" style={{ height: `${pct * 100}%` }} />
              </span>
              <span className="hold-index mono">{i + 1}</span>
              <span className="hold-pct mono">{capacity === null ? '—' : `${Math.round(pct * 100)}%`}</span>
            </li>
          )
        })}
      </ol>
      {capacity === null && <p className="label amber">NO SHIP SELECTED</p>}
    </section>
  )
}
