import { bayCtx, type Axis } from './frame'
import { OFFGRID_BAY, type Bay, type BoxPlacement } from './types'

const AXES: Axis[] = ['x', 'y', 'z']
const lenOf = (b: Bay, a: Axis): number => (a === 'x' ? b.w : a === 'y' ? b.h : b.l)
const extOf = (p: BoxPlacement, a: Axis): number => (a === 'x' ? p.w : a === 'y' ? p.h : p.l)
/** a box's SCU: its cell volume (every known box shape is one cell per SCU) */
export const volumeOf = (p: BoxPlacement): number => p.w * p.l * p.h

/** How far a placement's base sits above the bay's floor face, in cells. */
export function baseLevel(bay: Bay, p: BoxPlacement): number {
  const { up, upFlip } = bayCtx(bay, 0)
  return upFlip ? lenOf(bay, up) - (p[up] + extOf(p, up)) : p[up]
}

/**
 * The support rule shared by the drag (snapToSlot), the planner and the reducer: a box rests on the
 * bay floor, or every cell under it is carried by a box of at least its own size whose top is
 * exactly at its base — never floating, overhanging or sitting on a smaller box. A box's size is its
 * cell volume unless `sizeOf` says otherwise. An off-grid box (OFFGRID_BAY) is never support-checked,
 * and never carries one: only boxes in `p`'s own bay do.
 */
export function isSupported<T extends BoxPlacement>(
  bay: Bay,
  p: BoxPlacement,
  others: readonly T[],
  sizeOf: (o: T) => number = volumeOf
): boolean {
  if (p.bayId === OFFGRID_BAY) return true
  const base = baseLevel(bay, p)
  if (base === 0) return true
  const { up } = bayCtx(bay, 0)
  const [a1, a2] = AXES.filter((a) => a !== up) as [Axis, Axis]
  const size = volumeOf(p)
  // `p` itself never qualifies: its top is above its base
  const carriers = others.filter((o) => o.bayId === p.bayId && sizeOf(o) >= size && baseLevel(bay, o) + extOf(o, up) === base)
  for (let i = 0; i < extOf(p, a1); i++) {
    for (let j = 0; j < extOf(p, a2); j++) {
      const c1 = p[a1] + i
      const c2 = p[a2] + j
      const carried = carriers.some((o) => c1 >= o[a1] && c1 < o[a1] + extOf(o, a1) && c2 >= o[a2] && c2 < o[a2] + extOf(o, a2))
      if (!carried) return false
    }
  }
  return true
}
