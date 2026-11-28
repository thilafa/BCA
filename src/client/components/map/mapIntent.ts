// Pure pointer intent of the 3D route map's cards: which target's card is open, and which target's name
// hint the mouse shows. No React; the scene feeds it events and calls `tick` at `deadline`.
//
// - Hover never opens a card. A mouse resting on a target for HOVER_INTENT_MS shows only its name (the
//   hint); passing over others on the way shows nothing, so nearby bodies never flicker.
// - A click or tap opens a card and it stays: a click on the same target closes it, a click on another
//   switches to it, a click on empty map or Esc closes it. Clicks inside a card stay in the card.
// - The second click of a double click (or a tap of a double tap) never closes the card it just opened:
//   the double click focuses the body instead.
import { DOUBLE_TAP_MS } from './mapPointer'

export const HOVER_INTENT_MS = 150

export interface IntentState {
  /** the target key whose card is open */
  open: string | null
  /** when (ms, the event's clock) the open card was opened: a repeat click this soon is a double click */
  openedAt: number | null
  /** the target key whose name hint shows */
  hint: string | null
  /** the target the mouse rests on, and when its hint shows */
  pending: { key: string; at: number } | null
}

export const IDLE: IntentState = { open: null, openedAt: null, hint: null, pending: null }

/** the mouse moved: over `key` (null: over no target); only the hint follows it */
export function hover(s: IntentState, key: string | null, now: number): IntentState {
  if (key === s.hint) return s.pending === null ? s : { ...s, pending: null }
  if (key === null) return { ...s, hint: null, pending: null }
  // nothing changes: the same state, so the scene does not re-render on every move (M4)
  if (s.pending?.key === key && s.hint === null) return s
  return { ...s, hint: null, pending: s.pending?.key === key ? s.pending : { key, at: now + HOVER_INTENT_MS } }
}

/**
 * A click or tap on `key` at `now` (null: on a target with no card, which closes the open one). The same
 * target again closes its card, unless `repeat` (the browser counts a double click: MouseEvent.detail ≥ 2)
 * or it was opened under DOUBLE_TAP_MS ago (a double tap).
 */
export function tap(s: IntentState, key: string | null, now: number, repeat = false): IntentState {
  if (key === null) return close(s)
  if (key !== s.open) return { ...s, open: key, openedAt: now }
  if (repeat || (s.openedAt !== null && now - s.openedAt < DOUBLE_TAP_MS)) return s
  return close(s)
}

/** a click on empty map, Esc, or another card taking the place: the card closes */
export function close(s: IntentState): IntentState {
  return s.open === null ? s : { ...s, open: null, openedAt: null }
}

/** the state at `now`: a pending hint shows */
export function tick(s: IntentState, now: number): IntentState {
  return s.pending && now >= s.pending.at ? { ...s, hint: s.pending.key, pending: null } : s
}

/** the next time `tick` changes something, or null */
export function deadline(s: IntentState): number | null {
  return s.pending?.at ?? null
}
