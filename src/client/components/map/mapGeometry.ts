// Pure geometry of the 3D route map: no React, no three. Positions here are world units (y up).
import { fitCamera, type CameraFrame } from '../hold/holdGeometry'
import type { MapView } from './mapModel'

export type V3 = [number, number, number]

/**
 * Metres per world unit for each view: model positions are raw metres (~6e10 across a system), far
 * beyond float precision of a depth buffer at 1:1. System view is drawn in Gm (a floating origin keeps a
 * zoom into a planet's neighbourhood precise, mapZoom); ALL is schematic (clusters of 1000 model units),
 * drawn at 1/100.
 */
export const UNIT_M: Record<MapView['mode'], number> = { system: 1e9, all: 100 }

/** the grid's ring label unit per view (ALL has no grid) */
export const GRID_UNIT: Record<MapView['mode'], string> = { system: 'Gm', all: '' }

/** a body's neighbourhood is framed at megametre scale: the least half-size (MIN_HALF) is one of these units */
export const FRAME_UNIT_M = 1e6

/**
 * Game frame (ecliptic x-y, z toward the system's north) to world (y up), scaled to `unit` metres.
 * A proper rotation, so the map is not mirrored; `+ 0` keeps -0 out of the output.
 */
export const toWorld = (p: readonly number[], unit: number): V3 => [p[0]! / unit + 0, p[2]! / unit + 0, -p[1]! / unit + 0]

/** the model's game-frame bounds as a world box */
export function worldBounds(bounds: { min: V3; max: V3 }, unit: number): { min: V3; max: V3 } {
  const a = toWorld(bounds.min, unit)
  const b = toWorld(bounds.max, unit)
  return { min: [0, 1, 2].map((k) => Math.min(a[k]!, b[k]!)) as V3, max: [0, 1, 2].map((k) => Math.max(a[k]!, b[k]!)) as V3 }
}

/** `segments` points of a circle of `radius` around `center`, flat in the plane y = center.y (a line loop) */
export function orbitRing(center: V3, radius: number, segments = 128): Float32Array {
  const out = new Float32Array(segments * 3)
  for (let i = 0; i < segments; i++) {
    const a = (i / segments) * Math.PI * 2
    out[3 * i] = center[0] + radius * Math.cos(a)
    out[3 * i + 1] = center[1]
    out[3 * i + 2] = center[2] + radius * Math.sin(a)
  }
  return out
}

/**
 * Light latitude/longitude lines on the unit sphere as line-segment pairs: `lats` parallels strictly
 * between the poles and `longs` meridians (pole to pole), `steps` segments each.
 */
export function latLongSegments(lats = 5, longs = 12, steps = 32): Float32Array {
  const out: number[] = []
  const push = (a: V3, b: V3): void => void out.push(...a, ...b)
  for (let i = 1; i <= lats; i++) {
    const phi = -Math.PI / 2 + (i * Math.PI) / (lats + 1)
    const [y, r] = [Math.sin(phi), Math.cos(phi)]
    for (let s = 0; s < steps; s++) {
      const [a, b] = [(s / steps) * Math.PI * 2, ((s + 1) / steps) * Math.PI * 2]
      push([r * Math.cos(a), y, r * Math.sin(a)], [r * Math.cos(b), y, r * Math.sin(b)])
    }
  }
  for (let j = 0; j < longs; j++) {
    const theta = (j / longs) * Math.PI * 2
    const [cx, cz] = [Math.cos(theta), Math.sin(theta)]
    for (let s = 0; s < steps; s++) {
      const [a, b] = [-Math.PI / 2 + (s / steps) * Math.PI, -Math.PI / 2 + ((s + 1) / steps) * Math.PI]
      push([Math.cos(a) * cx, Math.sin(a), Math.cos(a) * cz], [Math.cos(b) * cx, Math.sin(b), Math.cos(b) * cz])
    }
  }
  return new Float32Array(out)
}

/**
 * World units per screen pixel at `distance` from a perspective camera (vertical fov in degrees,
 * viewport height in CSS pixels). Multiplying a size in pixels by this keeps it constant on screen.
 */
export const worldPerPixel = (distance: number, fovDeg: number, viewportPx: number): number =>
  (2 * distance * Math.tan((fovDeg * Math.PI) / 360)) / Math.max(1, viewportPx)

/** Round distance rings (1-2-5 steps) for the polar grid, the last one reaching past `extent`. */
export function gridRings(extent: number): { step: number; radii: number[] } {
  const target = Math.max(extent, 1e-9) / 5
  const mag = 10 ** Math.floor(Math.log10(target))
  const step = [1, 2, 5, 10].map((m) => m * mag).find((s) => s >= target)!
  const count = Math.max(1, Math.ceil(extent / step - 1e-9))
  return { step, radii: Array.from({ length: count }, (_, i) => step * (i + 1)) }
}

/** The polar grid on the ecliptic (y = 0): its rings and `spokes` radial lines to the outer ring, as segment pairs. */
export function polarGridSegments(radii: number[], spokes = 12, steps = 128): Float32Array {
  const out: number[] = []
  for (const r of radii) {
    for (let s = 0; s < steps; s++) {
      const [a, b] = [(s / steps) * Math.PI * 2, ((s + 1) / steps) * Math.PI * 2]
      out.push(r * Math.cos(a), 0, r * Math.sin(a), r * Math.cos(b), 0, r * Math.sin(b))
    }
  }
  const outer = radii[radii.length - 1] ?? 0
  for (let j = 0; j < spokes; j++) {
    const a = (j / spokes) * Math.PI * 2
    out.push(0, 0, 0, outer * Math.cos(a), 0, outer * Math.sin(a))
  }
  return new Float32Array(out)
}

/** The drawn radius of a body: its minimum on-screen size in world units, at most `cap`, never below its true radius. */
export const inflatedRadius = (trueR: number, minWorld: number, cap: number): number => Math.max(trueR, Math.min(minWorld, cap))

/** share of the way to the nearest place an inflated body may reach */
const INFLATE_SHARE = 0.4

/**
 * How far a body may be inflated: 40 % of the distance to the nearest place around it, so a planet
 * drawn at its minimum size never swallows its orbital stations. Places drawn at the body itself
 * (collapsed outposts, within its true radius) do not count. Infinity when nothing is near.
 */
export function inflateCap(center: V3, trueR: number, places: V3[]): number {
  let nearest = Infinity
  for (const p of places) {
    const d = Math.hypot(p[0] - center[0], p[1] - center[1], p[2] - center[2])
    if (d > trueR * 1.05 && d < nearest) nearest = d
  }
  return INFLATE_SHARE * nearest
}

export const clampToBox = (p: V3, min: V3, max: V3): V3 => [0, 1, 2].map((k) => Math.min(max[k]!, Math.max(min[k]!, p[k]!))) as V3

/** the least half-size framed: a single point (one station, an empty view) is still framed from a finite distance */
const MIN_HALF = 1

/**
 * The camera looking along `dir` (toward the camera) that frames the world box min..max for this
 * vertical fov and aspect: the hold's fit helper (every corner inside the viewport, with a margin).
 */
export function mapCameraFrame(dir: V3, min: V3, max: V3, fovDeg: number, aspect: number): CameraFrame {
  const center = [0, 1, 2].map((k) => (min[k]! + max[k]!) / 2) as V3
  const half = [0, 1, 2].map((k) => Math.max((max[k]! - min[k]!) / 2, k === 1 ? 0 : MIN_HALF)) as V3
  const corners: V3[] = []
  for (const sx of [-1, 1]) for (const sy of [-1, 1]) for (const sz of [-1, 1]) corners.push([center[0] + sx * half[0], center[1] + sy * half[1], center[2] + sz * half[2]])
  return fitCamera(dir, { center, radius: Math.hypot(...half), corners }, fovDeg, aspect)
}

/**
 * A planet's or moon's neighbourhood (world units): the body, its moons, and every place of either (its
 * stations and surface outposts), spheres taken whole. Null for a body not given.
 */
export function neighbourhoodBox(bodyId: string, bodies: { id: string; parent: string | null; world: V3; r: number }[], places: { world: V3; body?: string | null }[]): { lo: V3; hi: V3 } | null {
  const own = bodies.filter((b) => b.id === bodyId || b.parent === bodyId)
  if (!own.some((b) => b.id === bodyId)) return null
  const ids = new Set(own.map((b) => b.id))
  const lo: V3 = [Infinity, Infinity, Infinity]
  const hi: V3 = [-Infinity, -Infinity, -Infinity]
  const take = (p: V3, r: number): void => {
    for (let k = 0; k < 3; k++) {
      lo[k] = Math.min(lo[k]!, p[k]! - r)
      hi[k] = Math.max(hi[k]!, p[k]! + r)
    }
  }
  for (const b of own) take(b.world, b.r)
  for (const p of places) if (p.body && ids.has(p.body)) take(p.world, 0)
  return { lo, hi }
}

/**
 * The camera frame of a body's neighbourhood box in a view drawn at `unitM` metres per unit, framed in
 * FRAME_UNIT_M units: its least half-size (MIN_HALF) is a megametre, not a view's unit.
 */
export function neighbourhoodFrame(dir: V3, lo: V3, hi: V3, fovDeg: number, aspect: number, unitM: number): CameraFrame {
  const k = unitM / FRAME_UNIT_M
  const c = [0, 1, 2].map((i) => (lo[i]! + hi[i]!) / 2) as V3
  const f = mapCameraFrame(dir, lo.map((v, i) => (v - c[i]!) * k) as V3, hi.map((v, i) => (v - c[i]!) * k) as V3, fovDeg, aspect)
  const back = (p: V3): V3 => [0, 1, 2].map((i) => c[i]! + p[i]! / k) as V3
  return { ...f, position: back(f.position), target: back(f.target) }
}

/**
 * The camera's clipping planes at `distance` from its target in a view of `radius` (world units): they
 * follow the distance, so the depth buffer keeps its precision from a whole system down to a planet's
 * neighbourhood (mapZoom). The far plane reaches past the whole view: `reach` is the camera's distance to
 * the farthest corner of the view's bounds, with a margin for the grid's outer ring; never beyond the old
 * `distance + 6 radius`. A tighter far plane keeps more depth precision for the far bodies.
 */
export function clipPlanes(distance: number, radius: number, reach = distance + radius * 6): { near: number; far: number } {
  return { near: Math.max(distance / 2000, radius * 1e-7), far: Math.min(distance + radius * 6, reach * 1.1 + radius * 0.5) }
}

/**
 * The system's orbit rings and polar grid (128 segments, in world positions) show while the camera is at
 * least a tenth of the ring's radius from it: nearer, the straight segments stray visibly from the true
 * circle (and float32 shows), so the system-scale lines give way as the zoom flies into a planet system.
 */
export const systemLineVisible = (distanceToLine: number, ringRadius: number): boolean => distanceToLine >= 0.1 * ringRadius

/** A label's projected point (NDC) is shown: within the view and a margin, between the near and far planes (not behind the camera). */
export const labelOnScreen = (v: { x: number; y: number; z: number }): boolean => v.z >= -1 && v.z <= 1 && Math.abs(v.x) <= 1.2 && Math.abs(v.y) <= 1.2

/** a camera pose: where it is and where it looks */
export interface Pose {
  position: V3
  target: V3
}

const easeInOut = (t: number): number => (t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2)
const lerp = (a: number, b: number, k: number): number => a + (b - a) * k

/**
 * The camera of a flight from `from` to `to` at time `t` (0..1, eased in and out): the look point
 * slides, the view direction turns, and the distance changes evenly in scale (a flight from a whole
 * system down to one planet spends as long at each order of magnitude).
 */
export function flyPose(from: Pose, to: Pose, t: number): Pose {
  if (t <= 0) return from
  const k = easeInOut(Math.min(1, t))
  const target = [0, 1, 2].map((i) => lerp(from.target[i]!, to.target[i]!, k)) as V3
  const offFrom = [0, 1, 2].map((i) => from.position[i]! - from.target[i]!) as V3
  const offTo = [0, 1, 2].map((i) => to.position[i]! - to.target[i]!) as V3
  const dFrom = Math.max(Math.hypot(...offFrom), 1e-12)
  const dTo = Math.max(Math.hypot(...offTo), 1e-12)
  const dir = [0, 1, 2].map((i) => lerp(offFrom[i]! / dFrom, offTo[i]! / dTo, k)) as V3
  const len = Math.hypot(...dir)
  const unit = len > 1e-9 ? (dir.map((v) => v / len) as V3) : (offTo.map((v) => v / dTo) as V3)
  const d = Math.exp(lerp(Math.log(dFrom), Math.log(dTo), k))
  return { position: [0, 1, 2].map((i) => target[i]! + unit[i]! * d) as V3, target }
}

/**
 * A card row's zoom flight (mapZoom.zoomLanding): the camera moves along the straight line from where it
 * is toward the place, its distance changing evenly in scale, while the look point slides onto the place.
 * `to.position` lies on the line from `to.target` through `from.position`, so every frame stays on it: a
 * stretch the landing rule keeps clear of every planet.
 */
export function lineFlightPose(from: Pose, to: Pose, t: number): Pose {
  if (t <= 0) return from
  const k = easeInOut(Math.min(1, t))
  const target = [0, 1, 2].map((i) => lerp(from.target[i]!, to.target[i]!, k)) as V3
  const off = [0, 1, 2].map((i) => from.position[i]! - to.target[i]!) as V3
  const s0 = Math.max(Math.hypot(...off), 1e-12)
  const s1 = Math.max(Math.hypot(to.position[0] - to.target[0], to.position[1] - to.target[1], to.position[2] - to.target[2]), 1e-12)
  const s = Math.exp(lerp(Math.log(s0), Math.log(s1), k))
  return { position: [0, 1, 2].map((i) => to.target[i]! + (off[i]! / s0) * s) as V3, target }
}
