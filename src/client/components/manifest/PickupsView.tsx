import { LocationCard } from '../LocationCard'
import { locationColorVar } from '../locationColors'
import { ScuAmount } from './ContractsView'
import { UNMATCHED, type PickupGroupModel } from './manifestModel'

/** What is still to collect, by pickup location, in the order the route reaches them. */
export function PickupsView({ groups }: { groups: PickupGroupModel[] }): React.JSX.Element {
  return (
    <div className="manifest-groups">
      {groups.map((g) => {
        const unmatched = g.key === UNMATCHED
        return (
          <section
            key={g.key}
            className={`dest-group pickup-group ${unmatched ? 'unmatched' : ''}`.trim()}
            style={{ '--tag': unmatched ? 'var(--amber)' : locationColorVar(g.key) } as React.CSSProperties} aria-label={`${g.name} · TO COLLECT ${g.scu} SCU`}>
            <header className="dest-head">
              <LocationCard heading name={g.name} system={g.system} locationId={unmatched ? null : g.key} unmatched={unmatched} next={g.isNext} elevator={g.hasElevator === true} />
              <span className="dest-meta label">TO COLLECT</span>
              <strong className="dest-total mono">{g.scu} SCU</strong>
              {g.estimated && <span className="est-badge amber mono">EST</span>}
            </header>
            <table>
              <thead>
                <tr>
                  {['CONTRACT', 'COMMODITY', 'SCU', 'DESTINATION'].map((h) => (
                    <th key={h} className="label">
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {g.rows.map((r) => (
                  <tr key={r.legId} aria-label={`${r.contractTitle} ${r.commodity}`}>
                    <td className="mono">{r.contractTitle}</td>
                    <td>{r.commodity}</td>
                    <td className="mono">
                      <ScuAmount scu={r.scu} kind={r.kind} />
                    </td>
                    <td>
                      {r.destinationUnmatched || r.destination === null ? (
                        <span className="dest-chip amber">{`→ ${r.destinationName ?? 'UNMATCHED'}`}</span>
                      ) : (
                        <span className="dest-chip" style={{ '--tag': locationColorVar(r.destination) } as React.CSSProperties}>
                          {`→ ${r.destinationName}`}
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        )
      })}
    </div>
  )
}
