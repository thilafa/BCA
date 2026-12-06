// A letter badge pinned on each pad that holds cargo (RK-R15): the destination's drop letter, in its location colour,
// in the LOAD/UNLOAD lists' own letter square (`group-letter`); a pad with several destinations shows their letters
// joined with `·` in drop order. It stays on the pad's top centre (a plain Html anchor, no outward push or edge clamp)
// and is hidden when that point is behind the camera. Always display-only (RK-R8): it never takes the pointer from the
// boxes under it; it is on while the destination chips pin or hover one of its destinations.
import { bayCtx } from '@core/hold/frame'
import type { Bay } from '@core/hold/types'
import { locationColorVar } from '../locationColors'
import { UNKNOWN_LETTER } from './dropGroups'
import { UNKNOWN_DESTINATION } from './stopView'
import { rotateXYZ, type BayTransform, type Vec3 } from './holdGeometry'
import { HoldHtml } from './HoldHtml'

/** what the title of a pad holding more than one destination begins with */
export const MIXED = 'MIXED'

/** A pad's destination: its colour key (null: unknown), drop letter and name. */
export interface PadDest {
  key: string | null
  letter: string
  name: string
}

/** a pad's destinations in drop order: the legend's unknown entry, or each place's letter and name */
export function padDests(places: readonly (string | null)[], letters: ReadonlyMap<string, string>, nameOf: (id: string) => string): PadDest[] {
  return places.map((place) =>
    place === null
      ? { key: null, letter: UNKNOWN_LETTER, name: UNKNOWN_DESTINATION }
      : { key: place, letter: letters.get(place) ?? UNKNOWN_LETTER, name: nameOf(place) }
  )
}

/** One pad's badge: its destinations in drop order and where it stands (scene space). */
export interface PadChip {
  bayId: string
  dests: PadDest[]
  anchor: Vec3
}

/** The top centre of a bay as drawn (its transform): where its badge is pinned. */
export function padAnchor(bay: Bay, { position, rotation }: BayTransform): Vec3 {
  const { up, upFlip } = bayCtx(bay, 0)
  const axis = up === 'x' ? 0 : up === 'y' ? 1 : 2
  const half = (up === 'x' ? bay.w : up === 'y' ? bay.h : bay.l) / 2
  const unit: Vec3 = [0, 0, 0]
  // the floor lies at -half along the up axis, +half when it is flipped: the top is the other face
  unit[axis] = upFlip ? -1 : 1
  const out = rotateXYZ(unit, rotation)
  return [0, 1, 2].map((i) => position[i]! + out[i]! * half) as Vec3
}

/** the badge's title, for mouse hover: the full name, or `MIXED: <name> · <name>` */
export function padTitle(dests: readonly PadDest[]): string {
  const names = dests.map((d) => d.name).join(' · ')
  return dests.length > 1 ? `${MIXED}: ${names}` : names
}

export interface PadChipLabelProps {
  /** the pad's destinations, in drop order */
  dests: PadDest[]
  /** the destination pinned or hovered on the destination chips: a badge holding it is on */
  highlight?: string | null
}

/**
 * The badge itself: one letter square per destination, in its location colour, `·` between them. An unknown or
 * unlettered destination is a square with no text: a badge never asks a question. Always display-only (RK-R8).
 */
export function PadChipLabel({ dests, highlight }: PadChipLabelProps): React.JSX.Element {
  const on = highlight !== undefined && highlight !== null && dests.some((d) => d.key === highlight)
  return (
    <span className={`pad-chip static${on ? ' on' : ''}`} title={padTitle(dests)}>
      {dests.map((d, i) => (
        <span key={d.key ?? '\u0000unknown'} className="pad-chip-part">
          {i > 0 && (
            <span className="pad-chip-sep" aria-hidden="true">
              ·
            </span>
          )}
          <span
            className={`group-letter pad-badge mono${d.key === null ? ' unknown' : ''}`}
            style={{ background: d.key === null ? 'var(--dest-unknown)' : locationColorVar(d.key) }}
          >
            {d.letter === UNKNOWN_LETTER ? '' : d.letter}
          </span>
        </span>
      ))}
    </span>
  )
}

export interface PadChipsProps {
  pads: PadChip[]
  /** the destination pinned or hovered on the destination chips */
  highlight?: string | null
}

/** A display-only letter badge pinned on every pad that holds cargo. */
export function PadChips({ pads, highlight }: PadChipsProps): React.JSX.Element {
  return (
    <>
      {pads.map((pad) => (
        <HoldHtml key={pad.bayId} position={pad.anchor} center zIndexRange={[10, 0]}>
          <PadChipLabel dests={pad.dests} highlight={highlight} />
        </HoldHtml>
      ))}
    </>
  )
}
