// The hold's orientation marks: a FRONT arrow past the bow end of the grids and a RAMP strip outside every side
// where cargo comes in. Pure scene maths (cells), drawn by HoldCompass; never a pick target.
import type { Bay, HorizontalFace, ShipFore } from '@core/hold/types'
import { bayTransform, rotateXYZ, type PlacedBays, type Vec3 } from './holdGeometry'

/** cells between the bow end of the grids (or the ramp there) and the FRONT arrow's tail */
export const FRONT_GAP = 1
/** cells between an entrance side and its RAMP strip, and the strip's own depth */
export const RAMP_GAP = 0.3
export const RAMP_DEPTH = 1.2
const MIN_ARROW = 2
const MAX_ARROW = 8
/** the arrow is this share of the hold's width across the bow */
const ARROW_SHARE = 0.3
/** two entrance sides this close (cells) along their normal, and at most an aisle apart across, are one ramp */
const MERGE_PLANE = 1.5
const MERGE_GAP = 4
const EPS = 0.01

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
}

export interface HoldCompassData {
  front: FrontArrow
  ramps: RampMarker[]
  /** scene corners of every mark, framed by the camera with the bays */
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

/**
 * The FRONT arrow and RAMP strips for the bays drawn (`bays`, transformed as the scene does with `allBays` and
 * `placed`). The bow is `fore` (the convention, not known, when absent).
 */
export function holdCompass(bays: Bay[], anchored: boolean, allBays: Bay[], placed: PlacedBays | undefined, fore: ShipFore | undefined): HoldCompassData {
  const bow = fore ?? CONVENTION
  const boxes = new Map(bays.map((b) => [b.id, boxOf(b, anchored, allBays, placed)]))
  const all = [...boxes.values()]
  const lo = [0, 1, 2].map((a) => Math.min(...all.map((b) => b.lo[a]!))) as Vec3
  const hi = [0, 1, 2].map((a) => Math.max(...all.map((b) => b.hi[a]!))) as Vec3
  const corners: Vec3[] = []

  const ramps = openings(bays, boxes, anchored, allBays, placed).map((o): RampMarker => {
    const mid = (o.from + o.to) / 2
    const span = o.to - o.from
    corners.push(at(o.face, o.plane, RAMP_GAP, o.from, o.floor), at(o.face, o.plane, RAMP_GAP + RAMP_DEPTH, o.to, o.floor))
    return { face: o.face, position: at(o.face, o.plane, RAMP_GAP + RAMP_DEPTH / 2, mid, o.floor), yaw: YAW[o.face], span, depth: RAMP_DEPTH }
  })

  const a = axisOf(bow.face)
  const c = acrossOf(bow.face)
  const s = signOf(bow.face)
  const bowEnd = s > 0 ? hi[a] : lo[a]
  // a ramp on the bow side pushes the arrow out past it
  const rampAtBow = ramps.some((r) => r.face === bow.face && Math.abs(r.position[a] - (bowEnd + s * (RAMP_GAP + RAMP_DEPTH / 2))) < MERGE_PLANE)
  const tail = (rampAtBow ? RAMP_GAP + RAMP_DEPTH : 0) + FRONT_GAP
  const length = Math.min(MAX_ARROW, Math.max(MIN_ARROW, (hi[c] - lo[c]) * ARROW_SHARE))
  const width = length * 0.6
  const across = (lo[c] + hi[c]) / 2
  const front: FrontArrow = {
    face: bow.face,
    known: bow.known,
    position: at(bow.face, bowEnd, tail + length / 2, across, lo[1]),
    yaw: YAW[bow.face],
    length,
    width,
    tip: at(bow.face, bowEnd, tail + length, across, lo[1])
  }
  corners.push(at(bow.face, bowEnd, tail, across - width / 2, lo[1]), at(bow.face, bowEnd, tail, across + width / 2, lo[1]), front.tip)
  return { front, ramps, corners }
}
