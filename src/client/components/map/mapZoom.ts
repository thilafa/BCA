// Pure camera math of the 3D route map's continuous zoom (Polish 1 §11). No React, no three.
//
// The wheel and pinch zoom to the cursor all the way into a planet's neighbourhood: the least distance
// is set by what is under or nearest the cursor (or the orbit target), so a scroll alone flies from the
// whole system to a planet's moons and stations and the zoom levels (mapLevels) split on their own.
// FOCUS stays the fast animated shortcut.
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
/** …and this far (m) from a station or another place */
export const PLACE_MIN_M = 50_000
/**
 * …and never nearer than this share of the distance from the view's centre: world positions are float32
 * on the GPU, so their rounding stays under a pixel (about 2^-24 of the distance, against a pixel of
 * 0.83 x distance / view height at the least distance)
 */
export const FLOAT_FLOOR = 1e-4
/** the least distance in any case (m): an empty view still has one */
const LEAST_M = 1_000
/** a place within a finger (px) of the cursor is what it means */
export const PLACE_PICK_PX = 28
/** a card row zooms to a place from this many times its least distance: its neighbourhood in view */
export const ZOOM_TO_FACTOR = 4

const dist2 = (a: Px, b: Px): number => Math.hypot(a[0] - b[0], a[1] - b[1])

/** a view's least distances in its world units: from a place, and in any case */
export interface ZoomScale {
  place: number
  least: number
}

/**
 * The least distances of a view drawn at `unitM` metres per world unit; `null` for the schematic ALL
 * view (no true distances), which keeps its old least distance, a thousandth of the view's `radius`.
 */
export const zoomScale = (unitM: number | null, radius: number): ZoomScale =>
  unitM === null ? { place: radius / 1000, least: radius * 1e-6 } : { place: PLACE_MIN_M / unitM, least: LEAST_M / unitM }

/**
 * What a zoom at `at` (screen px: the cursor, or the orbit target's point) closes in on: a place within
 * a finger of it, unless a planet or moon covers that place from the camera; else the front planet or
 * moon whose disc is under it; else the nearest on screen (a body by its edge). Null with no candidate.
 */
export function pickZoomSubject(cands: ZoomCandidate[], at: Px): ZoomSubject | null {
  let cover: ZoomCandidate | null = null
  for (const c of cands) if (c.subject.r > 0 && dist2(c.screen, at) <= c.screenR && (!cover || c.depth < cover.depth)) cover = c
  let place: ZoomCandidate | null = null
  for (const c of cands) {
    if (c.subject.r > 0 || dist2(c.screen, at) > PLACE_PICK_PX || (cover && c.depth > cover.depth)) continue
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

/**
 * The least camera distance (world units) of a zoom into `subject` with the orbit target at `target` (the
 * view's origin is its centre): a few radii from a body, a short way from a place, never under the float
 * floor.
 */
export function minZoomDistance(subject: ZoomSubject | null, target: V3, scale: ZoomScale): number {
  const own = subject ? (subject.r > 0 ? BODY_MIN_RADII * subject.r : scale.place) : 0
  return Math.max(own, FLOAT_FLOOR * Math.hypot(...target), scale.least)
}

/** The least distance the controls take: a larger one never pushes the camera back, the zoom just stops where it is. */
export const steadyMinDistance = (min: number, current: number): number => Math.min(min, current)

/** How far from a place a card row's zoom lands: its neighbourhood in view. */
export const zoomToDistance = (subject: ZoomSubject, scale: ZoomScale): number => ZOOM_TO_FACTOR * minZoomDistance(subject, subject.world, scale)
