// Adapted from SuperCargo (MIT) — src/shared/hold.ts (planHold): the parts both grid planners share
import { BOX_DIMS } from './boxGeometry'
import { cellsClash, fromPlacement, holds, toPlacement, windowsOverlap, type BayCtx, type Slot } from './frame'
import type { GridPlan } from './offGrid'
import { fits, type Relax } from './rules'
import type { BoxPlacement, Concession, ConcessionKind, FixedBox, HoldEvent, PlanBox } from './types'

/** every box's aboard window [load, drop) in event indices */
export interface Windows {
  boxOf: Map<string, PlanBox>
  loadOf: (id: string) => number
  dropOf: (id: string) => number
}

// a fixed box is aboard before the first event (load -1) and leaves at the first event dropping it
export function windowsOf(events: HoldEvent[], fixed: FixedBox[]): Windows {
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
export function seed(all: BayCtx[], w: Windows, fixed: FixedBox[], pins: BoxPlacement[]): { seeds: Slot[]; fixedAt: Map<string, BoxPlacement> } {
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

export const TIERS: Array<[Relax, ConcessionKind | null]> = [
  [{}, null],
  [{ peel: true }, 'peel'],
  [{ peel: true, flank: true }, 'flank'],
  [{ peel: true, flank: true, dig: true }, 'dig']
]

/**
 * Pins and fixed boxes bind physics only; reports the order they break (appended to `concessions`), unless the box on
 * the other side of the conflict already carries the concession (each box listed once).
 */
export function pinConcessions(all: BayCtx[], slots: Slot[], concessions: Concession[]): void {
  const conceded = new Set(concessions.map((c) => c.boxId))
  for (const s of slots) {
    if (!s.pinned || conceded.has(s.box.id)) continue
    const rivals = slots.filter((q) => q !== s && q.bay === s.bay && windowsOverlap(q, s) && !conceded.has(q.box.id))
    const aboardAtLoad = rivals.filter((r) => r.load < s.load && r.drop > s.load)
    const tier = TIERS.find(([relax]) => fits(all[s.bay]!, rivals, s, aboardAtLoad, false, relax))
    if (tier?.[1]) {
      concessions.push({ boxId: s.box.id, kind: tier[1] })
      conceded.add(s.box.id)
    }
  }
}

/**
 * The grid plan's steps: at every event, each box aboard at its fixed spot, its planned slot or unplaced, with the
 * concessions (and separate-group boxes, when given) of the boxes aboard.
 */
export function gridSteps(
  events: HoldEvent[],
  all: BayCtx[],
  w: Windows,
  fixedAt: Map<string, BoxPlacement>,
  byBox: Map<string, Slot>,
  concessions: Concession[],
  separate?: ReadonlySet<string>
): GridPlan['steps'] {
  const { boxOf, loadOf, dropOf } = w
  return events.map((_, i) => {
    const step: GridPlan['steps'][number] = { placements: [], unplaced: [], concessions: [] }
    const aboard = new Set<string>()
    for (const box of boxOf.values()) {
      if (loadOf(box.id) > i || dropOf(box.id) <= i) continue
      aboard.add(box.id)
      const at = fixedAt.get(box.id)
      const s = byBox.get(box.id)
      if (at) step.placements.push({ ...at })
      else if (s) step.placements.push(toPlacement(all[s.bay]!, s))
      else step.unplaced.push(box.id)
    }
    step.concessions = concessions.filter((c) => aboard.has(c.boxId)).map((c) => ({ ...c }))
    if (separate) {
      const here = [...aboard].filter((id) => separate.has(id))
      if (here.length > 0) step.separate = here
    }
    return step
  })
}
