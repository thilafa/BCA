import { Tip } from '../../help/Tip'
import { CargoMark } from '../CargoMark'
import type { CargoEntry } from './stopView'

export interface CargoChipsProps {
  /** the commodities on view, in mark order (holdCargo) */
  entries: CargoEntry[]
  /** the pinned commodity's key; undefined when no commodity is pinned */
  pinned?: string
  /** the pointer entered (`on`) or left a chip */
  onHover: (key: string, on: boolean, pointerType: string) => void
  /** a click or tap: pins the commodity, or unpins it when pinned */
  onToggle: (key: string) => void
}

/**
 * What is inside the boxes on view, as a one-line strip between the hold toolbar and the 3D view (never over the
 * canvas): a chip per commodity with its cargo mark, name, SCU total and box count. No colour swatch: colour means
 * destination. Hovering a chip brightens its boxes; a click pins them. Chips that do not fit are reached by
 * scrolling the strip sideways; it never wraps.
 */
export function CargoChips({ entries, pinned, onHover, onToggle }: CargoChipsProps): React.JSX.Element | null {
  if (entries.length === 0) return null
  return (
    <nav className="cargo-strip" aria-label="Cargo">
      <Tip help="hold.cargo">
        <span className="label cargo-strip-label">CARGO</span>
      </Tip>
      {entries.map((e) => {
        const on = pinned === e.key
        const boxes = `${e.count} ${e.count === 1 ? 'BOX' : 'BOXES'}`
        return (
          <button
            key={e.key}
            type="button"
            className={`hold-chip${on ? ' on' : ''}`}
            aria-pressed={on}
            title={`${e.mark} · ${e.name} · ${e.scu} SCU · ${boxes}`}
            onPointerEnter={(ev) => onHover(e.key, true, ev.pointerType)}
            onPointerLeave={(ev) => onHover(e.key, false, ev.pointerType)}
            onClick={() => onToggle(e.key)}
          >
            <CargoMark mark={e.mark} commodity={e.name} />
            <span className="hold-chip-name">{e.name}</span>
            <span className="hold-chip-scu mono">{e.scu} SCU</span>
            <span className="hold-chip-count mono">{e.count}</span>
          </button>
        )
      })}
    </nav>
  )
}
