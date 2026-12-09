// bayTransform/boxLocalPosition adapted from SuperCargo (MIT) — src/renderer/src/pages/CargoGridPage.tsx (center, bayRot)
import { bayCtx, boxFrameExtents, type BayCtx } from '@core/hold/frame'
import { isSupported } from '@core/hold/support'
import { OFFGRID_BAY, type Bay, type BoxPlacement } from '@core/hold/types'
import { LOCATION_PALETTE } from '../locationColors'

export type Vec3 = [number, number, number]

const DEG = Math.PI / 180

/** Where a bay's group sits in the scene (its centre) and how it is spun (euler radians). */
export interface BayTransform {
  position: Vec3
  rotation: Vec3
}

/** Scene transforms that replace the computed ones, by bay id: the ship hologram's calibrated grids (holoLayout). */
export type PlacedBays = Readonly<Record<string, BayTransform>>

/**
 * Anchored holds are authored around world 0 and render at their real coordinates; the rest are
 * centred on the bounding box of all bays. Boxes are drawn inside the bay's group, so a spun bay
 * carries its cargo with it. A bay listed in `placed` sits where that says instead.
 */
export function bayTransform(bay: Bay, anchored: boolean, allBays: Bay[], placed?: PlacedBays): BayTransform {
  const fixed = placed?.[bay.id]
  if (fixed) return fixed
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

/** cells between the bays and the OFF-GRID pad, and between boxes on it */
const PAD_GAP = 2
const PAD_SPACING = 1

/**
 * The OFF-GRID pad: a floor beside the bays (past their largest x) holding the off-grid boxes in a
 * row by pad slot, each at its own extents, as a pseudo-bay the boxes are drawn in like on any bay.
 * Null without boxes off the grid.
 */
export function offGridPad(bays: Bay[], offGrid: BoxPlacement[]): { bay: Bay; placements: BoxPlacement[] } | null {
  if (offGrid.length === 0) return null
  let x = 0
  const placements = [...offGrid]
    .sort((a, b) => a.x - b.x)
    .map((p) => {
      const at = { ...p, x, y: 0, z: 0 }
      x += p.w + PAD_SPACING
      return at
    })
  const edge = (pick: (b: Bay) => number, fold: (...n: number[]) => number): number => (bays.length > 0 ? fold(...bays.map(pick)) : 0)
  const bay: Bay = {
    id: OFFGRID_BAY,
    name: 'OFF-GRID',
    x: edge((b) => b.x + b.w, Math.max) + PAD_GAP,
    y: edge((b) => b.y, Math.min),
    z: edge((b) => b.z, Math.min),
    w: Math.max(1, x - PAD_SPACING),
    l: Math.max(...placements.map((p) => p.l)),
    h: Math.max(...placements.map((p) => p.h)),
    scu: 0,
    maxSize: null,
    group: -1,
    autoLoad: false,
    moduleId: null,
    exit: { axis: 'z', dir: -1 },
    floor: 'y-',
    rot: [0, 0, 0]
  }
  return { bay, placements }
}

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
  const fit = fitOf(bay, box.size, rotated)
  const at: Partial<Record<Axis, number>> = {}
  for (const a of fit.floorAxes) at[a] = Math.max(0, Math.min(lenOf(bay, a) - fit.ext[a], Math.round(point[a] - fit.ext[a] / 2)))
  return slotAt(bay, box, fit, at, insideFootprint(bay, point), occupied)
}

/** How a box of `size` lies in a bay: its extents per bay axis, whether it is turned, the bay's floor axes. */
interface Fit {
  ext: Record<Axis, number>
  turned: boolean
  /** the size has known dimensions */
  known: boolean
  floorAxes: [Axis, Axis]
}

function fitOf(bay: Bay, size: number, rotated: boolean): Fit {
  const plain = boxFrameExtents(bay, size, false)
  const spun = rotated ? boxFrameExtents(bay, size, true) : null
  // a size without known dimensions is dragged as one cell and never legal
  const frame = spun ?? plain ?? { w: 1, l: 1, h: 1 }
  const { up } = bayCtx(bay, 0)
  return { ext: { x: frame.w, y: frame.h, z: frame.l }, turned: spun !== null, known: plain !== null, floorAxes: AXES.filter((a) => a !== up) as [Axis, Axis] }
}

const insideFootprint = (bay: Bay, point: { x: number; y: number; z: number }): boolean => {
  const { up } = bayCtx(bay, 0)
  return AXES.filter((a) => a !== up).every((a) => point[a] >= 0 && point[a] <= lenOf(bay, a))
}

/**
 * The box with its footprint's low corner at `at` (the two floor axes), come to rest on the highest top beneath it,
 * and whether it may stand there (see snapToSlot).
 */
function slotAt(
  bay: Bay,
  box: { id: string; size: number },
  fit: Fit,
  at: Partial<Record<Axis, number>>,
  inside: boolean,
  occupied: Occupied[]
): SnapResult {
  const { up, upFlip } = bayCtx(bay, 0)
  const [a1, a2] = fit.floorAxes
  const ext = fit.ext
  const pos: Record<Axis, number> = { x: at.x ?? 0, y: at.y ?? 0, z: at.z ?? 0 }
  let legal = bay.autoLoad && fit.known && inside && ext[a1] <= lenOf(bay, a1) && ext[a2] <= lenOf(bay, a2)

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
  pos[up] = upFlip ? upLen - (rest + ext[up]) : rest

  const placement: BoxPlacement = { boxId: box.id, bayId: bay.id, x: pos.x, y: pos.y, z: pos.z, w: ext.x, l: ext.z, h: ext.y, rotated: fit.turned }
  // the reducer's rule (core/hold/support): carried cell by cell by boxes at least its size
  return { placement, legal: legal && isSupported(bay, placement, occupied, (o) => o.size) }
}

/** how far (cells, along each floor axis) the drag looks from the pointer for a legal spot */
export const SNAP_TOLERANCE = 1
/** how far past the half-cell boundary the pointer must go before the ghost leaves its cell */
export const SNAP_HYSTERESIS = 0.2

/**
 * The drag's spot for a box under `point` (bay-local cells), in this order:
 * 1. snapToSlot's cell in the asked orientation (`rotated`), when legal;
 * 2. the same cell in the other orientation, when the box can turn there and is legal so (auto-orientation);
 * 3. the nearest legal spot, either orientation, whose footprint centre lies within SNAP_TOLERANCE of the point
 *    along both floor axes (a tie keeps the asked orientation);
 * 4. otherwise snapToSlot's cell in the asked orientation, not legal (shown red).
 * `previous`, the spot shown so far, is kept while the point stays within SNAP_HYSTERESIS past its half-cell
 * boundaries and it is no worse (legal, or nothing near is): the ghost never flickers between two cells on a boundary.
 */
export function snapNear(
  bay: Bay,
  box: { id: string; size: number },
  point: { x: number; y: number; z: number },
  occupied: Occupied[],
  rotated = false,
  previous: BoxPlacement | null = null
): SnapResult {
  const inside = insideFootprint(bay, point)
  const asked = fitOf(bay, box.size, rotated)
  const other = fitOf(bay, box.size, !rotated)
  const fits = other.turned !== asked.turned ? [asked, other] : [asked]
  const [a1, a2] = asked.floorAxes
  const off = (p: BoxPlacement, a: Axis): number => Math.abs(p[a] + (a === 'x' ? p.w : a === 'y' ? p.h : p.l) / 2 - point[a])
  const dist = (p: BoxPlacement): number => Math.hypot(off(p, a1), off(p, a2))

  const cells = fits.map((f) => snapToSlot(bay, box, point, occupied, f.turned))
  let best = cells.find((r) => r.legal) ?? cells[0]!
  if (!best.legal) {
    for (const fit of fits) {
      const range = (a: Axis): number[] => {
        const out: number[] = []
        const hi = lenOf(bay, a) - fit.ext[a]
        const lo = point[a] - fit.ext[a] / 2
        for (let v = Math.ceil(lo - SNAP_TOLERANCE); v <= lo + SNAP_TOLERANCE; v++) if (v >= 0 && v <= hi) out.push(v)
        return out
      }
      for (const v1 of range(a1))
        for (const v2 of range(a2)) {
          const r = slotAt(bay, box, fit, { [a1]: v1, [a2]: v2 }, inside, occupied)
          if (r.legal && (!best.legal || dist(r.placement) < dist(best.placement))) best = r
        }
    }
  }

  if (previous && previous.bayId === bay.id && off(previous, a1) <= 0.5 + SNAP_HYSTERESIS && off(previous, a2) <= 0.5 + SNAP_HYSTERESIS) {
    const fit = fits.find((f) => f.ext.x === previous.w && f.ext.z === previous.l && f.turned === previous.rotated)
    const kept = fit && slotAt(bay, box, fit, { [a1]: previous[a1], [a2]: previous[a2] }, inside, occupied)
    if (kept && (kept.legal || !best.legal)) return kept
  }
  return best
}

/**
 * Where a pointer ray (bay-local: cells from the bay's min corner) first meets the bay: the top or side of a box
 * standing in it, or its floor inside the footprint. Everything else in the scene (the hull, other bays, labels) is
 * not looked at. A side hit stands half a cell out from the face it met: the spot in front of that box, kept inside
 * the bay (a face against the wall stands for the stack itself). Null when the ray misses the bay's boxes and floor.
 */
export function rayHitInBay(
  bay: Bay,
  origin: { x: number; y: number; z: number },
  dir: { x: number; y: number; z: number },
  occupied: readonly BoxPlacement[]
): { t: number; point: { x: number; y: number; z: number } } | null {
  const { up, upFlip } = bayCtx(bay, 0)
  const at = (t: number): { x: number; y: number; z: number } => ({ x: origin.x + dir.x * t, y: origin.y + dir.y * t, z: origin.z + dir.z * t })
  let best: { t: number; point: { x: number; y: number; z: number } } | null = null

  // the floor face
  const floor = upFlip ? lenOf(bay, up) : 0
  if (dir[up] !== 0) {
    const t = (floor - origin[up]) / dir[up]
    const p = at(t)
    if (t > 0 && insideFootprint(bay, p)) best = { t, point: p }
  }

  // every box in the bay, as an axis-aligned block (slab test)
  for (const o of occupied) {
    if (o.bayId !== bay.id) continue
    let enter = -Infinity
    let exit = Infinity
    let face: Axis = 'x'
    for (const a of AXES) {
      const lo = posOf(o, a)
      const hi = lo + extOf(o, a)
      if (dir[a] === 0) {
        if (origin[a] < lo || origin[a] > hi) exit = -Infinity
        continue
      }
      const t1 = (lo - origin[a]) / dir[a]
      const t2 = (hi - origin[a]) / dir[a]
      const near = Math.min(t1, t2)
      if (near > enter) {
        enter = near
        face = a
      }
      exit = Math.min(exit, Math.max(t1, t2))
    }
    if (enter > exit || enter <= 0 || (best && enter >= best.t)) continue
    const p = at(enter)
    // a side face: the spot in front of it, never past the bay's wall (a face against the wall stands for the stack)
    if (face !== up) p[face] = Math.max(0, Math.min(lenOf(bay, face), p[face] - Math.sign(dir[face]) * 0.5))
    best = { t: enter, point: p }
  }
  return best
}

/** Where the pointer ray first meets a loadable bay, as a bay-local point (cells from the bay's min corner). */
export interface BayHit {
  bay: Bay
  point: { x: number; y: number; z: number }
}

export type HoldCameraView = 'iso' | 'top' | 'side'

export interface HoldBounds {
  center: Vec3
  /** half the diagonal of the box that holds every bay */
  radius: number
  /** the 8 scene-space corners of every bay, spun bays turned */
  corners: Vec3[]
}

/** Turns a point by euler angles in three's default XYZ order (the matrix Rx·Ry·Rz). */
export function rotateXYZ(v: Vec3, [rx, ry, rz]: Vec3): Vec3 {
  let [x, y, z] = v
  ;[x, y] = [x * Math.cos(rz) - y * Math.sin(rz), x * Math.sin(rz) + y * Math.cos(rz)]
  ;[x, z] = [x * Math.cos(ry) + z * Math.sin(ry), -x * Math.sin(ry) + z * Math.cos(ry)]
  ;[y, z] = [y * Math.cos(rx) - z * Math.sin(rx), y * Math.sin(rx) + z * Math.cos(rx)]
  return [x, y, z]
}

/** Scene-space bounds of every bay, as bayTransform places and spins them. */
export function holdBounds(bays: Bay[], anchored: boolean, placed?: PlacedBays): HoldBounds {
  const corners: Vec3[] = []
  for (const bay of bays) {
    const { position, rotation } = bayTransform(bay, anchored, bays, placed)
    for (const sx of [-1, 1])
      for (const sy of [-1, 1])
        for (const sz of [-1, 1]) {
          const local = rotateXYZ([(sx * bay.w) / 2, (sy * bay.h) / 2, (sz * bay.l) / 2], rotation)
          corners.push([position[0] + local[0], position[1] + local[1], position[2] + local[2]])
        }
  }
  return boundsOf(corners)
}

/** The bounds of scene-space corners (a radius of 5 around the origin without any). */
export function boundsOf(corners: Vec3[]): HoldBounds {
  if (corners.length === 0) return { center: [0, 0, 0], radius: 5, corners: [] }
  const lo = [0, 1, 2].map((a) => Math.min(...corners.map((c) => c[a]!))) as Vec3
  const hi = [0, 1, 2].map((a) => Math.max(...corners.map((c) => c[a]!))) as Vec3
  return {
    center: [(lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, (lo[2] + hi[2]) / 2],
    radius: Math.max(Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]) / 2, 3),
    corners
  }
}

/**
 * The hold's bays and extra scene-space corners (the FRONT / RAMP marks, a hologram hull's hullCorners) as one bounds.
 * Without extra corners, holdBounds alone. The hold camera frames the bays and marks only (rigBounds).
 */
export function frameBounds(bays: Bay[], anchored: boolean, placed?: PlacedBays, hull?: Vec3[]): HoldBounds {
  const hold = holdBounds(bays, anchored, placed)
  return hull && hull.length > 0 ? boundsOf([...hold.corners, ...hull]) : hold
}

/**
 * The two bounds the hold camera uses (hold cockpit): `fit`, what the view is framed on — the bays and the FRONT / RAMP
 * marks, never the hologram's hull, so the cargo fills the view and the hull may bleed out of it — and `clip`, what the
 * near and far planes and the zoom-out limit must hold — the same plus the whole hull, so it is never cut.
 */
export function rigBounds(bays: Bay[], anchored: boolean, placed?: PlacedBays, hull?: Vec3[], marks?: Vec3[]): { fit: HoldBounds; clip: HoldBounds } {
  const fit = frameBounds(bays, anchored, placed, marks)
  return { fit, clip: hull && hull.length > 0 ? boundsOf([...fit.corners, ...hull]) : fit }
}

/** how far the orbit controls may back off, in multiples of the framed view's distance */
const MAX_ZOOM_OUT = 4
/** near and far stand this share clear of what they must hold */
const CLIP_MARGIN = 0.05

/**
 * Near and far planes and the orbit controls' zoom-out limit for a framed view: from any orbit angle and any zoom up
 * to `maxDistance`, every corner of `bounds` lies between near and far (the hull is never cut by a clip plane).
 */
export function cameraClip(frame: CameraFrame, bounds: HoldBounds): { near: number; far: number; maxDistance: number } {
  const dist = (a: Vec3, b: Vec3): number => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])
  const corners = bounds.corners.length > 0 ? bounds.corners : [bounds.center]
  // the farthest anything to show stands from the point the camera orbits
  const reach = Math.max(bounds.radius, ...corners.map((c) => dist(frame.target, c)))
  const framed = dist(frame.position, frame.target)
  const maxDistance = Math.max(framed, reach) * MAX_ZOOM_OUT
  const nearest = Math.min(...corners.map((c) => dist(frame.position, c)))
  return {
    // close enough for zooming into the cargo, never further than the nearest corner of the framed view
    near: Math.max(0.05, Math.min(reach / 1000, nearest * (1 - CLIP_MARGIN))),
    far: (maxDistance + reach) * (1 + CLIP_MARGIN),
    maxDistance
  }
}

/** each preset's view direction (toward the camera; not unit length) */
export const VIEW_DIR: Record<HoldCameraView, Vec3> = {
  iso: [0.62, 0.55, 0.78],
  // a hair off vertical so the orbit controls keep a defined up
  top: [0, 1, 0.001],
  side: [1, 0.05, 0]
}

/** Share of the half-viewport kept clear around the framed hold (NDC units). */
export const FIT_MARGIN = 0.1
/** the Hold cockpit's margin: FIT_MARGIN plus 7%, so bays and the FRONT / RAMP label never touch the canvas edges */
export const COCKPIT_FIT_MARGIN = FIT_MARGIN + 0.07

/**
 * Hold cockpit: the part of a canvas (`width` × `height` px, vertical fov `fovDeg`) left free below a top band of
 * `inset` px that floats over it (the toolbar). The camera is fitted with the free part's own vertical fov and aspect,
 * then its projection is shifted down by `offsetY` px (Camera.setViewOffset(width, height, 0, offsetY, width,
 * height), a negative offset) so the frame's centre sits in the middle of the free part. No band: the canvas itself.
 */
export function insetView(fovDeg: number, width: number, height: number, inset: number): { fovDeg: number; aspect: number; offsetY: number } {
  const h = Math.max(1, height)
  const top = Math.min(Math.max(0, inset), h * 0.8)
  const free = h - top
  return {
    fovDeg: (2 * Math.atan(Math.tan((fovDeg * DEG) / 2) * (free / h))) / DEG,
    aspect: Math.max(1, width) / free,
    offsetY: -top / 2
  }
}

const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const cross3 = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
const unit = (v: Vec3): Vec3 => {
  const n = Math.hypot(...v)
  return [v[0] / n, v[1] / n, v[2] / n]
}

/** Where the camera sits and what it looks at. */
export interface CameraFrame {
  position: Vec3
  target: Vec3
}

/**
 * The least distance along one screen axis (half-view slope `slope`) at which some pan along that
 * axis fits every corner, and the pan that centres the corners' projection at a given distance. A
 * corner at offset x across and z toward the camera projects to (x - pan) / (distance - z); two
 * corners i, j both fit within the slope only from distance ((x_i - x_j) / slope + z_i + z_j) / 2 on.
 */
function fitAxis(xs: number[], zs: number[], slope: number): { distance: number; pan: (distance: number) => number } {
  let distance = 0
  for (let i = 0; i < xs.length; i++)
    for (let j = 0; j < xs.length; j++) distance = Math.max(distance, ((xs[i]! - xs[j]!) / slope + zs[i]! + zs[j]!) / 2)
  const pan = (d: number): number => {
    // the projection's (max + min) falls as the pan grows: bisect for zero (centred); the centred pan
    // always fits, since moving toward it only shrinks the side that would overflow
    const skew = (p: number): number => {
      const v = xs.map((x, i) => (x - p) / (d - zs[i]!))
      return Math.max(...v) + Math.min(...v)
    }
    let [lo, hi] = [Math.min(...xs), Math.max(...xs)]
    for (let n = 0; n < 60; n++) {
      const mid = (lo + hi) / 2
      if (skew(mid) > 0) lo = mid
      else hi = mid
    }
    return (lo + hi) / 2
  }
  return { distance, pan }
}

/**
 * Camera for a preset (vertical fov in degrees): looking along the preset direction, at the least
 * distance — and panned in the view plane — so every bay corner projects inside the viewport with a
 * FIT_MARGIN border for this aspect, centred on the hold's projection. The camera basis matches
 * three's lookAt with world up +Y.
 */
export function cameraFrame(view: HoldCameraView, bounds: HoldBounds, fovDeg: number, aspect: number, margin = FIT_MARGIN): CameraFrame {
  return fitCamera(VIEW_DIR[view], bounds, fovDeg, aspect, margin)
}

/** cameraFrame for any view direction (toward the camera; need not be unit length, must not be vertical) */
export function fitCamera(direction: Vec3, bounds: HoldBounds, fovDeg: number, aspect: number, margin = FIT_MARGIN): CameraFrame {
  const tanV = Math.tan((fovDeg * DEG) / 2)
  const tanH = tanV * aspect
  const dir = unit(direction)
  const at = (target: Vec3, distance: number): CameraFrame => ({
    target,
    position: [0, 1, 2].map((a) => target[a]! + dir[a]! * distance) as Vec3
  })
  if (bounds.corners.length === 0) return at(bounds.center, bounds.radius / Math.sin(Math.min(Math.atan(tanV), Math.atan(tanH))))
  const right = unit(cross3([0, 1, 0], dir))
  const up = cross3(dir, right)
  const k = 1 - margin
  const qs = bounds.corners.map((c) => [c[0] - bounds.center[0], c[1] - bounds.center[1], c[2] - bounds.center[2]] as Vec3)
  const zs = qs.map((q) => dot(q, dir))
  const across = fitAxis(qs.map((q) => dot(q, right)), zs, tanH * k)
  const upward = fitAxis(qs.map((q) => dot(q, up)), zs, tanV * k)
  const distance = Math.max(across.distance, upward.distance)
  const [px, py] = [across.pan(distance), upward.pan(distance)]
  return at([0, 1, 2].map((a) => bounds.center[a]! + right[a]! * px + up[a]! * py) as Vec3, distance)
}

const UNKNOWN_HEX = '#6b7479'

/** Box fill from a location color index (locationColor); null = destination unknown: steel grey. */
export const boxFill = (index: number | null): string => (index === null ? UNKNOWN_HEX : LOCATION_PALETTE[(index - 1) % LOCATION_PALETTE.length]!)

/** How far a dimmed box's fill moves toward steel grey, so only the highlighted boxes stay saturated. */
const DIM_DESATURATE = 0.2

/** `hex` mixed `share` of the way toward `toward` (#rrggbb in and out). */
function mix(hex: string, toward: string, share: number): string {
  const channel = (h: string, i: number): number => parseInt(h.slice(1 + 2 * i, 3 + 2 * i), 16)
  const mixed = [0, 1, 2].map((i) => Math.round(channel(hex, i) + (channel(toward, i) - channel(hex, i)) * share))
  return '#' + mixed.map((v) => v.toString(16).padStart(2, '0')).join('')
}

/** A fill mixed DIM_DESATURATE of the way toward steel grey (#rrggbb in and out). */
export const dimmedFill = (hex: string): string => mix(hex, UNKNOWN_HEX, DIM_DESATURATE)

/** How far a brightened box's fill (a hovered or pinned group) moves toward white: a stronger tint, same hue. */
const BRIGHTEN = 0.35

/** A brightened box's fill (#rrggbb in and out). */
export const brightFill = (hex: string): string => mix(hex, '#ffffff', BRIGHTEN)

const AXIS_INDEX: Record<Axis, number> = { x: 0, y: 1, z: 2 }

/**
 * A point in the bay frame — c across and d along the exit axis (both from the low side), u up off
 * the real floor — in the bay group's centred axes. Wall-floored bays map u onto their own floor axis.
 */
function framePoint(ctx: BayCtx, c: number, d: number, u: number): Vec3 {
  const out: Vec3 = [0, 0, 0]
  out[AXIS_INDEX[ctx.cross]] = c - ctx.cw / 2
  out[AXIS_INDEX[ctx.depth]] = d - ctx.dl / 2
  out[AXIS_INDEX[ctx.up]] = ctx.upFlip ? ctx.h / 2 - u : u - ctx.h / 2
  return out
}

/** Floor lines sit this far above the floor face so they never fight with it. */
const FLOOR_LIFT = 0.01

/**
 * The 1-SCU floor lattice of a bay as line-segment endpoints (x, y, z per vertex, two vertices per
 * line) in the bay group's centred axes: a line at every whole cell across and along the exit axis,
 * on the bay's real floor face — one merged geometry per bay.
 */
export function floorGridSegments(bay: Bay): Float32Array {
  const ctx = bayCtx(bay, 0)
  const out: number[] = []
  for (let c = 0; c <= ctx.cw; c++) out.push(...framePoint(ctx, c, 0, FLOOR_LIFT), ...framePoint(ctx, c, ctx.dl, FLOOR_LIFT))
  for (let d = 0; d <= ctx.dl; d++) out.push(...framePoint(ctx, 0, d, FLOOR_LIFT), ...framePoint(ctx, ctx.cw, d, FLOOR_LIFT))
  return new Float32Array(out)
}

/** How far the ruler spine stands off the bay's low across side, its tick length and label gap. */
const RULER_GAP = 0.5
const RULER_TICK = 0.35
const RULER_LABEL_GAP = 0.45

export interface HeightRuler {
  /** spine plus a tick at every level 0..h, as line-segment endpoints */
  segments: Float32Array
  /** a number beside every step-th tick (1..h) */
  labels: { value: number; position: Vec3 }[]
}

/** Screen gap (px) a ruler number needs from the next one. */
const RULER_LABEL_PX = 18

/** Label every tick when ticks are at least RULER_LABEL_PX apart on screen, else every 2nd, else every 4th. */
export const rulerLabelStep = (pxPerCell: number): number => [1, 2].find((s) => s * pxPerCell >= RULER_LABEL_PX) ?? 4

/**
 * A tick ruler up the exit-side vertical edge of a bay, just outside its low across side: a tick at
 * every level, a number at every `step`-th.
 */
export function heightRuler(bay: Bay, step = 1): HeightRuler {
  const ctx = bayCtx(bay, 0)
  const d = ctx.depthFlip ? ctx.dl : 0
  const spine = -RULER_GAP
  const segments = [...framePoint(ctx, spine, d, 0), ...framePoint(ctx, spine, d, ctx.h)]
  const labels: HeightRuler['labels'] = []
  for (let u = 0; u <= ctx.h; u++) {
    segments.push(...framePoint(ctx, spine, d, u), ...framePoint(ctx, spine + RULER_TICK, d, u))
    if (u > 0 && u % step === 0) labels.push({ value: u, position: framePoint(ctx, spine - RULER_LABEL_GAP, d, u) })
  }
  return { segments: new Float32Array(segments), labels }
}

/** Seams sit this far outside the drawn faces so they never fight with them. */
const SEAM_LIFT = 0.004

/**
 * Seams at every interior SCU cell boundary on all six faces of a box, as line-segment endpoints in
 * box-centred axes. `ext` is the box's extent per bay axis (w along x, l along z, h along y); `gap`
 * is how much smaller than its cells the box is drawn.
 */
export function boxSeamSegments(ext: { w: number; l: number; h: number }, gap: number): Float32Array {
  const e: Vec3 = [ext.w, ext.h, ext.l]
  const half = e.map((v) => (v - gap) / 2) as Vec3
  const out: number[] = []
  for (let n = 0; n < 3; n++) {
    for (const side of [-1, 1]) {
      for (const a of [0, 1, 2].filter((i) => i !== n)) {
        // a seam cuts axis a at a cell boundary and runs along the remaining axis b
        const b = 3 - n - a
        for (let k = 1; k < e[a]!; k++) {
          const p: Vec3 = [0, 0, 0]
          const q: Vec3 = [0, 0, 0]
          p[n] = q[n] = side * (half[n]! + SEAM_LIFT)
          p[a] = q[a] = k - e[a]! / 2
          p[b] = -half[b]!
          q[b] = half[b]!
          out.push(...p, ...q)
        }
      }
    }
  }
  return new Float32Array(out)
}

/** From a box's centre to the middle of its top face, along the bay's up axis (away from the floor). */
export function topFaceOffset(p: BoxPlacement, bay: Bay): Vec3 {
  const { up, upFlip } = bayCtx(bay, 0)
  const out: Vec3 = [0, 0, 0]
  out[AXIS_INDEX[up]] = ((upFlip ? -1 : 1) * extOf(p, up)) / 2
  return out
}

/** Share of the footprint the top label (the cargo mark) may cover; the rest is margin. */
const LABEL_FILL = 0.85
/** The same on a top one cell wide (1 and 2 SCU boxes): the mark needs nearly all of so small a face. */
const LABEL_FILL_NARROW = 0.96
/** The label floats this far above the drawn top face. */
const LABEL_LIFT = 0.005

/** Euler that turns a plane facing +z to face `axis` (sign = which way along it); its +x then runs along `textAxis`. */
function faceTo(axis: Axis, sign: 1 | -1, textAxis: Axis): Vec3 {
  const base: Vec3 = axis === 'y' ? [(-sign * Math.PI) / 2, 0, 0] : axis === 'x' ? [0, (sign * Math.PI) / 2, 0] : [0, sign === 1 ? 0 : Math.PI, 0]
  // where the plane's +x lands without a spin; a quarter spin about its normal (applied first) swaps it
  const unspun: Axis = axis === 'x' ? 'z' : 'x'
  return textAxis === unspun ? base : [base[0], base[1], Math.PI / 2]
}

/**
 * Where a box's top label (its cargo mark) lies: a 2:1 plane on its drawn top face (the box is drawn
 * `gap` smaller than its cells), facing away from the floor, its text running along the footprint's
 * long side; a top one cell wide gives it nearly the whole face. Position is an offset from the box
 * centre.
 */
export function topLabelPlane(p: BoxPlacement, bay: Bay, gap: number): { position: Vec3; rotation: Vec3; width: number; height: number } {
  const { up, upFlip } = bayCtx(bay, 0)
  const sign = upFlip ? -1 : 1
  const position: Vec3 = [0, 0, 0]
  position[AXIS_INDEX[up]] = sign * ((extOf(p, up) - gap) / 2 + LABEL_LIFT)
  const [a1, a2] = AXES.filter((a) => a !== up) as [Axis, Axis]
  const [long, short] = extOf(p, a2) > extOf(p, a1) ? [a2, a1] : [a1, a2]
  const fill = extOf(p, short) <= 1 ? LABEL_FILL_NARROW : LABEL_FILL
  const width = Math.min(2 * fill * (extOf(p, short) - gap), fill * (extOf(p, long) - gap))
  return { position, rotation: faceTo(up, sign, long), width, height: width / 2 }
}

/** A mark plane on one face of a box (box-centred offset, euler radians in three's XYZ order). */
export interface FaceLabel {
  /** 'top' (away from the floor) or the side it faces, in the bay frame: 'x+' | 'x-' | 'y+' | … */
  face: 'top' | `${Axis}${'+' | '-'}`
  position: Vec3
  rotation: Vec3
  width: number
  height: number
}

/**
 * The XYZ euler (three's order) of the rotation whose columns are `right`, `up`, `normal` (an orthonormal, right-handed
 * basis): a plane's +x, +y and +z land on them. Computed here, not with three's Matrix4, so this module stays free of three.
 */
function eulerOfBasis(right: Vec3, up: Vec3, normal: Vec3): Vec3 {
  const m13 = normal[0]
  const y = Math.asin(Math.max(-1, Math.min(1, m13)))
  if (Math.abs(m13) < 0.9999999) return [Math.atan2(-normal[1], normal[2]), y, Math.atan2(-up[0], right[0])]
  return [Math.atan2(up[2], up[1]), y, 0]
}

/**
 * The mark's planes on a box: the top (topLabelPlane) and the four sides, never the floor face. A side label stands
 * upright (its +y along the bay's up axis, away from the floor), reads from outside (its +z is the face's outward
 * normal), lies LABEL_LIFT outside the drawn face, and is a 2:1 plane sized to the face:
 * width = min(fill × (horizontal extent − gap), 2 × fill × (up extent − gap)), fill as topLabelPlane (NARROW at ≤ 1 cell).
 */
export function faceLabelPlanes(p: BoxPlacement, bay: Bay, gap: number): FaceLabel[] {
  const { up, upFlip } = bayCtx(bay, 0)
  const upVec: Vec3 = [0, 0, 0]
  upVec[AXIS_INDEX[up]] = upFlip ? -1 : 1
  const upExt = extOf(p, up)
  const labels: FaceLabel[] = [{ face: 'top', ...topLabelPlane(p, bay, gap) }]
  for (const axis of AXES.filter((a) => a !== up)) {
    const across = AXES.find((a) => a !== up && a !== axis)!
    const horizontal = extOf(p, across)
    const fill = Math.min(horizontal, upExt) <= 1 ? LABEL_FILL_NARROW : LABEL_FILL
    const width = Math.min(fill * (horizontal - gap), 2 * fill * (upExt - gap))
    for (const sign of [1, -1] as const) {
      const normal: Vec3 = [0, 0, 0]
      normal[AXIS_INDEX[axis]] = sign
      const position: Vec3 = [0, 0, 0]
      position[AXIS_INDEX[axis]] = sign * ((extOf(p, axis) - gap) / 2 + LABEL_LIFT)
      labels.push({
        face: `${axis}${sign === 1 ? '+' : '-'}`,
        position,
        rotation: eulerOfBasis(cross3(upVec, normal), upVec, normal),
        width,
        height: width / 2
      })
    }
  }
  return labels
}

/**
 * The unload-order badge's anchor: the top-face corner on the exit side and the high across side
 * (the ruler numbers stand off the low side).
 */
export function badgeOffset(p: BoxPlacement, bay: Bay): Vec3 {
  const ctx = bayCtx(bay, 0)
  const out = topFaceOffset(p, bay)
  out[AXIS_INDEX[ctx.cross]] = extOf(p, ctx.cross) / 2
  out[AXIS_INDEX[ctx.depth]] = (bay.exit.dir * extOf(p, ctx.depth)) / 2
  return out
}

/** Raycast stand-in for decorative objects: never a pick target, so a press near them can't grab a box. */
export const noRaycast = (): void => undefined
