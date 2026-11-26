import { destinationColor } from '../manifest/manifestModel'
import { scuOf, type BoxInfo } from './stopView'

export interface ChecklistRow extends BoxInfo {
  /** number shown on the row and on the box in 3D */
  badge: number
}

export interface StopChecklistProps {
  title: 'UNLOAD HERE' | 'LOAD HERE'
  rows: ChecklistRow[]
  /** CSS color of the SCU total (the stop's destination color for unloads); bone when absent */
  totalColor?: string
  checked: Set<string>
  /** preview of a later stop: nothing to tick yet */
  disabled: boolean
  selected: string | null
  onToggle: (boxId: string) => void
  /** tapping a row body highlights its box in 3D */
  onSelect: (boxId: string) => void
  /** opens the contract detail panel of a row's contract */
  onOpenContract?: (contractId: string) => void
  /** an OFF-GRID toggle on the rows whose box is aboard */
  offGrid?: OffGridToggles
}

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

/** A row's body: what the box is; tapping it selects the box in 3D. */
function RowBody({ row: r, selected, onSelect }: { row: ChecklistRow; selected: string | null; onSelect: (boxId: string) => void }): React.JSX.Element {
  return (
    <button type="button" className="check-body touch-target" aria-pressed={selected === r.id} onClick={() => onSelect(r.id)}>
      <span className="order-badge mono">{r.badge}</span>
      <span className="size-pill mono">{r.size} SCU</span>
      <span>· {r.commodity}</span>
      <span className="mono">· {r.contract}</span>
      {r.destId === null ? (
        <span className="amber">→ {r.destination ?? 'UNKNOWN DESTINATION'}</span>
      ) : (
        <span style={{ color: `var(--dest-${destinationColor(r.destId)})` }}>→ {r.destination}</span>
      )}
    </button>
  )
}

export interface OffGridListProps {
  /** the boxes off the grid on arrival, by pad slot (badge = slot + 1) */
  rows: ChecklistRow[]
  /** off-grid boxes that fit on the grid again after the stop (HoldStep.moveBack) */
  moveBack: ChecklistRow[]
  selected: string | null
  onSelect: (boxId: string) => void
  toggles: OffGridToggles
}

/**
 * The boxes aboard off the grid, each with its toggle, and MOVE BACK TO GRID: the ones that fit on
 * the grid again. A suggestion: a box the owner keeps off the grid goes back with one tap; one off
 * it because the hold was full is placed on the grid by the next plan.
 */
export function OffGridList({ rows, moveBack, selected, onSelect, toggles }: OffGridListProps): React.JSX.Element {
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
                <RowBody row={r} selected={selected} onSelect={onSelect} />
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
                <RowBody row={r} selected={selected} onSelect={onSelect} />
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

/** One box per row: a big checkbox (really pulled / loaded) and a body that selects the box in 3D. */
export function StopChecklist({ title, rows, totalColor, checked, disabled, selected, onToggle, onSelect, onOpenContract, offGrid }: StopChecklistProps): React.JSX.Element {
  const verb = title === 'UNLOAD HERE' ? 'Unloaded' : 'Loaded'
  return (
    <section className="checklist panel" aria-label={title}>
      <h2 className="checklist-title">
        {title} · {rows.length} {rows.length === 1 ? 'BOX' : 'BOXES'} ·{' '}
        <span className="checklist-total mono" style={totalColor ? { color: totalColor } : undefined}>
          {scuOf(rows)} SCU
        </span>
      </h2>
      {rows.length === 0 ? (
        <p className="label">NOTHING TO {title === 'UNLOAD HERE' ? 'UNLOAD' : 'LOAD'}</p>
      ) : (
        <ul className="checklist-rows">
          {rows.map((r) => {
            const on = checked.has(r.id)
            return (
              <li key={r.id} className={`check-row${on ? '' : ' off'}${selected === r.id ? ' selected' : ''}`}>
                <label className="check-hit touch-target">
                  <input
                    type="checkbox"
                    className="check-box"
                    checked={on}
                    disabled={disabled}
                    aria-label={`${verb} box ${r.badge} ${r.commodity}`}
                    onChange={() => onToggle(r.id)}
                  />
                </label>
                <RowBody row={r} selected={selected} onSelect={onSelect} />
                {offGrid && <OffGridToggle row={r} toggles={offGrid} />}
                {onOpenContract && r.contractId !== '' && (
                  <button type="button" className="check-contract touch-target" aria-label={`Open contract ${r.contract}`} onClick={() => onOpenContract(r.contractId)}>
                    ⓘ
                  </button>
                )}
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}
