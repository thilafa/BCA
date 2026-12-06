// Timing tests. They run in the dedicated `perf` vitest project: one file at a time, after the
// other projects, so parallel test load does not distort the numbers.
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { loadReferenceData } from '@core/data/load'
import { emptyState, type AppState, type Contract } from '@core/model/types'
import { buildPlan } from '@core/plan/buildPlan'
import { solveRoute, type RouteJob } from '@core/plan/route'
import { DEFAULT_COSTS, stopCost, travelMatrix } from '@core/plan/travel'
import { objective } from '../builders'

const BUDGET_MS = 200
const data = loadReferenceData(resolve(__dirname, '../../data/reference'))
const pyro = data.locations.filter((l) => l.system === 'pyro' && l.pos !== null)

/** median of `runs` timed calls after one untimed warm-up call */
function medianMs(fn: () => unknown, runs = 5): number {
  fn()
  const times: number[] = []
  for (let i = 0; i < runs; i++) {
    const t0 = performance.now()
    fn()
    times.push(performance.now() - t0)
  }
  times.sort((a, b) => a - b)
  return times[Math.floor(runs / 2)]!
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

/** `count` single-objective contracts between random Pyro locations, Caterpillar at the first one */
function pyroRun(count: number, seed: number): AppState {
  const rand = prng(seed)
  const pick = () => pyro[Math.floor(rand() * pyro.length)]!
  const contracts: Contract[] = Array.from({ length: count }, (_, i) => {
    const from = pick()
    let to = pick()
    if (to.id === from.id) to = pyro[(pyro.indexOf(to) + 1) % pyro.length]!
    return {
      id: `c${i}`, title: `c${i}`, status: 'active', origin: 'user', acceptedAt: `2026-11-26T10:${String(i).padStart(2, '0')}:00Z`,
      reward: null, maxBoxSize: null, provenance: {}, conflicts: [],
      objectives: [
        objective({ id: `o${i}`, scuTotal: 8 + Math.floor(rand() * 40), pickup: from.id, rawPickup: from.name, destination: to.id, rawDestination: to.name })
      ]
    }
  })
  return {
    ...emptyState(),
    contracts: Object.fromEntries(contracts.map((c) => [c.id, c])),
    shipName: 'Drake Caterpillar',
    currentLocation: pyro[0]!.id
  }
}

describe('route performance', () => {
  it('solves 10 random jobs over 20 Pyro nodes exactly in < 200 ms (median of 5)', () => {
    const nodes = pyro.slice(0, 20)
    expect(nodes).toHaveLength(20)
    const travel = travelMatrix(nodes, data.locations, DEFAULT_COSTS)
    const costs = nodes.map((l) => stopCost(l, DEFAULT_COSTS, l.hasElevator))
    for (const [seed, capacity] of [[1, 696], [2, Infinity]] as const) {
      const jobs = randomJobs(prng(seed), 10, 20, [30, 300])
      const inp = { n: 20, start: 0, jobs, travel, stopCost: costs, capacity, fixedOrder: null }
      const res = solveRoute(inp)
      expect(res.method).toBe('exact')
      expect(res.unfittable).toEqual([])
      expect(medianMs(() => solveRoute(inp))).toBeLessThan(BUDGET_MS)
    }
  })
})

describe('buildPlan performance', () => {
  it('plans 10 contracts on real Pyro locations exactly in < 200 ms (median of 5)', () => {
    const state = pyroRun(10, 12345)
    const plan = buildPlan(state, data, DEFAULT_COSTS)
    expect(plan.method).toBe('exact')
    expect(plan.unfittable).toEqual([])
    expect(plan.stops.flatMap((s) => s.drops)).toHaveLength(10)
    expect(medianMs(() => buildPlan(state, data, DEFAULT_COSTS))).toBeLessThan(BUDGET_MS)
  })

  it('plans 10 contracts, 3 of them with 3 pickups each, in < 200 ms (median of 5)', () => {
    const base = pyroRun(10, 12345)
    const rand = prng(99)
    const pick = () => pyro[Math.floor(rand() * pyro.length)]!
    const contracts = Object.values(base.contracts).map((c, i) => {
      if (i >= 3) return c
      const o = c.objectives[0]!
      const pickups = [0, 1, 2].map((n) => ({ id: `${o.id}~p${n}`, location: pick().id, rawLocation: null, scu: null, source: 'log' as const }))
      return { ...c, objectives: [{ ...o, scuTotal: 90 + Math.floor(rand() * 60), pickups }] }
    })
    const state: AppState = { ...base, contracts: Object.fromEntries(contracts.map((c) => [c.id, c])) }
    const plan = buildPlan(state, data, DEFAULT_COSTS)
    expect(plan.unfittable).toEqual([])
    expect(plan.stops.flatMap((s) => s.picks).filter((l) => l.estimated)).toHaveLength(9)
    expect(medianMs(() => buildPlan(state, data, DEFAULT_COSTS))).toBeLessThan(BUDGET_MS)
  })

  it('plans a realistic 24-contract Pyro run with the heuristic in < 200 ms (median of 5)', () => {
    const state = pyroRun(24, 777)
    const plan = buildPlan(state, data, DEFAULT_COSTS)
    expect(plan.method).toBe('heuristic')
    expect(plan.unfittable).toEqual([])
    expect(plan.stops.flatMap((s) => s.drops)).toHaveLength(24)
    expect(medianMs(() => buildPlan(state, data, DEFAULT_COSTS))).toBeLessThan(BUDGET_MS)
  })
})

describe('buildPlan with the hold performance', () => {
  it('plans 10 contracts and their hold on a C2 in < 200 ms (median of 5)', () => {
    const state: AppState = { ...pyroRun(10, 12345), shipName: 'Crusader C2 Hercules Starlifter' }
    const plan = buildPlan(state, data, DEFAULT_COSTS)
    expect(plan.unfittable).toEqual([])
    expect(plan.hold.hold?.ship).toBe('Crusader C2 Hercules Starlifter')
    expect(plan.hold.steps).toHaveLength(plan.stops.length)
    expect(plan.hold.steps.flatMap((s) => s.load).length).toBeGreaterThanOrEqual(10)
    expect(plan.hold.warnings).toEqual([])
    expect(medianMs(() => buildPlan(state, data, DEFAULT_COSTS))).toBeLessThan(BUDGET_MS)
  })
})

/** spec reader-asks §7.1: the hold stays on the command path while buildPlan (route + hold) is within this */
const HOLD_PATH_BUDGET_MS = 150

/** MISC Hull B: 3 contracts of 2 objectives, 6 destinations, all picked up at the start; 8 waiting boxes pinned */
function hullBRun(): AppState {
  const [start, ...dests] = pyro.slice(0, 7)
  const contracts: Contract[] = [0, 1, 2].map((c) => ({
    id: `c${c}`, title: `c${c}`, status: 'active', origin: 'user', acceptedAt: `2026-12-05T10:0${c}:00Z`,
    reward: null, maxBoxSize: null, provenance: {}, conflicts: [],
    objectives: [0, 1].map((k) => {
      const to = dests[c * 2 + k]!
      return objective({ id: `o${c}${k}`, scuTotal: 36 + 12 * (c * 2 + k), pickup: start!.id, rawPickup: start!.name, destination: to.id, rawDestination: to.name })
    })
  }))
  const state: AppState = { ...emptyState(), contracts: Object.fromEntries(contracts.map((c) => [c.id, c])), shipName: 'MISC Hull B', currentLocation: start!.id }
  // the pins: 8 waiting boxes where the plan puts them, the way a drag leaves them
  const loaded = buildPlan(state, data, DEFAULT_COSTS).hold.steps[0]!
  const pins = loaded.placements.filter((p) => loaded.load.includes(p.boxId)).filter((_, i) => i % 2 === 0).slice(0, 8)
  return { ...state, boxPins: Object.fromEntries(pins.map((p) => [p.boxId, p])) }
}

describe('buildPlan with pinned boxes on a Hull B (reader-asks §7.1)', () => {
  it(`plans 3 contracts, 6 destinations and 8 pins in < ${HOLD_PATH_BUDGET_MS} ms (median of 20)`, () => {
    const state = hullBRun()
    expect(Object.keys(state.boxPins)).toHaveLength(8)
    const plan = buildPlan(state, data, DEFAULT_COSTS)
    expect(plan.unfittable).toEqual([])
    expect(new Set(plan.stops.flatMap((s) => s.drops.map((l) => l.objectiveId))).size).toBe(6)
    expect(plan.hold.droppedPins).toBeUndefined()
    expect(plan.hold.warnings).toEqual([])
    expect(medianMs(() => buildPlan(state, data, DEFAULT_COSTS), 20)).toBeLessThan(HOLD_PATH_BUDGET_MS)
  })
})
