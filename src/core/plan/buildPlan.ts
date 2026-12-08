import type { Location, ReferenceData } from '../data/reference'
import { buildHoldView } from '../hold/routeHold'
import type { HoldView } from '../hold/types'
import type { AppState, Contract, Objective } from '../model/types'
import { legsToCollect } from '../model/legs'
import { objectiveBoxes } from './boxes'
import { solveRoute } from './route'
import type { RouteJob, RouteResult } from './route'
import { stopCost, travelMatrix } from './travel'
import type { CostSettings } from './travel'

export interface CargoLine {
  contractId: string
  objectiveId: string
  /** the pickup leg a pick line loads from; null on drop lines (delivery is per objective) */
  legId: string | null
  commodity: string
  scu: number
  boxes: number[]
  /**
   * the SCU is uncertain. A pick line: its leg's amount is an estimate (legAmounts), not known — an unknown
   * leg's share, or cut down to what the objective has left. A drop line: what is delivered here depends on
   * those estimates, because some of the objective's estimated cargo is delivered elsewhere or not planned;
   * a drop that delivers all of it is fixed by the objective's known total (see dropEstimated)
   */
  estimated: boolean
}

export interface PlanStop {
  locationId: string
  picks: CargoLine[]
  drops: CargoLine[]
  loadAfter: number
  /**
   * the load leaving here: `min` as planned, `max` the worst case when an unknown leg turns out to
   * hold its objective's whole unknown remainder (same stop order, not re-solved)
   */
  loadRange: { min: number; max: number }
  /** loadRange.max is above the hold's capacity */
  mayNotFit: boolean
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
  /** SCU aboard now above the hold's capacity (off the grid); 0 without a ship */
  offGridScu: number
  /** no route avoids loading while over the grid (or the manual order loads over it) */
  overflowForced: boolean
  unfittable: CargoLine[]
  unmatched: { contractId: string; objectiveId: string; field: 'pickup' | 'destination'; raw: string | null }[]
  method: RouteResult['method'] | 'empty'
  /** the selected ship's hold along the stops (same indices) */
  hold: HoldView
}

/**
 * The next stop's index in `plan.stops` (and `plan.hold.steps`); -1 without one. By identity on the plan built here,
 * else by place: a client's plan comes from the snapshot's JSON, where `nextStop` is a copy of `stops[0]`, not the
 * same object (owner bug: an identity lookup found no hold step there and STOP DONE sent nothing).
 */
export function nextStopIndex(plan: Pick<PlanView, 'stops' | 'nextStop'>): number {
  const next = plan.nextStop
  if (!next) return -1
  const same = plan.stops.indexOf(next)
  return same >= 0 ? same : plan.stops.findIndex((s) => s.locationId === next.locationId)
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

function lineOf(contract: Contract, obj: Objective, legId: string | null, boxes: number[], estimated: boolean): CargoLine {
  return { contractId: contract.id, objectiveId: obj.id, legId, commodity: obj.commodity, scu: sum(boxes), boxes, estimated }
}

/**
 * merges lines of the same objective, keeping first-seen order: per leg (`byLeg`, pick lines), or
 * per objective with no leg (drop lines: delivery is per objective)
 */
function mergeLines(lines: CargoLine[], byLeg: boolean): CargoLine[] {
  const merged = new Map<string, CargoLine>()
  for (const l of lines) {
    const key = byLeg ? `${l.objectiveId}|${l.legId ?? ''}` : l.objectiveId
    const prev = merged.get(key)
    if (!prev) merged.set(key, { ...l, legId: byLeg ? l.legId : null, boxes: [...l.boxes] })
    else {
      prev.scu += l.scu
      prev.boxes = [...prev.boxes, ...l.boxes].sort((a, b) => b - a)
      prev.estimated ||= l.estimated
    }
  }
  return [...merged.values()]
}

/** an objective with two or more unknown legs still to collect: the jobs of those legs and their unknown total */
interface UnknownLegs {
  /** job ids per unknown leg */
  legs: string[][]
  /** SCU the unknown legs hold between them */
  remainder: number
}

/**
 * The worst-case load leaving each stop (PlanStop.loadRange.max). For each objective with two or more
 * unknown legs, each unknown leg in turn takes the whole remainder and the others none, on the same
 * stop order: that leg's cargo is aboard from its first pick to its last drop. Objectives vary
 * independently, so their worst cases add up; never below the planned load.
 */
function worstLoads(stops: RouteResult['stops'], jobScu: Map<string, number>, unknown: UnknownLegs[]): number[] {
  const pickAt = new Map<string, number>()
  const dropAt = new Map<string, number>()
  stops.forEach((s, i) => {
    s.pick.forEach((id) => pickAt.set(id, i))
    s.drop.forEach((id) => dropAt.set(id, i))
  })
  const aboardAt = (id: string, i: number): boolean => pickAt.has(id) && pickAt.get(id)! <= i && i < (dropAt.get(id) ?? Infinity)
  return stops.map((s, i) => {
    let extra = 0
    for (const o of unknown) {
      const routed = o.legs.map((ids) => ids.filter((id) => pickAt.has(id))).filter((ids) => ids.length > 0)
      const planned = sum(routed.flat().filter((id) => aboardAt(id, i)).map((id) => jobScu.get(id)!))
      // some leg can hold the whole remainder here when it is between its first pick and last drop
      const holds = routed.some((ids) => Math.min(...ids.map((id) => pickAt.get(id)!)) <= i && i < Math.max(...ids.map((id) => dropAt.get(id) ?? Infinity)))
      if (holds) extra += Math.max(0, o.remainder - planned)
    }
    return s.loadAfter + extra
  })
}

/**
 * Manual order made complete: entries with no pending event are dropped (none left: empty, no manual order), then each needed location
 * missing from the order is inserted where it adds the least travel plus stop cost (a job's
 * pickup before its destination). Existing entries keep their relative order. Every job's pickup then
 * comes before some visit of its destination: a pickup already in the order (the owner's, or placed for
 * another job) after its destination's last visit gets a later visit of the destination, or an earlier
 * visit of the pickup, whichever adds less (RRF-R5) — a walk of the order never strands a pickup.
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
  // an order none of whose places this route still needs is stale (an earlier run's): no order, it plans
  // automatically (RRF-R5)
  if (result.length === 0) return []
  const present = new Set(result)
  /** the cheapest position in [lo, hi] (indices into the current order) for one more visit of `node`, and its cost */
  const cheapest = (node: number, lo: number, hi: number): { at: number; cost: number } => {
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
    return { at: bestPos, cost: bestCost }
  }
  /** insert at the cheapest position in [lo, hi] (indices into the current order) */
  const insert = (node: number, lo: number, hi: number): void => {
    if (present.has(node)) return
    result.splice(cheapest(node, lo, hi).at, 0, node)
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
  // precedence: both nodes were already there (the owner's order, or placed for another job) in the wrong order
  for (const p of jobs) {
    if (!p.pickupId) continue
    const pickup = nodeIndex.get(p.pickupId)!
    const dest = nodeIndex.get(p.destId)!
    const firstPickup = result.indexOf(pickup)
    const lastDest = result.lastIndexOf(dest)
    // picked up and delivered at one place: the same visit does both
    if (pickup === dest || firstPickup < 0 || lastDest > firstPickup) continue
    // one more visit: of the destination after the first pickup visit, or of the pickup before the last destination visit
    const later = cheapest(dest, firstPickup + 1, result.length)
    const earlier = cheapest(pickup, 0, lastDest)
    if (later.cost <= earlier.cost) result.splice(later.at, 0, dest)
    else result.splice(earlier.at, 0, pickup)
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

  const unknownLegs: UnknownLegs[] = []
  /**
   * per objective: the jobs that carry an estimated amount, and `open` when their total is not fixed —
   * estimated cargo is left unplanned, or the objective's parts no longer add up to its known total
   */
  const estimates = new Map<string, { jobs: string[]; open: boolean }>()
  /** SCU aboard now, routable or not */
  let aboardNow = 0
  /** SCU aboard that no job can deliver (unknown destination): the solver's never-dropped base load */
  let baseLoad = 0
  for (const contract of contracts) {
    for (const obj of contract.objectives) {
      const aboard = state.aboard[obj.id] ?? 0
      aboardNow += aboard
      const delivered = state.delivered[obj.id] ?? 0
      const legs = legsToCollect(obj, state.collected, aboard + delivered)
      if (legs.length === 0 && aboard <= 0) continue
      const unmatchedPickups = (): void => {
        for (const l of legs) {
          if (!known(l.leg.location)) unmatched.push({ contractId: contract.id, objectiveId: obj.id, field: 'pickup', raw: l.leg.rawLocation })
        }
      }
      if (!known(obj.destination)) {
        unmatched.push({ contractId: contract.id, objectiveId: obj.id, field: 'destination', raw: obj.rawDestination })
        unmatchedPickups()
        baseLoad += aboard
        continue
      }
      const destId = obj.destination
      // the estimates share a known remainder only while aboard + delivered + waiting is the objective's total
      // (ADJUST ABOARD / DELIVERED on several legs leave `collected` alone, so they can stop adding up)
      const est = { jobs: [] as string[], open: aboard + delivered + sum(legs.map((l) => l.scu)) !== obj.scuTotal }
      estimates.set(obj.id, est)
      const add = (id: string, legId: string | null, pickupId: string | null, boxes: number[], estimated: boolean): void => {
        const line = lineOf(contract, obj, legId, boxes, estimated)
        planned.push({ job: { id, pickup: null, dest: -1, scu: line.scu }, line, pickupId, destId })
        if (estimated) est.jobs.push(id)
      }
      // the same boxes the hold view and the reducer use: aboard SCU and each leg's waiting SCU split on their own
      const boxes = objectiveBoxes(obj, contract, ship, delivered, aboard, state.collected, state.aboardBoxes?.[obj.id])
      // one drop-only job for the cargo aboard, one pickup job per leg (a leg larger than the hold: per hold-sized chunk)
      if (aboard > 0) add(obj.id, null, null, boxes.sizes.slice(...boxes.aboard), false)
      unmatchedPickups()
      const unknownJobs: string[][] = []
      legs.forEach((l, i) => {
        const estimated = l.kind === 'estimated' || l.trimmed
        if (!known(l.leg.location)) {
          est.open ||= estimated
          return
        }
        const { chunks, oversized } = chunkBoxes(boxes.waitingByLeg[i]!.sizes, capacity)
        const ids = chunks.map((chunk, k) => {
          const id = k === 0 ? l.leg.id : `${l.leg.id}/${k}`
          add(id, l.leg.id, l.leg.location, chunk, estimated)
          return id
        })
        if (oversized.length > 0) {
          oversize.push(lineOf(contract, obj, l.leg.id, oversized, estimated))
          est.open ||= estimated
        }
        if (l.leg.scu === null) unknownJobs.push(ids)
      })
      const unknown = legs.filter((l) => l.leg.scu === null)
      if (unknown.length >= 2) unknownLegs.push({ legs: unknownJobs, remainder: sum(unknown.map((l) => l.scu)) })
    }
  }

  const capacityOut = ship ? ship.scu : null
  const offGridScu = ship ? Math.max(0, aboardNow - ship.scu) : 0
  if (planned.length === 0) {
    return {
      stops: [],
      nextStop: null,
      stopCount: 0,
      travelGm: 0,
      capacity: capacityOut,
      offGridScu,
      overflowForced: false,
      unfittable: mergeLines(oversize, true),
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
    fixedOrder,
    baseLoad
  })

  const byJob = new Map(planned.map((p) => [p.job.id, p.line]))
  const linesOf = (jobIds: string[], byLeg: boolean): CargoLine[] => mergeLines(jobIds.map((id) => byJob.get(id)!), byLeg)
  /**
   * A drop is uncertain only when the estimates decide its amount: it delivers some of the objective's
   * estimated cargo but not all of it (the rest drops at another stop, is unfittable or not planned), or
   * the objective's parts do not add up to its total. Otherwise the drop is the objective's known total
   * less what is delivered elsewhere or known: the estimated legs share a known remainder, so their split
   * does not change it.
   */
  const dropEstimated = (objectiveId: string, dropJobs: Set<string>): boolean => {
    const est = estimates.get(objectiveId)
    if (!est || !est.jobs.some((id) => dropJobs.has(id))) return false
    return est.open || !est.jobs.every((id) => dropJobs.has(id))
  }
  const dropsOf = (jobIds: string[]): CargoLine[] => {
    const here = new Set(jobIds)
    return linesOf(jobIds, false).map((l) => ({ ...l, estimated: dropEstimated(l.objectiveId, here) }))
  }
  // a visit of the manual order with nothing to load or drop is no stop (a place passed again once its work is done)
  const routeStops = result.method === 'manual' ? result.stops.filter((s) => s.pick.length > 0 || s.drop.length > 0) : result.stops
  const worst = worstLoads(routeStops, new Map(planned.map((p) => [p.job.id, p.job.scu])), unknownLegs)

  let at = start
  let travelGm = 0
  const stops: PlanStop[] = routeStops.map((s, i) => {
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
      const last = i === routeStops.length - 1
      if ((loadPct > 0 && loadPct <= costs.nearEmptyPct) || (loadPct === 0 && !last)) flags.push('near-empty')
    }
    return {
      locationId: locs[s.node].id,
      picks: linesOf(s.pick, true),
      drops: dropsOf(s.drop),
      loadAfter: s.loadAfter,
      loadRange: { min: s.loadAfter, max: worst[i]! },
      mayNotFit: worst[i]! > capacity,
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
    offGridScu,
    overflowForced: result.overflowForced,
    unfittable: mergeLines([...oversize, ...result.unfittable.map((id) => byJob.get(id)!)], true),
    unmatched,
    method: result.method
  }
}

export function buildPlan(state: AppState, ref: ReferenceData, costs: CostSettings): PlanView {
  const route = planRoute(state, ref, costs)
  return { ...route, hold: buildHoldView(route, state, ref) }
}
