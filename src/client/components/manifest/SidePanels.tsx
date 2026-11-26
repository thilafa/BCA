import type { Location } from '@core/data/reference'
import { UNMATCHED, destinationColor, type LoadSegment, type RunSummary } from './manifestModel'

const colorVar = (key: string): string => (key === UNMATCHED ? 'var(--amber)' : `var(--dest-${destinationColor(key)})`)

export interface HoldLoadProps {
  load: number
  capacity: number
  segments: LoadSegment[]
  locations: Map<string, Location>
}

export function HoldLoad({ load, capacity, segments, locations }: HoldLoadProps): React.JSX.Element {
  const pct = (scu: number): number => (capacity > 0 ? Math.min(100, (scu / capacity) * 100) : 0)
  return (
    <section className="panel side-panel" aria-label="HOLD LOAD">
      <h2 className="label">HOLD LOAD</h2>
      <p className="big mono">
        {load} / {capacity} SCU
      </p>
      <div className="load-bar" role="img" aria-label={`${load} of ${capacity} SCU`}>
        {segments.map((s) => (
          <span key={s.key} className="load-seg mono" style={{ width: `${pct(s.scu)}%`, background: colorVar(s.key) }}>
            {s.scu}
          </span>
        ))}
      </div>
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

export function RunPanel({ summary }: { summary: RunSummary }): React.JSX.Element {
  const rows: [string, string][] = [
    ['REWARD', summary.reward === null ? '—' : `${summary.reward.toLocaleString('en-US')} aUEC`],
    ['STOPS', String(summary.stops)],
    ['DISTANCE', `${summary.gm.toFixed(1)} Gm`],
    ['BOXES', String(summary.boxes)]
  ]
  return (
    <section className="panel side-panel" aria-label="RUN">
      <h2 className="label">RUN</h2>
      <dl className="run-rows">
        {rows.map(([k, v]) => (
          <div key={k}>
            <dt className="label">{k}</dt>
            <dd className="mono">{v}</dd>
          </div>
        ))}
      </dl>
    </section>
  )
}
