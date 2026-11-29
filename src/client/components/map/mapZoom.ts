// Pure camera math of the 3D route map's continuous zoom (Polish 1 §11). No React, no three.
//
// The wheel and pinch zoom to the cursor all the way into a planet's neighbourhood: the least distance
// is set by what is under or nearest the cursor (or the pinch's midpoint), so a scroll alone flies from
// the whole system to a planet's moons and stations and the zoom levels (mapLevels) split on their own.
// FOCUS stays the fast animated shortcut.
//
// Float precision. World positions are float64 on the CPU but float32 on the GPU, where a vertex far from
// the scene's origin loses metres to kilometres. The layers drawn from vertex data in world positions (the
// places, their drop lines, the route) are therefore drawn relative to a floating origin near the camera's
// target (`nextOrigin`): the GPU only ever sees small numbers near the camera, so a zoom can go down to a
// few planet radii and on to a station with no jitter. The rest is placed per object in float64 already
// (bodies, badges, labels), or fades out at close range (the system's orbit rings and grid).
import type { V3 } from './mapGeometry'
import type { Px } from './mapPointer'

/** what a zoom closes in on: a planet or moon (its true radius), or a place (r = 0); world units */
export interface ZoomSubject {
  id: string
  world: V3
  r: number
}

/** a subject as the camera sees it: its screen position, its disc's radius on screen (px) and its distance */
export interface ZoomCandidate {
  subject: ZoomSubject
  screen: Px
  screenR: number
  depth: number
}

/** a zoom stops this many radii from the centre of a planet or moon (it fills the view, the camera stays out) */
export const BODY_MIN_RADII = 2.5
/** the camera never comes nearer than this many radii to any planet's or moon's centre */
export const CLEAR_RADII = 1.1
/** …and a zoom stops this far (m) from a station or another place */
export const PLACE_MIN_M = 50_000
/** the least distance in any case (m): an empty view still has one */
const LEAST_M = 1_000
/** a place within a finger (px) of the cursor is what it means */
export const PLACE_PICK_PX = 28
/** a card row zooms to a place from this many times its least distance: its neighbourhood in view */
export const ZOOM_TO_FACTOR = 4
/**
 * the floating origin moves to the camera's target once the target is this many camera distances away from
 * it: float32 rounding of the drawn positions near the camera then stays under 1000 × 2^-24 ≈ 6e-5 of the
 * distance, about 0.06 px on a 1000 px view
 */
export const REBASE_RATIO = 1000

const dist2 = (a: Px, b: Px): number => Math.hypot(a[0] - b[0], a[1] - b[1])
const dist3 = (a: V3, b: V3): number => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])

/** a view's least distances in its world units: from a place, and in any case */
export interface ZoomScale {
  place: number
  least: number
}

/**
 * The least distances of a view drawn at `unitM` metres per world unit. `null` is the schematic ALL view
 * (no true distances): a place there keeps a thousandth of the view's `radius` (its least distance before
 * §11); a planet's few radii hold in every view.
 */
export const zoomScale = (unitM: number | null, radius: number): ZoomScale =>
  unitM === null ? { place: radius / 1000, least: radius * 1e-6 } : { place: PLACE_MIN_M / unitM, least: LEAST_M / unitM }

/**
 * The subjects of a view: every planet and moon with its true radius, every station and gateway. A surface
 * stop's marker stands at its body's centre and is the body itself (I1): it is left out.
 */
export function zoomSubjectsOf(bodies: { id: string; kind: string; world: V3; r: number }[], markers: { id: string; kind: string; world: V3 }[]): ZoomSubject[] {
  return [
    ...bodies.filter((b) => b.r > 0).map((b) => ({ id: b.id, world: b.world, r: b.r })),
    ...markers.filter((m) => m.kind !== 'outpost').map((m) => ({ id: m.id, world: m.world, r: 0 }))
  ]
}

/**
 * What is under `at` (screen px): a place within a finger of it, unless it is inside the planet or moon
 * under `at`, or behind it; else that front planet or moon. Null over empty space.
 */
export function pickSubjectUnder(cands: ZoomCandidate[], at: Px): ZoomSubject | null {
  let cover: ZoomCandidate | null = null
  for (const c of cands) if (c.subject.r > 0 && dist2(c.screen, at) <= c.screenR && (!cover || c.depth < cover.depth)) cover = c
  const hidden = (c: ZoomCandidate): boolean =>
    cover !== null && (c.depth > cover.depth || dist3(c.subject.world, cover.subject.world) <= 1.05 * cover.subject.r)
  let place: ZoomCandidate | null = null
  for (const c of cands) {
    if (c.subject.r > 0 || dist2(c.screen, at) > PLACE_PICK_PX || hidden(c)) continue
    if (!place || dist2(c.screen, at) < dist2(place.screen, at)) place = c
  }
  return place?.subject ?? cover?.subject ?? null
}

/**
 * What a zoom at `at` (screen px: the cursor, or the pinch's midpoint) closes in on: what is under it
 * (pickSubjectUnder); else the nearest on screen (a body by its edge). Null with no candidate.
 */
export function pickZoomSubject(cands: ZoomCandidate[], at: Px): ZoomSubject | null {
  const under = pickSubjectUnder(cands, at)
  if (under) return under
  let best: { c: ZoomCandidate; gap: number } | null = null
  for (const c of cands) {
    const gap = Math.max(0, dist2(c.screen, at) - (c.subject.r > 0 ? c.screenR : 0))
    if (!best || gap < best.gap) best = { c, gap }
  }
  return best?.c.subject ?? null
}

/** The least camera distance (world units) of a zoom into `subject`: a few radii from a body, a short way from a place. */
export function minZoomDistance(subject: ZoomSubject | null, scale: ZoomScale): number {
  const own = subject ? (subject.r > 0 ? BODY_MIN_RADII * subject.r : scale.place) : 0
  return Math.max(own, scale.least)
}

/** where the ray target + u·t enters and leaves a body's clearance sphere (CLEAR_RADII), or null */
function crossing(target: V3, u: V3, body: ZoomSubject): [number, number] | null {
  const R = CLEAR_RADII * body.r
  const o = [0, 1, 2].map((k) => target[k]! - body.world[k]!) as V3
  const b = o[0] * u[0] + o[1] * u[1] + o[2] * u[2]
  const c = o[0] ** 2 + o[1] ** 2 + o[2] ** 2 - R * R
  const disc = b * b - c
  if (disc <= 0) return null
  const s = Math.sqrt(disc)
  return [-b - s, -b + s]
}

/**
 * How far the camera may travel from `camera` along `dir` (unit: the cursor's or the pinch midpoint's ray,
 * which is where three's zoom to the cursor moves it) before it enters any planet's or moon's clearance
 * sphere. A camera already inside a clearance sphere may not go any deeper into it (0 while the ray heads
 * inward). Infinity when nothing is in the way.
 *
 * Fix round 3: the guard was taken along the line from the orbit target to the camera, which is the zoom's
 * path only when the cursor is on the view's centre; off it, a step could jump through a planet.
 */
export function rayTravel(camera: V3, dir: V3, bodies: ZoomSubject[]): number {
  let travel = Infinity
  for (const b of bodies) {
    if (b.r <= 0) continue
    const R = CLEAR_RADII * b.r
    const o = [0, 1, 2].map((k) => camera[k]! - b.world[k]!) as V3
    const along = o[0] * dir[0] + o[1] * dir[1] + o[2] * dir[2]
    const c = o[0] ** 2 + o[1] ** 2 + o[2] ** 2 - R * R
    if (c <= 0) {
      // inside the clearance (a rounding error past its edge, or put there by a pan): never deeper
      if (along < 0) travel = 0
      continue
    }
    const disc = along * along - c
    if (disc <= 0 || along >= 0) continue
    travel = Math.min(travel, -along - Math.sqrt(disc))
  }
  return Math.max(0, travel)
}

/** The camera at `p` is inside some planet's or moon's clearance sphere. */
// (a camera stopped on the sphere by the zoom guard, a rounding error inside it, is not in)
export const insideClearance = (p: V3, bodies: ZoomSubject[]): boolean => bodies.some((b) => b.r > 0 && dist3(p, b.world) < CLEAR_RADII * b.r * (1 - 1e-6))

/**
 * After a move of the controls (a pinch's rotation, a pan, a rotation, a zoom step): the move is taken
 * back when it took the camera into, or through, a clearance sphere it was outside of. Only a small move
 * is taken back (at most a quarter of the camera's distance to its target), never a framing or a flight's
 * landing, so nothing jumps: the camera just does not go in.
 */
export function refuseMove(from: V3, fromTarget: V3, to: V3, bodies: ZoomSubject[]): boolean {
  if (dist3(from, to) > 0.25 * dist3(from, fromTarget)) return false
  return bodies.some((b) => {
    if (b.r <= 0) return false
    const R = CLEAR_RADII * b.r * (1 - 1e-6)
    return dist3(from, b.world) >= R && segmentDistance(from, to, b.world) < R
  })
}

/** the least distance from the straight move a → b to `c` */
function segmentDistance(a: V3, b: V3, c: V3): number {
  const ab = [0, 1, 2].map((k) => b[k]! - a[k]!) as V3
  const len2 = ab[0] ** 2 + ab[1] ** 2 + ab[2] ** 2
  const t = len2 > 0 ? Math.min(1, Math.max(0, ((c[0] - a[0]) * ab[0] + (c[1] - a[1]) * ab[1] + (c[2] - a[2]) * ab[2]) / len2)) : 0
  return dist3([a[0] + ab[0] * t, a[1] + ab[1] * t, a[2] + ab[2] * t], c)
}

/** `d`, moved out along `u` until the camera at target + u·d is clear of every body (a flight's landing). */
export function clearOf(target: V3, u: V3, d: number, bodies: ZoomSubject[]): number {
  let out = d
  for (let pass = 0; pass <= bodies.length; pass++) {
    let moved = false
    for (const b of bodies) {
      const x = b.r > 0 ? crossing(target, u, b) : null
      if (x && out > x[0] && out < x[1]) {
        out = x[1]
        moved = true
      }
    }
    if (!moved) break
  }
  return out
}

/**
 * A card row's zoom to `world`: the camera flies along the straight line from where it is to the place
 * and lands `distance` from it (or nearer, if it already is). The landing moves back toward the camera
 * past any planet or moon on that line, so the whole flight stays on a clear stretch of it (fix round 3:
 * a straight flight never crosses a planet; it ends on the camera's side of it). Returns the landing's
 * direction from the place (toward the camera) and its distance.
 */
export function zoomLanding(camera: V3, world: V3, distance: number, bodies: ZoomSubject[]): { dir: V3; d: number } {
  const s0 = dist3(camera, world)
  const dir: V3 = s0 > 0 ? ([0, 1, 2].map((k) => (camera[k]! - world[k]!) / s0) as V3) : [0, 0, 1]
  let d = Math.min(s0 > 0 ? s0 : distance, distance)
  for (let pass = 0; pass <= bodies.length; pass++) {
    let moved = false
    for (const b of bodies) {
      const x = b.r > 0 ? crossing(world, dir, b) : null
      // a clearance sphere between the landing and the camera (or around the landing): land on its camera side
      if (x && x[1] > d && x[0] < s0) {
        d = x[1]
        moved = true
      }
    }
    if (!moved) break
  }
  return { dir, d }
}

/** The least distance the controls take: a larger one never pushes the camera back, the zoom just stops where it is. */
export const steadyMinDistance = (min: number, current: number): number => Math.min(min, current)

/** the camera as the least-distance rule sees it */
export interface ZoomView {
  camera: V3
  target: V3
  /** the unit ray from the camera through a screen point (px): where three's zoom to the cursor moves it */
  rayAt: (at: Px) => V3
  /** a point's screen position (px), its distance from the camera and whether it is in front of it */
  project: (p: V3) => { screen: Px; depth: number; inFront: boolean }
  /** world units per px at a distance */
  perPx: (depth: number) => number
}

/**
 * The controls' least distance now, for a zoom at `at`: the subject's own least distance, and never into a
 * body on the way; never above the current distance (no jump).
 */
export function leastZoomDistance(subjects: ZoomSubject[], view: ZoomView, at: Px, scale: ZoomScale, subject = zoomSubjectAt(subjects, view, at)): number {
  const current = dist3(view.camera, view.target)
  const own = minZoomDistance(subject, scale)
  // three moves the camera current − least along the cursor's ray, toward the subject: it stops `own` from the
  // subject itself (fix round 4: not from the orbit target, which lies elsewhere when the cursor is off-centre)
  const toSubject = subject ? current - Math.max(0, dist3(view.camera, subject.world) - own) : own
  // and never as far as the first clearance it would enter
  const guard = current - rayTravel(view.camera, view.rayAt(at), subjects)
  return steadyMinDistance(Math.max(toSubject, guard, scale.least), current)
}

/** the subjects in front of the camera, as it sees them now */
function candidatesOf(subjects: ZoomSubject[], view: ZoomView): ZoomCandidate[] {
  const cands: ZoomCandidate[] = []
  for (const s of subjects) {
    const p = view.project(s.world)
    if (p.inFront) cands.push({ subject: s, screen: p.screen, screenR: s.r / view.perPx(p.depth), depth: p.depth })
  }
  return cands
}

/** What a zoom at `at` closes in on, as the camera sees the subjects now (pickZoomSubject). */
export const zoomSubjectAt = (subjects: ZoomSubject[], view: ZoomView, at: Px): ZoomSubject | null => pickZoomSubject(candidatesOf(subjects, view), at)

/** What is under `at`, as the camera sees the subjects now (pickSubjectUnder): null over empty space. */
export const zoomSubjectUnder = (subjects: ZoomSubject[], view: ZoomView, at: Px): ZoomSubject | null => pickSubjectUnder(candidatesOf(subjects, view), at)

/**
 * One wheel step (fix round 4): the camera and its orbit target scaled by `step` about the world point
 * under the cursor, on the cursor's ray `dir` at the depth of `subject` (or of the target). The view never
 * turns, so every point on the cursor's ray stays under the cursor. Zooming in (step < 1) stops at the
 * subject's own least distance, before the first planet's clearance on the ray, and at the view's least
 * distance; never pushing the camera back. Zooming out stops at `maxDistance` from the target and before
 * the clearance of a planet behind the camera.
 */
export function wheelZoom(
  camera: V3,
  target: V3,
  dir: V3,
  step: number,
  subject: ZoomSubject | null,
  subjects: ZoomSubject[],
  scale: ZoomScale,
  maxDistance: number
): { camera: V3; target: V3 } {
  const radius = dist3(camera, target)
  const depthOf = (p: V3): number => (p[0] - camera[0]) * dir[0] + (p[1] - camera[1]) * dir[1] + (p[2] - camera[2]) * dir[2]
  let depth = subject ? depthOf(subject.world) : depthOf(target)
  if (!(depth > 0)) depth = radius
  const anchor = [0, 1, 2].map((k) => camera[k]! + dir[k]! * depth) as V3
  let k = step
  if (step < 1) {
    const lows = [scale.least / Math.max(radius, 1e-300), 1 - rayTravel(camera, dir, subjects) / depth]
    if (subject) lows.push(minZoomDistance(subject, scale) / Math.max(dist3(camera, subject.world), 1e-300))
    k = Math.min(1, Math.max(step, ...lows))
  } else {
    // the camera backs away along the cursor's ray: never into or through a planet behind it
    const back = rayTravel(camera, [-dir[0], -dir[1], -dir[2]], subjects)
    k = Math.max(1, Math.min(step, maxDistance / Math.max(radius, 1e-300), 1 + back / depth))
  }
  const scaled = (p: V3): V3 => [0, 1, 2].map((i) => anchor[i]! + (p[i]! - anchor[i]!) * k) as V3
  return { camera: scaled(camera), target: scaled(target) }
}

/** How far from a place a card row's zoom lands: its neighbourhood in view. */
export const zoomToDistance = (subject: ZoomSubject, scale: ZoomScale): number => ZOOM_TO_FACTOR * minZoomDistance(subject, scale)

/**
 * The orbit target moved along the camera's line of sight onto the horizontal plane at `planeY` (the
 * height of what the cursor zooms toward), or null when that plane is behind the camera, edge-on, or more
 * than `maxFactor` times farther than the target now, or farther from the camera than `maxDistance` (the
 * controls would pull the camera in on their next update).
 *
 * Fix round 2: OrbitControls' zoom to the cursor (with `screenSpacePanning` off) closes in on the plane
 * through its target. The view's opening target is the centre of its bounds, which can be gigametres
 * above the ecliptic, so a zoom at a planet converged on a point of that plane above it and stopped
 * short. The target moved along the line of sight leaves the view exactly as it is.
 */
export function retargetOnPlane(camera: V3, target: V3, planeY: number, maxFactor = 20, maxDistance = Infinity): V3 | null {
  const dir = [0, 1, 2].map((k) => target[k]! - camera[k]!) as V3
  const len = Math.hypot(...dir)
  if (len <= 0 || Math.abs(dir[1]) < 1e-12 * len) return null
  const t = (planeY - camera[1]) / dir[1]
  if (t <= 0 || t > maxFactor || len * t > maxDistance) return null
  return [camera[0] + dir[0] * t, planeY, camera[2] + dir[2] * t]
}

/** Where a pinch zooms: the midpoint of the fingers down (two or more), else `fallback` (the last pointer). */
export function pinchAnchor(fingers: Px[], fallback: Px): Px {
  if (fingers.length < 2) return fallback
  const [a, b] = fingers
  return [(a![0] + b![0]) / 2, (a![1] + b![1]) / 2]
}

/** The floating origin for a camera looking at `target` from `distance`: kept, or moved to the target once it is far off. */
export function nextOrigin(origin: V3, target: V3, distance: number): V3 {
  return dist3(origin, target) > REBASE_RATIO * distance ? ([target[0], target[1], target[2]] as V3) : origin
}

/** a world position relative to the floating origin (what the GPU is given) */
export const localOf = (p: V3, origin: V3): V3 => [p[0] - origin[0] + 0, p[1] - origin[1] + 0, p[2] - origin[2] + 0]
