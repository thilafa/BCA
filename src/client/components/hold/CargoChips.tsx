import { Tip } from '../../help/Tip'
import { CargoMark } from '../CargoMark'
import { ColorBySwitch } from './ColorBySwitch'
import { cargoColorVar, type ColorBy } from './colorBy'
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
  /** what a box's colour means: in CARGO the chips are the colour legend */
  colorBy: ColorBy
  /** the run's commodity colours (commodityColors) */
  colors: ReadonlyMap<string, number>
  onColorBy: (next: ColorBy) => void
  /** false: the COLOR BY switch sits elsewhere (the Hold's toolbar row) and the strip holds the chips only */
  colorSwitch?: boolean
}

/**
 * The strip between the hold toolbar and the 3D view (the Hold screen floats it over the canvas, below its toolbar, and
 * puts COLOR BY in the toolbar row): the COLOR BY switch, then what is inside
 * the boxes on view, a chip per commodity with its cargo mark, name, SCU total and box count (none while no box is on
 * view). In COLOR BY CARGO each chip leads with its commodity's colour swatch (the legend); in LOCATION it has none,
 * colour means destination. Hovering a chip brightens its boxes; a click pins them. Chips that do not fit are reached
 * by scrolling the strip sideways; it never wraps.
 */
export function CargoChips({ entries, pinned, onHover, onToggle, colorBy, colors, onColorBy, colorSwitch = true }: CargoChipsProps): React.JSX.Element | null {
  if (!colorSwitch && entries.length === 0) return null
  return (
    <nav className="cargo-strip" aria-label="Cargo">
      {colorSwitch && <ColorBySwitch value={colorBy} onChange={onColorBy} />}
      {entries.length > 0 && (
        <Tip help="hold.cargo">
          <span className="label cargo-strip-label">CARGO</span>
        </Tip>
      )}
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
            {colorBy === 'cargo' && (
              <span className={`hold-chip-swatch${colors.has(e.key) ? '' : ' unknown'}`} style={{ background: cargoColorVar(colors, e.key) }} />
            )}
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
