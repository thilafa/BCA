// Pure hover intent of the 3D route map's cards: which target's card is open, given where the pointer
// rests, taps, and the card itself. No React; the scene feeds it events and calls `tick` at `deadline`.
//
// - A mouse resting on a target for HOVER_INTENT_MS opens its card; passing over others on the way
//   opens nothing, so nearby bodies never flicker.
// - The card stays while the pointer travels into it (CARD_LINGER_MS) and while it is inside it; a
//   click inside a card never closes it (the card is not the canvas).
// - A tap or click opens a card and pins it: hovering elsewhere leaves it, a tap elsewhere closes it.

export const HOVER_INTENT_MS = 150
/** a hover-opened card closes this long (ms) after the pointer leaves its target and the card */
export const CARD_LINGER_MS = 1200

export interface IntentState {
  /** the target key whose card is open */
  open: string | null
  /** opened by a tap or click: only another tap changes it */
  pinned: boolean
  /** the target the mouse rests on, and when its card opens */
  pending: { key: string; at: number } | null
  /** when the open card closes (the pointer left it) */
  closeAt: number | null
  /** the pointer is inside the card */
  inCard: boolean
}

export const IDLE: IntentState = { open: null, pinned: false, pending: null, closeAt: null, inCard: false }

/** the mouse moved: over `key` (null: over no target) */
export function hover(s: IntentState, key: string | null, now: number): IntentState {
  if (s.pinned || s.inCard) return s
  if (key === s.open) return s.pending === null && s.closeAt === null ? s : { ...s, pending: null, closeAt: null }
  if (key === null) {
    const closeAt = s.open === null ? null : (s.closeAt ?? now + CARD_LINGER_MS)
    // nothing changes: the same state, so the scene does not re-render on every move (M4)
    return s.pending === null && s.closeAt === closeAt ? s : { ...s, pending: null, closeAt }
  }
  if (s.pending?.key === key && s.closeAt === null) return s
  return { ...s, pending: s.pending?.key === key ? s.pending : { key, at: now + HOVER_INTENT_MS }, closeAt: null }
}

/** a tap or click on `key` (null: on no target, which closes the card) */
export function tap(_s: IntentState, key: string | null): IntentState {
  return key === null ? IDLE : { open: key, pinned: true, pending: null, closeAt: null, inCard: false }
}

export function enterCard(s: IntentState): IntentState {
  return { ...s, inCard: true, pending: null, closeAt: null }
}

export function leaveCard(s: IntentState, now: number): IntentState {
  return { ...s, inCard: false, closeAt: s.open !== null && !s.pinned ? now + CARD_LINGER_MS : null }
}

/** the state at `now`: a pending card opens, a lingering one closes */
export function tick(s: IntentState, now: number): IntentState {
  if (s.pending && now >= s.pending.at) return { open: s.pending.key, pinned: false, pending: null, closeAt: null, inCard: s.inCard }
  if (s.closeAt !== null && now >= s.closeAt) return { ...s, open: null, pinned: false, closeAt: null }
  return s
}

/** the next time `tick` changes something, or null */
export function deadline(s: IntentState): number | null {
  const times = [s.pending?.at, s.closeAt ?? undefined].filter((t): t is number => t !== undefined)
  return times.length > 0 ? Math.min(...times) : null
}
