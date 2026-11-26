// Adapted from SuperCargo (MIT) — src/shared/hold.ts (fits, canInsert, makesSandwich, extractIssues)
import { cellsClash, holds, laneClash, sharesRow, spans, type BayCtx, type Slot } from './frame'

/** Which rules a seat may break; each relaxation is reported as a concession. */
export interface Relax {
  /** out of delivery order: needs lift-outs */
  peel?: boolean
  /** completes a flank pair around an earlier delivery */
  flank?: boolean
  /** loads behind or under cargo already aboard */
  dig?: boolean
}

// a rival nearer the exit that leaves later, or a deeper one that leaves earlier
export const inWay = (t: Slot, r: Slot): boolean =>
  (r.drop < t.drop && r.d + r.dl > t.d) || (r.drop > t.drop && t.d + t.dl > r.d)

// mirrors findSpot's strict rung, keep in lockstep; a pinned rival binds physically only, no ordering
export function fits(bay: BayCtx, rivals: Slot[], t: Slot, aboardAtLoad: Slot[], keep = false, relax: Relax = {}): boolean {
  if (rivals.some((r) => cellsClash(t, r))) return false
  if (t.y > 0)
    for (let dc = 0; dc < t.cw; dc++)
      for (let dd = 0; dd < t.dl; dd++) {
        const under = rivals.find(
          (r) => r.y + r.h === t.y && t.c + dc >= r.c && t.c + dc < r.c + r.cw && t.d + dd >= r.d && t.d + dd < r.d + r.dl
        )
        if (!under || !holds(under, t)) return false
      }
  if (!relax.peel)
    for (const r of rivals) {
      if (!r.pinned && sharesRow(bay, t, r)) return false
      if (!laneClash(t, r) || (r.pinned && keep)) continue
      if (inWay(t, r)) return false
    }
  if (!relax.dig && !canInsert(aboardAtLoad, t)) return false
  if (!relax.dig && !relax.flank && makesSandwich(rivals, t)) return false
  return true
}

// slide in along the lane, or lower in from above; overhead cargo blocks
export function canInsert(aboard: Slot[], t: Slot): boolean {
  if (!aboard.some((r) => laneClash(t, r) && r.d < t.d)) return true
  return !aboard.some(
    (r) => spans(r.c, r.c + r.cw, t.c, t.c + t.cw) && spans(r.d, r.d + r.dl, t.d, t.d + t.dl) && r.y >= t.y + t.h
  )
}

// r touches t on t's low (lo) or high side, across (onC) or along the depth
const flankSide = (a: Slot, b: Slot, onC: boolean, lo: boolean): boolean => {
  const touch = onC
    ? (lo ? a.c + a.cw === b.c : a.c === b.c + b.cw) && spans(a.d, a.d + a.dl, b.d, b.d + b.dl)
    : (lo ? a.d + a.dl === b.d : a.d === b.d + b.dl) && spans(a.c, a.c + a.cw, b.c, b.c + b.cw)
  return touch && spans(a.y, a.y + a.h, b.y, b.y + b.h)
}

// game bug: a flanked box won't release; don't complete a flank pair around a box leaving before t
export function makesSandwich(rivals: Slot[], t: Slot): boolean {
  for (const r of rivals) {
    if (!r.anchor && r.drop >= t.drop) continue
    for (const onC of [true, false]) {
      const tLo = flankSide(t, r, onC, true)
      const tHi = flankSide(t, r, onC, false)
      if (!tLo && !tHi) continue
      const otherSide = (lo: boolean): boolean =>
        rivals.some((q) => q !== r && (q.anchor || q.drop > r.drop) && flankSide(q, r, onC, lo))
      if ((tLo && (tHi || otherSide(false))) || (tHi && otherSide(true))) return true
    }
  }
  return false
}

export interface Strand {
  id: string
  blockers: string[]
}

// can this drop set physically come out, given the flanking bug; unloads before loads
export function extractIssues(bays: BayCtx[], slots: Slot[], step: number): Strand[] {
  const aboard = slots.filter((s) => s.load < step && s.drop > step)
  const leaving = slots.filter((s) => s.drop === step)
  const out = new Set<Slot>()
  const present = (): Slot[] => aboard.concat(leaving).filter((s) => !out.has(s))
  const whyStuck = (r: Slot, others: Slot[]): string[] | null => {
    const blockers = new Set<string>()
    if (others.some((q) => laneClash(q, r) && q.d < r.d)) {
      // blocked at its level; lifts out the top unless something hangs over it
      const overCol = others.filter(
        (q) => spans(q.c, q.c + q.cw, r.c, r.c + r.cw) && spans(q.d, q.d + q.dl, r.d, r.d + r.dl) && q.y >= r.y + r.h
      )
      if (overCol.length) {
        for (const q of overCol) blockers.add(q.box.id)
        for (const q of others) if (spans(q.c, q.c + q.cw, r.c, r.c + r.cw) && q.d < r.d) blockers.add(q.box.id)
      }
    }
    for (const q of others)
      if (q.y === r.y + r.h && spans(q.c, q.c + q.cw, r.c, r.c + r.cw) && spans(q.d, q.d + q.dl, r.d, r.d + r.dl))
        blockers.add(q.box.id)
    for (const onC of [true, false]) {
      const lo = others.filter((q) => flankSide(q, r, onC, true))
      const hi = others.filter((q) => flankSide(q, r, onC, false))
      if (lo.length && hi.length) for (const q of lo.concat(hi)) blockers.add(q.box.id)
    }
    return blockers.size ? [...blockers] : null
  }
  for (;;) {
    const rest = leaving.filter((s) => !out.has(s))
    if (!rest.length) return []
    let moved = false
    const strands: Strand[] = []
    for (const r of rest) {
      const others = present().filter((q) => q !== r && q.bay === r.bay)
      const why = whyStuck(r, others)
      if (!why) {
        out.add(r)
        moved = true
        break
      }
      strands.push({ id: r.box.id, blockers: why })
    }
    if (!moved) return strands
  }
}
