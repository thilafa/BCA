// SHOW IN HOLD's side panel (spec 2026-12-07-past-stops §5.3, P2, P8): what a done stop loaded, as it is now — the
// boxes still aboard and where they go, then the boxes already delivered, where and when. Display-only.
import { useId } from 'react'
import type { Location } from '@core/data/reference'
import { codeOf } from '@core/model/commodityCodes'
import type { PastStopView } from '@core/model/pastStops'
import type { Contract } from '@core/model/types'
import { CargoMark } from '../CargoMark'
import { aboardText, deliveredText, partText } from '../route/pastStopText'

export interface PastStopPanelProps {
  view: PastStopView
  /** boxes aboard right now, by objective id */
  boxesAboard: ReadonlyMap<string, number>
  contracts: Record<string, Contract>
  codes: ReadonlyMap<string, string>
  locationById: ReadonlyMap<string, Location>
}

export function PastStopPanel({ view, boxesAboard, contracts, codes, locationById }: PastStopPanelProps): React.JSX.Element {
  const loadedId = useId()
  const deliveredId = useId()
  const destinations = new Map(Object.values(contracts).flatMap((c) => c.objectives.map((o) => [o.id, o.destination] as const)))
  // still aboard: by its boxes, or by its SCU when no box of it is counted (no hold plan for it)
  const aboard = view.after.filter((a) => (boxesAboard.get(a.objectiveId) ?? 0) > 0 || a.aboardScu > 0)
  const delivered = view.after.flatMap((a) => a.delivered.map((d, k) => ({ a, d, key: `${a.objectiveId}|${k}` })))
  return (
    <div className="panel past-stop-panel">
      <section aria-labelledby={loadedId}>
        <h3 id={loadedId} className="past-stop-title">
          LOADED HERE
        </h3>
        {aboard.length === 0 ? (
          <p className="past-stop-none mono">—</p>
        ) : (
          <ul className="past-stop-lines">
            {aboard.map((a) => {
              const part = partText(a)
              return (
                <li key={a.objectiveId} className="past-stop-line">
                  <CargoMark mark={codeOf(codes, a.commodity)} commodity={a.commodity} />
                  <span className="mono">{aboardText(boxesAboard.get(a.objectiveId) ?? 0, a.aboardScu, destinations.get(a.objectiveId) ?? null, locationById)}</span>
                  {part && <span className="past-stop-part mono">{part}</span>}
                </li>
              )
            })}
          </ul>
        )}
      </section>
      <section aria-labelledby={deliveredId}>
        <h3 id={deliveredId} className="past-stop-title">
          ALREADY DELIVERED
        </h3>
        {delivered.length === 0 ? (
          <p className="past-stop-none mono">—</p>
        ) : (
          <ul className="past-stop-lines">
            {delivered.map(({ a, d, key }) => (
              <li key={key} className="past-stop-line gone">
                <CargoMark mark={codeOf(codes, a.commodity)} commodity={a.commodity} />
                <span className="mono">{deliveredText(d, locationById)}</span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  )
}
