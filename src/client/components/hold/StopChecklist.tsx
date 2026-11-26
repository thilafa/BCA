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
}

/** One box per row: a big checkbox (really pulled / loaded) and a body that selects the box in 3D. */
export function StopChecklist({ title, rows, totalColor, checked, disabled, selected, onToggle, onSelect, onOpenContract }: StopChecklistProps): React.JSX.Element {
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
