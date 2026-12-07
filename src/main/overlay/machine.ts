// The overlay's runtime state (design §5.3): every decision the overlay window follows, kept pure so it can be tested.
// The window module (window.ts) only applies the state this reducer returns.
import type { OverlayAction, OverlayRuntime } from '../../shared/protocol'

/**
 * BCA starts playing with the pieces hidden (owner ruling 2026-12-07): the hide hotkey shows them. Hidden-by-hotkey is
 * not saved. Turning the overlay off resets hidden ('disabled'), so an explicit enable in Settings shows the pieces.
 */
export const OVERLAY_START: OverlayRuntime = { mode: 'playing', hidden: true, ticks: 0 }

export type OverlayEvent =
  /** an overlay hotkey was pressed */
  | { type: 'key'; action: OverlayAction }
  /** a client asked for a mode (overlay.mode) */
  | { type: 'mode'; mode: 'playing' | 'editing' }
  /** a client stepped the hold (overlay.step) */
  | { type: 'step'; delta: 1 | -1 }
  /** the overlay window lost focus */
  | { type: 'blur' }
  /** the overlay was turned off */
  | { type: 'disabled' }

/** `state` with `next`'s fields, or `state` itself when nothing differs (callers compare by identity). */
function changed(state: OverlayRuntime, next: OverlayRuntime): OverlayRuntime {
  return next.mode === state.mode && next.hidden === state.hidden && next.ticks === state.ticks ? state : next
}

/** Entering editing shows the pieces again. */
const withMode = (state: OverlayRuntime, mode: OverlayRuntime['mode']): OverlayRuntime =>
  mode === 'editing' ? { ...state, mode, hidden: false } : { ...state, mode }

/**
 * Whether the runtime takes `event` while the overlay is `enabled` or not: while disabled (no window) only `blur` and
 * `disabled` are taken, so nothing can put it in edit mode with no window to leave it from.
 */
export function overlayAccepts(enabled: boolean, event: OverlayEvent): boolean {
  return enabled || event.type === 'blur' || event.type === 'disabled'
}

export function overlayReduce(state: OverlayRuntime, event: OverlayEvent): OverlayRuntime {
  switch (event.type) {
    case 'key':
      switch (event.action) {
        case 'edit':
          return changed(state, withMode(state, state.mode === 'editing' ? 'playing' : 'editing'))
        case 'prev':
          return { ...state, ticks: state.ticks - 1 }
        case 'next':
          return { ...state, ticks: state.ticks + 1 }
        case 'hide':
          return { ...state, mode: 'playing', hidden: !state.hidden }
      }
      break
    case 'mode':
      return changed(state, withMode(state, event.mode))
    case 'step':
      return { ...state, ticks: state.ticks + event.delta }
    case 'blur':
      return changed(state, { ...state, mode: 'playing' })
    case 'disabled':
      return changed(state, { ...state, mode: 'playing', hidden: false })
  }
  return state
}
