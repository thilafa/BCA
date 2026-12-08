import type { ReferenceData } from '../data/reference'
import { placementProblem } from '../model/placement'
import type { AppState } from '../model/types'
import type { CargoLine, PlanView } from '../plan/buildPlan'
import { boxIdOf, objectiveBoxes, parseBoxId } from '../plan/boxes'
import { holdFor } from './grids'
import { planHold } from './planner'
import { pullOrder } from './pullOrder'
import type { BoxPlacement, FixedBox, HoldBox, HoldEvent, HoldStep, HoldView, PlanBox, PlannerStep, UnloadItem } from './types'

const plural = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`
/** share of the ship's SCU from which a box without a spot is the layout's packing limit, not an error */
const NEAR_FULL = 0.9

/**
 * Takes one box per wanted size from the front of `queue` (the first box of that size, else the
 * first box at all), removing them. Plan cargo lines carry sizes, not box ids; matching sizes keeps
 * the mapping exact whenever the plan's split agrees with the box ids, and total otherwise.
 */
function take(queue: string[], sizes: readonly number[], sizeOf: Map<string, number>): string[] {
  const out: string[] = []
  for (const size of sizes) {
    if (queue.length === 0) break
    const k = Math.max(0, queue.findIndex((id) => sizeOf.get(id) === size))
    out.push(queue.splice(k, 1)[0]!)
  }
  return out
}

/**
 * The selected ship's hold along the plan: which boxes load and unload at every stop, where each
 * box sits after it, and the order to pull this stop's boxes.
 *
 * Box identity, over objectiveBoxes (the rule the route plan and the reducer use): aboard boxes are
 * `${objectiveId}#${k}` and waiting boxes `${legId}#${k}`, delivered, aboard and each leg's waiting
 * SCU split on their own, so the plan's aboard and waiting lines are exactly these boxes. Plan cargo
 * lines map onto the ids by size, in route order; a leg's last pick line loads all of its boxes
 * still waiting (unless part of it is unfittable) and an objective's last drop line delivers all of
 * its boxes still aboard.
 *
 * Aboard boxes with a confirmed placement that is still legal stay fixed; the other aboard boxes
 * (no or stale placement) are planned as loaded in a planner event before the first stop, so the
 * hold before every stop is known and stop i is planner event i + 1.
 *
 * Off the grid (planHold): the owner's toggles (`state.boxOffGrid`) of boxes aboard, over any stored
 * spot, and the excess over the ship's SCU, recomputed on every plan. Off-grid boxes are pulled first.
 */
export function buildHoldView(plan: Pick<PlanView, 'stops' | 'unfittable'>, state: AppState, ref: ReferenceData): HoldView {
  const ship = ref.ships.find((s) => s.name === state.shipName) ?? null
  const hold = ship ? holdFor(ship.name, ref.holdData, ship.scu) : null
  const warnings: string[] = []
  if (!hold) warnings.push('NO SHIP SELECTED')
  else if (hold.layout === 'fallback') warnings.push('GRID NOT MAPPED')

  const boxes: HoldBox[] = []
  const boxSizes: Record<string, number[]> = {}
  const sizeOf = new Map<string, number>()
  const onboard = new Map<string, string[]>()
  const waiting = new Map<string, string[]>()
  const aboardNow: string[] = []
  const active = new Set<string>()
  const contracts = Object.values(state.contracts)
    .filter((c) => c.status === 'active')
    .sort((a, b) => a.acceptedAt.localeCompare(b.acceptedAt))
  for (const contract of contracts) {
    for (const obj of contract.objectives) {
      active.add(obj.id)
      const split = objectiveBoxes(obj, contract, ship, state.delivered[obj.id] ?? 0, state.aboard[obj.id] ?? 0, state.collected, state.aboardBoxes?.[obj.id])
      boxSizes[obj.id] = split.sizes
      const destId = obj.destination !== null && ref.locationById.has(obj.destination) ? obj.destination : null
      const add = (ownerId: string, sizes: number[], from: number): string[] =>
        sizes.slice(from).map((size, i) => {
          const id = boxIdOf(ownerId, from + i)
          boxes.push({ id, size, objectiveId: obj.id, contractId: contract.id, destId, commodity: obj.commodity })
          sizeOf.set(id, size)
          return id
        })
      const aboardIds = add(obj.id, split.sizes, split.aboard[0])
      onboard.set(obj.id, aboardIds)
      aboardNow.push(...aboardIds)
      for (const leg of split.waitingByLeg) {
        boxSizes[leg.legId] = leg.sizes
        waiting.set(leg.legId, add(leg.legId, leg.sizes, 0))
      }
    }
  }

  // map plan lines onto box ids, stop by stop (drops before picks, as at the terminal)
  // waiting boxes are per leg (pick lines name it), aboard boxes per objective
  const pickKey = (l: CargoLine): string => l.legId ?? l.objectiveId
  const lastDrop = new Map<string, number>()
  const lastPick = new Map<string, number>()
  plan.stops.forEach((s, i) => {
    s.drops.forEach((l) => lastDrop.set(l.objectiveId, i))
    s.picks.forEach((l) => lastPick.set(pickKey(l), i))
  })
  // a leg with unfittable cargo keeps its boxes beyond the plan's lines waiting
  const partial = new Set(plan.unfittable.map(pickKey))
  const loads: string[][] = []
  const drops: string[][] = []
  plan.stops.forEach((stop, i) => {
    const dropped: string[] = []
    for (const line of stop.drops) {
      const queue = onboard.get(line.objectiveId)
      if (!queue) continue
      dropped.push(...(lastDrop.get(line.objectiveId) === i ? queue.splice(0) : take(queue, line.boxes, sizeOf)))
    }
    const loaded: string[] = []
    for (const line of stop.picks) {
      const queue = waiting.get(pickKey(line))
      if (!queue) continue
      const sweep = lastPick.get(pickKey(line)) === i && !partial.has(pickKey(line))
      const got = sweep ? queue.splice(0) : take(queue, line.boxes, sizeOf)
      onboard.get(line.objectiveId)!.push(...got)
      loaded.push(...got)
    }
    drops.push(dropped)
    loads.push(loaded)
  })

  const empty: PlannerStep = { placements: [], offGrid: [], moveBack: [], unplaced: [], concessions: [] }
  const steps = (planned: PlannerStep[] | null, order: (i: number) => UnloadItem[]): HoldStep[] =>
    plan.stops.map((_, i) => ({
      stopIndex: i,
      placements: planned?.[i + 1]!.placements ?? [],
      load: loads[i]!,
      unload: order(i),
      offGrid: planned?.[i + 1]!.offGrid ?? [],
      moveBack: planned?.[i + 1]!.moveBack ?? [],
      unplaced: planned?.[i + 1]!.unplaced ?? [],
      concessions: planned?.[i + 1]!.concessions ?? []
    }))

  if (!hold) {
    const inDropOrder = (i: number): UnloadItem[] => drops[i]!.map((boxId, k) => ({ boxId, order: k + 1 }))
    return { hold: null, boxes, boxSizes, current: [], initial: empty, steps: steps(null, inDropOrder), warnings }
  }

  // the owner's off-grid toggles of boxes aboard win over a stored spot
  const aboardSet = new Set(aboardNow)
  const toggled = state.boxOffGrid.filter((id) => aboardSet.has(id))
  const offGridPinned = new Set(toggled)
  // confirmed placements of aboard boxes that are still legal stay where they are
  const fixedAt: BoxPlacement[] = []
  for (const id of aboardNow) {
    if (offGridPinned.has(id)) continue
    const p = state.boxPlacements[id]
    if (p && p.boxId === id && placementProblem(state, p, ref, fixedAt, { aboard: true }) === null) fixedAt.push(p)
  }
  const fixedIds = new Set(fixedAt.map((p) => p.boxId))
  // only active objectives count: an ended contract's leftovers are not part of the run
  const stale = Object.keys(state.boxPlacements).filter((id) => active.has(parseBoxId(id)?.objectiveId ?? '') && !fixedIds.has(id)).length

  // planner events: 0 = aboard before the route, i + 1 = stop i
  const dropEvent = new Map<string, number>()
  drops.forEach((ids, i) => ids.forEach((id) => dropEvent.set(id, i + 1)))
  const eventCount = plan.stops.length + 1
  const objectiveOf = new Map(boxes.map((b) => [b.id, b.objectiveId]))
  const destOf = new Map(boxes.map((b) => [b.id, b.destId]))
  const planBox = (id: string): PlanBox => {
    const dest = destOf.get(id)
    return { id, size: sizeOf.get(id)!, dropIndex: dropEvent.get(id) ?? eventCount, group: objectiveOf.get(id)!, ...(dest ? { dest } : {}) }
  }
  const fixed: FixedBox[] = fixedAt.map((placement) => ({ box: planBox(placement.boxId), placement }))
  const events: HoldEvent[] = [
    { load: aboardNow.filter((id) => !fixedIds.has(id)).map(planBox), drop: [] },
    ...plan.stops.map((_, i) => ({ load: loads[i]!.map(planBox), drop: drops[i]! }))
  ]
  // the excess over the ship's SCU goes off-grid: what the route counts (PlanView.offGridScu)
  const planned = planHold(hold.bays, events, { fixed, pins: Object.values(state.boxPins), offGridPinned: toggled, capacity: ship!.scu }).steps

  // a pin of an active objective whose box no longer exists, or whose spot fails a geometric check (bay gone,
  // size, bounds, maxSize: placementProblem), can never apply again: the store drops it (RK-R12). A pin the
  // planner could not honor only for this plan (its spot is taken for part of its stay, or not carried for the
  // whole of it) stays in boxPins and is counted with the stale placements on every plan that leaves it unhonored.
  // A pinned box the excess over the ship's SCU sends off the grid is honored: its spot is still legal
  const droppedPins = Object.entries(state.boxPins).flatMap(([id, pin]) =>
    pin.boxId === id && active.has(parseBoxId(id)?.objectiveId ?? '') && placementProblem(state, pin, ref) !== null ? [id] : []
  )
  const dropping = new Set(droppedPins)
  const loadedAt = new Map<string, number>()
  loads.forEach((ids, i) => ids.forEach((id) => loadedAt.set(id, i)))
  const unhonored = Object.entries(state.boxPins).filter(([id, pin]) => {
    const i = loadedAt.get(id)
    if (i === undefined || pin.boxId !== id || dropping.has(id)) return false
    const step = planned[i + 1]!
    if (step.offGrid.some((q) => q.boxId === id)) return false
    const p = step.placements.find((q) => q.boxId === id)
    return !(p !== undefined && p.bayId === pin.bayId && p.x === pin.x && p.y === pin.y && p.z === pin.z)
  }).length
  // pins dropped for good (droppedPins, the reducer's lostPins) are reported once by the store, in parseWarnings
  const invalid = stale + unhonored
  if (invalid > 0) warnings.push(plural(invalid, 'PLACEMENT NO LONGER VALID', 'PLACEMENTS NO LONGER VALID'))

  const byExit = (i: number): UnloadItem[] => {
    const before = new Map(planned[i]!.placements.map((p) => [p.boxId, p]))
    const offGrid = new Set(planned[i]!.offGrid.map((p) => p.boxId))
    return pullOrder(drops[i]!, before, hold.bays, (id) => sizeOf.get(id)!, offGrid).map((boxId, k) => ({ boxId, order: k + 1 }))
  }

  // each box without a spot is reported once, at the stop that loads it (aboard ones at the first stop);
  // at 90% of the ship or more it is the layout's packing limit, not an error (MP-R9)
  const aboardScu = [...active].reduce((n, id) => n + (state.aboard[id] ?? 0), 0)
  const reported = new Set<string>()
  plan.stops.forEach((stop, i) => {
    const fresh = [...(i === 0 ? planned[0]!.unplaced : []), ...planned[i + 1]!.unplaced].filter((id) => !reported.has(id))
    const n = new Set(fresh).size
    fresh.forEach((id) => reported.add(id))
    if (n === 0) return
    const name = (ref.locationById.get(stop.locationId)?.name ?? stop.locationId).toUpperCase()
    const arrival = i === 0 ? aboardScu : plan.stops[i - 1]!.loadAfter
    const nearFull = Math.max(arrival, stop.loadAfter) >= NEAR_FULL * ship!.scu
    warnings.push(
      nearFull
        ? `${plural(n, 'BOX HAS', 'BOXES HAVE')} NO PLANNED SPOT — PLACE WHERE ${n === 1 ? 'IT FITS' : 'THEY FIT'} AT ${name}`
        : `${plural(n, "BOX DOESN'T", "BOXES DON'T")} FIT THE DELIVERY-ORDER LAYOUT AT ${name}`
    )
  })

  warnings.push(...separateLines(plan, planned, boxes, ref))

  return {
    hold,
    boxes,
    boxSizes,
    current: fixedAt,
    initial: planned[0]!,
    steps: steps(planned, byExit),
    warnings,
    ...(droppedPins.length > 0 && { droppedPins })
  }
}

/**
 * HC-R5: boxes the planner had to set apart from the rest of their destination's cargo (PlannerStep.separate), one line
 * per destination at the first stop where they are aboard (boxes aboard now: the first stop), at most three lines and a
 * fourth `+N MORE …` (HC-R15). Boxes without a known destination are one destination here, as in the planner (whose
 * group key for them is their drop stop, the same for all of them: they stay aboard to the route's end).
 */
export function separateLines(plan: Pick<PlanView, 'stops'>, planned: readonly PlannerStep[], boxes: readonly HoldBox[], ref: ReferenceData): string[] {
  const byId = new Map(boxes.map((b) => [b.id, b]))
  const said = new Set<string>()
  const lines: string[] = []
  plan.stops.forEach((stop, i) => {
    const ids = new Set([...(i === 0 ? (planned[0]?.separate ?? []) : []), ...(planned[i + 1]?.separate ?? [])])
    const count = new Map<string, number>()
    for (const id of ids) {
      const dest = byId.get(id)?.destId ?? null
      const key = dest ?? ''
      if (said.has(key)) continue
      count.set(key, (count.get(key) ?? 0) + 1)
    }
    const at = (ref.locationById.get(stop.locationId)?.name ?? stop.locationId).toUpperCase()
    for (const [key, n] of count) {
      said.add(key)
      const name = key ? (ref.locationById.get(key)?.name ?? key).toUpperCase() : 'AN UNKNOWN DESTINATION'
      lines.push(`${plural(n, 'BOX', 'BOXES')} FOR ${name} SEPARATE FROM THEIR GROUP AT ${at} — NO ROOM BESIDE IT`)
    }
  })
  // at most the first MAX_SEPARATE_LINES destinations, the rest as one line (as the blocked lines, HWC-R10)
  if (lines.length <= MAX_SEPARATE_LINES) return lines
  const more = lines.length - MAX_SEPARATE_LINES
  return [...lines.slice(0, MAX_SEPARATE_LINES), `+${more} MORE ${more === 1 ? 'DESTINATION' : 'DESTINATIONS'} WITH BOXES SEPARATE FROM THEIR GROUP`]
}

/** separate-group lines shown before the rest are folded into one (HC-R15) */
export const MAX_SEPARATE_LINES = 3
