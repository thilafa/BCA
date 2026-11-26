import { useState } from 'react'
import type { Location } from '@core/data/reference'
import type { AppState } from '@core/model/types'
import { activeContracts } from '../manifest/manifestModel'
import { Stepper } from '../Stepper'
import { HoldDrawer } from './HoldDrawer'

export interface AdjustAboardProps {
  state: AppState
  locationById: Map<string, Location>
  /** sends cargo.setAboard right away (a user command, undoable) */
  onSet: (objectiveId: string, scu: number) => void
  onClose: () => void
}

/** objectives with SCU still to deliver: aboard can be anything from 0 to that */
const openObjectiveIds = (state: AppState): string[] =>
  activeContracts(state).flatMap((c) => c.objectives.filter((o) => o.scuTotal - (state.delivered[o.id] ?? 0) > 0).map((o) => o.id))

/**
 * "Edit how much I picked up": the SCU aboard of every active objective not fully delivered, so a
 * pickup the log missed (aboard 0) can be entered. The rows are fixed when the drawer opens, so a
 * row set to 0 (or delivered meanwhile) stays put while the owner works.
 */
export function AdjustAboard({ state, locationById, onSet, onClose }: AdjustAboardProps): React.JSX.Element {
  const [ids] = useState(() => openObjectiveIds(state))
  const rows = activeContracts(state).flatMap((c) => c.objectives.filter((o) => ids.includes(o.id)).map((o) => ({ contract: c, objective: o })))
  return (
    <HoldDrawer title="ADJUST ABOARD" label="Adjust aboard" onClose={onClose}>
      {rows.length === 0 && <p className="label">NO OPEN OBJECTIVES</p>}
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
              max={Math.max(0, o.scuTotal - (state.delivered[o.id] ?? 0))}
              step={1}
              amberWhenEdited
              onCommit={(scu) => onSet(o.id, scu)}
            />
          </div>
        )
      })}
    </HoldDrawer>
  )
}
