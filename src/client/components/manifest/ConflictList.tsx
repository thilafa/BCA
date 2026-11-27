import type { Location } from '@core/data/reference'
import type { Command, EditableField } from '@core/model/commands'
import type { Conflict, Contract } from '@core/model/types'
import { parseConflictPath } from './manifestModel'
import { auecText } from './runsModel'

export interface ConflictListProps {
  contract: Contract
  locations: Map<string, Location>
  disabled: boolean
  /** sends one user command; the caller shows any rejection */
  onResolve: (cmd: Command) => void
}

function show(field: string, value: unknown, locations: Map<string, Location>): string {
  if ((field === 'pickup' || field === 'destination') && typeof value === 'string') return locations.get(value)?.name ?? value
  if (field === 'reward' && typeof value === 'number') return auecText(value)
  return String(value ?? '—')
}

/**
 * Conflicts between a user value and incoming log/reader data. Either choice is a user write, which
 * also clears the conflict: "keep mine" re-writes the current value, "take incoming" writes the other.
 */
export function ConflictList({ contract, locations, disabled, onResolve }: ConflictListProps): React.JSX.Element | null {
  if (contract.conflicts.length === 0) return null
  const resolve = (c: Conflict, value: unknown): void => {
    const { objectiveId, field, legId } = parseConflictPath(c.path)
    if (legId !== undefined && objectiveId !== null) {
      onResolve(
        field === 'pickup'
          ? { type: 'leg.setLocation', origin: 'user', objectiveId, legId, location: value as string | null }
          : { type: 'leg.setScu', origin: 'user', objectiveId, legId, scu: value as number | null }
      )
      return
    }
    onResolve({ type: 'field.edit', origin: 'user', contractId: contract.id, objectiveId, field: field as EditableField, value })
  }
  return (
    <section className="conflicts" aria-label="CONFLICTS">
      <h3 className="label amber">CONFLICTS</h3>
      {contract.conflicts.map((c) => {
        const { field } = parseConflictPath(c.path)
        return (
          <div key={`${c.path}:${c.origin}`} className="conflict-row amber-edge">
            <span className="label">{field}</span>
            <span className="mono">
              MINE {show(field, c.current, locations)} · {c.origin.toUpperCase()} {show(field, c.incoming, locations)}
            </span>
            <button type="button" className="touch-target" disabled={disabled} onClick={() => resolve(c, c.current)}>
              KEEP MINE
            </button>
            <button type="button" className="touch-target" disabled={disabled} onClick={() => resolve(c, c.incoming)}>
              TAKE INCOMING
            </button>
          </div>
        )
      })}
    </section>
  )
}
