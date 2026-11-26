import type { Location } from '@core/data/reference'
import type { AppState } from '@core/model/types'
import { objectivePickup, soleLeg } from '@core/model/legs'
import { ElevatorBadge } from '../ElevatorBadge'
import { Stepper } from '../Stepper'
import { UNMATCHED, destinationColor, formatBoxes, parseConflictPath, unknownLegCount, type DestinationGroup, type ObjectiveRow } from './manifestModel'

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
  /** opens the contract detail panel */
  onOpenDetail: (contractId: string) => void
}

/**
 * The owner corrected a value of a log/reader contract's objective. A contract the owner created by
 * hand is user-origin throughout, so nothing on it counts as an edit.
 */
const userEdited = (row: ObjectiveRow): boolean =>
  row.contract.origin !== 'user' &&
  Object.entries(row.contract.provenance).some(([path, p]) => p.origin === 'user' && parseConflictPath(path).objectiveId === row.objective.id)

/** Pill variants: ABOARD cyan filled, EDITED amber filled, PLANNED cyan outline, NO MATCH amber outline + glyph. */
function statusOf(row: ObjectiveRow, state: AppState): { text: string; cls: string } {
  const o = row.objective
  if (row.conflictFields.size > 0) return { text: 'CONFLICT', cls: 'conflict' }
  if (row.destinationUnmatched || row.pickupUnmatched) return { text: 'NO MATCH', cls: 'unmatched' }
  if ((state.delivered[o.id] ?? 0) >= o.scuTotal) return { text: 'DONE', cls: 'done' }
  if ((state.aboard[o.id] ?? 0) > 0) return { text: 'ABOARD', cls: 'aboard' }
  if (userEdited(row)) return { text: 'EDITED', cls: 'edited' }
  return { text: 'PLANNED', cls: 'planned' }
}

const colorOf = (id: string): React.CSSProperties => ({ '--tag': `var(--dest-${destinationColor(id)})` }) as React.CSSProperties

function Row({ row, state, locations, boxes, editing, onEditScu, onCommitScu, onOpenFix, onOpenDetail, destinations }: ManifestTableProps & { row: ObjectiveRow; destinations: Set<string> }): React.JSX.Element {
  const o = row.objective
  const delivered = state.delivered[o.id] ?? 0
  const moved = delivered + (state.aboard[o.id] ?? 0)
  const status = statusOf(row, state)
  const amberIf = (field: string): string => (row.conflictFields.has(field) ? 'amber' : '')
  const pickup = objectivePickup(o)
  const pickupName = pickup ? (locations.get(pickup)?.name ?? pickup) : null
  const pickups = o.pickups.length
  const unknownLegs = unknownLegCount(o)
  const maxBoxUnknown = row.contract.maxBoxSize === null
  // a pickup that is also a destination in this run wears that destination's color
  const pickupIsDest = pickup !== null && !row.pickupUnmatched && destinations.has(pickup)
  return (
    <tr>
      <td>
        <button type="button" className={`cell-btn touch-target ${amberIf('title')}`} aria-label={`Fix contract ${row.contract.title}`} onClick={() => onOpenFix(row.contract.id)}>
          {row.contract.title}
        </button>
        {row.contract.objectives.length > 1 && (
          <button type="button" className="chip touch-target mono" onClick={() => onOpenDetail(row.contract.id)}>
            {row.contract.objectives.length} DROP-OFFS
          </button>
        )}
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
            <b className="scu-picked">{delivered}</b>
            <span className="scu-total"> / {o.scuTotal}</span>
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
      <td
        className={`mono ${row.pickupUnmatched ? 'amber' : ''} ${amberIf('pickup')} ${pickupIsDest ? 'pickup-dest' : ''}`}
        style={pickupIsDest ? colorOf(pickup!) : undefined}
      >
        {pickups > 1 ? (
          <>
            <button type="button" className="cell-btn touch-target mono" onClick={() => onOpenDetail(row.contract.id)}>
              {pickups} PICKUPS
            </button>
            {unknownLegs > 0 && (
              <button type="button" className="chip amber touch-target mono" title="Pickup amounts not known yet" onClick={() => onOpenDetail(row.contract.id)}>
                {unknownLegs} ?
              </button>
            )}
          </>
        ) : (
          (pickupName ?? soleLeg(o)?.rawLocation ?? '—')
        )}
      </td>
      <td>
        <span className={`status ${status.cls}`}>{status.text}</span>
      </td>
    </tr>
  )
}

export function ManifestTable(props: ManifestTableProps): React.JSX.Element {
  const { groups, locations } = props
  const destinations = new Set(groups.map((g) => g.key).filter((k) => k !== UNMATCHED))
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
              <h2 className={`dest-name ${g.key === UNMATCHED ? 'amber' : ''}`.trim()}>{title}</h2>
              <span className="dest-meta label">
                {g.contractCount} {g.contractCount === 1 ? 'CONTRACT' : 'CONTRACTS'}
              </span>
              <strong className="dest-total mono">{g.scu} SCU</strong>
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
                  <Row key={r.objective.id} {...props} destinations={destinations} row={r} />
                ))}
              </tbody>
            </table>
          </section>
        )
      })}
    </div>
  )
}
