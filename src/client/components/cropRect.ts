import type { CaptureCrop } from '@shared/protocol'

/** Smallest crop worth saving, as a fraction of the frame in each direction: a tap is not a rectangle. */
export const MIN_CROP = 0.02

const clamp01 = (n: number): number => Math.min(1, Math.max(0, n))

/**
 * The crop between two pointer positions (client pixels) inside `frame` (the image's on-screen box), as fractions of
 * the frame. Dragging in any direction works and the rectangle stays inside the frame; null when it is too small.
 */
export function cropFromDrag(
  a: { x: number; y: number },
  b: { x: number; y: number },
  frame: { left: number; top: number; width: number; height: number }
): CaptureCrop | null {
  if (frame.width <= 0 || frame.height <= 0) return null
  const fx = (p: { x: number }): number => clamp01((p.x - frame.left) / frame.width)
  const fy = (p: { y: number }): number => clamp01((p.y - frame.top) / frame.height)
  const x = Math.min(fx(a), fx(b))
  const y = Math.min(fy(a), fy(b))
  const w = Math.max(fx(a), fx(b)) - x
  const h = Math.max(fy(a), fy(b)) - y
  return w < MIN_CROP || h < MIN_CROP ? null : { x, y, w, h }
}
