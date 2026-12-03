import { useEffect, useRef, useState } from 'react'
import { codeOf } from '@core/model/commodityCodes'
import { CargoMark } from '../CargoMark'
import { locationColorVar } from '../locationColors'
import { groupCheck, type CheckGroup } from './dropGroups'
import { scuOf, type BoxInfo } from './stopView'

export interface ChecklistRow extends BoxInfo {
  /** shown on the row: an unload's pull order, `A1`… within its group for a load, the pad slot off the grid */
  badge: string
}

export interface StopChecklistProps {
  title: 'UNLOAD HERE' | 'LOAD HERE'
  /** the stop's boxes by drop-off (loads) or by contract (unloads), each group collapsed until tapped */
  groups: CheckGroup<ChecklistRow>[]
  /** the run's cargo marks (commodityCodes): each box row wears its commodity's before the name */
  codes: ReadonlyMap<string, string>
  checked: Set<string>
  /** preview of a later stop: nothing to tick yet */
  disabled: boolean
  selected: string | null
  onToggle: (boxId: string) => void
  /** a group's check: the whole group ticked, or unticked when it was all ticked */
  onToggleGroup: (boxIds: string[]) => void
  /** tapping a box row's body highlights its box in 3D */
  onSelect: (boxId: string) => void
  /** opens the contract detail panel of a row's contract */
  onOpenContract?: (contractId: string) => void
  /** an OFF-GRID toggle on the rows whose box is aboard */
  offGrid?: OffGridToggles
  /** a group opened (selected: its boxes pinned in 3D) or closed (unpinned) */
  onGroupOpen?: (key: string, open: boolean) => void
  /** the pointer entered (`on`) or left a group's row or one box row: its boxes brighten in 3D meanwhile */
  onHover?: (target: RowTarget, on: boolean, pointerType: string) => void
}

/** A hovered row: a whole group (by key) or one box (by id). */
export type RowTarget = { group: string } | { box: string }

/** Where the boxes aboard are, for the OFF-GRID toggle; `onToggle` asks for the box off (true) or back on the grid. */
export interface OffGridToggles {
  /** box ids aboard now: only they can be toggled */
  aboard: Set<string>
  /** kept off the grid by the owner */
  toggled: Set<string>
  /** off the grid because the hold is full: shown, not toggled */
  auto: Set<string>
  disabled: boolean
  onToggle: (boxId: string, offGrid: boolean) => void
}

/** A box's OFF-GRID toggle, pressed while it is off the grid; one off it because the hold is full cannot be put back by hand. */
function OffGridToggle({ row, toggles }: { row: ChecklistRow; toggles: OffGridToggles }): React.JSX.Element | null {
  if (!toggles.aboard.has(row.id)) return null
  const mine = toggles.toggled.has(row.id)
  const on = mine || toggles.auto.has(row.id)
  return (
    <button
      type="button"
      className={`offgrid-toggle touch-target${on ? ' on' : ''}`}
      aria-pressed={on}
      aria-label={`Off-grid box ${row.badge} ${row.commodity}`}
      disabled={toggles.disabled || (on && !mine)}
      onClick={() => toggles.onToggle(row.id, !mine)}
    >
      OFF-GRID
    </button>
  )
}

/** A destination in its color, amber when unknown. */
function Destination({ destId, name }: { destId: string | null; name: string | null }): React.JSX.Element {
  return destId === null ? (
    <span className="amber" title={name ?? 'UNKNOWN DESTINATION'}>→ {name ?? 'UNKNOWN DESTINATION'}</span>
  ) : (
    <span style={{ color: locationColorVar(destId) }} title={name ?? undefined}>
      → {name}
    </span>
  )
}

/**
 * A row's body: what the box is, its cargo mark before its commodity; tapping it selects the box in 3D. Inside a
 * group the destination is the group's.
 */
function RowBody({ row: r, codes, selected, onSelect, destination = true }: { row: ChecklistRow; codes: ReadonlyMap<string, string>; selected: string | null; onSelect: (boxId: string) => void; destination?: boolean }): React.JSX.Element {
  return (
    <button type="button" className="check-body touch-target" aria-pressed={selected === r.id} onClick={() => onSelect(r.id)}>
      <span className="order-badge mono">{r.badge}</span>
      <span className="size-pill mono">{r.size} SCU</span>
      <span>
        · <CargoMark mark={codeOf(codes, r.commodity)} commodity={r.commodity} />
        {r.commodity}
      </span>
      <span className="mono">· {r.contract}</span>
      {destination && <Destination destId={r.destId} name={r.destination} />}
    </button>
  )
}

/** The check of a whole group: ticked when all its boxes are, indeterminate when only some are. */
function GroupCheck({ state, label, disabled, onChange }: { state: 'all' | 'some' | 'none'; label: string; disabled: boolean; onChange: () => void }): React.JSX.Element {
  const ref = useRef<HTMLInputElement>(null)
  useEffect(() => {
    if (ref.current) ref.current.indeterminate = state === 'some'
  }, [state])
  return (
    <label className="check-hit touch-target">
      <input ref={ref} type="checkbox" className="check-box" checked={state === 'all'} disabled={disabled} aria-label={label} onChange={onChange} />
    </label>
  )
}

/** One box row inside an open group: its check, what it is, its OFF-GRID toggle and its contract button. */
function BoxRow({ row: r, codes, verb, on, disabled, selected, onToggle, onSelect, onOpenContract, offGrid, onHover }: {
  row: ChecklistRow
  codes: ReadonlyMap<string, string>
  verb: string
  on: boolean
  disabled: boolean
  selected: string | null
  onToggle: (boxId: string) => void
  onSelect: (boxId: string) => void
  onOpenContract?: (contractId: string) => void
  offGrid?: OffGridToggles
  onHover?: StopChecklistProps['onHover']
}): React.JSX.Element {
  return (
    <li
      className={`check-row${on ? '' : ' off'}${selected === r.id ? ' selected' : ''}`}
      onPointerEnter={onHover && ((e) => onHover({ box: r.id }, true, e.pointerType))}
      onPointerLeave={onHover && ((e) => onHover({ box: r.id }, false, e.pointerType))}
    >
      <label className="check-hit touch-target">
        <input type="checkbox" className="check-box" checked={on} disabled={disabled} aria-label={`${verb} box ${r.badge} ${r.commodity}`} onChange={() => onToggle(r.id)} />
      </label>
      <RowBody row={r} codes={codes} selected={selected} onSelect={onSelect} destination={false} />
      {offGrid && <OffGridToggle row={r} toggles={offGrid} />}
      {onOpenContract && r.contractId !== '' && (
        <button type="button" className="check-contract touch-target" aria-label={`Open contract ${r.contract}`} onClick={() => onOpenContract(r.contractId)}>
          ⓘ
        </button>
      )}
    </li>
  )
}

export interface OffGridListProps {
  /** the boxes off the grid on arrival, by pad slot (badge = slot + 1) */
  rows: ChecklistRow[]
  /** off-grid boxes that fit on the grid again after the stop (HoldStep.moveBack) */
  moveBack: ChecklistRow[]
  /** the run's cargo marks (commodityCodes): each row wears its commodity's before the name */
  codes: ReadonlyMap<string, string>
  selected: string | null
  onSelect: (boxId: string) => void
  toggles: OffGridToggles
}

/**
 * The boxes aboard off the grid, each with its toggle, and MOVE BACK TO GRID: the ones that fit on
 * the grid again. A suggestion: a box the owner keeps off the grid goes back with one tap; one off
 * it because the hold was full is placed on the grid by the next plan.
 */
export function OffGridList({ rows, moveBack, codes, selected, onSelect, toggles }: OffGridListProps): React.JSX.Element {
  return (
    <>
      {rows.length > 0 && (
        <section className="checklist panel offgrid-list" aria-label="OFF-GRID">
          <h2 className="checklist-title red-text">
            OFF-GRID · {rows.length} {rows.length === 1 ? 'BOX' : 'BOXES'} · <span className="checklist-total mono">{scuOf(rows)} SCU</span>
          </h2>
          <ul className="checklist-rows">
            {rows.map((r) => (
              <li key={r.id} className={`check-row${selected === r.id ? ' selected' : ''}`}>
                <RowBody row={r} codes={codes} selected={selected} onSelect={onSelect} />
                <OffGridToggle row={r} toggles={toggles} />
              </li>
            ))}
          </ul>
        </section>
      )}
      {moveBack.length > 0 && (
        <section className="checklist panel" aria-label="MOVE BACK TO GRID">
          <h2 className="checklist-title">MOVE BACK TO GRID</h2>
          <ul className="checklist-rows">
            {moveBack.map((r) => (
              <li key={r.id} className={`check-row${selected === r.id ? ' selected' : ''}`}>
                <RowBody row={r} codes={codes} selected={selected} onSelect={onSelect} />
                {toggles.toggled.has(r.id) && (
                  <button type="button" className="touch-target" disabled={toggles.disabled} onClick={() => toggles.onToggle(r.id, false)}>
                    MOVE BACK TO GRID
                  </button>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  )
}

/**
 * The stop's boxes in groups: one row per drop-off (LOAD HERE) or contract (UNLOAD HERE) with the
 * destination's color bar and letter, the sizes and one check for the whole group. Tapping the row
 * opens its boxes, each with its own check for partial loading.
 */
export function StopChecklist({ title, groups, codes, checked, disabled, selected, onToggle, onToggleGroup, onSelect, onOpenContract, offGrid, onGroupOpen, onHover }: StopChecklistProps): React.JSX.Element {
  const verb = title === 'UNLOAD HERE' ? 'Unloaded' : 'Loaded'
  const [open, setOpen] = useState<ReadonlySet<string>>(() => new Set())
  const flip = (key: string): void => {
    const opening = !open.has(key)
    setOpen((o) => {
      const next = new Set(o)
      if (opening) next.add(key)
      else next.delete(key)
      return next
    })
    onGroupOpen?.(key, opening)
  }
  const rows = groups.flatMap((g) => g.rows)
  return (
    <section className="checklist panel" aria-label={title}>
      <h2 className="checklist-title">
        {title} · {rows.length} {rows.length === 1 ? 'BOX' : 'BOXES'} ·{' '}
        {/* UNLOAD and LOAD read their totals alike: bone, a zero muted */}
        <span className={`checklist-total mono${scuOf(rows) === 0 ? ' zero' : ''}`}>
          {scuOf(rows)} SCU
        </span>
      </h2>
      {rows.length === 0 ? (
        <p className="label">NOTHING TO {title === 'UNLOAD HERE' ? 'UNLOAD' : 'LOAD'}</p>
      ) : (
        <ul className="checklist-rows">
          {groups.map((g) => {
            const ids = g.rows.map((r) => r.id)
            const state = groupCheck(ids, checked)
            const expanded = open.has(g.key)
            const color = g.destId === null ? 'var(--dest-unknown)' : locationColorVar(g.destId)
            const name = g.contract ?? g.destination ?? 'UNKNOWN DESTINATION'
            return (
              <li key={g.key} className={`check-group${state === 'none' ? ' off' : ''}`} style={{ borderLeftColor: color }}>
                <div
                  className="check-group-row"
                  onPointerEnter={onHover && ((e) => onHover({ group: g.key }, true, e.pointerType))}
                  onPointerLeave={onHover && ((e) => onHover({ group: g.key }, false, e.pointerType))}
                >
                  <GroupCheck state={state} label={`${verb} group ${g.letter} ${name}`} disabled={disabled} onChange={() => onToggleGroup(ids)} />
                  <button type="button" className="check-group-body touch-target" aria-expanded={expanded} onClick={() => flip(g.key)}>
                    <span className="group-letter mono" style={{ background: color }}>
                      {g.letter}
                    </span>
                    <span className="group-text">
                      {g.contract !== null ? <span className="group-name mono" title={g.contract}>{g.contract}</span> : <Destination destId={g.destId} name={g.destination} />}
                      <span className="group-sizes mono">{g.summary}</span>
                    </span>
                    <span className="group-chevron" aria-hidden="true">
                      {expanded ? '▾' : '▸'}
                    </span>
                  </button>
                </div>
                {expanded && (
                  <ul className="checklist-rows group-rows">
                    {g.rows.map((r) => (
                      <BoxRow
                        key={r.id}
                        row={r}
                        codes={codes}
                        verb={verb}
                        on={checked.has(r.id)}
                        disabled={disabled}
                        selected={selected}
                        onToggle={onToggle}
                        onSelect={onSelect}
                        onOpenContract={onOpenContract}
                        offGrid={offGrid}
                        onHover={onHover}
                      />
                    ))}
                  </ul>
                )}
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}
