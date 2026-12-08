import { bayCtx, fromPlacement, spans, type Slot } from './frame'
import type { BoxPlacement, ShipHold } from './types'

/** An unload that cannot happen until other cargo is lifted off. */
export interface BlockedUnload {
  /** boxes delivered here with cargo staying aboard resting on them */
  stuck: string[]
  /** the boxes staying aboard that must be lifted off them first: their stacks, each box once */
  liftOut: string[]
}

/** `q` sits directly on `r` (same bay, on its top face, over part of its footprint) */
const restsOn = (q: Slot, r: Slot): boolean =>
  q.bay === r.bay && q.y === r.y + r.h && spans(q.c, q.c + q.cw, r.c, r.c + r.cw) && spans(q.d, q.d + q.dl, r.d, r.d + r.dl)

/**
 * Whether the boxes delivered at a stop can come out of the hold as it is on arrival (`arrival`: the grid placements
 * aboard then). Only cargo resting on a delivery blocks it (HWC-R12, the owner: a ship usually leaves an aisle to pull
 * cargo, so a box in front in its lane or flanking it is no block): a delivery is stuck when its stack (what rests on
 * it, and on that, upwards) holds a box staying aboard; those staying boxes are the ones to lift off. Deliveries of the
 * same stop stacked on each other come out top first. Off-grid boxes (and spots in a bay the hold does not have) take
 * no part: they come off first. The planner's own extractIssues is not used here. Null when every unload can come out.
 */
export function blockedUnload(hold: ShipHold, arrival: readonly BoxPlacement[], unload: readonly string[]): BlockedUnload | null {
  const leaving = new Set(unload)
  if (leaving.size === 0) return null
  const bays = hold.bays.map((b, i) => bayCtx(b, i))
  const byId = new Map(bays.map((b) => [b.bay.id, b]))
  const slots = arrival.flatMap((p) => {
    const bay = byId.get(p.bayId)
    if (!bay) return []
    const box = { id: p.boxId, size: p.w * p.l * p.h, dropIndex: 0, group: '' }
    return [fromPlacement(bay, p, box, 0, 1)]
  })
  const stuck: string[] = []
  const liftOut = new Set<string>()
  for (const r of slots) {
    if (!leaving.has(r.box.id)) continue
    // everything resting on it, directly or on what rests on it
    const stack = new Set<Slot>()
    const queue = [r]
    while (queue.length) {
      const under = queue.pop()!
      for (const q of slots) if (!stack.has(q) && restsOn(q, under)) (stack.add(q), queue.push(q))
    }
    const staying = [...stack].filter((q) => !leaving.has(q.box.id))
    if (staying.length === 0) continue
    stuck.push(r.box.id)
    for (const q of staying) liftOut.add(q.box.id)
  }
  return stuck.length > 0 ? { stuck, liftOut: [...liftOut] } : null
}
