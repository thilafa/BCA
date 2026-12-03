// The overlay's corner symbol (design §5.2): the page draws it here, and the main process watches the pointer over
// the same square to let the click-through window take the click there (src/main/overlay/window.ts).

/** where the symbol sits on the overlay's display, in CSS pixels (the same as screen DIPs at the page's zoom of 1) */
export const OVERLAY_SYMBOL = Object.freeze({ left: 12, bottom: 12, size: 36 })

export interface ScreenPoint {
  x: number
  y: number
}

export interface DisplayBounds {
  x: number
  y: number
  width: number
  height: number
}

/** The pointer at `point` (screen coordinates) is over the symbol on the display with `displayBounds`. */
export function symbolHit(point: ScreenPoint, displayBounds: DisplayBounds): boolean {
  const left = displayBounds.x + OVERLAY_SYMBOL.left
  const bottom = displayBounds.y + displayBounds.height - OVERLAY_SYMBOL.bottom
  const top = bottom - OVERLAY_SYMBOL.size
  return point.x >= left && point.x < left + OVERLAY_SYMBOL.size && point.y >= top && point.y < bottom
}
