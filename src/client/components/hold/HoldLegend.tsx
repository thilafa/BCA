import { destinationColor } from '../manifest/manifestModel'
import type { LegendEntry } from './stopView'

/** Canvas-corner key: the floor scale and one color swatch per destination on view. */
export function HoldLegend({ entries }: { entries: LegendEntry[] }): React.JSX.Element {
  return (
    <aside className="hold-legend" aria-label="Hold legend">
      <p className="hold-legend-scale mono">1 SQUARE = 1 SCU</p>
      {entries.length > 0 && (
        <>
          <p className="label">DESTINATION</p>
          <ul>
            {entries.map((e) => (
              <li key={e.key ?? 'unknown'}>
                <span
                  className={`hold-legend-swatch${e.key === null ? ' unknown' : ''}`}
                  style={{ background: e.key === null ? 'var(--dest-unknown)' : `var(--dest-${destinationColor(e.key)})` }}
                />
                {e.name}
                {e.here && ' (THIS STOP)'}
              </li>
            ))}
          </ul>
        </>
      )}
    </aside>
  )
}
