import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { loadReferenceData } from '@core/data/load'
import { solveRoute, type RouteInput, type RouteJob, type RouteResult } from '@core/plan/route'
import { DEFAULT_COSTS, stopCost, travelMatrix } from '@core/plan/travel'

/** nodes on a line at the given positions; travel = |dx| */
function lineMatrix(xs: number[]): number[][] {
  return xs.map((a) => xs.map((b) => Math.abs(a - b)))
}

function input(partial: Partial<RouteInput> & Pick<RouteInput, 'jobs' | 'travel'>): RouteInput {
  const n = partial.travel.length
  return {
    n,
    start: 0,
    stopCost: new Array<number>(n).fill(0),
    capacity: Infinity,
    fixedOrder: null,
    ...partial
  }
}

/** recompute the objective from the stops: travel from start, between stops, plus stop costs */
function recomputed(res: RouteResult, inp: RouteInput): { cost: number; travel: number } {
  let travel = 0
  let cost = 0
  let at = inp.start
  for (const s of res.stops) {
    travel += inp.travel[at][s.node]
    cost += inp.stopCost[s.node]
    at = s.node
  }
  return { cost: cost + travel, travel }
}

/** precedence, capacity, location and load bookkeeping; every non-unfittable job delivered once */
function expectValidPlan(res: RouteResult, inp: RouteInput): void {
  const byId = new Map(inp.jobs.map((j) => [j.id, j]))
  const pickAt = new Map<string, number>()
  const dropAt = new Map<string, number>()
  let load = inp.jobs.filter((j) => j.pickup === null).reduce((a, j) => a + j.scu, 0)
  res.stops.forEach((s, i) => {
    for (const id of s.drop) {
      expect(dropAt.has(id)).toBe(false)
      expect(byId.get(id)!.dest).toBe(s.node)
      dropAt.set(id, i)
      load -= byId.get(id)!.scu
    }
    for (const id of s.pick) {
      expect(pickAt.has(id)).toBe(false)
      expect(byId.get(id)!.pickup).toBe(s.node)
      pickAt.set(id, i)
      load += byId.get(id)!.scu
    }
    expect(s.loadAfter).toBe(load)
    if (s.pick.length > 0) expect(s.loadAfter).toBeLessThanOrEqual(inp.capacity)
  })
  for (const j of inp.jobs) {
    if (res.unfittable.includes(j.id)) continue
    expect(dropAt.has(j.id)).toBe(true)
    if (j.pickup === null) expect(pickAt.has(j.id)).toBe(false)
    else if (j.pickup === j.dest) expect(pickAt.get(j.id)).toBe(dropAt.get(j.id))
    else expect(pickAt.get(j.id)!).toBeLessThan(dropAt.get(j.id)!)
  }
  const r = recomputed(res, inp)
  expect(res.travel).toBeCloseTo(r.travel, 9)
  expect(res.cost).toBeCloseTo(r.cost, 9)
}

/** mulberry32: small deterministic PRNG for reproducible random cases */
function prng(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function randomJobs(rand: () => number, count: number, nodes: number, scu: [number, number]): RouteJob[] {
  return Array.from({ length: count }, (_, i) => {
    const pickup = Math.floor(rand() * nodes)
    let dest = Math.floor(rand() * (nodes - 1))
    if (dest >= pickup) dest++
    return { id: `j${i}`, pickup, dest, scu: scu[0] + Math.floor(rand() * (scu[1] - scu[0] + 1)) }
  })
}

const data = loadReferenceData(resolve(__dirname, '../../../data/reference'))

describe('solveRoute', () => {
  it('precedence: every pickup stop comes before its drop stop', () => {
    const inp = input({
      travel: lineMatrix([0, 10, 20, 30, 40]),
      stopCost: [5, 5, 5, 5, 5],
      jobs: [
        { id: 'a', pickup: 3, dest: 1, scu: 10 },
        { id: 'b', pickup: 1, dest: 4, scu: 10 },
        { id: 'c', pickup: 4, dest: 2, scu: 10 },
        { id: 'd', pickup: 2, dest: 0, scu: 10 }
      ]
    })
    const res = solveRoute(inp)
    expect(res.method).toBe('exact')
    expect(res.unfittable).toEqual([])
    expectValidPlan(res, inp)
  })

  it('capacity never exceeded when total SCU is twice the capacity', () => {
    const inp = input({
      travel: lineMatrix([0, 10, 20, 30, 40, 50]),
      stopCost: [3, 3, 3, 3, 3, 3],
      capacity: 100,
      jobs: [
        { id: 'a', pickup: 1, dest: 5, scu: 50 },
        { id: 'b', pickup: 1, dest: 4, scu: 50 },
        { id: 'c', pickup: 2, dest: 5, scu: 50 },
        { id: 'd', pickup: 2, dest: 3, scu: 50 }
      ]
    })
    const res = solveRoute(inp)
    expect(res.unfittable).toEqual([])
    expectValidPlan(res, inp)
    for (const s of res.stops) expect(s.loadAfter).toBeLessThanOrEqual(100)
    expect(Math.max(...res.stops.map((s) => s.loadAfter))).toBe(100)
  })

  it('sequences fill -> empty -> fill when two jobs cannot be aboard together', () => {
    const inp = input({
      travel: lineMatrix([0, 5, 20, 25]),
      stopCost: [10, 10, 10, 10],
      capacity: 100,
      jobs: [
        { id: 'a', pickup: 1, dest: 2, scu: 60 },
        { id: 'b', pickup: 1, dest: 3, scu: 70 }
      ]
    })
    const res = solveRoute(inp)
    expect(res.unfittable).toEqual([])
    expectValidPlan(res, inp)
    for (const s of res.stops) expect(s.loadAfter).toBeLessThanOrEqual(100)
    // the shared pickup node is visited twice: fill, deliver, come back, fill again
    expect(res.stops.filter((s) => s.node === 1)).toHaveLength(2)
    expect(res.stops.map((s) => s.node)).toEqual([1, 2, 1, 3])
  })

  it('aboard cargo: only a drop, and it counts toward the starting load', () => {
    const inp = input({
      travel: lineMatrix([0, 10, 20, 30]),
      stopCost: [1, 1, 1, 1],
      capacity: 100,
      jobs: [
        { id: 'held', pickup: null, dest: 3, scu: 40 },
        { id: 'new', pickup: 1, dest: 2, scu: 70 }
      ]
    })
    const res = solveRoute(inp)
    expectValidPlan(res, inp)
    expect(res.stops.some((s) => s.pick.includes('held'))).toBe(false)
    expect(res.stops.filter((s) => s.drop.includes('held'))).toHaveLength(1)
    // 40 aboard + 70 > 100: the held cargo must leave before the new job boards
    const dropHeld = res.stops.findIndex((s) => s.drop.includes('held'))
    const pickNew = res.stops.findIndex((s) => s.pick.includes('new'))
    expect(dropHeld).toBeLessThan(pickNew)
    expect(res.stops[dropHeld].loadAfter).toBe(0)
  })

  it('aboard cargo over capacity is still delivered, not flagged', () => {
    const inp = input({
      travel: lineMatrix([0, 10]),
      capacity: 50,
      jobs: [{ id: 'held', pickup: null, dest: 1, scu: 80 }]
    })
    const res = solveRoute(inp)
    expect(res.unfittable).toEqual([])
    expect(res.stops).toEqual([{ node: 1, pick: [], drop: ['held'], loadAfter: 0 }])
  })

  it('fewer stops win small detours; a saving larger than a stop cost splits', () => {
    // 0 start, 1 shared pickup, 2 and 3 drops; going 2 -> 3 directly is long, via 1 is short
    const travel = [
      [0, 1, 2, 2],
      [1, 0, 1, 1],
      [2, 1, 0, 10],
      [2, 1, 10, 0]
    ]
    const jobs: RouteJob[] = [
      { id: 'a', pickup: 1, dest: 2, scu: 10 },
      { id: 'b', pickup: 1, dest: 3, scu: 10 }
    ]
    // splitting saves 8 travel but costs one extra stop of 10 -> keep one pickup stop
    const merged = input({ travel, jobs, stopCost: [10, 10, 10, 10] })
    const one = solveRoute(merged)
    expectValidPlan(one, merged)
    const pickStops = one.stops.filter((s) => s.node === 1)
    expect(pickStops).toHaveLength(1)
    expect(pickStops[0].pick).toEqual(['a', 'b'])
    expect(one.cost).toBe(12 + 30)

    // with a stop cost of 5 the 8-unit saving is worth the extra stop
    const split = input({ travel, jobs, stopCost: [5, 5, 5, 5] })
    const two = solveRoute(split)
    expectValidPlan(two, split)
    expect(two.stops.filter((s) => s.node === 1)).toHaveLength(2)
    expect(two.cost).toBe(4 + 20)
  })

  it('exact is optimal on a tiny case (brute force over all event orders)', () => {
    const travel = [
      [0, 7, 3, 9, 4],
      [6, 0, 5, 2, 8],
      [3, 4, 0, 6, 2],
      [9, 3, 7, 0, 5],
      [5, 8, 1, 4, 0]
    ]
    const inp = input({
      travel,
      stopCost: [4, 6, 2, 5, 3],
      capacity: 100,
      start: 0,
      jobs: [
        { id: 'a', pickup: 1, dest: 4, scu: 60 },
        { id: 'b', pickup: 2, dest: 3, scu: 50 },
        { id: 'c', pickup: 1, dest: 2, scu: 40 }
      ]
    })
    const res = solveRoute(inp)
    expect(res.method).toBe('exact')
    expectValidPlan(res, inp)
    expect(res.cost).toBeCloseTo(bruteForce(inp), 9)

    // and on seeded random tiny cases with a binding hold
    const rand = prng(3)
    for (let k = 0; k < 25; k++) {
      const travel = Array.from({ length: 5 }, (_, a) => Array.from({ length: 5 }, (_, b) => (a === b ? 0 : 1 + Math.floor(rand() * 20))))
      const r = input({
        travel,
        stopCost: Array.from({ length: 5 }, () => Math.floor(rand() * 10)),
        capacity: 100,
        start: Math.floor(rand() * 5),
        jobs: randomJobs(rand, 3, 5, [30, 70])
      })
      const got = solveRoute(r)
      expect(got.method).toBe('exact')
      expectValidPlan(got, r)
      expect(got.cost).toBeCloseTo(bruteForce(r), 9)
    }
  })

  it('manual order respected, capacity still enforced, infeasible jobs flagged', () => {
    const inp = input({
      travel: lineMatrix([0, 10, 20, 30]),
      stopCost: [2, 2, 2, 2],
      capacity: 100,
      fixedOrder: [1, 3, 2, 1, 2],
      jobs: [
        { id: 'a', pickup: 1, dest: 3, scu: 60 },
        { id: 'b', pickup: 1, dest: 2, scu: 60 },
        // dest 0 never visited after its pickup -> cannot be delivered in this order
        { id: 'c', pickup: 2, dest: 0, scu: 10 }
      ]
    })
    const res = solveRoute(inp)
    expect(res.method).toBe('manual')
    expect(res.stops.map((s) => s.node)).toEqual([1, 3, 2, 1, 2])
    expectValidPlan(res, inp)
    for (const s of res.stops) expect(s.loadAfter).toBeLessThanOrEqual(100)
    // a boards first; b waits for the second visit to 1 because a + b > 100
    expect(res.stops[0].pick).toEqual(['a'])
    expect(res.stops[3].pick).toEqual(['b'])
    expect(res.stops[4].drop).toEqual(['b'])
    expect(res.unfittable).toEqual(['c'])
    expect(res.stops.some((s) => s.pick.includes('c') || s.drop.includes('c'))).toBe(false)
  })

  it('unfittable: a job larger than the hold is flagged and excluded', () => {
    const inp = input({
      travel: lineMatrix([0, 10, 20]),
      capacity: 696,
      jobs: [
        { id: 'big', pickup: 1, dest: 2, scu: 800 },
        { id: 'ok', pickup: 1, dest: 2, scu: 100 }
      ]
    })
    const res = solveRoute(inp)
    expect(res.unfittable).toEqual(['big'])
    expect(res.stops.some((s) => s.pick.includes('big') || s.drop.includes('big'))).toBe(false)
    expectValidPlan(res, inp)
  })

  it('flags a job the heuristic cannot deliver instead of silently dropping it', () => {
    // node 3 cannot be reached from anywhere (degenerate travel), so job "stuck" can never be delivered
    const X = Infinity
    const travel = [
      [0, 10, 20, X],
      [10, 0, 10, X],
      [20, 10, 0, X],
      [X, X, X, 0]
    ]
    const inp = input({
      travel,
      jobs: [
        { id: 'stuck', pickup: 1, dest: 3, scu: 10 },
        { id: 'ok', pickup: 1, dest: 2, scu: 10 }
      ]
    })
    const res = solveRoute(inp)
    expect(res.unfittable).toEqual(['stuck'])
    expect(res.stops.some((s) => s.pick.includes('stuck') || s.drop.includes('stuck'))).toBe(false)
    expect(res.stops.flatMap((s) => s.drop)).toEqual(['ok'])
    expectValidPlan(res, inp)
  })

  it('heuristic seed never loads a same-stop job while the hold is over capacity', () => {
    // 40 SCU aboard in a 32 SCU hold; many local jobs force the heuristic path
    const rand = prng(5)
    const travel = lineMatrix([0, 5, 100, ...Array.from({ length: 12 }, () => 10 + Math.floor(rand() * 80))])
    const local = Array.from({ length: 12 }, (_, i) => ({ id: `L${i}`, pickup: 3 + i, dest: 3 + i, scu: 1 }))
    const inp = input({
      travel,
      capacity: 32,
      jobs: [{ id: 'over', pickup: null, dest: 2, scu: 40 }, { id: 'near', pickup: 1, dest: 1, scu: 1 }, ...local]
    })
    const res = solveRoute(inp)
    expect(res.method).toBe('heuristic')
    expect(res.unfittable).toEqual([])
    expectValidPlan(res, inp)
  })

  it('deterministic: same input twice gives deep-equal output', () => {
    const rand = prng(7)
    const travel = lineMatrix(Array.from({ length: 8 }, () => Math.floor(rand() * 100)))
    const inp = input({ travel, stopCost: new Array(8).fill(10), capacity: 200, jobs: randomJobs(rand, 6, 8, [40, 120]) })
    expect(solveRoute(inp)).toEqual(solveRoute(structuredClone(inp)))
  })

  it('large inputs fall back to a valid heuristic plan', () => {
    const rand = prng(11)
    const travel = lineMatrix(Array.from({ length: 20 }, () => Math.floor(rand() * 500)))
    const inp = input({ travel, stopCost: new Array(20).fill(20), capacity: 300, jobs: randomJobs(rand, 24, 20, [20, 150]) })
    const res = solveRoute(inp)
    expect(res.method).toBe('heuristic')
    expect(res.unfittable).toEqual([])
    expectValidPlan(res, inp)
    expect(solveRoute(inp)).toEqual(res)
  })

  it('performance: 10 random jobs over 20 Pyro nodes in < 200 ms', () => {
    const pyro = data.locations.filter((l) => l.system === 'pyro' && l.pos !== null).slice(0, 20)
    expect(pyro).toHaveLength(20)
    const travel = travelMatrix(pyro, data.locations, DEFAULT_COSTS)
    const costs = pyro.map((l) => stopCost(l, DEFAULT_COSTS, l.hasElevator))
    for (const [seed, capacity] of [[1, 696], [2, Infinity]] as const) {
      const rand = prng(seed)
      const inp = input({ travel, stopCost: costs, capacity, start: 0, jobs: randomJobs(rand, 10, 20, [30, 300]) })
      const t0 = performance.now()
      const res = solveRoute(inp)
      const ms = performance.now() - t0
      expect(ms).toBeLessThan(200)
      expect(res.unfittable).toEqual([])
      expectValidPlan(res, inp)
    }
  })
})

/** minimum cost over every ordering of pick/drop events; consecutive same-node events form one stop */
function bruteForce(inp: RouteInput): number {
  type Ev = { job: RouteJob; kind: 'pick' | 'drop'; node: number }
  const events: Ev[] = inp.jobs.flatMap((job) => [
    { job, kind: 'pick' as const, node: job.pickup! },
    { job, kind: 'drop' as const, node: job.dest }
  ])
  let best = Infinity
  const permute = (seq: Ev[], rest: Ev[]): void => {
    if (rest.length === 0) {
      best = Math.min(best, evaluate(seq))
      return
    }
    rest.forEach((e, i) => {
      if (e.kind === 'drop' && !seq.some((s) => s.job === e.job)) return
      permute([...seq, e], rest.filter((_, k) => k !== i))
    })
  }
  const evaluate = (seq: Ev[]): number => {
    let cost = 0
    let at = inp.start
    let load = 0
    for (let i = 0; i < seq.length; ) {
      const node = seq[i].node
      let k = i
      while (k < seq.length && seq[k].node === node) k++
      const run = seq.slice(i, k)
      for (const e of run) if (e.kind === 'drop') load -= e.job.scu
      for (const e of run) if (e.kind === 'pick') load += e.job.scu
      if (load > inp.capacity) return Infinity
      cost += inp.travel[at][node] + inp.stopCost[node]
      at = node
      i = k
    }
    return cost
  }
  permute([], events)
  return best
}
