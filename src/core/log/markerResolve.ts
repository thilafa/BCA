// Adapted from SuperCargo (MIT) — src/shared/markerResolve.ts (locationByZ, the single-slot pickup rule)
import type { Location } from '../data/reference'
import type { MarkerEntry, MarkerPoint } from './parser'

export interface MarkerPos {
  x: number
  y: number
  z: number
}

/**
 * The marker Z of a CreateMarker line equals the catalogued location Z to float precision; its x/y
 * are in a body-local frame and never join the dataset (nearest by x/y/z is ~8 Gm off for every
 * fixture marker). On the fixtures an exact hit is < 1e-10 m away and the nearest other location
 * at least 311 m; a miss (city landing zones, places missing from the dataset) is >= 1.6 km away.
 */
export const MARKER_MAX_DZ_M = 1

/** A runner-up closer than this many times the nearest distance makes the position ambiguous. */
const RUNNER_UP_FACTOR = 3

/**
 * The one location at a marker position, compared on Z only: the nearest location with coordinates
 * within `maxM`, and only when no other location is within `maxM` and the runner-up is at least 3x
 * farther. Anything else (nothing near, a tie, two places at one point) is null: never a guess.
 */
export function locationAt(pos: MarkerPos, locations: Location[], maxM: number = MARKER_MAX_DZ_M): { id: string; distM: number } | null {
  let best: { id: string; distM: number } | null = null
  let runnerUp = Infinity
  for (const l of locations) {
    if (!l.pos) continue
    const d = Math.abs(l.pos.z - pos.z)
    if (!best || d < best.distM) {
      if (best) runnerUp = best.distM
      best = { id: l.id, distM: d }
    } else if (d < runnerUp) runnerUp = d
  }
  if (!best || best.distM > maxM) return null
  if (runnerUp <= maxM || runnerUp < RUNNER_UP_FACTOR * best.distM) return null
  return best
}

// The contract definition name gives its shape in one `_`-delimited token: "AToB" / "AtoB" (one
// pickup, one dropoff), "Multi3ToSingle" (one dropoff), "SingleToMulti2" (one pickup). Intro
// contracts name no shape. Whole tokens only: "DataToBase" is not "AtoB".
const ONE_DROPOFF = /^(AtoB|[A-Za-z]+\d*ToSingle)$/i
const ONE_PICKUP = /^(AtoB|SingleTo[A-Za-z]+\d*)$/i
const hasShape = (contractName: string, shape: RegExp): boolean => contractName.split('_').some((token) => shape.test(token))

/**
 * The marker of a contract's only pickup or dropoff, which then applies to every objective; null
 * when the contract has (or may have) several. Marker indices number the contract's pickup/dropoff
 * slots, not its objectives (an A-to-B contract with three commodities has one dropoff_..._0), and
 * slots can be missing from the log, so several slots are never mapped to objectives.
 */
export function soleMarker(entry: MarkerEntry, kind: 'pickup' | 'dropoff'): MarkerPoint | null {
  const [shape, points] = kind === 'pickup' ? [ONE_PICKUP, entry.pickups] : [ONE_DROPOFF, entry.dropoffs]
  return hasShape(entry.contractName, shape) && points.length === 1 ? points[0]! : null
}

/**
 * The pickup markers of a contract, by marker index, one pickup leg each: every marker when it has
 * several; the lone marker only when the contract's shape says it has one pickup (as `soleMarker`),
 * since slots can still be missing from the log; otherwise none.
 */
export function pickupMarkers(entry: MarkerEntry): { index: number; point: MarkerPoint }[] {
  const sorted = [...entry.pickups].sort((a, b) => a.index - b.index)
  const points = sorted.length > 1 || soleMarker(entry, 'pickup') ? sorted : []
  return points.map((point) => ({ index: point.index, point }))
}
