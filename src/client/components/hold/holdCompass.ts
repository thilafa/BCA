// The hold's orientation marks: a FRONT arrow past the bow end of the grids, a RAMP strip outside every side
// where cargo comes in, and the screen-space chips that name them. Pure scene maths (cells), drawn by HoldMarks;
// never a pick target.
//
// Sizes follow what the camera frames (the bays, and the hull with HOLOGRAM ON), so the marks keep their share of
// the screen however far the view backs off. The chips are fixed-size HTML, so two anchors near each other always
// collide once the view is small enough; the layout therefore never puts two chips near each other:
// - the FRONT chip stands beyond the arrow tip, outward along the bow;
// - a ramp on the bow side is named in the FRONT chip ("FRONT · RAMP"), not by a chip of its own;
// - every other side has one chip ("RAMP", or "RAMP ×4" for four strips), outward from its outermost strip;
// - chips on the x+ and x- sides (which the SIDE view lines up) are pushed apart along the side;
// - on screen, each chip is pushed further out until its near edge clears its anchor (placeChip), and kept inside
//   the view.
import type { Bay, HorizontalFace, ShipFore } from '@core/hold/types'
import { bayTransform, rotateXYZ, type PlacedBays, type Vec3 } from './holdGeometry'

/** cells between the bow end of the grids (or the ramp there) and the FRONT arrow's tail */
export const FRONT_GAP = 1
/** cells between an entrance side and its RAMP strip, and the strip's least depth */
export const RAMP_GAP = 0.3
export const RAMP_DEPTH = 1.2
/** the strip's depth is at least this share of the framed scene's span */
const RAMP_SHARE = 0.035
const MIN_ARROW = 2
/** the arrow is at least this share of the hold's length along the bow, and this share of the framed span */
const ARROW_HOLD_SHARE = 0.3
const ARROW_FRAME_SHARE = 0.12
/** the arrow's thickness: enough to read edge-on in a SIDE view */
const ARROW_THICK_SHARE = 0.07
const MIN_ARROW_THICK = 0.25
/** a chip's anchor stands this far (cells; a share of the framed span, at least the minimum) beyond its mark */
const LABEL_OUT_SHARE = 0.015
const MIN_LABEL_OUT = 0.5
/** the camera frames this much room (a share of the framed span) beyond each anchor for its chip */
const CHIP_ROOM_SHARE = 0.1
/** chips on opposite sides stand at least this far apart along the side (a share of the framed span, at least the minimum) */
const LABEL_SEP_SHARE = 0.3
const MIN_LABEL_SEP = 3
/** on screen (px): a chip's near edge stands this far beyond its anchor, and at least this far inside the view */
export const CHIP_PAD = 6
export const CHIP_EDGE = 4
/** a mark's outward direction this foreshortened on screen (seen end-on) leaves its chip centred on the anchor */
const END_ON = 0.25
/** two entrance sides this close (cells) along their normal, and at most an aisle apart across, are one ramp */
const MERGE_PLANE = 1.5
const MERGE_GAP = 4
const EPS = 0.01

export const FRONT_LABEL = 'FRONT'
export const FRONT_GUESS_LABEL = 'FRONT?'
export const RAMP_LABEL = 'RAMP'

export interface FrontArrow {
  /** the bow side in the scene (the grid data frame) */
  face: HorizontalFace
  /** the bow comes from the grid markup; false: the convention (shown FRONT?) */
  known: boolean
  /** the arrow's centre, on the grids' lowest floor */
  position: Vec3
  /** turn about y (radians) of an arrow modelled pointing toward -z */
  yaw: number
  length: number
  width: number
  /** its height off the floor (cells) */
  thick: number
  /** its point */
  tip: Vec3
}

export interface RampMarker {
  /** the side of the hold it is on */
  face: HorizontalFace
  /** the strip's centre, on the floor of the grids it serves */
  position: Vec3
  /** turn about y (radians) of a strip modelled across x, facing -z */
  yaw: number
  /** its length along the side */
  span: number
  depth: number
  /** its height off the floor (cells) */
  thick: number
}

/** a part of a chip's text and its colour */
export interface ChipPart {
  text: string
  tone: 'green' | 'amber'
}

/** A screen-space chip naming a mark: fixed size on screen, centred on its anchor. */
export interface MarkChip {
  /** 'front' (a ramp on the bow side merged in), or `ramp:<side>` */
  key: string
  face: HorizontalFace
  parts: ChipPart[]
  /** the border's colour */
  tone: 'green' | 'amber'
  /** where it stands: just beyond its mark */
  anchor: Vec3
  /** the way out of the hold from its mark (a unit horizontal vector): the chip is pushed this way on screen */
  out: Vec3
}

export interface HoldCompassData {
  front: FrontArrow
  ramps: RampMarker[]
  chips: MarkChip[]
  /** scene corners of every mark and chip anchor, framed by the camera with the bays */
  corners: Vec3[]
}

const CONVENTION: ShipFore = { face: 'z-', known: false }
const NORMAL: Record<HorizontalFace, Vec3> = { 'x+': [1, 0, 0], 'x-': [-1, 0, 0], 'z+': [0, 0, 1], 'z-': [0, 0, -1] }
/** the turn that points a -z arrow out of each side */
const YAW: Record<HorizontalFace, number> = { 'z-': 0, 'z+': Math.PI, 'x+': -Math.PI / 2, 'x-': Math.PI / 2 }

interface Box {
  lo: Vec3
  hi: Vec3
}

/** a bay's scene-space box (spun bays turned) */
function boxOf(bay: Bay, anchored: boolean, allBays: Bay[], placed?: PlacedBays): Box {
  const { position, rotation } = bayTransform(bay, anchored, allBays, placed)
  const lo: Vec3 = [Infinity, Infinity, Infinity]
  const hi: Vec3 = [-Infinity, -Infinity, -Infinity]
  for (const sx of [-1, 1])
    for (const sy of [-1, 1])
      for (const sz of [-1, 1]) {
        const r = rotateXYZ([(sx * bay.w) / 2, (sy * bay.h) / 2, (sz * bay.l) / 2], rotation)
        for (let a = 0; a < 3; a++) {
          lo[a] = Math.min(lo[a]!, position[a]! + r[a]!)
          hi[a] = Math.max(hi[a]!, position[a]! + r[a]!)
        }
      }
  return { lo, hi }
}

/** the scene side a bay-local side faces once the bay is spun; null when it turns to face up or down */
function sceneFace(local: HorizontalFace, rotation: Vec3): HorizontalFace | null {
  const n = rotateXYZ(NORMAL[local], rotation)
  if (Math.abs(n[1]) > 0.7) return null
  if (Math.abs(n[0]) >= Math.abs(n[2])) return n[0] > 0 ? 'x+' : 'x-'
  return n[2] > 0 ? 'z+' : 'z-'
}

const axisOf = (f: HorizontalFace): 0 | 2 => (f[0] === 'x' ? 0 : 2)
const acrossOf = (f: HorizontalFace): 0 | 2 => (f[0] === 'x' ? 2 : 0)
const signOf = (f: HorizontalFace): 1 | -1 => (f[1] === '+' ? 1 : -1)
const overlap = (a0: number, a1: number, b0: number, b1: number): number => Math.max(0, Math.min(a1, b1) - Math.max(a0, b0))

interface Opening {
  face: HorizontalFace
  /** where the side lies along its normal */
  plane: number
  from: number
  to: number
  floor: number
}

/**
 * The sides cargo comes in by: every authored exit side of a main grid that opens out of the hold (no other grid
 * stands beyond it across most of its width), merged where several grids open on one line.
 */
function openings(bays: Bay[], boxes: Map<string, Box>, anchored: boolean, allBays: Bay[], placed?: PlacedBays): Opening[] {
  const found: Opening[] = []
  for (const bay of bays) {
    if (!bay.autoLoad || !bay.exits) continue
    const { rotation } = bayTransform(bay, anchored, allBays, placed)
    const box = boxes.get(bay.id)!
    for (const local of bay.exits) {
      const face = sceneFace(local, rotation)
      if (!face) continue
      const a = axisOf(face)
      const c = acrossOf(face)
      const s = signOf(face)
      const plane = s > 0 ? box.hi[a] : box.lo[a]
      const width = box.hi[c] - box.lo[c]
      const blocked = bays.some((other) => {
        if (other === bay) return false
        const o = boxes.get(other.id)!
        const beyond = s > 0 ? o.lo[a] >= plane - EPS : o.hi[a] <= plane + EPS
        return beyond && overlap(o.lo[1], o.hi[1], box.lo[1], box.hi[1]) > EPS && overlap(o.lo[c], o.hi[c], box.lo[c], box.hi[c]) > width / 2
      })
      if (!blocked) found.push({ face, plane, from: box.lo[c], to: box.hi[c], floor: box.lo[1] })
    }
  }
  // merge: same side, planes close, spans touching
  const merged: Opening[] = []
  for (const o of found.sort((p, q) => p.from - q.from)) {
    const near = merged.find((m) => m.face === o.face && Math.abs(m.plane - o.plane) <= MERGE_PLANE && o.from <= m.to + MERGE_GAP && m.from <= o.to + MERGE_GAP)
    if (!near) {
      merged.push({ ...o })
      continue
    }
    near.plane = signOf(o.face) > 0 ? Math.max(near.plane, o.plane) : Math.min(near.plane, o.plane)
    near.from = Math.min(near.from, o.from)
    near.to = Math.max(near.to, o.to)
    near.floor = Math.min(near.floor, o.floor)
  }
  return merged
}

/** a point `out` cells past the plane along a side's normal and `across` along it, at height y */
function at(face: HorizontalFace, plane: number, out: number, across: number, y: number): Vec3 {
  const p: Vec3 = [0, y, 0]
  p[axisOf(face)] = plane + signOf(face) * out
  p[acrossOf(face)] = across
  return p
}

const OPPOSITE: Record<HorizontalFace, HorizontalFace> = { 'x+': 'x-', 'x-': 'x+', 'z+': 'z-', 'z-': 'z+' }
const times = (n: number): string => (n > 1 ? ` ×${n}` : '')

/** the largest horizontal extent (cells) of the boxes and the extra framed corners */
function spanOf(all: Box[], frame: readonly Vec3[]): number {
  const xs = [...all.flatMap((b) => [b.lo[0], b.hi[0]]), ...frame.map((p) => p[0])]
  const zs = [...all.flatMap((b) => [b.lo[2], b.hi[2]]), ...frame.map((p) => p[2])]
  return Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...zs) - Math.min(...zs))
}

/** a side's RAMP chip, before it is placed */
interface SideChip {
  face: HorizontalFace
  count: number
  /** the outermost strip's side plane, the strips' floor and where along the side the chip stands */
  plane: number
  floor: number
  across: number
}

/**
 * The FRONT arrow, RAMP strips and their chips for the bays drawn (`bays`, transformed as the scene does with
 * `allBays` and `placed`). The bow is `fore` (the convention, not known, when absent). `frame` is whatever else the
 * camera frames (the hologram hull's corners): the marks keep their share of it.
 */
export function holdCompass(
  bays: Bay[],
  anchored: boolean,
  allBays: Bay[],
  placed: PlacedBays | undefined,
  fore: ShipFore | undefined,
  frame: readonly Vec3[] = []
): HoldCompassData {
  const bow = fore ?? CONVENTION
  const boxes = new Map(bays.map((b) => [b.id, boxOf(b, anchored, allBays, placed)]))
  const all = [...boxes.values()]
  const lo = [0, 1, 2].map((a) => Math.min(...all.map((b) => b.lo[a]!))) as Vec3
  const hi = [0, 1, 2].map((a) => Math.max(...all.map((b) => b.hi[a]!))) as Vec3
  const span = spanOf(all, frame)
  const rampDepth = Math.max(RAMP_DEPTH, span * RAMP_SHARE)
  const rampThick = Math.max(0.12, rampDepth * 0.12)
  const labelOut = Math.max(MIN_LABEL_OUT, span * LABEL_OUT_SHARE)
  const labelSep = Math.max(MIN_LABEL_SEP, span * LABEL_SEP_SHARE)
  const corners: Vec3[] = []

  const opened = openings(bays, boxes, anchored, allBays, placed)
  const ramps = opened.map((o): RampMarker => {
    const mid = (o.from + o.to) / 2
    corners.push(at(o.face, o.plane, RAMP_GAP, o.from, o.floor), at(o.face, o.plane, RAMP_GAP + rampDepth, o.to, o.floor))
    return {
      face: o.face,
      position: at(o.face, o.plane, RAMP_GAP + rampDepth / 2, mid, o.floor),
      yaw: YAW[o.face],
      span: o.to - o.from,
      depth: rampDepth,
      thick: rampThick
    }
  })

  // FRONT: past the bow end (and past a ramp there), pointing out of it
  const a = axisOf(bow.face)
  const c = acrossOf(bow.face)
  const s = signOf(bow.face)
  const bowEnd = s > 0 ? hi[a] : lo[a]
  const rampAtBow = opened.some((o) => o.face === bow.face && Math.abs(o.plane - bowEnd) < MERGE_PLANE)
  const tail = (rampAtBow ? RAMP_GAP + rampDepth : 0) + FRONT_GAP
  const length = Math.max(MIN_ARROW, (hi[a] - lo[a]) * ARROW_HOLD_SHARE, span * ARROW_FRAME_SHARE)
  const width = length * 0.5
  const thick = Math.max(MIN_ARROW_THICK, length * ARROW_THICK_SHARE)
  const frontAcross = (lo[c] + hi[c]) / 2
  const front: FrontArrow = {
    face: bow.face,
    known: bow.known,
    position: at(bow.face, bowEnd, tail + length / 2, frontAcross, lo[1]),
    yaw: YAW[bow.face],
    length,
    width,
    thick,
    tip: at(bow.face, bowEnd, tail + length, frontAcross, lo[1])
  }
  corners.push(at(bow.face, bowEnd, tail, frontAcross - width / 2, lo[1]), at(bow.face, bowEnd, tail, frontAcross + width / 2, lo[1]), front.tip)

  // one chip per side: the bow side's ramps join the FRONT chip
  const bowRamps = opened.filter((o) => o.face === bow.face).length
  const sides: SideChip[] = []
  for (const face of ['x+', 'x-', 'z+', 'z-'] as HorizontalFace[]) {
    if (face === bow.face) continue
    const on = opened.filter((o) => o.face === face)
    if (on.length === 0) continue
    const sign = signOf(face)
    sides.push({
      face,
      count: on.length,
      plane: sign > 0 ? Math.max(...on.map((o) => o.plane)) : Math.min(...on.map((o) => o.plane)),
      floor: Math.min(...on.map((o) => o.floor)),
      across: (Math.min(...on.map((o) => o.from)) + Math.max(...on.map((o) => o.to))) / 2
    })
  }
  // the SIDE view looks along x, lining up the chips on the x+ and x- sides: push them apart along the side
  for (const chip of sides) {
    if (axisOf(chip.face) !== 0) continue
    const facing = OPPOSITE[chip.face]
    if (facing === bow.face) {
      if (Math.abs(chip.across - frontAcross) < labelSep) chip.across = frontAcross + (chip.across >= frontAcross ? 1 : -1) * labelSep
      continue
    }
    const other = sides.find((o) => o.face === facing)
    if (!other || signOf(chip.face) < 0) continue
    if (Math.abs(chip.across - other.across) >= labelSep) continue
    const mid = (chip.across + other.across) / 2
    chip.across = mid + labelSep / 2
    other.across = mid - labelSep / 2
  }

  const frontTone = bow.known ? 'green' : 'amber'
  const chips: MarkChip[] = [
    {
      key: 'front',
      face: bow.face,
      parts: [
        { text: bow.known ? FRONT_LABEL : FRONT_GUESS_LABEL, tone: frontTone },
        ...(bowRamps > 0 ? [{ text: ` · ${RAMP_LABEL}${times(bowRamps)}`, tone: 'amber' as const }] : [])
      ],
      tone: frontTone,
      anchor: at(bow.face, bowEnd, tail + length + labelOut, frontAcross, lo[1] + thick),
      out: NORMAL[bow.face]
    },
    ...sides.map(
      (side): MarkChip => ({
        key: `ramp:${side.face}`,
        face: side.face,
        parts: [{ text: `${RAMP_LABEL}${times(side.count)}`, tone: 'amber' }],
        tone: 'amber',
        anchor: at(side.face, side.plane, RAMP_GAP + rampDepth + labelOut, side.across, side.floor + rampThick),
        out: NORMAL[side.face]
      })
    )
  ]
  // frame each chip with some room beyond its anchor (placeChip keeps it inside the view whatever is left)
  const room = span * CHIP_ROOM_SHARE
  for (const chip of chips) corners.push(chip.anchor, chip.anchor.map((v, i) => v + chip.out[i]! * room) as Vec3)
  return { front, ramps, chips, corners }
}

/**
 * Where a chip's centre goes on screen (px, y down), given its anchor there, its mark's outward direction in view
 * space (`out`: x right, y up, of a unit vector; its length is how little it is foreshortened), the chip's size and
 * the view's: pushed out until its near edge stands CHIP_PAD beyond the anchor, so it never covers its own mark;
 * centred on the anchor when the mark is seen end-on; then kept CHIP_EDGE inside the view.
 */
export function placeChip(anchor: readonly [number, number], out: readonly [number, number], size: readonly [number, number], view: readonly [number, number]): [number, number] {
  const [w, h] = size
  let [x, y] = anchor
  const len = Math.hypot(out[0], out[1])
  if (len >= END_ON) {
    const ux = out[0] / len
    const uy = -out[1] / len
    const reach = (Math.abs(ux) * w) / 2 + (Math.abs(uy) * h) / 2 + CHIP_PAD
    x += ux * reach
    y += uy * reach
  }
  const keep = (v: number, half: number, max: number): number => (max < 2 * (half + CHIP_EDGE) ? max / 2 : Math.min(Math.max(v, half + CHIP_EDGE), max - half - CHIP_EDGE))
  return [keep(x, w / 2, view[0]), keep(y, h / 2, view[1])]
}

/** a chip's whole text */
export const chipText = (chip: MarkChip): string => chip.parts.map((p) => p.text).join('')
