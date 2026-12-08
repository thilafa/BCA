import type { KeepOut } from './mapPointer'

/**
 * The Route screen's message stack over this map (route layout spec), as the area the map's cards keep out of, from
 * the canvas's top left (px). Null when the stack shows no message, the map is not on the Route screen, or the stack
 * is the portrait STOP DONE sheet (fixed over the whole body, its backdrop over the map: no card can clear it).
 */
export function messageKeepOut(canvas: HTMLElement | null | undefined): KeepOut | null {
  const stack = canvas?.closest('.route-map-zone')?.querySelector<HTMLElement>('.route-messages')
  if (!canvas || !stack || stack.childElementCount === 0) return null
  if (getComputedStyle(stack).position === 'fixed') return null
  const s = stack.getBoundingClientRect()
  const c = canvas.getBoundingClientRect()
  return { right: s.right - c.left, bottom: s.bottom - c.top }
}
