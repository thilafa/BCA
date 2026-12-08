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

  /** a touch tap (the caller passes touch taps only); true when it completed a double tap and focused */
  tap(tap: Tap): boolean {
    if (isDoubleTap(this.lastTap, tap)) {
      this.lastTap = null
      this.focus(tap.id, tap.t)
      return true
    }
    this.lastTap = tap
    return false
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

/** a click that moved farther than this (px) since its press was a pan, not a pick; a finger drifts more than a mouse */
export const CLICK_SLOP = 6
export const TAP_SLOP = 12

/**
 * M2: a press and release on empty map within this (px) is a tap there and closes a pinned card. A finger
 * on the Fire HD 10 drifts a few px on a deliberate tap; a pan that moved farther keeps the card. It is a
 * little under TAP_SLOP: the drift that still picks a target also closes the card on empty map, while a
 * short deliberate pan does not.
 */
export const TAP_DRIFT_PX = 10

/** r3f's click `delta` (px between press and release) is a pick, not the end of a drag */
export const isClick = (delta: number | undefined, pointerType: string | undefined): boolean => (delta ?? 0) <= (pointerType === 'touch' ? TAP_SLOP : CLICK_SLOP)

/**
 * Where a card or tooltip beside a marker goes so it stays inside the canvas: to the right of the
 * marker unless only the left has room, and shifted vertically (dy, px) off the top or bottom edge,
 * the top edge winning when it is taller than the canvas. With the Route screen's message stack showing (keepOut),
 * a card that would sit under it moves down below it when it fits there.
 */
export function overlayPlacement(
  at: Px,
  box: { w: number; h: number },
  view: { width: number; height: number },
  gap: number,
  margin = 8,
  keepOut: KeepOut | null = null
): { side: 'right' | 'left'; dy: number } {
  const fitsRight = at[0] + gap + box.w <= view.width - margin
  const fitsLeft = at[0] - gap - box.w >= margin
  const top = at[1] - box.h / 2
  const down = margin - top
  const up = view.height - margin - (top + box.h)
  const side = fitsRight || !fitsLeft ? 'right' : 'left'
  const dy = Math.max(down, Math.min(0, up))
  if (keepOut) {
    // route layout: a card under the message stack (the map zone's top left) moves down below it, when it fits there
    const left = side === 'right' ? at[0] + gap : at[0] - gap - box.w
    // a real overlap with the stack's whole rectangle: a card wholly above, beside or below it stays put
    const under = left < keepOut.right && left + box.w > keepOut.left && top + dy < keepOut.bottom && top + dy + box.h > keepOut.top
    const below = keepOut.bottom + margin - top
    if (under && top + below + box.h <= view.height - margin) return { side, dy: below }
  }
  return { side, dy }
}

/** the message stack's area over the map, from the canvas's top left (px): its whole rectangle */
export interface KeepOut {
  left: number
  top: number
  right: number
  bottom: number
}
