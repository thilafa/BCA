import type { Location, ReferenceData } from '../data/reference'
import { buildHoldView } from '../hold/routeHold'
import type { HoldView } from '../hold/types'
import type { AppState, Contract, Objective } from '../model/types'
import { objectivePickup, soleLeg } from '../model/legs'
import { objectiveBoxes } from './boxes'
import { solveRoute } from './route'
import type { RouteJob, RouteResult } from './route'
import { stopCost, travelMatrix } from './travel'
import type { CostSettings } from './travel'

export interface CargoLine {
  contractId: string
  objectiveId: string
  commodity: string
  scu: number
  boxes: number[]
}

export interface PlanStop {
  locationId: string
  picks: CargoLine[]
  drops: CargoLine[]
  loadAfter: number
  loadPct: number
  hasElevator: boolean
  /** travel from the previous stop (the start for the first stop), Gm */
  legGm: number
  flags: ('near-full' | 'near-empty')[]
}

export interface PlanView {
  stops: PlanStop[]
  nextStop: PlanStop | null
  stopCount: number
  travelGm: number
  /** null when no ship is selected (the solver then plans without a limit) */
  capacity: number | null
  unfittable: CargoLine[]
  unmatched: { contractId: string; objectiveId: string; field: 'pickup' | 'destination'; raw: string | null }[]
  method: RouteResult['method'] | 'empty'
  /** the selected ship's hold along the stops (same indices) */
  hold: HoldView
}

/** a solver job plus the cargo it stands for and the locations it moves between */
interface PlannedJob {
  job: RouteJob
  line: CargoLine
  pickupId: string | null
  destId: string
}

const sum = (xs: number[]): number => xs.reduce((a, b) => a + b, 0)

/** whole-box chunks of `boxes` (largest first), each no larger than `capacity`; oversized boxes are returned apart */
function chunkBoxes(boxes: number[], capacity: number): { chunks: number[][]; oversized: number[] } {
  const chunks: number[][] = []
  const oversized: number[] = []
  let current: number[] = []
  for (const box of boxes) {
    if (box > capacity) {
      oversized.push(box)
      continue
    }
    if (sum(current) + box > capacity) {
      chunks.push(current)
      current = []
    }
    current.push(box)
  }
  if (current.length > 0) chunks.push(current)
  return { chunks, oversized }
}

function lineOf(contract: Contract, obj: Objective, boxes: number[]): CargoLine {
  return { contractId: contract.id, objectiveId: obj.id, commodity: obj.commodity, scu: sum(boxes), boxes }
}

/** merges lines of the same objective, keeping first-seen order */
function mergeLines(lines: CargoLine[]): CargoLine[] {
  const byObjective = new Map<string, CargoLine>()
  for (const l of lines) {
    const prev = byObjective.get(l.objectiveId)
    if (!prev) byObjective.set(l.objectiveId, { ...l, boxes: [...l.boxes] })
    else {
      prev.scu += l.scu
      prev.boxes = [...prev.boxes, ...l.boxes].sort((a, b) => b - a)
    }
  }
  return [...byObjective.values()]
}

/**
 * Manual order made complete: entries with no pending event are dropped, then each needed location
 * missing from the order is inserted where it adds the least travel plus stop cost (a job's
 * pickup before its destination). Existing entries keep their relative order.
 */
function completeManualOrder(
  order: number[],
  jobs: PlannedJob[],
  nodeIndex: Map<string, number>,
  start: number,
  travel: number[][],
  stopCosts: number[]
): number[] {
  const wanted = new Set(
    jobs.flatMap((p) => [nodeIndex.get(p.destId)!, ...(p.pickupId ? [nodeIndex.get(p.pickupId)!] : [])])
  )
  const result = order.filter((n) => wanted.has(n))
  const present = new Set(result)
  /** insert at the cheapest position in [lo, hi] (indices into the current order) */
  const insert = (node: number, lo: number, hi: number): void => {
    if (present.has(node)) return
    let bestPos = hi
    let bestCost = Infinity
    for (let p = lo; p <= hi; p++) {
      const prev = p === 0 ? start : result[p - 1]
      const added =
        p === result.length ? travel[prev][node] : travel[prev][node] + travel[node][result[p]] - travel[prev][result[p]]
      // the stop cost is the same wherever the node goes, so it does not change the ranking
      if (added + stopCosts[node] < bestCost) {
        bestCost = added + stopCosts[node]
        bestPos = p
      }
    }
    result.splice(bestPos, 0, node)
    present.add(node)
  }
  for (const p of jobs) {
    const dest = nodeIndex.get(p.destId)!
    if (p.pickupId) {
      // a new pickup goes before the first stop that already delivers it
      const pickup = nodeIndex.get(p.pickupId)!
      const firstDest = result.indexOf(dest)
      insert(pickup, 0, firstDest < 0 ? result.length : firstDest)
    }
    // a new destination goes after the last stop that already loads it
    const lastPickup = p.pickupId ? result.lastIndexOf(nodeIndex.get(p.pickupId)!) : -1
    insert(dest, lastPickup + 1, result.length)
  }
  return result
}

/** the route part of the plan: stops, travel and what could not be routed */
function planRoute(state: AppState, ref: ReferenceData, costs: CostSettings): Omit<PlanView, 'hold'> {
  const ship = ref.ships.find((s) => s.name === state.shipName) ?? null
  const capacity = ship ? ship.scu : Infinity

  const unmatched: PlanView['unmatched'] = []
  const oversize: CargoLine[] = []
  const planned: PlannedJob[] = []
  const known = (id: string | null): id is string => id !== null && ref.locationById.has(id)

  const contracts = Object.values(state.contracts)
    .filter((c) => c.status === 'active')
    .sort((a, b) => a.acceptedAt.localeCompare(b.acceptedAt))

  for (const contract of contracts) {
    for (const obj of contract.objectives) {
      const aboard = state.aboard[obj.id] ?? 0
      // until the route plans legs, an objective is picked up at its single pickup (several: unmatched)
      const pickup = objectivePickup(obj)
      const rawPickup = soleLeg(obj)?.rawLocation ?? null
      const waiting = Math.max(0, obj.scuTotal - (state.delivered[obj.id] ?? 0) - aboard)
      if (waiting <= 0 && aboard <= 0) continue
      if (!known(obj.destination)) {
        unmatched.push({ contractId: contract.id, objectiveId: obj.id, field: 'destination', raw: obj.rawDestination })
        if (waiting > 0 && !known(pickup)) {
          unmatched.push({ contractId: contract.id, objectiveId: obj.id, field: 'pickup', raw: rawPickup })
        }
        continue
      }
      const destId = obj.destination
      let k = 0
      const add = (pickupId: string | null, boxes: number[]): void => {
        const line = lineOf(contract, obj, boxes)
        planned.push({ job: { id: `${obj.id}#${k++}`, pickup: null, dest: -1, scu: line.scu }, line, pickupId, destId })
      }
      // the same boxes the hold view and the reducer use: aboard and waiting SCU split on their own
      const boxes = objectiveBoxes(obj, contract, ship, state.delivered[obj.id] ?? 0, aboard)
      if (aboard > 0) add(null, boxes.sizes.slice(...boxes.aboard))
      if (waiting > 0) {
        if (!known(pickup)) {
          unmatched.push({ contractId: contract.id, objectiveId: obj.id, field: 'pickup', raw: rawPickup })
        } else {
          const { chunks, oversized } = chunkBoxes(boxes.sizes.slice(...boxes.waiting), capacity)
          for (const chunk of chunks) add(pickup, chunk)
          if (oversized.length > 0) oversize.push(lineOf(contract, obj, oversized))
        }
      }
    }
  }

  const capacityOut = ship ? ship.scu : null
  if (planned.length === 0) {
    return {
      stops: [],
      nextStop: null,
      stopCount: 0,
      travelGm: 0,
      capacity: capacityOut,
      unfittable: mergeLines(oversize),
      unmatched,
      method: 'empty'
    }
  }

  // start: where the ship is, else the pickup of the earliest-accepted contract that loads, else the first drop
  const firstPickup = planned.find((p) => p.pickupId !== null)?.pickupId ?? null
  const startId = known(state.currentLocation) ? state.currentLocation : (firstPickup ?? planned[0].destId)

  const ids = [...new Set([startId, ...planned.flatMap((p) => (p.pickupId ? [p.pickupId, p.destId] : [p.destId]))])]
  const nodeIndex = new Map(ids.map((id, i) => [id, i]))
  const locs: Location[] = ids.map((id) => ref.locationById.get(id)!)
  const elevator = locs.map((l) => state.elevatorOverrides[l.id] ?? l.hasElevator)
  const travel = travelMatrix(locs, ref.locations, costs)
  const stopCosts = locs.map((l, i) => stopCost(l, costs, elevator[i]))
  const start = nodeIndex.get(startId)!

  for (const p of planned) {
    p.job.pickup = p.pickupId === null ? null : nodeIndex.get(p.pickupId)!
    p.job.dest = nodeIndex.get(p.destId)!
  }

  let fixedOrder: number[] | null = null
  if (state.manualOrder && state.manualOrder.length > 0) {
    const given = state.manualOrder.flatMap((id) => (nodeIndex.has(id) ? [nodeIndex.get(id)!] : []))
    const order = completeManualOrder(given, planned, nodeIndex, start, travel, stopCosts)
    fixedOrder = order.length > 0 ? order : null
  }

  const result = solveRoute({
    n: ids.length,
    start,
    jobs: planned.map((p) => p.job),
    travel,
    stopCost: stopCosts,
    capacity,
    fixedOrder
  })

  const byJob = new Map(planned.map((p) => [p.job.id, p.line]))
  const linesOf = (jobIds: string[]): CargoLine[] => mergeLines(jobIds.map((id) => byJob.get(id)!))

  let at = start
  let travelGm = 0
  const stops: PlanStop[] = result.stops.map((s, i) => {
    const legGm = travel[at][s.node]
    at = s.node
    travelGm += legGm
    const loadPct = ship ? s.loadAfter / capacity : 0
    // Hold flags (only with a ship): 'near-full' at loadPct >= nearFullPct. 'near-empty' when
    // 0 < loadPct <= nearEmptyPct, and also for a completely empty hold unless this is the last
    // stop, because an empty hold at the end of a run is normal.
    const flags: PlanStop['flags'] = []
    if (ship) {
      if (loadPct >= costs.nearFullPct) flags.push('near-full')
      const last = i === result.stops.length - 1
      if ((loadPct > 0 && loadPct <= costs.nearEmptyPct) || (loadPct === 0 && !last)) flags.push('near-empty')
    }
    return {
      locationId: locs[s.node].id,
      picks: linesOf(s.pick),
      drops: linesOf(s.drop),
      loadAfter: s.loadAfter,
      loadPct,
      hasElevator: elevator[s.node],
      legGm,
      flags
    }
  })

  return {
    stops,
    nextStop: stops[0] ?? null,
    stopCount: stops.length,
    travelGm,
    capacity: capacityOut,
    unfittable: mergeLines([...oversize, ...result.unfittable.map((id) => byJob.get(id)!)]),
    unmatched,
    method: result.method
  }
}

export function buildPlan(state: AppState, ref: ReferenceData, costs: CostSettings): PlanView {
  const route = planRoute(state, ref, costs)
  return { ...route, hold: buildHoldView(route, state, ref) }
}
