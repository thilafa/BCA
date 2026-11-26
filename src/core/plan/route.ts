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
  /** hold size in SCU; Infinity when unknown */
  capacity: number
  /** user-chosen node visit order (may repeat nodes) */
  fixedOrder: number[] | null
}

export interface RouteStop {
  node: number
  /** job ids loaded here (after the drops) */
  pick: string[]
  /** job ids delivered here */
  drop: string[]
  /** SCU aboard leaving here */
  loadAfter: number
}

export interface RouteResult {
  stops: RouteStop[]
  /** travel + stop costs */
  cost: number
  /** travel only */
  travel: number
  /** jobs that cannot be carried (bigger than the hold, or not deliverable in a manual order) */
  unfittable: string[]
  method: 'exact' | 'heuristic' | 'manual'
}

// exact search keeps a dense (job statuses x node) table: 3^jobs x nodes cells
const EXACT_CELL_MAX = 1_500_000
// cap on exact-search transitions before falling back to the heuristic
const EXACT_WORK_BUDGET = 1_500_000
const EPS = 1e-9

/** a stop as the planner sees it: job indices, drops applied before picks */
interface PlanStop {
  node: number
  pick: number[]
  drop: number[]
}

const startLoad = (jobs: RouteJob[]): number => jobs.reduce((a, j) => (j.pickup === null ? a + j.scu : a), 0)

/** per job: 0 waiting, 1 aboard, 2 delivered */
const initialStatus = (jobs: RouteJob[]): number[] => jobs.map((j) => (j.pickup === null ? 1 : 0))

function finish(
  stops: PlanStop[],
  jobs: RouteJob[],
  input: RouteInput,
  unfittable: string[],
  method: RouteResult['method']
): RouteResult {
  let load = startLoad(jobs)
  let travel = 0
  let stopTotal = 0
  let at = input.start
  const out: RouteStop[] = stops.map((s) => {
    travel += input.travel[at][s.node]
    stopTotal += input.stopCost[s.node]
    at = s.node
    for (const i of s.drop) load -= jobs[i].scu
    for (const i of s.pick) load += jobs[i].scu
    return { node: s.node, pick: s.pick.map((i) => jobs[i].id), drop: s.drop.map((i) => jobs[i].id), loadAfter: load }
  })
  return { stops: out, cost: travel + stopTotal, travel, unfittable, method }
}

const bitsOf = (mask: number): number[] => {
  const out: number[] = []
  for (let i = 0; mask; i++, mask >>>= 1) if (mask & 1) out.push(i)
  return out
}

/**
 * DP over (job statuses, last stop node). Each job is waiting, aboard or delivered; a stop drops
 * everything deliverable there (never worse) and loads any subset of the waiting jobs that fits.
 * Every stop advances at least one job, so states are processed in layers of progress (a DAG).
 * Revisits (fill -> empty -> fill) and merging events into one stop fall out of the search.
 * A transition whose cost plus an admissible lower bound on the rest exceeds `bound` (the cost of
 * a known feasible plan) is discarded; the optimum never exceeds the bound, so it is never lost.
 */
function solveExact(input: RouteInput, jobs: RouteJob[], cap: number, bound: number): PlanStop[] | 'too-big' {
  const m = jobs.length
  if (m === 0) return []
  const nodes = [...new Set(jobs.flatMap((j) => (j.pickup === null ? [j.dest] : [j.pickup, j.dest])))].sort(
    (a, b) => a - b
  )
  const R = nodes.length
  const states = 3 ** m
  if (states * R > EXACT_CELL_MAX) return 'too-big'
  const { travel, stopCost } = input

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
    const load = scuSum[aboard]
    for (let v = 0; v < R; v++) {
      // a second stop in a row at the same node is never better than one merged stop
      if (v === fromIdx) continue
      const drops = aboard & destMask[v]
      const pickable = waiting & pickMask[v]
      if (!drops && !pickable) continue
      const free = cap - load + scuSum[drops]
      const step = base + travel[at][nodes[v]] + stopCost[nodes[v]]
      // every subset of the pickable jobs, down to the empty set
      for (let sub = pickable, more = true; more; more = sub !== 0, sub = (sub - 1) & pickable) {
        // a job picked where it is delivered never stays aboard
        const local = sub & destMask[v]
        const boarding = sub & ~local
        if ((sub || drops) && (!sub || scuSum[boarding] <= free)) {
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
 * precedence or capacity breaks. Fills `out` with the stops when given.
 */
function makeEvaluator(input: RouteInput, jobs: RouteJob[], cap: number): (seq: Ev[], out?: PlanStop[]) => number {
  const m = jobs.length
  const aboard = new Uint8Array(m)
  const delivered = new Uint8Array(m)
  const pickedIn = new Int32Array(m)
  const load0 = startLoad(jobs)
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
      let picks = 0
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
        picks++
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
      if (picks && load > cap) return Infinity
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
function greedySeed(input: RouteInput, jobs: RouteJob[], cap: number): Ev[] {
  const status = initialStatus(jobs)
  let load = startLoad(jobs)
  let at = input.start
  let first = true
  const seq: Ev[] = []
  for (;;) {
    let best: { node: number; drop: number[]; pick: number[] } | null = null
    let bestCost = Infinity
    for (let v = 0; v < input.n; v++) {
      if (!first && v === at) continue
      const drop = jobs.flatMap((j, i) => (status[i] === 1 && j.dest === v ? [i] : []))
      let room = cap - load + drop.reduce((a, i) => a + jobs[i].scu, 0)
      const pick: number[] = []
      jobs.forEach((j, i) => {
        // as in the evaluator: a same-stop job only loads when the hold is not over capacity after this stop
        if (status[i] === 0 && j.pickup === v && (j.dest === v ? room >= 0 : j.scu <= room)) {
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

function localSearch(seed: Ev[], input: RouteInput, jobs: RouteJob[], cap: number): { stops: PlanStop[]; cost: number } {
  const evaluate = makeEvaluator(input, jobs, cap)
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
// manual: walk the user's order, never overloading

function planManual(jobs: RouteJob[], cap: number, order: number[]): { stops: PlanStop[]; stranded: number[] } {
  const status = initialStatus(jobs)
  let load = startLoad(jobs)
  const stops = order.map((node, k) => {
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
      } else if (later.has(j.dest) && load + j.scu <= cap) {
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

export function solveRoute(input: RouteInput): RouteResult {
  const cap = input.capacity
  // cargo already aboard is proven to fit, oversized or not
  const tooBig = (j: RouteJob): boolean => j.pickup !== null && j.scu > cap
  const jobs: RouteJob[] = input.jobs.filter((j) => !tooBig(j))

  if (input.fixedOrder) {
    const { stops, stranded } = planManual(jobs, cap, input.fixedOrder)
    const strandedIds = new Set(stranded.map((i) => jobs[i].id))
    const flagged = input.jobs.filter((j) => tooBig(j) || strandedIds.has(j.id)).map((j) => j.id)
    return finish(stops, jobs, input, flagged, 'manual')
  }

  // the heuristic plan is the fallback; it bounds the exact search only when it delivers every job
  const heuristic = localSearch(greedySeed(input, jobs, cap), input, jobs, cap)
  const delivered = new Set(heuristic.stops.flatMap((s) => s.drop))
  const missing = new Set(jobs.flatMap((j, i) => (delivered.has(i) ? [] : [j.id])))
  const exact = solveExact(input, jobs, cap, missing.size === 0 ? heuristic.cost : Infinity)
  if (exact !== 'too-big') return finish(exact, jobs, input, input.jobs.filter(tooBig).map((j) => j.id), 'exact')
  // a job the heuristic could not deliver is flagged, never silently left out (nor loaded for nothing)
  const stops = heuristic.stops
    .map((s) => ({ ...s, pick: s.pick.filter((i) => !missing.has(jobs[i].id)) }))
    .filter((s) => s.pick.length > 0 || s.drop.length > 0)
  const flagged = input.jobs.filter((j) => tooBig(j) || missing.has(j.id)).map((j) => j.id)
  return finish(stops, jobs, input, flagged, 'heuristic')
}
