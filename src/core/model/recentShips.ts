import type { AppState } from './types'

/** how many recently selected ships AppState.recentShips keeps */
export const MAX_RECENT_SHIPS = 3

/** The recent list with `name` in front: distinct names, most recent first, at most MAX_RECENT_SHIPS. */
export function withRecentShip(recent: readonly string[] | undefined, name: string): string[] {
  return [name, ...(recent ?? []).filter((n) => n !== name)].slice(0, MAX_RECENT_SHIPS)
}

/**
 * The state with `name` as its most recent ship, the ship it replaces right behind it (a state saved before the list
 * existed has only its shipName); unchanged for no ship, or when the list already reads so.
 */
export function rememberShip(state: AppState, previous: string | null, name: string | null): AppState {
  if (name === null) return state
  const recent = withRecentShip(previous === null ? state.recentShips : withRecentShip(state.recentShips, previous), name)
  const prev = state.recentShips ?? []
  if (recent.length === prev.length && recent.every((n, i) => n === prev[i])) return state
  return { ...state, recentShips: recent }
}

/**
 * The recent ships as saved: distinct strings, at most MAX_RECENT_SHIPS; absent when none are readable (a file saved
 * before the list existed: the picker shows the current ship, and the next ship.select records it behind the new one).
 */
export function recentShipsOf(v: unknown): string[] | undefined {
  const names = Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && x !== '') : []
  const distinct = [...new Set(names)].slice(0, MAX_RECENT_SHIPS)
  return distinct.length > 0 ? distinct : undefined
}
