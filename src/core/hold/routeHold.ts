import type { ReferenceData } from '../data/reference'
import { placementProblem } from '../model/commands'
import type { AppState } from '../model/types'
import type { PlanView } from '../plan/buildPlan'
import { boxSegments, boxesOf } from '../plan/boxes'
import { bayCtx, fromPlacement, type BayCtx } from './frame'
import { holdFor } from './grids'
import { planHold } from './planner'
import type { BoxPlacement, FixedBox, HoldBox, HoldEvent, HoldStep, HoldView, PlanBox, PlannerStep, UnloadItem } from './types'

const plural = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`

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

/** `ids` sorted for pulling: placed boxes nearest their bay's exit first, then top-down; boxes without a spot last */
function unloadOrder(ids: string[], at: Map<string, BoxPlacement>, ctxOf: Map<string, BayCtx>, boxOf: Map<string, PlanBox>): UnloadItem[] {
  const key = (id: string): [number, number] => {
    const p = at.get(id)
    const ctx = p && ctxOf.get(p.bayId)
    if (!p || !ctx) return [Infinity, 0]
    const s = fromPlacement(ctx, p, boxOf.get(id)!, 0, 0)
    return [s.d, -(s.y + s.h)]
  }
  const keyed = ids.map((id) => ({ id, k: key(id) }))
  // stable: equal keys keep the drop list order
  keyed.sort((a, b) => a.k[0] - b.k[0] || a.k[1] - b.k[1])
  return keyed.map(({ id }, i) => ({ boxId: id, order: i + 1 }))
}

/**
 * The selected ship's hold along the plan: which boxes load and unload at every stop, where each
 * box sits after it, and the order to pull this stop's boxes.
 *
 * Box identity: an objective's boxes are `${objectiveId}#${k}` over boxesOf (its whole total), and
 * boxSegments (the rule the reducer uses) says which are delivered, aboard and waiting; SCU off a box
 * boundary rounds up to aboard with a warning. Plan cargo lines map onto these ids by size, in route
 * order; an objective's last pick line loads all of its boxes still waiting (unless part of it is
 * unfittable) and its last drop line delivers all of its boxes still aboard.
 *
 * Aboard boxes with a confirmed placement that is still legal stay fixed; the other aboard boxes
 * (no or stale placement) are planned as loaded in a planner event before the first stop, so the
 * hold before every stop is known and stop i is planner event i + 1.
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
  let offBoundary = false
  const contracts = Object.values(state.contracts)
    .filter((c) => c.status === 'active')
    .sort((a, b) => a.acceptedAt.localeCompare(b.acceptedAt))
  for (const contract of contracts) {
    for (const obj of contract.objectives) {
      active.add(obj.id)
      const sizes = boxesOf(obj, contract, ship)
      boxSizes[obj.id] = sizes
      const seg = boxSegments(sizes, state.delivered[obj.id] ?? 0, state.aboard[obj.id] ?? 0)
      if (seg.offBoundary) offBoundary = true
      const destId = obj.destination !== null && ref.locationById.has(obj.destination) ? obj.destination : null
      const ids: string[] = []
      for (let k = seg.aboard[0]; k < sizes.length; k++) {
        const id = `${obj.id}#${k}`
        boxes.push({ id, size: sizes[k]!, objectiveId: obj.id, contractId: contract.id, destId, commodity: obj.commodity })
        sizeOf.set(id, sizes[k]!)
        ids.push(id)
      }
      const aboardCount = seg.aboard[1] - seg.aboard[0]
      onboard.set(obj.id, ids.slice(0, aboardCount))
      waiting.set(obj.id, ids.slice(aboardCount))
      aboardNow.push(...ids.slice(0, aboardCount))
    }
  }
  if (offBoundary) warnings.push('ABOARD SCU NOT ON A BOX BOUNDARY')

  // map plan lines onto box ids, stop by stop (drops before picks, as at the terminal)
  const lastDrop = new Map<string, number>()
  const lastPick = new Map<string, number>()
  plan.stops.forEach((s, i) => {
    s.drops.forEach((l) => lastDrop.set(l.objectiveId, i))
    s.picks.forEach((l) => lastPick.set(l.objectiveId, i))
  })
  // an objective with unfittable cargo keeps its boxes beyond the plan's lines waiting
  const partial = new Set(plan.unfittable.map((l) => l.objectiveId))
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
      const queue = waiting.get(line.objectiveId)
      if (!queue) continue
      const sweep = lastPick.get(line.objectiveId) === i && !partial.has(line.objectiveId)
      const got = sweep ? queue.splice(0) : take(queue, line.boxes, sizeOf)
      onboard.get(line.objectiveId)!.push(...got)
      loaded.push(...got)
    }
    drops.push(dropped)
    loads.push(loaded)
  })

  const steps = (planned: PlannerStep[] | null, order: (i: number) => UnloadItem[]): HoldStep[] =>
    plan.stops.map((_, i) => ({
      stopIndex: i,
      arrival: planned ? planned[i]! : { placements: [], unplaced: [], concessions: [] },
      placements: planned?.[i + 1]!.placements ?? [],
      load: loads[i]!,
      unload: order(i),
      unplaced: planned?.[i + 1]!.unplaced ?? [],
      concessions: planned?.[i + 1]!.concessions ?? []
    }))

  if (!hold) {
    const inDropOrder = (i: number): UnloadItem[] => drops[i]!.map((boxId, k) => ({ boxId, order: k + 1 }))
    return { hold: null, boxes, boxSizes, current: [], steps: steps(null, inDropOrder), warnings }
  }

  // confirmed placements of aboard boxes that are still legal stay where they are
  const fixedAt: BoxPlacement[] = []
  for (const id of aboardNow) {
    const p = state.boxPlacements[id]
    if (p && p.boxId === id && placementProblem(state, p, ref, fixedAt, { aboard: true }) === null) fixedAt.push(p)
  }
  const fixedIds = new Set(fixedAt.map((p) => p.boxId))
  // only active objectives count: an ended contract's leftovers are not part of the run
  const stale = Object.keys(state.boxPlacements).filter((id) => {
    const at = id.lastIndexOf('#')
    return at > 0 && active.has(id.slice(0, at)) && !fixedIds.has(id)
  }).length
  if (stale > 0) warnings.push(plural(stale, 'PLACEMENT NO LONGER VALID', 'PLACEMENTS NO LONGER VALID'))
  if (plan.stops.length === 0) return { hold, boxes, boxSizes, current: fixedAt, steps: [], warnings }

  // planner events: 0 = aboard before the route, i + 1 = stop i
  const dropEvent = new Map<string, number>()
  drops.forEach((ids, i) => ids.forEach((id) => dropEvent.set(id, i + 1)))
  const eventCount = plan.stops.length + 1
  const objectiveOf = new Map(boxes.map((b) => [b.id, b.objectiveId]))
  const boxOf = new Map<string, PlanBox>()
  const planBox = (id: string): PlanBox => {
    const box = { id, size: sizeOf.get(id)!, dropIndex: dropEvent.get(id) ?? eventCount, group: objectiveOf.get(id)! }
    boxOf.set(id, box)
    return box
  }
  const fixed: FixedBox[] = fixedAt.map((placement) => ({ box: planBox(placement.boxId), placement }))
  const events: HoldEvent[] = [
    { load: aboardNow.filter((id) => !fixedIds.has(id)).map(planBox), drop: [] },
    ...plan.stops.map((_, i) => ({ load: loads[i]!.map(planBox), drop: drops[i]! }))
  ]
  const planned = planHold(hold.bays, events, { fixed, pins: Object.values(state.boxPins) }).steps

  const ctxOf = new Map(hold.bays.map((b, i) => [b.id, bayCtx(b, i)]))
  const byExit = (i: number): UnloadItem[] => {
    const before = new Map(planned[i]!.placements.map((p) => [p.boxId, p]))
    return unloadOrder(drops[i]!, before, ctxOf, boxOf)
  }

  // each box without a spot is reported once, at the stop that loads it (aboard ones at the first stop)
  const reported = new Set<string>()
  plan.stops.forEach((stop, i) => {
    const fresh = [...(i === 0 ? planned[0]!.unplaced : []), ...planned[i + 1]!.unplaced].filter((id) => !reported.has(id))
    const n = new Set(fresh).size
    fresh.forEach((id) => reported.add(id))
    if (n === 0) return
    const name = (ref.locationById.get(stop.locationId)?.name ?? stop.locationId).toUpperCase()
    warnings.push(`${plural(n, "BOX DOESN'T", "BOXES DON'T")} FIT THE DELIVERY-ORDER LAYOUT AT ${name}`)
  })

  return { hold, boxes, boxSizes, current: fixedAt, steps: steps(planned, byExit), warnings }
}
