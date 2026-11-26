import type { AppState } from '@core/model/types'
import type { PlanView } from '@core/plan/buildPlan'

/**
 * Twelve muted location colors, mirrored by the --loc-1..--loc-12 tokens in theme.css. None comes
 * near the reserved accents (cyan, amber, red, magenta) and each reads at 3:1 or better on the panel.
 */
export const LOCATION_PALETTE: readonly string[] = [
  '#c8b07f', // sand
  '#8fae7e', // sage
  '#6f8fc4', // slate blue
  '#b5653f', // rust
  '#a18bc4', // lilac
  '#d48fa6', // rose
  '#5fa89a', // teal
  '#a8b04f', // olive
  '#7b6fc9', // indigo
  '#b88f6e', // tan
  '#6fae5a', // green
  '#4f8aa8' // steel blue
]

const STORAGE_KEY = 'bca.locationColors'

/**
 * Keeps every previous assignment whose location is still in the run; new locations take the lowest
 * free index (1..12) in route order, and past 12 locations the indexes cycle.
 */
export function assignLocationColors(prev: Record<string, number>, runLocations: string[]): Record<string, number> {
  const size = LOCATION_PALETTE.length
  const inRun = new Set(runLocations)
  const next: Record<string, number> = {}
  const used = new Map<number, number>()
  const take = (index: number): void => void used.set(index, (used.get(index) ?? 0) + 1)
  for (const id of runLocations) {
    const kept = prev[id]
    if (kept !== undefined && inRun.has(id) && next[id] === undefined) {
      next[id] = kept
      take(kept)
    }
  }
  for (const id of runLocations) {
    if (next[id] !== undefined) continue
    // the least used index, the lowest first: that is the lowest free one until the palette is full
    let best = 1
    for (let i = 2; i <= size; i++) if ((used.get(i) ?? 0) < (used.get(best) ?? 0)) best = i
    next[id] = best
    take(best)
  }
  return next
}

/** Every location of the run: the route's stops in order, then any other pickup or destination of an active contract. */
export function runLocationIds(state: AppState, plan: PlanView | null): string[] {
  const ids = new Set<string>(plan?.stops.map((s) => s.locationId) ?? [])
  for (const c of Object.values(state.contracts)) {
    if (c.status !== 'active') continue
    for (const o of c.objectives) {
      for (const leg of o.pickups) if (leg.location) ids.add(leg.location)
      if (o.destination) ids.add(o.destination)
    }
  }
  return [...ids]
}

let current: Record<string, number> | null = null

function stored(): Record<string, number> {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}')
    if (parsed && typeof parsed === 'object') {
      return Object.fromEntries(
        Object.entries(parsed).filter(([, v]) => Number.isInteger(v) && (v as number) >= 1 && (v as number) <= LOCATION_PALETTE.length)
      ) as Record<string, number>
    }
  } catch {
    // storage unavailable or corrupt: start fresh
  }
  return {}
}

/** Assigns colors for the run as it is now and remembers them on this client. Idempotent. */
export function syncLocationColors(state: AppState, plan: PlanView | null): void {
  const next = assignLocationColors((current ??= stored()), runLocationIds(state, plan))
  if (JSON.stringify(next) === JSON.stringify(current)) return
  current = next
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next))
  } catch {
    // keeps working in memory
  }
}

/** Forgets the in-memory map; the next read loads what this client stored (tests). */
export function resetLocationColors(): void {
  current = null
}

const fallback = (id: string): number => {
  let h = 0
  for (const ch of id) h = (h * 31 + ch.charCodeAt(0)) >>> 0
  return (h % LOCATION_PALETTE.length) + 1
}

/** The color index (1..12) of a location: its run assignment, else a stable hash for a place outside the run. */
export const locationColor = (id: string): number => (current ??= stored())[id] ?? fallback(id)

/** The CSS variable of a location's color. */
export const locationColorVar = (id: string): string => `var(--loc-${locationColor(id)})`
