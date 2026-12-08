import type { KeepOut } from './mapPointer'

/** this frame's reading per canvas: every card placed in one frame shares it (one layout read, one style read) */
const thisFrame = new WeakMap<HTMLElement, KeepOut | null>()

/**
 * The Route screen's message stack over this map (route layout spec), as the area the map's cards keep out of, from
 * the canvas's top left (px). Null when the stack shows no message, the map is not on the Route screen, or the stack
 * is the portrait STOP DONE sheet (fixed over the whole body, its backdrop over the map: no card can clear it).
 *
 * Read once per frame: the map's frame callbacks run in one synchronous tick, so the reading is kept until the next
 * microtask and later calls in the same tick reuse it.
 */
export function messageKeepOut(canvas: HTMLElement | null | undefined): KeepOut | null {
  if (!canvas) return null
  if (thisFrame.has(canvas)) return thisFrame.get(canvas)!
  const keepOut = read(canvas)
  thisFrame.set(canvas, keepOut)
  queueMicrotask(() => thisFrame.delete(canvas))
  return keepOut
}

function read(canvas: HTMLElement): KeepOut | null {
  const stack = canvas.closest('.route-map-zone')?.querySelector<HTMLElement>('.route-messages')
  if (!stack || stack.childElementCount === 0) return null
  if (getComputedStyle(stack).position === 'fixed') return null
  const s = stack.getBoundingClientRect()
  const c = canvas.getBoundingClientRect()
  return { left: s.left - c.left, top: s.top - c.top, right: s.right - c.left, bottom: s.bottom - c.top }
}
