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
 * What a zoom at `at` (screen px: the cursor, or the pinch's midpoint) closes in on: a place within a
 * finger of it, unless it is inside the planet or moon under `at`, or behind it; else that front planet
 * or moon; else the nearest on screen (a body by its edge). Null with no candidate.
 */
export function pickZoomSubject(cands: ZoomCandidate[], at: Px): ZoomSubject | null {
  let cover: ZoomCandidate | null = null
  for (const c of cands) if (c.subject.r > 0 && dist2(c.screen, at) <= c.screenR && (!cover || c.depth < cover.depth)) cover = c
  const hidden = (c: ZoomCandidate): boolean =>
    cover !== null && (c.depth > cover.depth || dist3(c.subject.world, cover.subject.world) <= 1.05 * cover.subject.r)
  let place: ZoomCandidate | null = null
  for (const c of cands) {
    if (c.subject.r > 0 || dist2(c.screen, at) > PLACE_PICK_PX || hidden(c)) continue
    if (!place || dist2(c.screen, at) < dist2(place.screen, at)) place = c
  }
  if (place) return place.subject
  if (cover) return cover.subject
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
 * The least distance along the camera's direction `u` (unit, from the target to the camera) that keeps it
 * out of every body it would fly into from `current`: the far side of the first clearance sphere the zoom
 * would enter. A body the camera is already in does not count (nothing pushes it out); 0 when none is in
 * the way.
 */
export function bodyGuard(target: V3, u: V3, current: number, bodies: ZoomSubject[]): number {
  let least = 0
  for (const b of bodies) {
    if (b.r <= 0) continue
    const x = crossing(target, u, b)
    // a camera resting on the sphere (its exit a rounding error past it) is not inside it
    if (x && x[1] > 0 && x[1] <= current * (1 + 1e-6)) least = Math.max(least, x[1])
  }
  return least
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

/** The least distance the controls take: a larger one never pushes the camera back, the zoom just stops where it is. */
export const steadyMinDistance = (min: number, current: number): number => Math.min(min, current)

/** the camera as the least-distance rule sees it */
export interface ZoomView {
  camera: V3
  target: V3
  /** a point's screen position (px), its distance from the camera and whether it is in front of it */
  project: (p: V3) => { screen: Px; depth: number; inFront: boolean }
  /** world units per px at a distance */
  perPx: (depth: number) => number
}

/**
 * The controls' least distance now, for a zoom at `at`: the subject's own least distance, and never into a
 * body on the way; never above the current distance (no jump).
 */
export function leastZoomDistance(subjects: ZoomSubject[], view: ZoomView, at: Px, scale: ZoomScale): number {
  const cands: ZoomCandidate[] = []
  for (const s of subjects) {
    const p = view.project(s.world)
    if (p.inFront) cands.push({ subject: s, screen: p.screen, screenR: s.r / view.perPx(p.depth), depth: p.depth })
  }
  const current = dist3(view.camera, view.target)
  const u = current > 0 ? ([0, 1, 2].map((k) => (view.camera[k]! - view.target[k]!) / current) as V3) : ([0, 1, 0] as V3)
  const own = minZoomDistance(pickZoomSubject(cands, at), scale)
  return steadyMinDistance(Math.max(own, bodyGuard(view.target, u, current, subjects)), current)
}

/** How far from a place a card row's zoom lands: its neighbourhood in view. */
export const zoomToDistance = (subject: ZoomSubject, scale: ZoomScale): number => ZOOM_TO_FACTOR * minZoomDistance(subject, scale)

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
