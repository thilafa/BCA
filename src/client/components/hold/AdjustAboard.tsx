import type { Location } from '@core/data/reference'
import type { AppState } from '@core/model/types'
import { activeContracts } from '../manifest/manifestModel'
import { Stepper } from '../Stepper'

export interface AdjustAboardProps {
  state: AppState
  locationById: Map<string, Location>
  /** sends cargo.setAboard right away (a user command, undoable) */
  onSet: (objectiveId: string, scu: number) => void
  onClose: () => void
}

/** "Edit how much I picked up": the SCU aboard of every active objective with cargo aboard. */
export function AdjustAboard({ state, locationById, onSet, onClose }: AdjustAboardProps): React.JSX.Element {
  const rows = activeContracts(state).flatMap((c) =>
    c.objectives.filter((o) => (state.aboard[o.id] ?? 0) > 0).map((o) => ({ contract: c, objective: o }))
  )
  return (
    <aside className="drawer panel" role="dialog" aria-label="Adjust aboard">
      <header className="drawer-head">
        <h2>ADJUST ABOARD</h2>
        <button type="button" className="touch-target" aria-label="Close" onClick={onClose}>
          ✕
        </button>
      </header>
      <div className="drawer-body">
        {rows.length === 0 && <p className="label">NO CARGO ABOARD</p>}
        {rows.map(({ contract, objective: o }) => {
          const destination = o.destination === null ? (o.rawDestination ?? 'UNKNOWN DESTINATION') : (locationById.get(o.destination)?.name ?? o.destination)
          return (
            <div key={o.id} className="fix-row">
              <span>
                {o.commodity} · <span className="mono">{contract.title}</span> → {destination}
              </span>
              <Stepper
                label={`Aboard SCU ${o.commodity} ${contract.title}`}
                value={state.aboard[o.id] ?? 0}
                min={0}
                max={o.scuTotal - (state.delivered[o.id] ?? 0)}
                step={1}
                amberWhenEdited
                onCommit={(scu) => onSet(o.id, scu)}
              />
            </div>
          )
        })}
      </div>
      <footer className="drawer-foot">
        <button type="button" className="primary touch-target" onClick={onClose}>
          DONE
        </button>
      </footer>
    </aside>
  )
}
