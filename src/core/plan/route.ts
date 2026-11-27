// Adapted from SuperCargo (MIT) — src/shared/route.ts (solveExact, greedyFrom, localSearch, planManual)
// Capacitated pickup-and-delivery route solver. Self-contained: node indices and matrices only.

export interface RouteJob {
  id: string
  /** null = already aboard; only the drop remains */
  pickup: number | null
  dest: number
  scu: number
}

export interface RouteInput {
  /** node ids 0..n-1 */
  n: number
  /** node the ship is at now */
  start: number
  jobs: RouteJob[]
  /** n x n travel cost */
  travel: number[][]
  /** fixed cost of stopping at each node */
  stopCost: number[]
  /** hold (grid) size in SCU; Infinity when unknown. The start load may exceed it (off-grid cargo). */
  capacity: number
  /** user-chosen node visit order (may repeat nodes) */
  fixedOrder: number[] | null
  /**
   * SCU aboard that no job delivers (cargo with no routable destination; default 0). It counts
   * toward every stop's load and is never dropped.
   */
  baseLoad?: number
}

export interface RouteStop {
  node: number
  /** job ids loaded here (after the drops) */
  pick: string[]
  /** job ids delivered here */
  drop: string[]
  /** SCU aboard leaving here (grid + off-grid) */
  loadAfter: number
}

export interface RouteResult {
  stops: RouteStop[]
  /** travel + stop costs */
  cost: number
  /** travel only */
  travel: number
  /** jobs that cannot be carried (bigger than the hold) or that the plan cannot deliver */
  unfittable: string[]
  method: 'exact' | 'heuristic' | 'manual'
  /** a stop of this plan raises the load while over the grid: no complete route keeps the drop-first rule (or the manual order breaks it) */
  overflowForced: boolean
}

// exact search keeps a dense (job statuses x node) table: 3^jobs x nodes cells
const EXACT_CELL_MAX = 1_500_000
// cap on exact-search transitions before falling back to the heuristic
const EXACT_WORK_BUDGET = 1_500_000
const EPS = 1e-9

/**
 * Most SCU a stop may leave aboard, given the load it arrives with. On the grid (arrival <= cap)
 * the hold is the limit. Over the grid the drop-first rule holds: the stop may not raise the load,
 * so a mixed stop is fine when it drops at least what it picks. `dropFirst` false relaxes only that
 * rule (the forced-overflow plan): over the grid anything may load.
 */
const loadLimit = (arrival: number, cap: number, dropFirst: boolean): number =>
  arrival <= cap ? cap : dropFirst ? arrival : Infinity

/** a stop as the planner sees it: job indices, drops applied before picks */
interface PlanStop {
  node: number
  pick: number[]
  drop: number[]
}

/** SCU aboard at the start: the base load plus the jobs already aboard */
const startLoad = (input: RouteInput, jobs: RouteJob[]): number =>
  jobs.reduce((a, j) => (j.pickup === null ? a + j.scu : a), input.baseLoad ?? 0)

/** per job: 0 waiting, 1 aboard, 2 delivered */
const initialStatus = (jobs: RouteJob[]): number[] => jobs.map((j) => (j.pickup === null ? 1 : 0))

function finish(
  stops: PlanStop[],
  jobs: RouteJob[],
  input: RouteInput,
  unfittable: string[],
  method: RouteResult['method']
): RouteResult {
  let load = startLoad(input, jobs)
  let overflowForced = false
  let travel = 0
  let stopTotal = 0
  let at = input.start
  const out: RouteStop[] = stops.map((s) => {
    travel += input.travel[at][s.node]
    stopTotal += input.stopCost[s.node]
    at = s.node
    const arrival = load
    for (const i of s.drop) load -= jobs[i].scu
    for (const i of s.pick) load += jobs[i].scu
    if (load > loadLimit(arrival, input.capacity, true)) overflowForced = true
    return { node: s.node, pick: s.pick.map((i) => jobs[i].id), drop: s.drop.map((i) => jobs[i].id), loadAfter: load }
  })
  return { stops: out, cost: travel + stopTotal, travel, unfittable, method, overflowForced }
}

const bitsOf = (mask: number): number[] => {
  const out: number[] = []
  for (let i = 0; mask; i++, mask >>>= 1) if (mask & 1) out.push(i)
  return out
}

/**
 * DP over (job statuses, last stop node). Each job is waiting, aboard or delivered; a stop drops
 * everything deliverable there (never worse, also under the drop-first rule) and loads any subset
 * of the waiting jobs that keeps it within `loadLimit`.
 * Every stop advances at least one job, so states are processed in layers of progress (a DAG).
 * Revisits (fill -> empty -> fill) and merging events into one stop fall out of the search.
 * A transition whose cost plus an admissible lower bound on the rest exceeds `bound` (the cost of
 * a known feasible plan) is discarded; the optimum never exceeds the bound, so it is never lost.
 */
function solveExact(
  input: RouteInput,
  jobs: RouteJob[],
  cap: number,
  dropFirst: boolean,
  bound: number
): PlanStop[] | 'too-big' {
  const m = jobs.length
  if (m === 0) return []
  const nodes = [...new Set(jobs.flatMap((j) => (j.pickup === null ? [j.dest] : [j.pickup, j.dest])))].sort(
    (a, b) => a - b
  )
  const R = nodes.length
  const states = 3 ** m
  if (states * R > EXACT_CELL_MAX) return 'too-big'
  const { travel, stopCost } = input
  const baseLoad = input.baseLoad ?? 0

  const pickMask = new Int32Array(R)
  const destMask = new Int32Array(R)
  jobs.forEach((j, i) => {
    if (j.pickup !== null) pickMask[nodes.indexOf(j.pickup)] |= 1 << i
    destMask[nodes.indexOf(j.dest)] |= 1 << i
  })
  // per job-mask tables: total SCU, base-3 weight (status index = tern[aboard] + 2 * tern[done]), popcount
  const scuSum = new Float64Array(1 << m)
  const tern = new Int32Array(1 << m)
  const bits = new Uint8Array(1 << m)
  for (let mask = 1; mask < 1 << m; mask++) {
    const low = 31 - Math.clz32(mask & -mask)
    const rest = mask & (mask - 1)
    scuSum[mask] = scuSum[rest] + jobs[low].scu
    tern[mask] = tern[rest] + 3 ** low
    bits[mask] = bits[rest] + 1
  }

  const cells = states * R
  const cost = new Float64Array(cells).fill(Infinity)
  /** node index of the previous stop; -1 = came from the initial state */
  const parNode = new Int8Array(cells)
  const parPick = new Int32Array(cells)
  const parDrop = new Int32Array(cells)
  const stAboard = new Int32Array(states)
  const stDone = new Int32Array(states)
  const seen = new Uint8Array(states)
  const levels: number[][] = Array.from({ length: 2 * m + 1 }, () => [])

  const all = (1 << m) - 1
  // admissible bound on what is left: every node with a pending event still needs a stop there,
  // entered over at least its cheapest inbound hop
  const entry = new Float64Array(R)
  for (let v = 0; v < R; v++) {
    let hop = travel[input.start][nodes[v]]
    for (let u = 0; u < R; u++) if (u !== v) hop = Math.min(hop, travel[nodes[u]][nodes[v]])
    entry[v] = stopCost[nodes[v]] + hop
  }
  const remaining = new Float64Array(states).fill(-1)
  const lowerBound = (s: number, aboard: number, done: number): number => {
    let lb = remaining[s]
    if (lb < 0) {
      const waiting = all & ~aboard & ~done
      lb = 0
      for (let v = 0; v < R; v++) if (destMask[v] & (aboard | waiting) || pickMask[v] & waiting) lb += entry[v]
      remaining[s] = lb
    }
    return lb
  }

  let work = 0
  /** expand one state; `fromIdx` -1 is the initial state (no stop yet, at `start`) */
  const expand = (aboard: number, done: number, base: number, at: number, fromIdx: number): boolean => {
    const waiting = all & ~aboard & ~done
    const load = baseLoad + scuSum[aboard]
    const limit = loadLimit(load, cap, dropFirst)
    for (let v = 0; v < R; v++) {
      // a second stop in a row at the same node is never better than one merged stop
      if (v === fromIdx) continue
      const drops = aboard & destMask[v]
      const pickable = waiting & pickMask[v]
      if (!drops && !pickable) continue
      // never negative: the limit is at least the arrival load
      const free = limit - load + scuSum[drops]
      const step = base + travel[at][nodes[v]] + stopCost[nodes[v]]
      // every subset of the pickable jobs, down to the empty set
      for (let sub = pickable, more = true; more; more = sub !== 0, sub = (sub - 1) & pickable) {
        // a job picked where it is delivered never stays aboard
        const local = sub & destMask[v]
        const boarding = sub & ~local
        if ((sub || drops) && scuSum[boarding] <= free) {
          if (++work > EXACT_WORK_BUDGET) return false
          const na = (aboard & ~drops) | boarding
          const nd = done | drops | local
          const s = tern[na] + 2 * tern[nd]
          if (step + lowerBound(s, na, nd) > bound + EPS) continue
          if (!seen[s]) {
            seen[s] = 1
            stAboard[s] = na
            stDone[s] = nd
            levels[bits[na] + 2 * bits[nd]].push(s)
          }
          const c = s * R + v
          if (step < cost[c] - EPS) {
            cost[c] = step
            parNode[c] = fromIdx
            parPick[c] = sub
            parDrop[c] = drops | local
          }
        }
      }
    }
    return true
  }

  let initAboard = 0
  jobs.forEach((j, i) => {
    if (j.pickup === null) initAboard |= 1 << i
  })
  if (!expand(initAboard, 0, 0, input.start, -1)) return 'too-big'
  for (let level = bits[initAboard] + 1; level < 2 * m; level++) {
    for (const s of levels[level]) {
      for (let i = 0; i < R; i++) {
        const c = s * R + i
        if (cost[c] === Infinity) continue
        if (!expand(stAboard[s], stDone[s], cost[c], nodes[i], i)) return 'too-big'
      }
    }
  }

  // everything delivered: tern[0] + 2 * tern[all]
  const final = 2 * tern[all]
  let idx = -1
  for (let i = 0; i < R; i++) if (idx < 0 || cost[final * R + i] < cost[final * R + idx] - EPS) idx = i
  if (cost[final * R + idx] === Infinity) return 'too-big'
  const stops: PlanStop[] = []
  let s = final
  for (;;) {
    const c = s * R + idx
    const sub = parPick[c]
    const dropped = parDrop[c]
    const boarding = sub & ~destMask[idx]
    stops.push({ node: nodes[idx], pick: bitsOf(sub), drop: bitsOf(dropped) })
    if (parNode[c] < 0) break
    const prevAboard = (stAboard[s] & ~boarding) | (dropped & ~sub)
    const prevDone = stDone[s] & ~dropped
    s = tern[prevAboard] + 2 * tern[prevDone]
    idx = parNode[c]
  }
  return stops.reverse()
}

// ---------------------------------------------------------------------------------------------
// heuristic: greedy feasible seed, then or-opt / 2-opt over the event order

interface Ev {
  job: number
  kind: 'pick' | 'drop'
  node: number
}

/**
 * Cost of an event order where consecutive same-node events form one stop (drops of cargo
 * already aboard, then picks, then drops of jobs picked in the same stop). Infinity when
 * precedence breaks or a stop leaves more than `loadLimit`. Fills `out` with the stops when given.
 */
function makeEvaluator(
  input: RouteInput,
  jobs: RouteJob[],
  cap: number,
  dropFirst: boolean
): (seq: Ev[], out?: PlanStop[]) => number {
  const m = jobs.length
  const aboard = new Uint8Array(m)
  const delivered = new Uint8Array(m)
  const pickedIn = new Int32Array(m)
  const load0 = startLoad(input, jobs)
  return (seq, out) => {
    for (let j = 0; j < m; j++) {
      aboard[j] = jobs[j].pickup === null ? 1 : 0
      delivered[j] = 0
      pickedIn[j] = -1
    }
    let load = load0
    let cost = 0
    let at = input.start
    for (let i = 0, run = 0; i < seq.length; run++) {
      const node = seq[i].node
      let k = i
      while (k < seq.length && seq[k].node === node) k++
      const stop: PlanStop | null = out ? { node, pick: [], drop: [] } : null
      const arrival = load
      for (let x = i; x < k; x++) {
        const e = seq[x]
        if (e.kind !== 'drop' || !aboard[e.job]) continue
        aboard[e.job] = 0
        delivered[e.job] = 1
        load -= jobs[e.job].scu
        stop?.drop.push(e.job)
      }
      for (let x = i; x < k; x++) {
        const e = seq[x]
        if (e.kind !== 'pick') continue
        aboard[e.job] = 1
        pickedIn[e.job] = run
        load += jobs[e.job].scu
        stop?.pick.push(e.job)
      }
      for (let x = i; x < k; x++) {
        const e = seq[x]
        if (e.kind !== 'drop' || delivered[e.job]) continue
        if (pickedIn[e.job] !== run) return Infinity
        aboard[e.job] = 0
        delivered[e.job] = 1
        load -= jobs[e.job].scu
        stop?.drop.push(e.job)
      }
      if (load > loadLimit(arrival, cap, dropFirst)) return Infinity
      cost += input.travel[at][node] + input.stopCost[node]
      at = node
      if (stop && out) {
        stop.pick.sort((a, b) => a - b)
        stop.drop.sort((a, b) => a - b)
        out.push(stop)
      }
      i = k
    }
    return cost
  }
}

/** cheapest next stop where something happens: drop everything due, load waiting jobs in job order while they fit */
function greedySeed(input: RouteInput, jobs: RouteJob[], cap: number, dropFirst: boolean): Ev[] {
  const status = initialStatus(jobs)
  let load = startLoad(input, jobs)
  let at = input.start
  let first = true
  const seq: Ev[] = []
  for (;;) {
    let best: { node: number; drop: number[]; pick: number[] } | null = null
    let bestCost = Infinity
    for (let v = 0; v < input.n; v++) {
      if (!first && v === at) continue
      const drop = jobs.flatMap((j, i) => (status[i] === 1 && j.dest === v ? [i] : []))
      // as in the evaluator: the stop leaves at most loadLimit aboard (room is never negative)
      let room = loadLimit(load, cap, dropFirst) - load + drop.reduce((a, i) => a + jobs[i].scu, 0)
      const pick: number[] = []
      jobs.forEach((j, i) => {
        // a same-stop job never stays aboard, so it always fits
        if (status[i] === 0 && j.pickup === v && (j.dest === v || j.scu <= room)) {
          pick.push(i)
          if (j.dest !== v) room -= j.scu
        }
      })
      if (!drop.length && !pick.length) continue
      const c = input.travel[at][v] + input.stopCost[v]
      if (c < bestCost - EPS) {
        bestCost = c
        best = { node: v, drop, pick }
      }
    }
    if (!best) break
    const node = best.node
    for (const i of best.drop) {
      status[i] = 2
      load -= jobs[i].scu
      seq.push({ job: i, kind: 'drop', node })
    }
    for (const i of best.pick) {
      seq.push({ job: i, kind: 'pick', node })
      if (jobs[i].dest === node) {
        status[i] = 2
        seq.push({ job: i, kind: 'drop', node })
      } else {
        status[i] = 1
        load += jobs[i].scu
      }
    }
    at = node
    first = false
  }
  return seq
}

function localSearch(
  seed: Ev[],
  input: RouteInput,
  jobs: RouteJob[],
  cap: number,
  dropFirst: boolean
): { stops: PlanStop[]; cost: number } {
  const evaluate = makeEvaluator(input, jobs, cap, dropFirst)
  let best = seed
  let bestCost = evaluate(best)
  const take = (cand: Ev[]): boolean => {
    const c = evaluate(cand)
    if (c >= bestCost - EPS) return false
    best = cand
    bestCost = c
    return true
  }
  let improved = true
  while (improved) {
    improved = false
    // or-opt: move a segment of 1..3 events elsewhere
    for (let len = 1; len <= 3; len++) {
      for (let i = 0; i + len <= best.length; i++) {
        const seg = best.slice(i, i + len)
        const rest = best.slice(0, i).concat(best.slice(i + len))
        for (let j = 0; j <= rest.length; j++) {
          if (j === i) continue
          if (take(rest.slice(0, j).concat(seg, rest.slice(j)))) {
            improved = true
            break
          }
        }
      }
    }
    // 2-opt: reverse a segment
    for (let i = 0; i < best.length - 1; i++) {
      for (let j = i + 1; j < best.length; j++) {
        if (take(best.slice(0, i).concat(best.slice(i, j + 1).reverse(), best.slice(j + 1)))) improved = true
      }
    }
  }
  const stops: PlanStop[] = []
  evaluate(best, stops)
  return { stops, cost: bestCost }
}

// ---------------------------------------------------------------------------------------------
// manual: walk the user's order, loading what stays within loadLimit

function planManual(
  input: RouteInput,
  jobs: RouteJob[],
  dropFirst: boolean,
  order: number[]
): { stops: PlanStop[]; stranded: number[] } {
  const cap = input.capacity
  const status = initialStatus(jobs)
  let load = startLoad(input, jobs)
  const stops = order.map((node, k) => {
    const limit = loadLimit(load, cap, dropFirst)
    const drop: number[] = []
    const pick: number[] = []
    jobs.forEach((j, i) => {
      if (status[i] === 1 && j.dest === node) {
        status[i] = 2
        load -= j.scu
        drop.push(i)
      }
    })
    const later = new Set(order.slice(k + 1))
    jobs.forEach((j, i) => {
      if (status[i] !== 0 || j.pickup !== node) return
      if (j.dest === node) {
        status[i] = 2
        pick.push(i)
        drop.push(i)
      } else if (later.has(j.dest) && load + j.scu <= limit) {
        status[i] = 1
        load += j.scu
        pick.push(i)
      }
    })
    drop.sort((a, b) => a - b)
    return { node, pick, drop }
  })
  return { stops, stranded: jobs.flatMap((_, i) => (status[i] === 2 ? [] : [i])) }
}

// ---------------------------------------------------------------------------------------------

/** one search under a load rule: the planned stops and the ids of the jobs it leaves undelivered */
interface Search {
  stops: PlanStop[]
  missing: Set<string>
  method: RouteResult['method']
}

function search(input: RouteInput, jobs: RouteJob[], dropFirst: boolean, path: 'auto' | 'heuristic'): Search {
  const cap = input.capacity
  if (input.fixedOrder) {
    const { stops, stranded } = planManual(input, jobs, dropFirst, input.fixedOrder)
    return { stops, missing: new Set(stranded.map((i) => jobs[i].id)), method: 'manual' }
  }
  // the heuristic plan is the fallback; it bounds the exact search only when it delivers every job
  const heuristic = localSearch(greedySeed(input, jobs, cap, dropFirst), input, jobs, cap, dropFirst)
  const delivered = new Set(heuristic.stops.flatMap((s) => s.drop))
  const missing = new Set(jobs.flatMap((j, i) => (delivered.has(i) ? [] : [j.id])))
  if (path === 'auto') {
    const exact = solveExact(input, jobs, cap, dropFirst, missing.size === 0 ? heuristic.cost : Infinity)
    if (exact !== 'too-big') return { stops: exact, missing: new Set(), method: 'exact' }
  }
  // a job the heuristic could not deliver is flagged, never silently left out (nor loaded for nothing)
  const stops = heuristic.stops
    .map((s) => ({ ...s, pick: s.pick.filter((i) => !missing.has(jobs[i].id)) }))
    .filter((s) => s.pick.length > 0 || s.drop.length > 0)
  return { stops, missing, method: 'heuristic' }
}

/**
 * Plans under the drop-first rule (see `loadLimit`). When that leaves jobs undelivered that a plan
 * without the rule would deliver, the relaxed plan wins; `overflowForced` reports whether the
 * chosen plan actually raises the load over the grid. A manual order is walked as given under the
 * same choice, never reordered. `path` 'heuristic' skips the exact search (test-only: tests compare
 * the two search paths).
 */
export function solveRoute(input: RouteInput, path: 'auto' | 'heuristic' = 'auto'): RouteResult {
  const cap = input.capacity
  // cargo already aboard is proven to fit, oversized or not
  const tooBig = (j: RouteJob): boolean => j.pickup !== null && j.scu > cap
  const jobs: RouteJob[] = input.jobs.filter((j) => !tooBig(j))

  let plan = search(input, jobs, true, path)
  // starting on the grid, the relaxed rule never applies: the same search again would be wasted
  if (plan.missing.size > 0 && startLoad(input, jobs) > cap) {
    const relaxed = search(input, jobs, false, path)
    if (relaxed.missing.size < plan.missing.size) plan = relaxed
  }
  const flagged = input.jobs.filter((j) => tooBig(j) || plan.missing.has(j.id)).map((j) => j.id)
  return finish(plan.stops, jobs, input, flagged, plan.method)
}
