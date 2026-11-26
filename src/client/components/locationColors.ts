/**
 * Twelve muted location colors, mirrored by the --loc-1..--loc-12 tokens in theme.css. None comes
 * near the reserved accents (cyan, amber, red, magenta) and each reads at 3:1 or better on the panel.
 */
export const LOCATION_PALETTE: readonly string[] = [
  '#c8b07f', // sand
  '#8fae7e', // sage
  '#6f8fc4', // slate blue
  '#a76b5e', // clay
  '#a18bc4', // lilac
  '#d48fa6', // rose
  '#5fa89a', // teal
  '#a8b04f', // olive
  '#7b6fc9', // indigo
  '#b88f6e', // tan
  '#6fae5a', // green
  '#7fc4a0' // mint
]

/** The color map of the latest snapshot: assigned by core, so every client shows the same colors. */
let current: Record<string, number> = {}

/** Called by the connection when a new state arrives, before subscribers re-render. */
export function setLocationColors(map: Record<string, number> | undefined): void {
  current = map ?? {}
}

/** The color index (1..12) of a location of the run; null for a place outside it (neutral steel). */
export const locationColor = (id: string): number | null => current[id] ?? null

/** The CSS variable of a location's color: its palette color in the run, steel outside it. */
export const locationColorVar = (id: string): string => {
  const index = locationColor(id)
  return index === null ? 'var(--dest-unknown)' : `var(--loc-${index})`
}
