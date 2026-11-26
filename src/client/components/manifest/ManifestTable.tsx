import type { Location } from '@core/data/reference'
import type { AppState } from '@core/model/types'
import { ElevatorBadge } from '../ElevatorBadge'
import { Stepper } from '../Stepper'
import { UNMATCHED, destinationColor, formatBoxes, type DestinationGroup, type ObjectiveRow } from './manifestModel'

export interface ManifestTableProps {
  groups: DestinationGroup[]
  state: AppState
  locations: Map<string, Location>
  boxes: Map<string, number[]>
  /** objective id whose SCU is being edited inline */
  editing: string | null
  onEditScu: (objectiveId: string | null) => void
  onCommitScu: (row: ObjectiveRow, value: number) => void
  onOpenFix: (contractId: string) => void
}

function statusOf(row: ObjectiveRow, state: AppState): { text: string; cls: string } {
  const o = row.objective
  if (row.conflictFields.size > 0) return { text: 'CONFLICT', cls: 'amber' }
  if (row.destinationUnmatched || row.pickupUnmatched) return { text: 'NO MATCH', cls: 'amber' }
  if ((state.delivered[o.id] ?? 0) >= o.scuTotal) return { text: 'DONE', cls: 'done' }
  if ((state.aboard[o.id] ?? 0) > 0) return { text: 'ABOARD', cls: 'cyan' }
  return { text: 'PLANNED', cls: 'cyan' }
}

function Row({ row, state, locations, boxes, editing, onEditScu, onCommitScu, onOpenFix }: ManifestTableProps & { row: ObjectiveRow }): React.JSX.Element {
  const o = row.objective
  const delivered = state.delivered[o.id] ?? 0
  const moved = delivered + (state.aboard[o.id] ?? 0)
  const status = statusOf(row, state)
  const amberIf = (field: string): string => (row.conflictFields.has(field) ? 'amber' : '')
  const pickupName = o.pickup ? (locations.get(o.pickup)?.name ?? o.pickup) : null
  const maxBoxUnknown = row.contract.maxBoxSize === null
  return (
    <tr>
      <td>
        <button type="button" className={`cell-btn touch-target ${amberIf('title')}`} aria-label={`Fix contract ${row.contract.title}`} onClick={() => onOpenFix(row.contract.id)}>
          {row.contract.title}
        </button>
        {row.destinationUnmatched && <div className="mono amber raw">{o.rawDestination}</div>}
      </td>
      <td className={amberIf('commodity')}>{o.commodity}</td>
      <td>
        {editing === o.id ? (
          <span className="inline-edit">
            <Stepper
              label={`SCU ${o.commodity}`}
              value={o.scuTotal}
              min={Math.max(1, moved)}
              max={9999}
              step={1}
              amberWhenEdited
              onCommit={(v) => onCommitScu(row, v)}
            />
            <button type="button" className="touch-target" aria-label="Close editor" onClick={() => onEditScu(null)}>
              ✕
            </button>
          </span>
        ) : (
          <button
            type="button"
            className={`cell-btn touch-target mono ${amberIf('scuTotal')}`}
            aria-label={`Edit SCU ${o.commodity} ${delivered} of ${o.scuTotal}`}
            onClick={() => onEditScu(o.id)}
          >
            {delivered} / {o.scuTotal}
          </button>
        )}
      </td>
      <td className="boxes">
        {formatBoxes(boxes.get(o.id) ?? []).map((b) => (
          <span key={b} className={`box-chip mono ${maxBoxUnknown ? 'amber' : ''}`}>
            {b}
          </span>
        ))}
        {/* the split assumed 32 SCU boxes; the contract never said */}
        {maxBoxUnknown && <span className="box-chip mono amber">MAX BOX ?</span>}
      </td>
      <td className={`mono ${row.pickupUnmatched ? 'amber' : ''} ${amberIf('pickup')}`}>{pickupName ?? o.rawPickup ?? '—'}</td>
      <td>
        <span className={`status ${status.cls}`}>{status.text}</span>
      </td>
    </tr>
  )
}

export function ManifestTable(props: ManifestTableProps): React.JSX.Element {
  const { groups, locations } = props
  return (
    <div className="manifest-groups">
      {groups.map((g) => {
        const loc = g.key === UNMATCHED ? null : locations.get(g.key)
        const title = g.key === UNMATCHED ? UNMATCHED : (loc?.name ?? g.key)
        return (
          <section
            key={g.key}
            className="dest-group"
            aria-label={`${title} · ${g.contractCount} ${g.contractCount === 1 ? 'CONTRACT' : 'CONTRACTS'} · ${g.scu} SCU`}
            style={{ '--tag': g.key === UNMATCHED ? 'var(--amber)' : `var(--dest-${destinationColor(g.key)})` } as React.CSSProperties}
          >
            <header className="dest-head">
              <i className="swatch" />
              <h2 className={g.key === UNMATCHED ? 'amber' : ''}>{title}</h2>
              <span className="mono">
                {g.contractCount} {g.contractCount === 1 ? 'CONTRACT' : 'CONTRACTS'} · {g.scu} SCU
              </span>
              {loc && <ElevatorBadge has={props.state.elevatorOverrides[loc.id] ?? loc.hasElevator} />}
            </header>
            <table>
              <thead>
                <tr>
                  {['CONTRACT', 'COMMODITY', 'SCU', 'BOXES', 'PICKUP', 'STATUS'].map((h) => (
                    <th key={h} className="label">
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {g.rows.map((r) => (
                  <Row key={r.objective.id} {...props} row={r} />
                ))}
              </tbody>
            </table>
          </section>
        )
      })}
    </div>
  )
}
