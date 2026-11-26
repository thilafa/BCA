// Pure pointer rules of the 3D route map: which overlapping target a pointer means, and focus by
// double click or double tap. No React, no three.

export type Px = [number, number]

/**
 * The candidate whose screen point is nearest the pointer (CSS px). Pick areas are finger-sized and
 * overlap; the ray's depth order says nothing about what the finger is on. A bonus (px) lets a
 * candidate win near ties, e.g. a planet over the moons drawn on top of it at system zoom.
 */
export function nearestOnScreen<T>(cands: { item: T; screen: Px; bonusPx?: number }[], pointer: Px): T | null {
  let best: T | null = null
  let bestScore = Infinity
  for (const c of cands) {
    const score = Math.hypot(c.screen[0] - pointer[0], c.screen[1] - pointer[1]) - (c.bonusPx ?? 0)
    if (score < bestScore) {
      bestScore = score
      best = c.item
    }
  }
  return best
}

/** a tap on a body: its id, the event time (ms) and the client position (px) */
export interface Tap {
  id: string
  t: number
  x: number
  y: number
}

export const DOUBLE_TAP_MS = 350
export const DOUBLE_TAP_PX = 30
/** a dblclick this soon after a focus of the same body is the browser's echo of the double tap */
export const DBLCLICK_ECHO_MS = 400

export const isDoubleTap = (prev: Tap | null, next: Tap): boolean =>
  prev !== null && prev.id === next.id && next.t - prev.t <= DOUBLE_TAP_MS && Math.hypot(next.x - prev.x, next.y - prev.y) <= DOUBLE_TAP_PX

/**
 * Focus by mouse double click or touch double tap. Some touch browsers synthesize dblclick from a
 * double tap and some do not: taps are paired here, and a dblclick echoing a tap-made focus is ignored.
 */
export class FocusGate {
  private lastTap: Tap | null = null
  private lastFocus: { id: string; t: number } | null = null

  constructor(public onFocus: (id: string) => void) {}

  /** a touch tap (the caller passes touch taps only) */
  tap(tap: Tap): void {
    if (isDoubleTap(this.lastTap, tap)) {
      this.lastTap = null
      this.focus(tap.id, tap.t)
    } else this.lastTap = tap
  }

  doubleClick(id: string, t: number): void {
    if (this.lastFocus && this.lastFocus.id === id && t - this.lastFocus.t < DBLCLICK_ECHO_MS) return
    this.focus(id, t)
  }

  private focus(id: string, t: number): void {
    this.lastFocus = { id, t }
    this.onFocus(id)
  }
}
