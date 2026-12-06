// A destination chip floating above each pad that holds cargo (§7): the destination chips' own look (DestinationChips)
// with the place's colour, letter and name, or MIXED for a pad holding more than one destination. A fixed size on
// screen, pushed up off its pad as the FRONT and RAMP chips are pushed off their marks (usePlacedChip). Always
// display-only (RK-R8): it never takes the pointer from the boxes under it; it is on while the destination chips
// pin or hover its destination.
import { bayCtx } from '@core/hold/frame'
import type { Bay } from '@core/hold/types'
import { locationColorVar } from '../locationColors'
import { UNKNOWN_LETTER } from './dropGroups'
import { UNKNOWN_DESTINATION } from './stopView'
import { rotateXYZ, type BayTransform, type Vec3 } from './holdGeometry'
import { HoldHtml } from './HoldHtml'
import { usePlacedChip } from './HoldMarks'

/** what a pad holding more than one destination says */
export const MIXED = 'MIXED'

/** the chip's anchor stands this far (cells) above the pad's top */
const LIFT = 0.3

/** A pad's one destination: its colour key (null: unknown), drop letter and name. */
export interface PadDest {
  key: string | null
  letter: string
  name: string
}

/** a pad's destination when its boxes go to one place: the legend's unknown entry, or the place's letter and name; null: MIXED */
export function padDest(places: readonly (string | null)[], letters: ReadonlyMap<string, string>, nameOf: (id: string) => string): PadDest | null {
  if (places.length !== 1) return null
  const only = places[0]!
  if (only === null) return { key: null, letter: UNKNOWN_LETTER, name: UNKNOWN_DESTINATION }
  return { key: only, letter: letters.get(only) ?? UNKNOWN_LETTER, name: nameOf(only) }
}

/** One pad's chip: its destination (null: MIXED), where it stands and the pad's up direction (scene space). */
export interface PadChip {
  bayId: string
  dest: PadDest | null
  anchor: Vec3
  out: Vec3
}

/** Above the top centre of a bay as drawn (its transform): the chip's anchor, and the bay's up direction. */
export function padAnchor(bay: Bay, { position, rotation }: BayTransform): { anchor: Vec3; out: Vec3 } {
  const { up, upFlip } = bayCtx(bay, 0)
  const axis = up === 'x' ? 0 : up === 'y' ? 1 : 2
  const half = (up === 'x' ? bay.w : up === 'y' ? bay.h : bay.l) / 2
  const unit: Vec3 = [0, 0, 0]
  // the floor lies at -half along the up axis, +half when it is flipped: the top is the other face
  unit[axis] = upFlip ? -1 : 1
  const out = rotateXYZ(unit, rotation)
  return { anchor: [0, 1, 2].map((i) => position[i]! + out[i]! * (half + LIFT)) as Vec3, out }
}

export interface PadChipLabelProps {
  /** the pad's one destination; null: MIXED */
  dest: PadDest | null
  /** the destination pinned or hovered on the destination chips: its pad chips are on */
  highlight?: string | null
  /** the chip's element, for placing it on screen */
  plate?: (el: HTMLElement | null) => void
}

/**
 * The chip itself, in the destination chip style: swatch, letter and name; MIXED alone. Always display-only (RK-R8):
 * it never takes the pointer from the boxes, the drag or the orbit under it; hover and pin live on the destination
 * chips, and a pad chip of the destination they point at is on.
 */
export function PadChipLabel({ dest, highlight, plate }: PadChipLabelProps): React.JSX.Element {
  if (!dest) {
    return (
      <span ref={plate} className="hold-chip pad-chip static" title={MIXED}>
        <span className="hold-chip-name">{MIXED}</span>
      </span>
    )
  }
  // an unknown or unlettered destination shows no letter: a chip never asks a question
  const letter = dest.letter === UNKNOWN_LETTER ? null : dest.letter
  const on = highlight !== undefined && highlight === dest.key
  return (
    <span ref={plate} className={`hold-chip pad-chip static${on ? ' on' : ''}`} title={letter ? `${letter} · ${dest.name}` : dest.name}>
      <span
        className={`hold-chip-swatch${dest.key === null ? ' unknown' : ''}`}
        style={{ background: dest.key === null ? 'var(--dest-unknown)' : locationColorVar(dest.key) }}
      />
      {letter && <span className="hold-chip-letter mono">{letter}</span>}
      <span className="hold-chip-name">{dest.name}</span>
    </span>
  )
}

function PlacedPadChip({ pad, highlight }: { pad: PadChip; highlight?: string | null }): React.JSX.Element {
  const plate = usePlacedChip(pad.anchor, pad.out, pad.dest ? `${pad.dest.letter} ${pad.dest.name}` : MIXED)
  return (
    <HoldHtml position={pad.anchor} center zIndexRange={[10, 0]}>
      <PadChipLabel dest={pad.dest} highlight={highlight} plate={plate} />
    </HoldHtml>
  )
}

export interface PadChipsProps {
  pads: PadChip[]
  /** the destination pinned or hovered on the destination chips */
  highlight?: string | null
}

/** A display-only chip above every pad that holds cargo. */
export function PadChips({ pads, highlight }: PadChipsProps): React.JSX.Element {
  return (
    <>
      {pads.map((pad) => (
        <PlacedPadChip key={pad.bayId} pad={pad} highlight={highlight} />
      ))}
    </>
  )
}
