import { bayCtx, fromPlacement } from './frame'
import type { Bay, BoxPlacement } from './types'

/**
 * `ids` in the order they are pulled out of the hold: `offGrid` boxes first (they sit by the exit,
 * off the grid), then placed boxes nearest their bay's exit first, then top-down; boxes without a
 * spot (or in an unknown bay) last. Stable: equal keys keep the given order. Shared by the hold
 * view's unload order and the reducer's guess of which boxes left when a delivery names none.
 */
export function pullOrder(
  ids: readonly string[],
  at: ReadonlyMap<string, BoxPlacement>,
  bays: readonly Bay[],
  sizeOf: (id: string) => number,
  offGrid: ReadonlySet<string> = new Set()
): string[] {
  const ctxOf = new Map(bays.map((b, i) => [b.id, bayCtx(b, i)]))
  const key = (id: string): [number, number] => {
    if (offGrid.has(id)) return [-Infinity, 0]
    const p = at.get(id)
    const ctx = p && ctxOf.get(p.bayId)
    if (!p || !ctx) return [Infinity, 0]
    const s = fromPlacement(ctx, p, { id, size: sizeOf(id), dropIndex: 0, group: '' }, 0, 0)
    return [s.d, -(s.y + s.h)]
  }
  return ids
    .map((id) => ({ id, k: key(id) }))
    .sort((a, b) => a.k[0] - b.k[0] || a.k[1] - b.k[1])
    .map(({ id }) => id)
}
