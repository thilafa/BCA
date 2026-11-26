// Adapted from SuperCargo (MIT) — src/shared/hold.ts (planHold)
import { BOX_DIMS } from './boxGeometry'
import {
  bayCtx,
  beats,
  cellsClash,
  fromPlacement,
  holds,
  markSolo,
  probeFor,
  toPlacement,
  touches,
  windowsOverlap,
  type BayCtx,
  type Slot
} from './frame'
import { extractIssues, fits, type Relax } from './rules'
import { seatBlock, seatConceding, seatUnit } from './seat'
import { bestFace, scanSpot } from './spots'
import {
  OFFGRID_BAY,
  type Bay,
  type BoxPlacement,
  type Concession,
  type ConcessionKind,
  type FixedBox,
  type HoldEvent,
  type PlanBox,
  type PlanHoldOpts,
  type PlanHoldResult,
  type PlannerStep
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

/** One event of the grid plan: the boxes on the grid, the ones left without a spot, the concessions. */
type GridStep = Pick<PlannerStep, 'placements' | 'unplaced' | 'concessions'>

/**
 * Plans where every box of `events` sits on the grid at every route stop. Units (boxes of one
 * delivery loaded at one stop) are seated in delivery order, so earlier drops claim the space
 * nearest the exit; when no clean spot exists a box is seated with a concession (peel, flank,
 * dig), and when none exists at all it is listed as unplaced at every step it should be aboard.
 * Also returns the final slots (fixed boxes included), for the MOVE BACK TO GRID search.
 */
function placeOnGrid(bays: Bay[], events: HoldEvent[], opts: Pick<PlanHoldOpts, 'fixed' | 'pins'>): { steps: GridStep[]; slots: Slot[] } {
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

  const runPass = (queue: PlanBox[][], shaping: boolean, row = 0): Pass => {
    const slots = seeds.map((s) => ({ ...s }))
    const byBox = new Map(slots.map((s) => [s.box.id, s]))
    const open: BayCtx[] = []
    const failedUnits = new Set<string>()
    let homeless = 0
    const concessions: Concession[] = []
    for (const unit of queue) {
      const load = loadOf(unit[0]!.id)
      const drop = dropOf(unit[0]!.id)
      const stop = unit[0]!.dropIndex
      const deep = drop === lastDrop
      // whole unit clean, then a fresh bay, then spilled, then per-box concessions; bays already holding this stop count as home
      const has = (b: BayCtx): boolean => slots.some((s) => s.bay === b.idx && s.stop === stop)
      const homes = open
        .filter(has)
        .concat(loadable.filter((b) => !open.includes(b) && has(b)))
        .concat(open.filter((b) => !has(b)))
      const seat = (cfg: BayCtx[]): Slot[] | null =>
        row && shaping && cfg.length === 1 && cfg[0]!.solo
          ? seatBlock(cfg[0]!, slots, unit, load, drop, row)
          : seatUnit(cfg, slots, unit, load, drop, shaping, deep)
      let placed: Slot[] | null = null
      for (const b of homes) if ((placed = seat([b]))) break
      if (!placed) {
        // final delivery opens the smallest bay that fits whole, else it hogs the big bay's rows a mid-run stop needed
        const fresh = loadable.filter((b) => !open.includes(b))
        if (deep) fresh.sort((a, b) => a.cw * a.dl * a.h - b.cw * b.dl * b.h)
        for (const next of deep ? fresh : fresh.slice(0, 1))
          if ((placed = seat([next]))) {
            open.push(next)
            break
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

  // the most window-constrained cargo shouldn't go last; on homeless boxes, retry with their units placed first
  const solve = (shaping: boolean, row = 0): Pass => {
    const pass = runPass(ordered, shaping, row)
    if (!pass.homeless) return pass
    const failed = (u: PlanBox[]): boolean => pass.failedUnits.has(unitKey(u[0]!))
    const retry = runPass(ordered.filter(failed).concat(ordered.filter((u) => !failed(u))), shaping, row)
    const better =
      retry.homeless < pass.homeless || (retry.homeless === pass.homeless && retry.concessions.length < pass.concessions.length)
    return better ? retry : pass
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

  const steps: GridStep[] = events.map((_, i) => {
    const step: GridStep = { placements: [], unplaced: [], concessions: [] }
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

/** over-the-grid events where the grid plan is redone to make room (each clears one event) */
const MAKE_ROOM_ROUNDS = 4
/** the planner's last rung: any spot that physically exists */
const ANY_SPOT: Relax = { peel: true, flank: true, dig: true }

/**
 * Plans the hold at every route stop, on the grid and off it.
 *
 * Off the grid, each for its whole stay aboard:
 * 1. the boxes in `offGridPinned` (the owner's toggles), over a fixed spot or a pin;
 * 2. where the boxes aboard are more than the grid holds (by volume against the loadable bays: the
 *    hold is full), the excess, taken from boxes without a fixed spot, soonest-delivered first
 *    (larger first within one delivery), until the rest fits: when the grid plan still leaves a box
 *    aboard there without a spot, the fewest further boxes in that order that let it seat every box
 *    aboard there (found by bisection, for up to MAKE_ROOM_ROUNDS such events);
 * 3. any other box the grid plan finds no spot for while a loadable bay could take it (the
 *    delivery-order layout has no room left for it): that box itself, without re-planning.
 * A fixed (confirmed) spot never moves to make room. A box no loadable bay could take even empty
 * (size limit, shape) stays `unplaced`, as before, unless toggled.
 *
 * Off-grid boxes sit on the pseudo-bay OFFGRID_BAY, one pad slot (x) per box for its whole stay,
 * the lowest slot free when it comes aboard. `moveBack` lists, at each event, the off-grid boxes
 * that would fit on the planned grid from that event until their drop (any concession allowed;
 * soonest-delivered claim spots first). It is a suggestion: nothing moves back by itself.
 */
export function planHold(bays: Bay[], events: HoldEvent[], opts: PlanHoldOpts): PlanHoldResult {
  const all = bays.map((b, i) => bayCtx(b, i))
  const loadable = all.filter((b) => b.bay.autoLoad)
  markSolo(loadable)
  const { boxOf, loadOf, dropOf } = windowsOf(events, opts.fixed)
  const boxes = [...boxOf.values()]
  const aboardAt = (e: number) => (b: PlanBox): boolean => loadOf(b.id) <= e && e < dropOf(b.id)
  const soonest = (a: PlanBox, b: PlanBox): number => dropOf(a.id) - dropOf(b.id) || b.size - a.size

  // toggles win over a fixed spot or a pin
  const off = new Set((opts.offGridPinned ?? []).filter((id) => boxOf.has(id)))
  const fixed = opts.fixed.filter((f) => !off.has(f.box.id))
  const bayById = new Map(all.map((b) => [b.bay.id, b]))
  const fixedIn = new Map<string, BayCtx>()
  for (const f of fixed) {
    const bay = bayById.get(f.placement.bayId)
    if (bay && !fixedIn.has(f.box.id)) fixedIn.set(f.box.id, bay)
  }
  // some loadable bay, empty, has a spot for the box
  const takesSize = new Map<number, boolean>()
  const takes = (b: PlanBox): boolean => {
    let ok = takesSize.get(b.size)
    if (ok === undefined) {
      ok = loadable.some((bay) => bestFace(bay, [], probeFor(b, 0, 1), ANY_SPOT) !== null)
      takesSize.set(b.size, ok)
    }
    return ok
  }
  const movable = (b: PlanBox): boolean => !fixedIn.has(b.id) && !off.has(b.id) && takes(b)

  // by volume: the loadable bays hold their cells; a fixed box counts where it sits
  const capacity = loadable.reduce((n, b) => n + b.cw * b.dl * b.h, 0)
  const gridScu = (b: PlanBox): number => {
    if (off.has(b.id)) return 0
    const bay = fixedIn.get(b.id)
    return (bay ? bay.bay.autoLoad : takes(b)) ? b.size : 0
  }
  const overAt = new Set<number>()
  for (let e = 0; e < events.length; e++) {
    const aboard = boxes.filter(aboardAt(e))
    let excess = aboard.reduce((n, b) => n + gridScu(b), 0) - capacity
    if (excess > 0) overAt.add(e)
    for (const b of aboard.filter(movable).sort(soonest)) {
      if (excess <= 0) break
      off.add(b.id)
      excess -= b.size
    }
  }

  // by the grid plan
  const planGrid = (without: ReadonlySet<string>): { steps: GridStep[]; slots: Slot[] } =>
    placeOnGrid(
      bays,
      events.map((ev) => ({ load: ev.load.filter((b) => !without.has(b.id)), drop: ev.drop.filter((id) => !without.has(id)) })),
      { fixed, pins: opts.pins.filter((p) => !without.has(p.boxId)) }
    )
  const stuckIn = (steps: GridStep[]): PlanBox[] => {
    const homeless = new Set(steps.flatMap((s) => s.unplaced))
    return boxes.filter((b) => homeless.has(b.id) && takes(b))
  }
  let grid = planGrid(off)
  for (let round = 0; round < MAKE_ROOM_ROUNDS; round++) {
    const e = [...overAt].sort((a, b) => a - b).find((at) => stuckIn(grid.steps).some(aboardAt(at)))
    if (e === undefined) break
    overAt.delete(e)
    const room = boxes.filter(aboardAt(e)).filter(movable).sort(soonest)
    // the first k boxes of `room` off the grid: does every box aboard at e find a spot?
    const tryOff = (k: number): { grid: ReturnType<typeof planGrid>; clear: boolean } => {
      const trial = planGrid(new Set([...off, ...room.slice(0, k).map((b) => b.id)]))
      return { grid: trial, clear: !stuckIn(trial.steps).some(aboardAt(e)) }
    }
    let hi = room.length
    let best = tryOff(hi)
    if (!best.clear) break
    let lo = 0
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1
      const t = tryOff(mid)
      if (t.clear) {
        hi = mid
        best = t
      } else lo = mid
    }
    for (const b of room.slice(0, hi)) off.add(b.id)
    grid = best.grid
  }
  for (const b of stuckIn(grid.steps)) off.add(b.id)

  // one pad slot per off-grid box for its whole stay
  const offBoxes = boxes.filter((b) => off.has(b.id)).sort((a, b) => loadOf(a.id) - loadOf(b.id))
  const slotOf = new Map<string, number>()
  for (const b of offBoxes) {
    const busy = new Set<number>()
    for (const o of offBoxes) {
      const x = slotOf.get(o.id)
      if (x !== undefined && loadOf(o.id) < dropOf(b.id) && loadOf(b.id) < dropOf(o.id)) busy.add(x)
    }
    let x = 0
    while (busy.has(x)) x++
    slotOf.set(b.id, x)
  }
  const padAt = (b: PlanBox): BoxPlacement => {
    const dims = BOX_DIMS[b.size] ?? { w: 1, l: b.size, h: 1 }
    return { boxId: b.id, bayId: OFFGRID_BAY, x: slotOf.get(b.id)!, y: 0, z: 0, w: dims.w, l: dims.l, h: dims.h, rotated: false }
  }
  const moveBackAt = (e: number, here: PlanBox[]): string[] => {
    const claimed: Slot[] = []
    const out: string[] = []
    for (const b of [...here].sort(soonest)) {
      const probe = probeFor(b, e, dropOf(b.id))
      for (const bay of loadable) {
        const rivals = grid.slots.concat(claimed).filter((s) => s.bay === bay.idx && windowsOverlap(s, probe))
        const got = bestFace(bay, rivals, probe, ANY_SPOT)
        if (!got) continue
        claimed.push(got.slot)
        out.push(b.id)
        break
      }
    }
    return out
  }

  const steps: PlannerStep[] = grid.steps.map((step, e) => {
    const here = offBoxes.filter(aboardAt(e)).sort((a, b) => slotOf.get(a.id)! - slotOf.get(b.id)!)
    return {
      placements: step.placements,
      offGrid: here.map(padAt),
      moveBack: moveBackAt(e, here),
      unplaced: step.unplaced.filter((id) => !off.has(id)),
      concessions: step.concessions
    }
  })
  return { steps }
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
