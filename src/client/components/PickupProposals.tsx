import type { Location } from '@core/data/reference'
import { PLACEHOLDER_ASSUMED_NOTE } from '@core/reader/normalize'
import type { ProposedLegRow } from './readLegs'

const TAGS: Record<ProposedLegRow['kind'], string> = { known: 'ON THE CONTRACT', fills: 'FILLS A PICKUP', new: 'NEW PICKUP', unrecognized: 'NOT MATCHED', skipped: 'SKIPPED' }

/**
 * The pickup places a screen read lists for an objective, as APPLY would leave them: amber until applied
 * (or when the reader was unsure), with WAS <n> where an amount becomes unknown and, in plain words, an
 * amount that is not set because it would pass the contract total.
 */
export function PickupProposals({ rows, locations, onToggle }: { rows: ProposedLegRow[]; locations: Map<string, Location>; onToggle: (index: number) => void }): React.JSX.Element {
  return (
    <ul className="fix-legs" aria-label="Pickups from screen">
      {rows.map((r, j) => {
        const name = r.proposed.location === null ? null : (locations.get(r.proposed.location)?.name ?? r.proposed.location)
        const unsure = r.proposed.uncertain || r.kind === 'unrecognized' || r.disagrees || r.changes || r.was !== null
        const toggle = r.kind === 'skipped' ? 'KEEP' : r.changes ? 'SKIP' : null
        return (
          <li key={j} className={unsure ? 'amber' : ''}>
            <span className="mono">{name ?? `'${r.proposed.rawLocation ?? '?'}'`}</span> <span className="label">{TAGS[r.kind]}</span>{' '}
            <span className="mono">{r.scu === null ? '— SCU' : `${r.scu} SCU`}</span>
            {r.disagrees && <span className="was amber mono">SCREEN READ {r.proposed.scu}</span>}
            {r.was !== null && <span className="was amber mono">WAS {r.was}</span>}
            {r.proposed.assumed && r.kind !== 'skipped' && <span className="was amber mono">{PLACEHOLDER_ASSUMED_NOTE}</span>}
            {toggle && (
              <button type="button" className="touch-target" aria-label={`${toggle} ${name ?? r.proposed.rawLocation}`} onClick={() => onToggle(j)}>
                {toggle}
              </button>
            )}
            {r.over && (
              <span role="alert" className="amber">
                {r.over}
              </span>
            )}
          </li>
        )
      })}
    </ul>
  )
}
