// Adapted from SuperCargo (MIT) — src/shared/hold.ts (seatBoxes, seatUnit, packRegion, seatBlock, seatConceding)
import { beats, probeFor, spans, windowsOverlap, type BayCtx, type Slot } from './frame'
import type { Relax } from './rules'
import { bestFace, scanSpot, type Spot } from './spots'
import type { Concession, ConcessionKind, PlanBox } from './types'

/** biggest first; within a size, one objective's boxes together */
export const unitOrder = (a: PlanBox, b: PlanBox): number => b.size - a.size || a.group.localeCompare(b.group)

// best spot across every bay, not first-fit
function seatBoxes(cfg: BayCtx[], slots: Slot[], unit: PlanBox[], load: number, drop: number, deep: boolean): Slot[] | null {
  const placed: Slot[] = []
  for (const box of [...unit].sort(unitOrder)) {
    const probe = probeFor(box, load, drop)
    let got: Spot | null = null
    for (const bay of cfg) {
      const rivals = slots.concat(placed).filter((s) => s.bay === bay.idx && windowsOverlap(s, probe))
      const s = bestFace(bay, rivals, probe, {}, deep)
      if (s && (!got || beats(s.key, got.key))) got = s
    }
    if (!got) return null
    placed.push(got.slot)
  }
  return placed
}

/** whole unit in one bay set, no concessions; seat once to pick the bay, rebuild with the wall scanner */
export function seatUnit(
  cfg: BayCtx[],
  slots: Slot[],
  unit: PlanBox[],
  load: number,
  drop: number,
  shaping: boolean,
  deep: boolean
): Slot[] | null {
  const first = seatBoxes(cfg, slots, unit, load, drop, deep)
  if (!first || !shaping) return first
  // later pickups continue the section the first pickup started, plugging holes instead of opening fresh wall
  const byBay = new Map<number, PlanBox[]>()
  for (const s of first) (byBay.get(s.bay) ?? byBay.set(s.bay, []).get(s.bay)!).push(s.box)
  const placed: Slot[] = []
  for (const [bayIdx, subset] of byBay) {
    const bay = cfg.find((b) => b.idx === bayIdx)!
    let d0 = Math.min(...first.filter((s) => s.bay === bayIdx).map((s) => s.d))
    for (const s of slots) if (s.bay === bayIdx && !s.anchor && s.stop === unit[0]!.dropIndex) d0 = Math.min(d0, s.d)
    for (const box of [...subset].sort(unitOrder)) {
      const probe = probeFor(box, load, drop)
      const rivals = slots.concat(placed).filter((s) => s.bay === bayIdx && windowsOverlap(s, probe))
      const got = scanSpot(bay, rivals, probe, d0, deep)
      if (!got) return first
      placed.push(got)
    }
  }
  return placed
}

function packRegion(
  bay: BayCtx,
  rivals: Slot[],
  unit: PlanBox[],
  load: number,
  drop: number,
  d0: number,
  region: { c0: number; c1: number; d1: number }
): Slot[] | null {
  const placed: Slot[] = []
  for (const box of [...unit].sort(unitOrder)) {
    const got = scanSpot(bay, rivals.concat(placed), probeFor(box, load, drop), d0, false, region)
    if (!got) return null
    placed.push(got)
  }
  return placed
}

/** a bay alone in its group: rows of `row` cells from the door, one block per stop from the wall */
export function seatBlock(bay: BayCtx, slots: Slot[], unit: PlanBox[], load: number, drop: number, row: number): Slot[] | null {
  const rivals = slots.filter((s) => s.bay === bay.idx && s.load < drop && load < s.drop)
  const stop = unit[0]!.dropIndex
  const cells = unit.reduce((n, b) => n + b.size, 0)
  const depth = Math.min(row, bay.dl)
  for (let d0 = 0; d0 < bay.dl; d0 += depth) {
    const d1 = Math.min(bay.dl, d0 + depth)
    const used = new Array<boolean>(bay.cw).fill(false)
    // same stop's later pickup grows its block
    for (const r of rivals) if (r.stop !== stop && spans(r.d, r.d + r.dl, d0, d1)) for (let c = r.c; c < r.c + r.cw; c++) used[c] = true
    const runs: Array<[number, number]> = []
    for (let c = 0; c < bay.cw; ) {
      if (used[c]) {
        c++
        continue
      }
      let e = c
      while (e < bay.cw && !used[e]) e++
      runs.push([c, e])
      c = e
    }
    for (const [a, b] of runs) {
      for (const end of d1 < bay.dl ? [d1, bay.dl] : [d1]) {
        for (let w = Math.max(1, Math.ceil(cells / ((end - d0) * bay.h))); w <= b - a; w++) {
          const c0 = a
          if (end > d1 && c0 > 0 && c0 + w < bay.cw) continue
          const got = packRegion(bay, rivals, unit, load, drop, d0, { c0, c1: c0 + w, d1: end })
          if (!got) continue
          const lo = Math.min(...got.map((s) => s.c))
          const hi = Math.max(...got.map((s) => s.c + s.cw))
          // only boxes at a row end run deeper
          if (end > d1 && got.some((s) => s.d + s.dl > d1) && lo > 0 && hi < bay.cw) continue
          // flanked blocks won't release; keep drop order
          const dLo = Math.min(...got.map((s) => s.d))
          const dHi = Math.max(...got.map((s) => s.d + s.dl))
          const outOfOrder = rivals.some((r) => {
            if (r.anchor || r.stop === stop || !spans(r.d, r.d + r.dl, dLo, dHi)) return false
            return (r.c + r.cw <= lo && r.drop > drop) || (r.c >= hi && r.drop < drop)
          })
          if (!outOfOrder) return got
        }
      }
    }
  }
  return null
}

const RUNGS: Array<{ relax: Relax; kind?: ConcessionKind }> = [
  { relax: {} },
  { relax: { peel: true }, kind: 'peel' },
  { relax: { peel: true, flank: true }, kind: 'flank' },
  { relax: { peel: true, flank: true, dig: true }, kind: 'dig' }
]

/** per-box escalation: a clean spot anywhere, then out of order, then flanking, then buried */
export function seatConceding(
  bays: BayCtx[],
  open: BayCtx[],
  slots: Slot[],
  unit: PlanBox[],
  load: number,
  drop: number,
  shaping: boolean,
  deep: boolean
): { placed: Slot[]; conceded: Concession[]; failed: PlanBox[] } {
  const placed: Slot[] = []
  const conceded: Concession[] = []
  const failed: PlanBox[] = []
  const stop = unit[0]!.dropIndex
  // keep a stop's cargo together: bays already holding this stop come first
  const affinity = (list: BayCtx[]): BayCtx[] => {
    const has = (b: BayCtx): boolean => slots.some((s) => s.bay === b.idx && s.stop === stop)
    return list.filter(has).concat(list.filter((b) => !has(b)))
  }
  for (const box of [...unit].sort(unitOrder)) {
    const probe = probeFor(box, load, drop)
    let got: Slot | null = null
    let kind: ConcessionKind | undefined
    for (const rung of RUNGS) {
      for (const bay of affinity(open).concat(bays.filter((b) => !open.includes(b)))) {
        const rivals = slots.concat(placed).filter((s) => s.bay === bay.idx && windowsOverlap(s, probe))
        // the scanner finds a spot whenever one exists; deep stays off relaxed rungs
        got = shaping && !rung.kind ? scanSpot(bay, rivals, probe, 0, deep) : (bestFace(bay, rivals, probe, rung.relax)?.slot ?? null)
        if (got) {
          kind = rung.kind
          if (!open.includes(bay)) open.push(bay)
          break
        }
      }
      if (got) break
    }
    if (!got) {
      failed.push(box)
      continue
    }
    placed.push(got)
    if (kind) conceded.push({ boxId: box.id, kind })
  }
  return { placed, conceded, failed }
}
