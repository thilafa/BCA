import type { AppState } from './types'

/** How many location colors the UI palette has (client `LOCATION_PALETTE`). */
export const LOCATION_COLOR_COUNT = 12

/**
 * Keeps every previous assignment whose location is still in the run; new locations take the lowest
 * free index (1..12) in order, and past 12 locations the indexes cycle.
 *
 * Stable while the state moves forward. UNDO replays from the base without the undone entry, so a
 * location that took its index after the undone one may take a lower index then (accepted, M-3).
 */
export function assignLocationColors(prev: Record<string, number>, runLocations: string[]): Record<string, number> {
  const next: Record<string, number> = {}
  const used = new Map<number, number>()
  const take = (index: number): void => void used.set(index, (used.get(index) ?? 0) + 1)
  for (const id of runLocations) {
    const kept = prev[id]
    if (kept !== undefined && next[id] === undefined) {
      next[id] = kept
      take(kept)
    }
  }
  for (const id of runLocations) {
    if (next[id] !== undefined) continue
    // the least used index, the lowest first: that is the lowest free one until the palette is full
    let best = 1
    for (let i = 2; i <= LOCATION_COLOR_COUNT; i++) if ((used.get(i) ?? 0) < (used.get(best) ?? 0)) best = i
    next[id] = best
    take(best)
  }
  return next
}

/**
 * Every pickup-leg location and destination of the active contracts, ordered by contract
 * `acceptedAt`, then objective and leg order. Independent of the route, so reordering never
 * reshuffles colors.
 */
export function runLocations(state: AppState): string[] {
  const active = Object.values(state.contracts)
    .filter((c) => c.status === 'active')
    .map((c, i) => ({ c, i }))
    .sort((a, b) => (a.c.acceptedAt < b.c.acceptedAt ? -1 : a.c.acceptedAt > b.c.acceptedAt ? 1 : a.i - b.i))
  const ids = new Set<string>()
  for (const { c } of active) {
    // a saved state may be malformed: the planner reports that, not this
    for (const o of Array.isArray(c.objectives) ? c.objectives : []) {
      for (const leg of Array.isArray(o?.pickups) ? o.pickups : []) if (leg?.location) ids.add(leg.location)
      if (o?.destination) ids.add(o.destination)
    }
  }
  return [...ids]
}

/** The state with `locationColors` brought up to date; the same object when nothing changed. */
export function withLocationColors(state: AppState): AppState {
  const next = assignLocationColors(state.locationColors ?? {}, runLocations(state))
  const prev = state.locationColors ?? {}
  const same = Object.keys(next).length === Object.keys(prev).length && Object.entries(next).every(([k, v]) => prev[k] === v)
  return same ? state : { ...state, locationColors: next }
}

/** Saved colors with anything that is not a palette index dropped. */
export function sanitizeLocationColors(v: unknown): Record<string, number> {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return {}
  return Object.fromEntries(Object.entries(v).filter(([, n]) => Number.isInteger(n) && (n as number) >= 1 && (n as number) <= LOCATION_COLOR_COUNT)) as Record<string, number>
}
