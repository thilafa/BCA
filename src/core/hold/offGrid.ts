import { BOX_DIMS } from './boxGeometry'
import { bayCtx, markSolo, probeFor, windowsOverlap, type Slot } from './frame'
import type { Relax } from './rules'
import { bestFace } from './spots'
import { OFFGRID_BAY, type Bay, type BoxPlacement, type HoldEvent, type PlanBox, type PlanHoldOpts, type PlanHoldResult, type PlannerStep } from './types'

/** The grid plan of the boxes left on the grid: each event's placements, and the final slots. */
export interface GridPlan {
  steps: Pick<PlannerStep, 'placements' | 'unplaced' | 'concessions' | 'separate'>[]
  slots: Slot[]
}

/** the planner's last rung: any spot that physically exists */
const ANY_SPOT: Relax = { peel: true, flank: true, dig: true }

/** every box's aboard window [load, drop) in event indices; a fixed box is aboard before the first event */
function windows(events: HoldEvent[], opts: PlanHoldOpts): { boxes: PlanBox[]; loadOf: (id: string) => number; dropOf: (id: string) => number } {
  const boxOf = new Map<string, PlanBox>()
  const loadAt = new Map<string, number>()
  const dropAt = new Map<string, number>()
  for (const { box } of opts.fixed)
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
  return { boxes: [...boxOf.values()], loadOf: (id) => loadAt.get(id) ?? 0, dropOf: (id) => dropAt.get(id) ?? events.length }
}

/**
 * The boxes of `boxes` (in order) whose sizes sum to the least total that is at least `need`; the
 * earliest such combination in that order.
 */
function leastCovering(boxes: PlanBox[], need: number): PlanBox[] {
  const total = boxes.reduce((n, b) => n + b.size, 0)
  if (total <= need) return boxes
  // by[s]: the box that first made sum s reachable, from boxes before it
  const by = new Int32Array(total + 1).fill(-1)
  const reached = new Uint8Array(total + 1)
  reached[0] = 1
  boxes.forEach((b, i) => {
    for (let s = total; s >= b.size; s--)
      if (!reached[s] && reached[s - b.size]) {
        reached[s] = 1
        by[s] = i
      }
  })
  let s = need
  while (!reached[s]) s++
  const out: PlanBox[] = []
  while (s > 0) {
    const b = boxes[by[s]!]!
    out.push(b)
    s -= b.size
  }
  return out.reverse()
}

/**
 * Plans the hold at every route stop, on the grid and off it, around `placeOnGrid` (the delivery-order
 * grid planner).
 *
 * Off the grid, each for its whole stay aboard:
 * 1. the boxes in `offGridPinned` (the owner's toggles), over a fixed spot or a pin;
 * 2. where the boxes aboard are more than the grid holds (`capacity` SCU), the excess: whole
 *    deliveries of boxes without a fixed spot, soonest-delivered first, and from the last one
 *    needed the boxes with the least SCU that still covers it. So, without toggles, the automatic
 *    off-grid SCU is the SCU over the grid rounded up to whole boxes.
 * A fixed (confirmed) spot never moves to make room. Every other box goes to the grid planner; one it
 * finds no spot for stays `unplaced` (the delivery-order layout's limit, not cargo off the grid).
 *
 * Off-grid boxes sit on the pseudo-bay OFFGRID_BAY, one pad slot (x) per box for its whole stay,
 * the lowest slot free when it comes aboard. `moveBack` lists, at each event, the off-grid boxes
 * that would fit on the planned grid from that event until their drop (any concession allowed;
 * soonest-delivered claim spots first) without taking the grid's SCU over `capacity` at any of those
 * events. It is a suggestion: nothing moves back by itself.
 */
export function withOffGrid(
  bays: Bay[],
  events: HoldEvent[],
  opts: PlanHoldOpts,
  placeOnGrid: (bays: Bay[], events: HoldEvent[], opts: Pick<PlanHoldOpts, 'fixed' | 'pins'>) => GridPlan
): PlanHoldResult {
  const loadable = bays.map((b, i) => bayCtx(b, i)).filter((b) => b.bay.autoLoad)
  markSolo(loadable)
  const { boxes, loadOf, dropOf } = windows(events, opts)
  const known = new Set(boxes.map((b) => b.id))
  const aboardAt = (e: number) => (b: PlanBox): boolean => loadOf(b.id) <= e && e < dropOf(b.id)
  const soonest = (a: PlanBox, b: PlanBox): number => dropOf(a.id) - dropOf(b.id) || b.size - a.size

  // toggles win over a fixed spot or a pin
  const off = new Set((opts.offGridPinned ?? []).filter((id) => known.has(id)))
  const fixed = opts.fixed.filter((f) => !off.has(f.box.id))
  const bayIds = new Set(bays.map((b) => b.id))
  const fixedIds = new Set(fixed.filter((f) => bayIds.has(f.placement.bayId)).map((f) => f.box.id))

  // the excess over the grid, event by event
  const capacity = opts.capacity ?? loadable.reduce((n, b) => n + b.cw * b.dl * b.h, 0)
  for (let e = 0; e < events.length; e++) {
    const aboard = boxes.filter(aboardAt(e)).filter((b) => !off.has(b.id))
    let need = aboard.reduce((n, b) => n + b.size, 0) - capacity
    const candidates = aboard.filter((b) => !fixedIds.has(b.id)).sort(soonest)
    while (need > 0 && candidates.length > 0) {
      const drop = dropOf(candidates[0]!.id)
      const delivery = candidates.splice(0, candidates.filter((b) => dropOf(b.id) === drop).length)
      for (const b of leastCovering(delivery, need)) {
        off.add(b.id)
        need -= b.size
      }
    }
  }

  const grid = placeOnGrid(
    bays,
    events.map((ev) => ({ load: ev.load.filter((b) => !off.has(b.id)), drop: ev.drop.filter((id) => !off.has(id)) })),
    { fixed, pins: opts.pins.filter((p) => !off.has(p.boxId)) }
  )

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
  // SCU on the grid at each event: moving a box back must keep it within capacity until the box leaves
  const gridScu = events.map((_, e) => boxes.filter(aboardAt(e)).reduce((n, b) => (off.has(b.id) ? n : n + b.size), 0))
  const moveBackAt = (e: number, here: PlanBox[]): string[] => {
    const claimed: Slot[] = []
    const out: string[] = []
    const added = events.map(() => 0)
    for (const b of [...here].sort(soonest)) {
      const until = Math.min(dropOf(b.id), events.length)
      let fits = true
      for (let t = e; t < until && fits; t++) fits = gridScu[t]! + added[t]! + b.size <= capacity
      if (!fits) continue
      const probe = probeFor(b, e, dropOf(b.id))
      for (const bay of loadable) {
        const rivals = grid.slots.concat(claimed).filter((s) => s.bay === bay.idx && windowsOverlap(s, probe))
        const got = bestFace(bay, rivals, probe, ANY_SPOT)
        if (!got) continue
        claimed.push(got.slot)
        for (let t = e; t < until; t++) added[t] = added[t]! + b.size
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
      unplaced: step.unplaced,
      concessions: step.concessions,
      ...(step.separate && step.separate.length > 0 && { separate: step.separate })
    }
  })
  return { steps }
}
