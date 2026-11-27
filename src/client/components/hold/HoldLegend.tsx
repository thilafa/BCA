import { locationColorVar } from '../locationColors'
import type { LegendEntry } from './stopView'

/**
 * Canvas-corner key: the floor scale and, per destination on view, its letter, color swatch and name. `credit`: the
 * ship hologram is shown, so its model's source is credited.
 */
export function HoldLegend({ entries, credit = false }: { entries: LegendEntry[]; credit?: boolean }): React.JSX.Element {
  return (
    <aside className="hold-legend" aria-label="Hold legend">
      <p className="hold-legend-scale mono">1 SQUARE = 1 SCU</p>
      {entries.length > 0 && (
        <>
          <p className="label">DESTINATION</p>
          <ul>
            {entries.map((e) => (
              <li key={e.key ?? 'unknown'}>
                <span className="hold-legend-letter mono">{e.letter}</span>
                <span
                  className={`hold-legend-swatch${e.key === null ? ' unknown' : ''}`}
                  style={{ background: e.key === null ? 'var(--dest-unknown)' : locationColorVar(e.key) }}
                />
                {e.name}
                {e.here && ' (THIS STOP)'}
              </li>
            ))}
          </ul>
        </>
      )}
      {credit && (
        <p className="hold-legend-credit">
          Ship model:{' '}
          <a href="https://fleetyards.net" target="_blank" rel="noreferrer">
            FleetYards.net
          </a>
        </p>
      )}
    </aside>
  )
}
