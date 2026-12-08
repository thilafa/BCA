import { bayCtx, fromPlacement } from './frame'
import { extractIssues } from './rules'
import type { BoxPlacement, ShipHold } from './types'

/** An unload that cannot physically happen in the hold as it stands at a stop. */
export interface BlockedUnload {
  /** boxes delivered here that cannot come out */
  stuck: string[]
  /**
   * boxes to lift out first (resting on a stuck box, or flanking it: the game bug), those staying aboard; when only
   * boxes leaving here block each other, those
   */
  liftOut: string[]
}

/**
 * Whether the boxes delivered at a stop can come out of the hold as it is on arrival (`arrival`: the grid placements
 * aboard then), by extractIssues: a box lifts out unless something rests on it, hangs over it while its lane is
 * blocked, or flanks it on both sides. Off-grid boxes (and spots in a bay the hold does not have) take no part: they
 * come off first. Null when every unload can come out.
 */
export function blockedUnload(hold: ShipHold, arrival: readonly BoxPlacement[], unload: readonly string[]): BlockedUnload | null {
  const leaving = new Set(unload)
  if (leaving.size === 0) return null
  const bays = hold.bays.map((b, i) => bayCtx(b, i))
  const byId = new Map(bays.map((b) => [b.bay.id, b]))
  // step 1 is the stop: aboard from 0, leaving at 1 or staying to 2
  const slots = arrival.flatMap((p) => {
    const bay = byId.get(p.bayId)
    if (!bay) return []
    const box = { id: p.boxId, size: p.w * p.l * p.h, dropIndex: 0, group: '' }
    return [fromPlacement(bay, p, box, 0, leaving.has(p.boxId) ? 1 : 2)]
  })
  const strands = extractIssues(bays, slots, 1)
  if (strands.length === 0) return null
  const stuck = strands.map((s) => s.id)
  const blockers = [...new Set(strands.flatMap((s) => s.blockers))]
  const staying = blockers.filter((id) => !leaving.has(id))
  return { stuck, liftOut: staying.length > 0 ? staying : blockers }
}
