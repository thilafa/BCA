import type { Location } from '@core/data/reference'
import type { AppState } from '@core/model/types'
import { codeOf } from '@core/model/commodityCodes'
import { objectivePickup, soleLeg } from '@core/model/legs'
import { CargoMark } from '../CargoMark'
import { LocationCard } from '../LocationCard'
import { locationColorVar } from '../locationColors'
import { Stepper } from '../Stepper'
import { UNMATCHED, objectiveUserEdited, formatBoxes, parseConflictPath, unknownLegCount, type DestinationGroup, type ObjectiveRow } from './manifestModel'

export interface ManifestTableProps {
  groups: DestinationGroup[]
  state: AppState
  locations: Map<string, Location>
  boxes: Map<string, number[]>
  /** the run's cargo marks (commodityCodes): each row wears its commodity's before the name */
  codes: ReadonlyMap<string, string>
  /** objective id whose SCU is being edited inline */
  editing: string | null
  onEditScu: (objectiveId: string | null) => void
  onCommitScu: (row: ObjectiveRow, value: number) => void
  onOpenFix: (contractId: string) => void
  /** opens the contract detail panel */
  onOpenDetail: (contractId: string) => void
}

/** Pill variants: ABOARD cyan filled, EDITED amber filled, PLANNED cyan outline, NO MATCH amber outline + glyph. */
function statusOf(row: ObjectiveRow, state: AppState): { text: string; cls: string } {
  const o = row.objective
  if (row.conflictFields.size > 0) return { text: 'CONFLICT', cls: 'conflict' }
  if (row.destinationUnmatched || row.pickupUnmatched) return { text: 'NO MATCH', cls: 'unmatched' }
  if ((state.delivered[o.id] ?? 0) >= o.scuTotal) return { text: 'DONE', cls: 'done' }
  if ((state.aboard[o.id] ?? 0) > 0) return { text: 'ABOARD', cls: 'aboard' }
  if (objectiveUserEdited(row.contract, o.id)) return { text: 'EDITED', cls: 'edited' }
  return { text: 'PLANNED', cls: 'planned' }
}

const colorOf = (id: string): React.CSSProperties => ({ '--tag': locationColorVar(id) }) as React.CSSProperties

function Row({ row, state, locations, boxes, codes, editing, onEditScu, onCommitScu, onOpenFix, onOpenDetail }: ManifestTableProps & { row: ObjectiveRow }): React.JSX.Element {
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
  // a matched pickup wears its location's color, like a destination
  const pickupColored = pickup !== null && !row.pickupUnmatched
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
      <td className={amberIf('commodity')}>
        <CargoMark mark={codeOf(codes, o.commodity)} commodity={o.commodity} />
        {o.commodity}
      </td>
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
        {maxBoxUnknown && (
          <span className="box-chip mono amber">
            MAX BOX <span className="value-missing" aria-label="NOT KNOWN">—</span>
          </span>
        )}
      </td>
      <td
        className={`mono ${row.pickupUnmatched ? 'amber' : ''} ${amberIf('pickup')} ${pickupColored ? 'pickup-loc' : ''}`}
        style={pickupColored ? colorOf(pickup!) : undefined}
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
            style={{ '--tag': g.key === UNMATCHED ? 'var(--amber)' : locationColorVar(g.key) } as React.CSSProperties}
          >
            <header className="dest-head">
              <LocationCard
                heading
                name={title}
                system={loc?.system ?? null}
                locationId={g.key === UNMATCHED ? null : g.key}
                unmatched={g.key === UNMATCHED}
                elevator={loc ? (props.state.elevatorOverrides[loc.id] ?? loc.hasElevator) : false}
              />
              <span className="dest-meta label">
                {g.contractCount} {g.contractCount === 1 ? 'CONTRACT' : 'CONTRACTS'}
              </span>
              <strong className="dest-total mono">{g.scu} SCU</strong>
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
