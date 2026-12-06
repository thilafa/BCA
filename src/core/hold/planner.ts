// Adapted from SuperCargo (MIT) — src/shared/hold.ts (planHold)
import { BOX_DIMS } from './boxGeometry'
import {
  bayCtx,
  beats,
  cellsClash,
  fromPlacement,
  holds,
  markSolo,
  toPlacement,
  touches,
  windowsOverlap,
  type BayCtx,
  type Slot
} from './frame'
import { withOffGrid, type GridPlan } from './offGrid'
import { extractIssues, fits, type Relax } from './rules'
import { seatBlock, seatConceding, seatUnit } from './seat'
import { bestFace, scanSpot } from './spots'
import type {
  Bay,
  BoxPlacement,
  Concession,
  ConcessionKind,
  FixedBox,
  HoldEvent,
  PlanBox,
  PlanHoldOpts,
  PlanHoldResult
} from './types'

interface Pass {
  slots: Slot[]
  byBox: Map<string, Slot>
  /** units (dropIndex@load) with boxes left homeless */
  failedUnits: Set<string>
  homeless: number
  concessions: Concession[]
}

/** every box's aboard window [load, drop) in event indices */
interface Windows {
  boxOf: Map<string, PlanBox>
  loadOf: (id: string) => number
  dropOf: (id: string) => number
}

// a fixed box is aboard before the first event (load -1) and leaves at the first event dropping it
function windowsOf(events: HoldEvent[], fixed: FixedBox[]): Windows {
  const boxOf = new Map<string, PlanBox>()
  const loadAt = new Map<string, number>()
  const dropAt = new Map<string, number>()
  for (const { box } of fixed)
    if (!boxOf.has(box.id)) {
      boxOf.set(box.id, box)
      loadAt.set(box.id, -1)
    }
  events.forEach((ev, i) => {
    for (const b of ev.load) {
      if (!boxOf.has(b.id)) boxOf.set(b.id, b)
      if (!loadAt.has(b.id)) loadAt.set(b.id, i)
    }
    for (const id of ev.drop) if (loadAt.has(id) && !dropAt.has(id)) dropAt.set(id, i)
  })
  return { boxOf, loadOf: (id) => loadAt.get(id) ?? 0, dropOf: (id) => dropAt.get(id) ?? events.length }
}

/**
 * Seeds the hold with physical facts and legal pins. A fixed box keeps its spot whatever
 * it touches, in any bay; one naming an unknown bay is planned like any other aboard box.
 * A pin is honored only inside
 * a loadable bay, at its box's dimensions, within maxSize, clear of every seeded box and
 * resting on the floor or on seeded boxes that carry it for its whole stay.
 */
function seed(all: BayCtx[], w: Windows, fixed: FixedBox[], pins: BoxPlacement[]): { seeds: Slot[]; fixedAt: Map<string, BoxPlacement> } {
  const bayById = new Map(all.map((b) => [b.bay.id, b]))
  const seeds: Slot[] = []
  const fixedAt = new Map<string, BoxPlacement>()
  const taken = new Set<string>()
  for (const { box, placement: p } of fixed) {
    const bay = bayById.get(p.bayId)
    if (!bay || taken.has(box.id)) continue
    const s = fromPlacement(bay, p, w.boxOf.get(box.id)!, w.loadOf(box.id), w.dropOf(box.id))
    s.pinned = true
    s.fixed = true
    seeds.push(s)
    taken.add(box.id)
    fixedAt.set(box.id, { ...p, boxId: box.id })
  }
  const candidates: Slot[] = []
  for (const p of pins) {
    const bay = bayById.get(p.bayId)
    const box = w.boxOf.get(p.boxId)
    const dims = box && BOX_DIMS[box.size]
    if (!bay || !bay.bay.autoLoad || !box || !dims || taken.has(box.id)) continue
    if (bay.bay.maxSize !== null && box.size > bay.bay.maxSize) continue
    const t = fromPlacement(bay, p, box, w.loadOf(box.id), w.dropOf(box.id))
    const canTurn = dims.w !== dims.l && bay.cross !== 'y'
    const shaped = t.h === dims.h && ((t.cw === dims.w && t.dl === dims.l) || (canTurn && t.cw === dims.l && t.dl === dims.w))
    const whole = [t.c, t.d, t.y].every(Number.isInteger)
    const inside = t.c >= 0 && t.d >= 0 && t.y >= 0 && t.c + t.cw <= bay.cw && t.d + t.dl <= bay.dl && t.y + t.h <= bay.h
    if (!shaped || !whole || !inside) continue
    candidates.push(t)
    taken.add(box.id)
  }
  // lowest first, so a pin can rest on a pin
  for (const t of candidates.sort((a, b) => a.y - b.y)) {
    const rivals = seeds.filter((s) => s.bay === t.bay && windowsOverlap(s, t))
    if (rivals.some((r) => cellsClash(t, r))) continue
    let held = true
    for (let dc = 0; dc < t.cw && held && t.y > 0; dc++)
      for (let dd = 0; dd < t.dl && held; dd++) {
        const c = t.c + dc
        const d = t.d + dd
        held = rivals.some((r) => r.y + r.h === t.y && c >= r.c && c < r.c + r.cw && d >= r.d && d < r.d + r.dl && holds(r, t))
      }
    if (!held) continue
    t.pinned = true
    seeds.push(t)
  }
  return { seeds, fixedAt }
}

const TIERS: Array<[Relax, ConcessionKind | null]> = [
  [{}, null],
  [{ peel: true }, 'peel'],
  [{ peel: true, flank: true }, 'flank'],
  [{ peel: true, flank: true, dig: true }, 'dig']
]

/**
 * Plans where every box of `events` sits on the grid at every route stop. Units (boxes of one
 * delivery loaded at one stop) are seated in delivery order, so earlier drops claim the space
 * nearest the exit; when no clean spot exists a box is seated with a concession (peel, flank,
 * dig), and when none exists at all it is listed as unplaced at every step it should be aboard.
 * Also returns the final slots (fixed boxes included), for the MOVE BACK TO GRID search.
 */
function placeOnGrid(bays: Bay[], events: HoldEvent[], opts: Pick<PlanHoldOpts, 'fixed' | 'pins'>): GridPlan {
  const all = bays.map((b, i) => bayCtx(b, i))
  const loadable = all.filter((b) => b.bay.autoLoad)
  markSolo(loadable)
  const w = windowsOf(events, opts.fixed)
  const { boxOf, loadOf, dropOf } = w
  const { seeds, fixedAt } = seed(all, w, opts.fixed, opts.pins)
  const seeded = new Set(seeds.map((s) => s.box.id))

  const unitKey = (b: PlanBox): string => `${b.dropIndex}@${loadOf(b.id)}`
  const units = new Map<string, PlanBox[]>()
  for (const b of boxOf.values()) {
    if (seeded.has(b.id)) continue
    const key = unitKey(b)
    ;(units.get(key) ?? units.set(key, []).get(key)!).push(b)
  }
  // earliest deliveries claim the shallow space first
  const ordered = [...units.values()].sort((a, b) => dropOf(a[0]!.id) - dropOf(b[0]!.id) || loadOf(a[0]!.id) - loadOf(b[0]!.id))
  const lastDrop = ordered.length ? dropOf(ordered[ordered.length - 1]![0]!.id) : -1

  // onePad: the §7 bay order; off, the earlier order (open bays before a fresh one), kept as a never-worse fallback
  const runPass = (queue: PlanBox[][], shaping: boolean, row: number, onePad: boolean): Pass => {
    const slots = seeds.map((s) => ({ ...s }))
    const byBox = new Map(slots.map((s) => [s.box.id, s]))
    // a seeded bay (fixed or pinned cargo) is occupied: home for its stops, open cargo for the others
    const open: BayCtx[] = onePad ? loadable.filter((b) => slots.some((s) => s.bay === b.idx)) : []
    const failedUnits = new Set<string>()
    let homeless = 0
    const concessions: Concession[] = []
    for (const unit of queue) {
      const load = loadOf(unit[0]!.id)
      const drop = dropOf(unit[0]!.id)
      const stop = unit[0]!.dropIndex
      const deep = drop === lastDrop
      // one pad per destination while empty pads remain (spec §7): a bay already holding this stop, then an empty bay
      // that fits the whole unit, then an open bay holding other stops; then spilled, then per-box concessions.
      // Without onePad: home, then any open bay, then the first fresh bay (the smallest for the final delivery)
      const has = (b: BayCtx): boolean => slots.some((s) => s.bay === b.idx && s.stop === stop)
      const own = open.filter(has).concat(loadable.filter((b) => !open.includes(b) && has(b)))
      const seat = (cfg: BayCtx[]): Slot[] | null =>
        row && shaping && cfg.length === 1 && cfg[0]!.solo
          ? seatBlock(cfg[0]!, slots, unit, load, drop, row)
          : seatUnit(cfg, slots, unit, load, drop, shaping, deep)
      const take = (b: BayCtx): void => {
        if (!open.includes(b)) open.push(b)
      }
      let placed: Slot[] | null = null
      for (const b of own) if ((placed = seat([b]))) break
      if (!onePad) {
        if (!placed) for (const b of open.filter((b) => !has(b))) if ((placed = seat([b]))) break
        if (!placed) {
          const fresh = loadable.filter((b) => !open.includes(b))
          if (deep) fresh.sort((a, b) => a.cw * a.dl * a.h - b.cw * b.dl * b.h)
          for (const next of deep ? fresh : fresh.slice(0, 1))
            if ((placed = seat([next]))) {
              take(next)
              break
            }
        }
      }
      // final delivery opens the smallest bay that fits whole, else it hogs the big bay's rows a mid-run stop needed
      const empty = loadable.filter((b) => !open.includes(b) && !has(b))
      if (deep) empty.sort((a, b) => a.cw * a.dl * a.h - b.cw * b.dl * b.h)
      if (!placed && onePad)
        for (const next of empty)
          if ((placed = seat([next]))) {
            take(next)
            break
          }
      if (!placed && onePad) for (const b of open.filter((b) => !has(b))) if ((placed = seat([b]))) break
      // too big for any one bay: spread over its own bays and as few empty ones as hold it, before mixing
      if (!placed && onePad && empty.length) {
        const volume = unit.reduce((n, b) => n + b.size, 0)
        const room = (b: BayCtx): number => b.cw * b.dl * b.h
        let cap = own.reduce((n, b) => n + room(b), 0)
        for (let k = 1; k <= empty.length && !placed; k++) {
          cap += room(empty[k - 1]!)
          if (cap < volume || (k === 1 && !own.length)) continue
          const cfg = own.concat(empty.slice(0, k))
          if ((placed = seat(cfg))) for (const b of cfg) if (placed.some((s) => s.bay === b.idx)) take(b)
        }
      }
      if (!placed && open.length) placed = seat(open)
      if (!placed) {
        const got = seatConceding(loadable, open, slots, unit, load, drop, shaping, deep)
        placed = got.placed
        concessions.push(...got.conceded)
        if (got.failed.length) {
          failedUnits.add(unitKey(unit[0]!))
          homeless += got.failed.length
        }
      }
      slots.push(...placed)
      for (const s of placed) byBox.set(s.box.id, s)
    }
    return { slots, byBox, failedUnits, homeless, concessions }
  }

  // blocks win unless they cost boxes
  const soloDepth = (p: Pass): number => Math.max(0, ...p.slots.filter((s) => all[s.bay]!.solo).map((s) => s.d + s.dl))
  const stuck = (p: Pass): number => {
    const conceded = new Set(p.concessions.map((c) => c.boxId))
    const steps = new Set<number>()
    for (const s of p.slots) if (s.drop < events.length) steps.add(s.drop)
    let n = 0
    for (const step of steps)
      n += extractIssues(all, p.slots, step).filter((st) => !conceded.has(st.id) && !st.blockers.some((b) => conceded.has(b))).length
    return n
  }
  const grade = (p: Pass): number[] => [p.homeless, stuck(p), p.concessions.length]
  // the most window-constrained cargo shouldn't go last; on homeless boxes, retry with their units placed first
  const solveWith = (shaping: boolean, row: number, onePad: boolean): Pass => {
    const pass = runPass(ordered, shaping, row, onePad)
    if (!pass.homeless) return pass
    const failed = (u: PlanBox[]): boolean => pass.failedUnits.has(unitKey(u[0]!))
    const retry = runPass(ordered.filter(failed).concat(ordered.filter((u) => !failed(u))), shaping, row, onePad)
    const better =
      retry.homeless < pass.homeless || (retry.homeless === pass.homeless && retry.concessions.length < pass.concessions.length)
    return better ? retry : pass
  }
  // one pad per destination (§7) unless it packs worse than the earlier bay order
  const solve = (shaping: boolean, row = 0): Pass => {
    const pad = solveWith(shaping, row, true)
    const padGrade = grade(pad)
    // nothing beats a clean pass
    if (padGrade.every((n) => n === 0)) return pad
    const before = solveWith(shaping, row, false)
    return beats(grade(before), padGrade) ? before : pad
  }
  let pass = solve(true)
  if (loadable.some((b) => b.solo)) {
    const sides = new Set<number>()
    for (const b of boxOf.values()) {
      const dims = BOX_DIMS[b.size]
      if (dims) sides.add(dims.w).add(dims.l)
    }
    let best: { p: Pass; key: number[] } | null = null
    for (const row of [...sides].sort((a, b) => a - b)) {
      const p = solve(true, row)
      const key = [...grade(p), soloDepth(p)]
      if (!best || beats(key, best.key)) best = { p, key }
    }
    if (best && !beats(grade(pass), best.key.slice(0, 3))) pass = best.p
  }
  // flat wins ties once homeless
  let shapedWon = true
  if (pass.homeless || pass.concessions.length) {
    const flat = solve(false)
    const h = pass.homeless - flat.homeless
    const fewer = pass.homeless > 0 ? flat.concessions.length <= pass.concessions.length : flat.concessions.length < pass.concessions.length
    if (h > 0 || (h === 0 && fewer)) {
      pass = flat
      shapedWon = false
    }
  }

  const moved = reunite(pass, all, loadable, shapedWon, lastDrop)
  tidyTiny(pass, all)

  const concessions = pass.concessions.filter((c) => !moved.has(c.boxId))
  // pins and fixed boxes bind physics only; report the order they break, unless the box on
  // the other side of the conflict already carries the concession (each box listed once)
  const conceded = new Set(concessions.map((c) => c.boxId))
  for (const s of pass.slots) {
    if (!s.pinned || conceded.has(s.box.id)) continue
    const rivals = pass.slots.filter((q) => q !== s && q.bay === s.bay && windowsOverlap(q, s) && !conceded.has(q.box.id))
    const aboardAtLoad = rivals.filter((r) => r.load < s.load && r.drop > s.load)
    const tier = TIERS.find(([relax]) => fits(all[s.bay]!, rivals, s, aboardAtLoad, false, relax))
    if (tier?.[1]) {
      concessions.push({ boxId: s.box.id, kind: tier[1] })
      conceded.add(s.box.id)
    }
  }

  const steps: GridPlan['steps'] = events.map((_, i) => {
    const step: GridPlan['steps'][number] = { placements: [], unplaced: [], concessions: [] }
    const aboard = new Set<string>()
    for (const box of boxOf.values()) {
      if (loadOf(box.id) > i || dropOf(box.id) <= i) continue
      aboard.add(box.id)
      const at = fixedAt.get(box.id)
      const s = pass.byBox.get(box.id)
      if (at) step.placements.push({ ...at })
      else if (s) step.placements.push(toPlacement(all[s.bay]!, s))
      else step.unplaced.push(box.id)
    }
    step.concessions = concessions.filter((c) => aboard.has(c.boxId)).map((c) => ({ ...c }))
    return step
  })
  return { steps, slots: pass.slots }
}

/**
 * Plans where every box sits at every route stop, on the grid (placeOnGrid) and off it: the owner's
 * toggles and the excess over the grid go off-grid (see withOffGrid in offGrid.ts).
 */
export function planHold(bays: Bay[], events: HoldEvent[], opts: PlanHoldOpts): PlanHoldResult {
  return withOffGrid(bays, events, opts, placeOnGrid)
}

// a stop smeared across bays pulls strays back to its main bay if the whole group fits, else tries evicting a squatter first
function reunite(p: Pass, all: BayCtx[], loadable: BayCtx[], shaped: boolean, lastDrop: number): Set<string> {
  const moved = new Set<string>()
  const byStop = new Map<number, Slot[]>()
  for (const s of p.slots) (byStop.get(s.stop) ?? byStop.set(s.stop, []).get(s.stop)!).push(s)
  const seatIn = (s: Slot, bayIdx: number): Slot | null => {
    const rivals = p.slots.filter((q) => q !== s && q.bay === bayIdx && windowsOverlap(q, s))
    const probe: Slot = { ...s, bay: -1, c: 0, d: 0, y: 0, cw: 0, dl: 0, h: 0 }
    if (!shaped) return bestFace(all[bayIdx]!, rivals, probe, {})?.slot ?? null
    let d0 = Infinity
    for (const q of p.slots) if (q !== s && q.bay === bayIdx && q.stop === s.stop) d0 = Math.min(d0, q.d)
    const start = isFinite(d0) ? d0 : 0
    const deep = s.drop === lastDrop
    // family can also grow toward the door once rows a delivery freed are fair game
    return scanSpot(all[bayIdx]!, rivals, probe, start, deep) ?? (start > 0 ? scanSpot(all[bayIdx]!, rivals, probe, 0, deep) : null)
  }
  const moveAll = (list: Slot[], bayIdx: number): Slot[] | null => {
    const saved = list.map((s) => ({ ...s }))
    // bigs claim columns before smalls eat floor; within a size, earliest load goes first
    for (const s of [...list].sort((a, b) => b.box.size - a.box.size || a.load - b.load)) {
      const slot = seatIn(s, bayIdx)
      if (!slot) {
        list.forEach((x, i) => Object.assign(x, saved[i]))
        return null
      }
      Object.assign(s, slot)
    }
    return saved
  }
  // earlier deliveries reunite first; sort by drop, not insertion order, or pins would starve their own eviction
  const groups = [...byStop.values()].sort((a, b) => a[0]!.drop - b[0]!.drop || a[0]!.stop - b[0]!.stop)
  for (const group of groups) {
    const count = new Map<number, number>()
    for (const s of group) count.set(s.bay, (count.get(s.bay) ?? 0) + 1)
    if (count.size < 2) continue
    const scu = group.reduce((a, s) => a + s.box.size, 0)
    // pinned and fixed cargo can't move but still votes; only a bay holding every one of them qualifies as home
    const nailedBays = new Set(group.filter((s) => s.pinned).map((s) => s.bay))
    if (nailedBays.size > 1) continue
    // consolidation target: biggest cluster's bay first; skip bays the family can't even volume-fit
    const targets = [...count.entries()]
      .sort((a, b) => b[1] - a[1])
      .map(([i]) => i)
      .concat(loadable.map((b) => b.idx).filter((i) => !count.has(i)))
      .filter((i) => all[i]!.bay.autoLoad && (!nailedBays.size || nailedBays.has(i)) && scu <= all[i]!.cw * all[i]!.dl * all[i]!.h)
    let done = false
    for (const homeIdx of targets) {
      const strays = group.filter((s) => s.bay !== homeIdx && !s.pinned)
      if (moveAll(strays, homeIdx)) {
        for (const s of strays) moved.add(s.box.id)
        break
      }
      // a short-stay squatter can poison whole-window rows by a hair; try re-homing it elsewhere, then retry
      const units = new Map<string, Slot[]>()
      for (const q of p.slots)
        if (!q.pinned && q.bay === homeIdx && q.stop !== group[0]!.stop) {
          const key = `${q.stop}@${q.load}`
          ;(units.get(key) ?? units.set(key, []).get(key)!).push(q)
        }
      evict: for (const qs of [...units.values()].sort((a, b) => a.length - b.length).slice(0, 8)) {
        for (const t of loadable) {
          if (t.idx === homeIdx) continue
          const savedQ = moveAll(qs, t.idx)
          if (!savedQ) continue
          if (moveAll(strays, homeIdx)) {
            for (const s of strays) moved.add(s.box.id)
            for (const q of qs) moved.add(q.box.id)
            done = true
            break evict
          }
          qs.forEach((x, i) => Object.assign(x, savedQ[i]))
        }
      }
      if (done) break
    }
  }
  return moved
}

// a tiny box seated before its family arrived may sit at the rim of a hole; re-nestle it
function tidyTiny(p: Pass, all: BayCtx[]): void {
  const contactsOf = (t: Slot, rivals: Slot[]): number => {
    let n = 0
    for (const r of rivals) if (r.stop === t.stop && touches(t, r)) n++
    return n ? n + (t.c === 0 ? 1 : 0) : 0
  }
  const tiny = p.slots.filter((s) => !s.pinned && s.box.size <= 4).sort((a, b) => b.box.size - a.box.size)
  for (const s of tiny) {
    const rider = p.slots.some(
      (q) =>
        q !== s && q.bay === s.bay && windowsOverlap(q, s) && q.y === s.y + s.h &&
        q.c < s.c + s.cw && s.c < q.c + q.cw && q.d < s.d + s.dl && s.d < q.d + q.dl
    )
    if (rider) continue
    const rivals = p.slots.filter((q) => q !== s && q.bay === s.bay && windowsOverlap(q, s))
    const got = bestFace(all[s.bay]!, rivals, { ...s, bay: -1, c: 0, d: 0, y: 0, cw: 0, dl: 0, h: 0 }, {})
    // nestle only: move on a strict contact gain
    if (got && contactsOf(got.slot, rivals) > contactsOf(s, rivals)) Object.assign(s, got.slot)
  }
}
