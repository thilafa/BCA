import { describe, expect, it } from 'vitest'
import type { Location, ReferenceData, Ship } from '@core/data/reference'
import { emptyState, type AppState, type Contract, type Objective } from '@core/model/types'
import { buildPlan } from '@core/plan/buildPlan'
import { solveRoute, type RouteInput, type RouteJob, type RouteResult } from '@core/plan/route'
import { DEFAULT_COSTS } from '@core/plan/travel'
import { objective } from '../../builders'

const X = Infinity

/** nodes on a line at the given positions; travel = |dx| */
function lineMatrix(xs: number[]): number[][] {
  return xs.map((a) => xs.map((b) => Math.abs(a - b)))
}

function input(partial: Partial<RouteInput> & Pick<RouteInput, 'jobs' | 'travel'>): RouteInput {
  const n = partial.travel.length
  return { n, start: 0, stopCost: new Array<number>(n).fill(1), capacity: Infinity, fixedOrder: null, ...partial }
}

const startLoadOf = (inp: RouteInput): number => inp.jobs.filter((j) => j.pickup === null).reduce((a, j) => a + j.scu, 0)

/** every non-unfittable job delivered once, after its pickup, with correct loads; returns the arrival load per stop */
function expectComplete(res: RouteResult, inp: RouteInput): number[] {
  const byId = new Map(inp.jobs.map((j) => [j.id, j]))
  const picked = new Set<string>()
  const dropped = new Set<string>()
  const arrivals: number[] = []
  let load = startLoadOf(inp)
  for (const s of res.stops) {
    arrivals.push(load)
    for (const id of s.drop) {
      expect(byId.get(id)!.dest).toBe(s.node)
      expect(dropped.has(id)).toBe(false)
      dropped.add(id)
      load -= byId.get(id)!.scu
    }
    for (const id of s.pick) {
      expect(byId.get(id)!.pickup).toBe(s.node)
      picked.add(id)
      load += byId.get(id)!.scu
    }
    expect(s.loadAfter).toBe(load)
  }
  for (const j of inp.jobs) {
    if (res.unfittable.includes(j.id)) continue
    expect(dropped.has(j.id)).toBe(true)
    if (j.pickup !== null) expect(picked.has(j.id)).toBe(true)
  }
  return arrivals
}

/** the drop-first rule: a stop never leaves more aboard than max(capacity, its arrival load) */
function expectDropFirst(res: RouteResult, inp: RouteInput): void {
  const arrivals = expectComplete(res, inp)
  res.stops.forEach((s, i) => expect(s.loadAfter).toBeLessThanOrEqual(Math.max(inp.capacity, arrivals[i]!)))
}

describe('off-grid: drop first while over the grid', () => {
  it('760 aboard on 696: the first stop is a drop, even with a pickup on the way', () => {
    // held goes to 2 (far); p waits at 1 (on the way) for 2
    const inp = input({
      travel: lineMatrix([0, 5, 100]),
      capacity: 696,
      jobs: [
        { id: 'held', pickup: null, dest: 2, scu: 760 },
        { id: 'p', pickup: 1, dest: 2, scu: 100 }
      ]
    })
    for (const res of [solveRoute(inp), solveRoute(inp, 'heuristic')]) {
      expect(res.overflowForced).toBe(false)
      expect(res.unfittable).toEqual([])
      expectDropFirst(res, inp)
      expect(res.stops[0]).toMatchObject({ node: 2, pick: [], drop: ['held'] })
      expect(res.stops.map((s) => s.node)).toEqual([2, 1, 2])
    }
    expect(solveRoute(inp).method).toBe('exact')
  })

  it('a mixed stop dropping 64 and picking 32 while over capacity is allowed', () => {
    const inp = input({
      travel: lineMatrix([0, 10, 30]),
      capacity: 696,
      jobs: [
        { id: 'held64', pickup: null, dest: 1, scu: 64 },
        { id: 'held696', pickup: null, dest: 2, scu: 696 },
        { id: 'p', pickup: 1, dest: 2, scu: 32 }
      ]
    })
    for (const res of [solveRoute(inp), solveRoute(inp, 'heuristic')]) {
      expect(res.overflowForced).toBe(false)
      expectDropFirst(res, inp)
      expect(res.stops).toEqual([
        { node: 1, pick: ['p'], drop: ['held64'], loadAfter: 728 },
        { node: 2, pick: [], drop: ['held696', 'p'], loadAfter: 0 }
      ])
    }
  })

  it('a stop over the grid may not pick more than it drops', () => {
    // dropping 64 and picking 65 at 1 would raise the load: the cheapest plan then drops at 2 first
    const inp = input({
      travel: lineMatrix([0, 10, 30]),
      capacity: 696,
      jobs: [
        { id: 'held64', pickup: null, dest: 1, scu: 64 },
        { id: 'held696', pickup: null, dest: 2, scu: 696 },
        { id: 'p', pickup: 1, dest: 2, scu: 65 }
      ]
    })
    for (const res of [solveRoute(inp), solveRoute(inp, 'heuristic')]) {
      expect(res.overflowForced).toBe(false)
      expectDropFirst(res, inp)
      expect(res.stops.map((s) => s.node)).toEqual([2, 1, 2])
      expect(res.stops[1]).toEqual({ node: 1, pick: ['p'], drop: ['held64'], loadAfter: 65 })
    }
  })

  it('only pickups possible while over: planned anyway with overflowForced', () => {
    // the drop at 2 is reachable only through the pickup at 1
    const inp = input({
      travel: [
        [0, 10, X],
        [10, 0, 10],
        [X, 10, 0]
      ],
      capacity: 696,
      jobs: [
        { id: 'held', pickup: null, dest: 2, scu: 760 },
        { id: 'p', pickup: 1, dest: 2, scu: 100 }
      ]
    })
    for (const res of [solveRoute(inp), solveRoute(inp, 'heuristic')]) {
      expect(res.overflowForced).toBe(true)
      expect(res.unfittable).toEqual([])
      expectComplete(res, inp)
      expect(res.stops).toEqual([
        { node: 1, pick: ['p'], drop: [], loadAfter: 860 },
        { node: 2, pick: [], drop: ['held', 'p'], loadAfter: 0 }
      ])
    }
  })

  it('a job no relaxed route can deliver either does not force an overflow', () => {
    // node 3 is unreachable: relaxing the rule delivers nothing more, so the rule stays
    const inp = input({
      travel: [
        [0, 10, 20, X],
        [10, 0, 10, X],
        [20, 10, 0, X],
        [X, X, X, 0]
      ],
      capacity: 100,
      jobs: [
        { id: 'stuck', pickup: 1, dest: 3, scu: 10 },
        { id: 'ok', pickup: 1, dest: 2, scu: 10 }
      ]
    })
    const res = solveRoute(inp)
    expect(res.overflowForced).toBe(false)
    expect(res.unfittable).toEqual(['stuck'])
  })

  it('a manual order violating the rule: overflowForced, order kept', () => {
    const jobs: RouteJob[] = [
      { id: 'held', pickup: null, dest: 2, scu: 760 },
      { id: 'p', pickup: 1, dest: 2, scu: 100 }
    ]
    const inp = input({ travel: lineMatrix([0, 5, 100]), capacity: 696, jobs, fixedOrder: [1, 2] })
    const res = solveRoute(inp)
    expect(res.method).toBe('manual')
    expect(res.overflowForced).toBe(true)
    expect(res.unfittable).toEqual([])
    expect(res.stops).toEqual([
      { node: 1, pick: ['p'], drop: [], loadAfter: 860 },
      { node: 2, pick: [], drop: ['held', 'p'], loadAfter: 0 }
    ])

    // the same jobs in an order that drops first: no overflow
    const ok = solveRoute({ ...inp, fixedOrder: [2, 1, 2] })
    expect(ok.overflowForced).toBe(false)
    expect(ok.unfittable).toEqual([])
    expectDropFirst(ok, inp)
  })

  it('a manual order still respects the hold when not over the grid', () => {
    // the plain capacity limit is not part of the relaxed rule: b stays stranded, no overflow
    const inp = input({
      travel: lineMatrix([0, 10, 20]),
      capacity: 100,
      fixedOrder: [1, 2],
      jobs: [
        { id: 'a', pickup: 1, dest: 2, scu: 60 },
        { id: 'b', pickup: 1, dest: 2, scu: 60 }
      ]
    })
    const res = solveRoute(inp)
    expect(res.overflowForced).toBe(false)
    expect(res.unfittable).toEqual(['b'])
  })

  it('without a ship (capacity Infinity) the rule never triggers', () => {
    const inp = input({
      travel: lineMatrix([0, 5, 100]),
      jobs: [
        { id: 'held', pickup: null, dest: 2, scu: 760 },
        { id: 'p', pickup: 1, dest: 2, scu: 100 }
      ]
    })
    for (const res of [solveRoute(inp), solveRoute(inp, 'heuristic')]) {
      expect(res.overflowForced).toBe(false)
      expect(res.stops).toEqual([
        { node: 1, pick: ['p'], drop: [], loadAfter: 860 },
        { node: 2, pick: [], drop: ['held', 'p'], loadAfter: 0 }
      ])
    }
  })

  it('exact and heuristic agree on feasibility on small over-capacity cases; exact is optimal under the rule', () => {
    const rand = prng(17)
    for (let k = 0; k < 30; k++) {
      const n = 5
      const travel = Array.from({ length: n }, (_, a) => Array.from({ length: n }, (_, b) => (a === b ? 0 : 1 + Math.floor(rand() * 20))))
      const aboard = Array.from({ length: 1 + Math.floor(rand() * 2) }, () => 100 + Math.floor(rand() * 40))
      const jobs: RouteJob[] = [
        ...aboard.map((scu, i) => ({ id: `h${i}`, pickup: null, dest: Math.floor(rand() * n), scu })),
        ...Array.from({ length: 3 }, (_, i) => {
          const pickup = Math.floor(rand() * n)
          let dest = Math.floor(rand() * (n - 1))
          if (dest >= pickup) dest++
          return { id: `j${i}`, pickup, dest, scu: 10 + Math.floor(rand() * 60) }
        })
      ]
      // over the grid at the start: 1 or 2 aboard jobs over a hold smaller than them (yet larger than any pickup)
      const inp = input({
        travel,
        stopCost: Array.from({ length: n }, () => Math.floor(rand() * 10)),
        capacity: aboard.reduce((a, b) => a + b, 0) - 1 - Math.floor(rand() * 30),
        start: Math.floor(rand() * n),
        jobs
      })
      const exact = solveRoute(inp)
      const heuristic = solveRoute(inp, 'heuristic')
      expect(exact.method).toBe('exact')
      expect(heuristic.method).toBe('heuristic')
      for (const res of [exact, heuristic]) {
        expect(res.overflowForced).toBe(false)
        expect(res.unfittable).toEqual([])
        expectDropFirst(res, inp)
      }
      expect(exact.cost).toBeLessThanOrEqual(heuristic.cost + 1e-9)
      expect(exact.cost).toBeCloseTo(bruteForceDropFirst(inp), 9)
    }
  })
})

// ---- PlanView: off-grid SCU and the forced overflow, on a line of synthetic locations ----
const GM = 1e9
const loc = (id: string, x: number): Location => ({
  id, name: id, system: 'stanton', pos: { x: x * GM, y: 0, z: 0 }, body: null, maxContainerSize: 32,
  hasElevator: true, isCity: false, isGateway: false, aliases: []
})
const locations = [loc('A', 0), loc('B', 0.05), loc('C', 1)]
const ships: Ship[] = [{ name: 'C2', scu: 696, containerSizes: [1, 2, 4, 8, 16, 24, 32] }]
const ref: ReferenceData = {
  locations, ships, commodities: [], locationById: new Map(locations.map((l) => [l.id, l])),
  holdData: { grids: { ships: {} }, faces: { gridFaces: [] } }
}
const contract = (id: string, objectives: Objective[], acceptedAt: string): Contract => ({
  id, title: id, status: 'active', origin: 'user', acceptedAt, reward: null, maxBoxSize: null, objectives, provenance: {}, conflicts: []
})

/** C2 (696 SCU) at A with 760 SCU aboard for C; 100 SCU waiting at B (on the way) for C */
function overTheGrid(): AppState {
  const held = objective({ id: 'x:0', scuTotal: 760, destination: 'C', rawDestination: 'C' })
  const next = objective({ id: 'm:0', scuTotal: 100, pickup: 'B', rawPickup: 'B', destination: 'C', rawDestination: 'C' })
  return {
    ...emptyState(),
    contracts: { x: contract('x', [held], '2026-11-26T09:00:00Z'), m: contract('m', [next], '2026-11-26T10:00:00Z') },
    aboard: { 'x:0': 760 },
    collected: { 'x:0~p0': 760 },
    shipName: 'C2',
    currentLocation: 'A'
  }
}

describe('PlanView off-grid fields', () => {
  it('offGridScu is the SCU aboard above the hold; the route drops first', () => {
    const plan = buildPlan(overTheGrid(), ref, DEFAULT_COSTS)
    expect(plan.offGridScu).toBe(64)
    expect(plan.overflowForced).toBe(false)
    expect(plan.stops.map((s) => s.locationId)).toEqual(['C', 'B', 'C'])
  })

  it('offGridScu is 0 without a ship', () => {
    const plan = buildPlan({ ...overTheGrid(), shipName: null }, ref, DEFAULT_COSTS)
    expect(plan.offGridScu).toBe(0)
    expect(plan.overflowForced).toBe(false)
  })

  it('offGridScu counts cargo aboard whose destination is unknown', () => {
    const s = overTheGrid()
    const lost = objective({ id: 'y:0', scuTotal: 10, destination: null, rawDestination: 'Nowhere' })
    const state: AppState = {
      ...s,
      contracts: { ...s.contracts, y: contract('y', [lost], '2026-11-26T11:00:00Z') },
      aboard: { ...s.aboard, 'y:0': 10 },
      collected: { ...s.collected, 'y:0~p0': 10 }
    }
    expect(buildPlan(state, ref, DEFAULT_COSTS).offGridScu).toBe(74)
  })

  it('a manual order loading over the grid sets overflowForced and keeps the order', () => {
    const plan = buildPlan({ ...overTheGrid(), manualOrder: ['B', 'C'] }, ref, DEFAULT_COSTS)
    expect(plan.method).toBe('manual')
    expect(plan.overflowForced).toBe(true)
    expect(plan.stops.map((s) => s.locationId)).toEqual(['B', 'C'])
    expect(plan.unfittable).toEqual([])
  })
})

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

/**
 * minimum cost over every ordering of pick/drop events (aboard jobs: drop only); consecutive
 * same-node events form one stop, which may leave at most max(capacity, its arrival load) aboard
 */
function bruteForceDropFirst(inp: RouteInput): number {
  type Ev = { job: RouteJob; kind: 'pick' | 'drop'; node: number }
  const events: Ev[] = inp.jobs.flatMap((job) => [
    ...(job.pickup === null ? [] : [{ job, kind: 'pick' as const, node: job.pickup }]),
    { job, kind: 'drop' as const, node: job.dest }
  ])
  const start = startLoadOf(inp)
  let best = Infinity
  const evaluate = (seq: Ev[]): number => {
    let cost = 0
    let at = inp.start
    let load = start
    for (let i = 0; i < seq.length; ) {
      const node = seq[i]!.node
      let k = i
      while (k < seq.length && seq[k]!.node === node) k++
      const arrival = load
      for (const e of seq.slice(i, k)) load += e.kind === 'pick' ? e.job.scu : -e.job.scu
      if (load > Math.max(inp.capacity, arrival)) return Infinity
      cost += inp.travel[at]![node]! + inp.stopCost[node]!
      at = node
      i = k
    }
    return cost
  }
  const permute = (seq: Ev[], rest: Ev[]): void => {
    if (rest.length === 0) {
      best = Math.min(best, evaluate(seq))
      return
    }
    rest.forEach((e, i) => {
      if (e.kind === 'drop' && e.job.pickup !== null && !seq.some((s) => s.job === e.job)) return
      permute([...seq, e], rest.filter((_, k) => k !== i))
    })
  }
  permute([], events)
  return best
}
