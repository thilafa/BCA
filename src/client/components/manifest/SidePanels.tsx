import type { Location } from '@core/data/reference'
import type { PlanStop } from '@core/plan/buildPlan'
import { locationColorVar } from '../locationColors'
import { UNMATCHED, stopColor, type LoadSegment, type RunSummary } from './manifestModel'

const colorVar = (key: string): string => (key === UNMATCHED ? 'var(--amber)' : locationColorVar(key))

export interface HoldLoadProps {
  load: number
  capacity: number
  segments: LoadSegment[]
  locations: Map<string, Location>
  /** the load's range when estimates are involved (PlanStop.loadRange) */
  range?: { min: number; max: number }
  /** the worst case would not fit (PlanStop.mayNotFit) */
  mayNotFit?: boolean
  /** the title row's right end: the ship button (HoldShipPicker) */
  ship?: React.ReactNode
}

/**
 * The hold after the next stop, by destination. Over the grid the bar is full and outlined red, with
 * the SCU off it below.
 */
export function HoldLoad({ load, capacity, segments, locations, range, mayNotFit = false, ship }: HoldLoadProps): React.JSX.Element {
  const over = Math.max(0, load - capacity)
  // over the grid the segments share the whole bar
  const scale = Math.max(capacity, load)
  const pct = (scu: number): number => (scale > 0 ? Math.min(100, (scu / scale) * 100) : 0)
  return (
    <section className="panel side-panel" aria-label="HOLD LOAD">
      <div className="hold-load-head">
        <h2 className="label">HOLD LOAD</h2>
        {ship}
      </div>
      <p className="big mono">
        <strong className="load-picked">{load}</strong>
        <span className="load-cap"> / {capacity} SCU</span>
      </p>
      {(range && range.max > range.min) || mayNotFit ? (
        <p className="load-range mono">
          {range && range.max > range.min && (
            <span className="amber">
              {range.min}–{range.max} SCU
            </span>
          )}
          {mayNotFit && <span className="chip amber">MAY NOT FIT</span>}
        </p>
      ) : null}
      <div className={`load-bar${over > 0 ? ' over' : ''}`} role="img" aria-label={`${load} of ${capacity} SCU`}>
        {segments.map((s) => (
          <span key={s.key} className="load-seg mono" style={{ width: `${pct(s.scu)}%`, background: colorVar(s.key) }}>
            <span className="load-seg-text">{s.scu}</span>
          </span>
        ))}
      </div>
      {over > 0 && (
        <p className="load-over red-text mono" title={`+${over} SCU OFF-GRID AFTER THIS STOP`}>
          +{over} SCU OFF-GRID
        </p>
      )}
      <ul className="legend">
        {segments.map((s) => (
          <li key={s.key} className="mono">
            <i className="swatch" style={{ background: colorVar(s.key) }} />
            <span>{s.key === UNMATCHED ? 'NO DESTINATION MATCH' : (locations.get(s.key)?.name ?? s.key)}</span>
            <span>{s.scu} SCU</span>
          </li>
        ))}
        <li className="mono">
          <i className="swatch empty" />
          <span>FREE</span>
          <span>{Math.max(0, capacity - load)} SCU</span>
        </li>
      </ul>
    </section>
  )
}

export interface RunPanelProps {
  summary: RunSummary
  /** the stop to head for; the NEXT STOP card is left out without one */
  next?: PlanStop | null
  locations?: Map<string, Location>
}

/** Value, then its small unit. */
const RUN_UNIT = /^(.*?)(?: (aUEC|Gm))?$/

export function RunPanel({ summary, next = null, locations }: RunPanelProps): React.JSX.Element {
  const nextColor = next ? stopColor(next) : null
  // Polish 4 (M11): the route still ahead; what it pays is the earnings summary's STILL TO EARN
  const rows: [string, string][] = [
    ['STOPS', String(summary.stops)],
    ['DISTANCE', `${summary.gm.toFixed(1)} Gm`],
    ['BOXES', String(summary.boxes)]
  ]
  return (
    <section className="panel side-panel" aria-label="ROUTE AHEAD">
      <h2 className="label">ROUTE AHEAD</h2>
      <dl className="run-rows">
        {rows.map(([k, v]) => {
          const [, value, unit] = RUN_UNIT.exec(v)!
          return (
            <div key={k}>
              <dt className="label">{k}</dt>
              <dd className="mono">
                <span className="run-value">{value}</span>
                {unit && <span className="run-unit"> {unit}</span>}
              </dd>
            </div>
          )
        })}
      </dl>
      {next && (
        <div className="next-card" style={{ '--tag': nextColor } as React.CSSProperties}>
          <span className="label">NEXT STOP</span>
          <strong className="next-card-name">{locations?.get(next.locationId)?.name ?? next.locationId}</strong>
          <span className="chip-row">
            <span className={`chip-pick mono ${next.picks.length === 0 ? 'zero' : ''}`.trim()}>PICK {next.picks.length}</span>
            <span className={`chip-drop mono ${next.drops.length === 0 ? 'zero' : ''}`.trim()}>DROP {next.drops.length}</span>
          </span>
        </div>
      )}
    </section>
  )
}
