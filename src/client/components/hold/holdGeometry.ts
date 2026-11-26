// bayTransform/boxLocalPosition adapted from SuperCargo (MIT) — src/renderer/src/pages/CargoGridPage.tsx (center, bayRot)
import { bayCtx, boxFrameExtents } from '@core/hold/frame'
import type { Bay, BoxPlacement } from '@core/hold/types'

export type Vec3 = [number, number, number]

const DEG = Math.PI / 180

/** Where a bay's group sits in the scene (its centre) and how it is spun (euler radians). */
export interface BayTransform {
  position: Vec3
  rotation: Vec3
}

/**
 * Anchored holds are authored around world 0 and render at their real coordinates; the rest are
 * centred on the bounding box of all bays. Boxes are drawn inside the bay's group, so a spun bay
 * carries its cargo with it.
 */
export function bayTransform(bay: Bay, anchored: boolean, allBays: Bay[]): BayTransform {
  let origin: Vec3 = [0, 0, 0]
  if (!anchored && allBays.length > 0) {
    const lo: Vec3 = [Infinity, Infinity, Infinity]
    const hi: Vec3 = [-Infinity, -Infinity, -Infinity]
    for (const b of allBays) {
      const min: Vec3 = [b.x, b.y, b.z]
      const max: Vec3 = [b.x + b.w, b.y + b.h, b.z + b.l]
      for (let a = 0; a < 3; a++) {
        lo[a] = Math.min(lo[a]!, min[a]!)
        hi[a] = Math.max(hi[a]!, max[a]!)
      }
    }
    origin = [(lo[0]! + hi[0]!) / 2, (lo[1]! + hi[1]!) / 2, (lo[2]! + hi[2]!) / 2]
  }
  return {
    position: [bay.x + bay.w / 2 - origin[0], bay.y + bay.h / 2 - origin[1], bay.z + bay.l / 2 - origin[2]],
    rotation: [bay.rot[0] * DEG, bay.rot[1] * DEG, bay.rot[2] * DEG]
  }
}

/** Centre of a placement relative to its bay's centre, i.e. inside the bay's group frame. */
export const boxWorldPosition = (p: BoxPlacement, bay: Bay): Vec3 => [
  p.x + p.w / 2 - bay.w / 2,
  p.y + p.h / 2 - bay.h / 2,
  p.z + p.l / 2 - bay.l / 2
]

export interface SnapResult {
  placement: BoxPlacement
  legal: boolean
}

/** A box already standing in the hold; `size` (SCU) decides what it may carry. */
export type Occupied = BoxPlacement & { size: number }

type Axis = 'x' | 'y' | 'z'
const AXES: Axis[] = ['x', 'y', 'z']
const lenOf = (b: Bay, a: Axis): number => (a === 'x' ? b.w : a === 'y' ? b.h : b.l)
const extOf = (p: BoxPlacement, a: Axis): number => (a === 'x' ? p.w : a === 'y' ? p.h : p.l)
const posOf = (p: BoxPlacement, a: Axis): number => p[a]

/**
 * Snaps a dragged box to the slot under `point` (bay-local cells; the component along the bay's up
 * axis is ignored — the box always comes to rest). Extents are the bay-frame ones the planner and
 * the reducer use (boxFrameExtents); `rotated` is honoured only for a box that can turn there. The
 * footprint centres on the point and rounds to whole cells, then clamps inside the bay. The box sits
 * on the highest top beneath its footprint (the floor when empty) and is legal only when: the point
 * is inside the bay, the bay is loadable and takes this size (and the box is no longer than the bay), the box fits the bay's height, and
 * every cell under it is carried by the floor or by a box of at least its own size whose top is
 * exactly at its base — never floating, overhanging or sitting on a smaller box.
 * `occupied` must not contain the dragged box itself.
 */
export function snapToSlot(
  bay: Bay,
  box: { id: string; size: number },
  point: { x: number; y: number; z: number },
  occupied: Occupied[],
  rotated = false
): SnapResult {
  const plain = boxFrameExtents(bay, box.size, false)
  // a size without known dimensions is dragged as one cell and never legal
  const frame = (rotated ? boxFrameExtents(bay, box.size, true) : null) ?? plain ?? { w: 1, l: 1, h: 1 }
  const turned = rotated && boxFrameExtents(bay, box.size, true) !== null
  const { up, upFlip } = bayCtx(bay, 0)
  const [a1, a2] = AXES.filter((a) => a !== up) as [Axis, Axis]
  const ext: Record<Axis, number> = { x: frame.w, y: frame.h, z: frame.l }
  const pos: Record<Axis, number> = { x: 0, y: 0, z: 0 }
  let legal = bay.autoLoad && plain !== null
  for (const a of [a1, a2]) {
    const len = lenOf(bay, a)
    if (point[a] < 0 || point[a] > len || ext[a] > len) legal = false
    pos[a] = Math.max(0, Math.min(len - ext[a], Math.round(point[a] - ext[a] / 2)))
  }

  // up axis measured off the floor face (flipped when the floor is the plus face)
  const upLen = lenOf(bay, up)
  const base = (o: BoxPlacement): number => (upFlip ? upLen - (posOf(o, up) + extOf(o, up)) : posOf(o, up))
  const under = occupied.filter(
    (o) =>
      o.bayId === bay.id &&
      pos[a1] < posOf(o, a1) + extOf(o, a1) && posOf(o, a1) < pos[a1] + ext[a1] &&
      pos[a2] < posOf(o, a2) + extOf(o, a2) && posOf(o, a2) < pos[a2] + ext[a2]
  )
  const rest = under.reduce((top, o) => Math.max(top, base(o) + extOf(o, up)), 0)
  if (rest + ext[up] > upLen) legal = false
  if (bay.maxSize !== null && box.size > bay.maxSize) legal = false
  if (rest > 0) {
    for (let i = 0; i < ext[a1] && legal; i++) {
      for (let j = 0; j < ext[a2] && legal; j++) {
        const c1 = pos[a1] + i
        const c2 = pos[a2] + j
        const carried = under.some(
          (o) =>
            o.size >= box.size &&
            base(o) + extOf(o, up) === rest &&
            c1 >= posOf(o, a1) && c1 < posOf(o, a1) + extOf(o, a1) &&
            c2 >= posOf(o, a2) && c2 < posOf(o, a2) + extOf(o, a2)
        )
        if (!carried) legal = false
      }
    }
  }
  pos[up] = upFlip ? upLen - (rest + ext[up]) : rest

  return {
    placement: { boxId: box.id, bayId: bay.id, x: pos.x, y: pos.y, z: pos.z, w: ext.x, l: ext.z, h: ext.y, rotated: turned },
    legal
  }
}

/** The pointer's hit on one bay's drag plane, as a bay-local point (cells from the bay's min corner). */
export interface BayHit {
  bay: Bay
  point: { x: number; y: number; z: number }
}

/**
 * The drop target under the pointer: the nearest hit (hits come nearest first) on a loadable bay
 * whose floor footprint contains the point; null when the pointer is over no loadable bay.
 */
export function pickTargetBay(hits: BayHit[]): BayHit | null {
  for (const h of hits) {
    if (!h.bay.autoLoad) continue
    const [a1, a2] = AXES.filter((a) => a !== bayCtx(h.bay, 0).up) as [Axis, Axis]
    if ([a1, a2].every((a) => h.point[a] >= 0 && h.point[a] <= lenOf(h.bay, a))) return h
  }
  return null
}

export type HoldCameraView = 'iso' | 'top' | 'side'

export interface HoldBounds {
  center: Vec3
  /** radius of a sphere that holds every bay (a spun bay counts as its bounding sphere) */
  radius: number
}

/** Scene-space bounds of every bay, as bayTransform places them. */
export function holdBounds(bays: Bay[], anchored: boolean): HoldBounds {
  if (bays.length === 0) return { center: [0, 0, 0], radius: 5 }
  const lo: Vec3 = [Infinity, Infinity, Infinity]
  const hi: Vec3 = [-Infinity, -Infinity, -Infinity]
  for (const bay of bays) {
    const { position } = bayTransform(bay, anchored, bays)
    const spun = bay.rot.some((r) => r !== 0)
    const half: Vec3 = spun ? Array(3).fill(Math.hypot(bay.w, bay.h, bay.l) / 2) as Vec3 : [bay.w / 2, bay.h / 2, bay.l / 2]
    for (let a = 0; a < 3; a++) {
      lo[a] = Math.min(lo[a]!, position[a]! - half[a]!)
      hi[a] = Math.max(hi[a]!, position[a]! + half[a]!)
    }
  }
  return {
    center: [(lo[0]! + hi[0]!) / 2, (lo[1]! + hi[1]!) / 2, (lo[2]! + hi[2]!) / 2],
    radius: Math.max(Math.hypot(hi[0]! - lo[0]!, hi[1]! - lo[1]!, hi[2]! - lo[2]!) / 2, 3)
  }
}

const VIEW_DIR: Record<HoldCameraView, Vec3> = {
  iso: [0.62, 0.55, 0.78],
  // a hair off vertical so the orbit controls keep a defined up
  top: [0, 1, 0.001],
  side: [1, 0.05, 0]
}

/** Camera position that frames the whole hold for a preset (vertical fov in degrees). */
export function cameraPosition(view: HoldCameraView, bounds: HoldBounds, fovDeg: number, aspect: number): Vec3 {
  const vHalf = (fovDeg * DEG) / 2
  const hHalf = Math.atan(Math.tan(vHalf) * aspect)
  const distance = bounds.radius / Math.sin(Math.min(vHalf, hHalf))
  const dir = VIEW_DIR[view]
  const n = Math.hypot(...dir)
  return [0, 1, 2].map((a) => bounds.center[a]! + (dir[a]! / n) * distance) as Vec3
}

/** Palette indexes mirror the --dest-1..5 tokens in theme.css. */
const DEST_HEX = ['#c8b07f', '#8fae7e', '#6f8fc4', '#b5653f', '#a18bc4']
const UNKNOWN_HEX = '#6b7479'

/** Box fill from a color index (destinationColor); null = destination unknown: steel grey. */
export const boxFill = (index: number | null): string => (index === null ? UNKNOWN_HEX : DEST_HEX[(index - 1) % DEST_HEX.length]!)
