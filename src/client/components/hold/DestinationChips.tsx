import { locationColorVar } from '../locationColors'
import { UNKNOWN_LETTER } from './dropGroups'
import type { LegendEntry } from './stopView'

export interface DestinationChipsProps {
  /** the destinations on view, in drop order (holdLegend) */
  entries: LegendEntry[]
  /** the pinned destination (null: the unknown one); undefined when no destination is pinned */
  pinned?: string | null
  /** the pointer entered (`on`) or left a chip */
  onHover: (key: string | null, on: boolean, pointerType: string) => void
  /** a click or tap: pins the destination, or unpins it when pinned */
  onToggle: (key: string | null) => void
}

/**
 * The hold's destination legend, over the 3D view's top-left corner: a chip per destination on view with its colour,
 * letter, name and box count, the next drop-off marked NEXT. Hovering a chip brightens its boxes; a click pins them.
 * Only the chips take the pointer: the rest of the overlay lets drags through to the canvas.
 */
export function DestinationChips({ entries, pinned, onHover, onToggle }: DestinationChipsProps): React.JSX.Element | null {
  if (entries.length === 0) return null
  return (
    <nav className="hold-chips" aria-label="Destinations">
      {entries.map((e) => {
        const on = pinned !== undefined && pinned === e.key
        // an unknown or unlettered destination shows no letter, as on the pad chips: a chip never asks a question
        const letter = e.letter === UNKNOWN_LETTER ? null : e.letter
        const boxes = `${e.count} ${e.count === 1 ? 'BOX' : 'BOXES'}`
        return (
          <button
            key={e.key ?? 'unknown'}
            type="button"
            className={`hold-chip${on ? ' on' : ''}`}
            aria-pressed={on}
            title={`${letter ? `${letter} · ` : ''}${e.name} · ${boxes}${e.next ? ' · NEXT DROP-OFF' : ''}`}
            onPointerEnter={(ev) => onHover(e.key, true, ev.pointerType)}
            onPointerLeave={(ev) => onHover(e.key, false, ev.pointerType)}
            onClick={() => onToggle(e.key)}
          >
            <span
              className={`hold-chip-swatch${e.key === null ? ' unknown' : ''}`}
              style={{ background: e.key === null ? 'var(--dest-unknown)' : locationColorVar(e.key) }}
            />
            {letter && <span className="hold-chip-letter mono">{letter}</span>}
            <span className="hold-chip-name">{e.name}</span>
            <span className="hold-chip-count mono">{e.count}</span>
            {e.next && <span className="hold-chip-next">NEXT</span>}
          </button>
        )
      })}
    </nav>
  )
}
