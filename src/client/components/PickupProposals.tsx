import type { Location } from '@core/data/reference'
import type { ProposedLegRow } from './readLegs'

const TAGS: Record<ProposedLegRow['kind'], string> = { known: 'ON THE CONTRACT', fills: 'FILLS A PICKUP', new: 'NEW PICKUP', unrecognized: 'NOT MATCHED' }

/**
 * The pickup places a screen read lists for an objective, as APPLY would leave them: amber until applied
 * (or when the reader was unsure), red where an amount would pass the contract total.
 */
export function PickupProposals({ rows, locations }: { rows: ProposedLegRow[]; locations: Map<string, Location> }): React.JSX.Element {
  return (
    <ul className="fix-legs" aria-label="Pickups from screen">
      {rows.map((r, j) => {
        const name = r.proposed.location === null ? null : (locations.get(r.proposed.location)?.name ?? r.proposed.location)
        const unsure = r.proposed.uncertain || r.kind === 'unrecognized' || r.disagrees || r.changes
        return (
          <li key={j} className={unsure ? 'amber' : ''}>
            <span className="mono">{name ?? `'${r.proposed.rawLocation ?? '?'}'`}</span> <span className="label">{TAGS[r.kind]}</span>{' '}
            <span className="mono">{r.scu === null ? '— SCU' : `${r.scu} SCU`}</span>
            {r.disagrees && <span className="was amber mono">SCREEN READ {r.proposed.scu}</span>}
            {r.over && (
              <span role="alert" className="red-text">
                {r.over}
              </span>
            )}
          </li>
        )
      })}
    </ul>
  )
}
