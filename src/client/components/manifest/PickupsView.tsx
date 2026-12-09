import { codeOf } from '@core/model/commodityCodes'
import { CargoMark } from '../CargoMark'
import { LocationCard } from '../LocationCard'
import { locationColorVar } from '../locationColors'
import { ScuAmount } from './ContractsView'
import { UNMATCHED, type PickupGroupModel } from './manifestModel'

export interface PickupsViewProps {
  groups: PickupGroupModel[]
  /** the run's cargo marks (commodityCodes): each row wears its commodity's before the name */
  codes: ReadonlyMap<string, string>
}

/** What is still to collect, by pickup location, in the order the route reaches them. */
export function PickupsView({ groups, codes }: PickupsViewProps): React.JSX.Element {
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
                    <td>
                      <CargoMark mark={codeOf(codes, r.commodity)} commodity={r.commodity} />
                      {r.commodity}
                    </td>
                    <td className="mono">
                      <ScuAmount scu={r.scu} kind={r.kind} />
                    </td>
                    <td>
                      {r.destinationUnmatched || r.destination === null ? (
                        <span className="dest-chip amber" title={r.destinationName ?? 'UNMATCHED'}>{`→ ${r.destinationName ?? 'UNMATCHED'}`}</span>
                      ) : (
                        <span className="dest-chip" title={r.destinationName ?? undefined} style={{ '--tag': locationColorVar(r.destination) } as React.CSSProperties}>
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
