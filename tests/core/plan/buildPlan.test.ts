import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { loadReferenceData } from '@core/data/load'
import type { Location, ReferenceData, Ship } from '@core/data/reference'
import { emptyState } from '@core/model/types'
import type { AppState, Contract, Objective } from '@core/model/types'
import { buildPlan } from '@core/plan/buildPlan'
import { DEFAULT_COSTS } from '@core/plan/travel'

const GM = 1e9
const loc = (id: string, x: number, opts: Partial<Location> = {}): Location => ({
  id, name: id, system: 'stanton', pos: { x: x * GM, y: 0, z: 0 }, body: null, maxContainerSize: 32,
  hasElevator: true, isCity: false, isGateway: false, aliases: [], ...opts
})
const locations = [loc('A', 0), loc('B', 10), loc('C', 20), loc('D', 30), loc('E', 100, { hasElevator: false })]
const ships: Ship[] = [
  { name: 'Hauler', scu: 100, containerSizes: [1, 2, 4, 8, 16, 24, 32] },
  { name: 'Tiny', scu: 10, containerSizes: [1, 2, 4, 8, 16, 24, 32] },
  { name: 'Small', scu: 8, containerSizes: [1, 2, 4, 8, 16] },
  { name: 'Narrow', scu: 100, containerSizes: [1, 2, 4, 8] }
]
const ref: ReferenceData = { locations, ships, commodities: [], locationById: new Map(locations.map((l) => [l.id, l])) }

const obj = (id: string, pickup: string | null, destination: string | null, scuTotal: number): Objective => ({
  id, commodity: 'Iron', rawCommodity: 'Iron', scuTotal, pickup, rawPickup: pickup ?? 'Nowhere',
  destination, rawDestination: destination ?? 'Elsewhere'
})
const contract = (id: string, objectives: Objective[], opts: Partial<Contract> = {}): Contract => ({
  id, title: id, status: 'active', origin: 'user', acceptedAt: '2026-11-26T10:00:00Z', reward: null,
  maxBoxSize: null, objectives, provenance: {}, conflicts: [], ...opts
})
const stateOf = (contracts: Contract[], opts: Partial<AppState> = {}): AppState => ({
  ...emptyState(),
  contracts: Object.fromEntries(contracts.map((c) => [c.id, c])),
  shipName: 'Hauler',
  currentLocation: 'A',
  ...opts
})
const order = (plan: ReturnType<typeof buildPlan>) => plan.stops.map((x) => x.locationId)

describe('buildPlan', () => {
  it('an empty state gives an empty plan', () => {
    const plan = buildPlan(emptyState(), ref, DEFAULT_COSTS)
    expect(plan.method).toBe('empty')
    expect(plan.stops).toEqual([])
    expect(plan.nextStop).toBeNull()
    expect(plan.stopCount).toBe(0)
  })

  it('plans only active contracts', () => {
    const s = stateOf([contract('c1', [obj('o1', 'A', 'B', 4)], { status: 'candidate' })])
    expect(buildPlan(s, ref, DEFAULT_COSTS).method).toBe('empty')
  })

  it('two contracts to one destination give one drop stop with both lines', () => {
    const s = stateOf([contract('c1', [obj('o1', 'A', 'B', 4)]), contract('c2', [obj('o2', 'A', 'B', 8)])])
    const plan = buildPlan(s, ref, DEFAULT_COSTS)
    expect(order(plan)).toEqual(['A', 'B'])
    expect(plan.stops[0].picks.map((l) => l.objectiveId)).toEqual(['o1', 'o2'])
    expect(plan.stops[1].drops.map((l) => [l.contractId, l.scu])).toEqual([['c1', 4], ['c2', 8]])
    expect(plan.stops[1].loadAfter).toBe(0)
    expect(plan.nextStop).toBe(plan.stops[0])
    expect(plan.stopCount).toBe(2)
    expect(plan.travelGm).toBeCloseTo(10, 9)
    expect(plan.stops[0].legGm).toBe(0)
    expect(plan.stops[1].legGm).toBeCloseTo(10, 9)
    expect(plan.capacity).toBe(100)
  })

  it('lists unmatched objectives and keeps them out of the stops', () => {
    const s = stateOf([contract('c1', [obj('o1', 'A', null, 4), obj('o2', null, 'B', 4), obj('o3', 'A', 'C', 2)])])
    const plan = buildPlan(s, ref, DEFAULT_COSTS)
    expect(plan.unmatched).toEqual([
      { contractId: 'c1', objectiveId: 'o1', field: 'destination', raw: 'Elsewhere' },
      { contractId: 'c1', objectiveId: 'o2', field: 'pickup', raw: 'Nowhere' }
    ])
    const used = plan.stops.flatMap((x) => [...x.picks, ...x.drops].map((l) => l.objectiveId))
    expect(new Set(used)).toEqual(new Set(['o3']))
  })

  it('cargo already aboard becomes a drop-only job even without a known pickup', () => {
    const s = stateOf([contract('c1', [obj('o1', null, 'B', 6)])], { aboard: { o1: 6 } })
    const plan = buildPlan(s, ref, DEFAULT_COSTS)
    expect(plan.unmatched).toEqual([])
    expect(plan.stops.map((x) => [x.locationId, x.drops.length, x.picks.length])).toEqual([['B', 1, 0]])
  })

  it('remaining SCU excludes delivered and aboard', () => {
    const s = stateOf([contract('c1', [obj('o1', 'A', 'B', 20)])], { aboard: { o1: 4 }, delivered: { o1: 6 } })
    const plan = buildPlan(s, ref, DEFAULT_COSTS)
    const drop = plan.stops.flatMap((x) => x.drops).reduce((a, l) => a + l.scu, 0)
    expect(drop).toBe(14)
  })

  it('without a ship the plan has no capacity limit and no hold flags', () => {
    const s = stateOf([contract('c1', [obj('o1', 'A', 'B', 500)])], { shipName: null })
    const plan = buildPlan(s, ref, DEFAULT_COSTS)
    expect(plan.capacity).toBeNull()
    expect(plan.unfittable).toEqual([])
    expect(plan.stops.every((x) => x.loadPct === 0 && x.flags.length === 0)).toBe(true)
    expect(plan.stops[0].loadAfter).toBe(500)
  })

  it('flags cargo whose box is larger than the hold', () => {
    const s = stateOf([contract('c1', [obj('o1', 'A', 'B', 16)], { maxBoxSize: 16 })], { shipName: 'Small' })
    const plan = buildPlan(s, ref, DEFAULT_COSTS)
    expect(plan.unfittable).toEqual([{ contractId: 'c1', objectiveId: 'o1', commodity: 'Iron', scu: 16, boxes: [16] }])
    expect(plan.stops).toEqual([])
    expect(plan.method).toBe('empty')
  })

  it('carries an objective larger than the hold in several passes', () => {
    const s = stateOf([contract('c1', [obj('o1', 'A', 'B', 24)], { maxBoxSize: 8 })], { shipName: 'Small' })
    const plan = buildPlan(s, ref, DEFAULT_COSTS)
    expect(plan.unfittable).toEqual([])
    expect(plan.stops.every((x) => x.loadAfter <= 8)).toBe(true)
    expect(plan.stops.flatMap((x) => x.drops).reduce((a, l) => a + l.scu, 0)).toBe(24)
    expect(plan.stops.filter((x) => x.locationId === 'A').length).toBeGreaterThan(1)
  })

  it('limits the box size to the contract limit', () => {
    const s = stateOf([contract('c1', [obj('o1', 'A', 'B', 32)], { maxBoxSize: 4 })])
    const plan = buildPlan(s, ref, DEFAULT_COSTS)
    expect(plan.stops[0].picks[0].boxes).toEqual(new Array(8).fill(4))
  })

  it('limits the box size to the largest container the ship takes', () => {
    const s = stateOf([contract('c1', [obj('o1', 'A', 'B', 32)])], { shipName: 'Narrow' })
    const plan = buildPlan(s, ref, DEFAULT_COSTS)
    expect(plan.unfittable).toEqual([])
    expect(plan.stops[0].picks[0].boxes.every((b) => b <= 8)).toBe(true)
  })

  it('absorbs new stops into a manual order at their cheapest position', () => {
    // manual order A, D; the new objective needs B and C, which lie between A and D
    const s = stateOf([contract('c1', [obj('o1', 'A', 'D', 4), obj('o2', 'B', 'C', 2)])], {
      manualOrder: ['A', 'D']
    })
    const plan = buildPlan(s, ref, DEFAULT_COSTS)
    expect(plan.method).toBe('manual')
    expect(order(plan)).toEqual(['A', 'B', 'C', 'D'])
  })

  it('keeps the relative order of existing manual entries and drops entries with nothing to do', () => {
    const s = stateOf([contract('c1', [obj('o1', 'A', 'D', 4)])], { manualOrder: ['D', 'E', 'A'] })
    const plan = buildPlan(s, ref, DEFAULT_COSTS)
    expect(plan.method).toBe('manual')
    // E has no event; D stays before A as the user ordered, so the cargo cannot be delivered
    expect(order(plan)).toEqual(['D', 'A'])
    expect(plan.unfittable.map((l) => l.objectiveId)).toEqual(['o1'])
  })

  it('inserts every needed location when the manual order has none of them', () => {
    const s = stateOf([contract('c1', [obj('o1', 'A', 'B', 4)])], { manualOrder: ['E'] })
    const plan = buildPlan(s, ref, DEFAULT_COSTS)
    expect(plan.method).toBe('manual')
    expect(order(plan)).toEqual(['A', 'B'])
  })

  it('never inserts a new destination before its own pickup', () => {
    const s = stateOf([contract('c1', [obj('o1', 'A', 'B', 4)])], { manualOrder: ['E'], currentLocation: 'D' })
    const plan = buildPlan(s, ref, DEFAULT_COSTS)
    expect(order(plan)).toEqual(['A', 'B'])
    expect(plan.unfittable).toEqual([])
  })

  it('never inserts a new pickup after an existing destination of its job', () => {
    const s = stateOf([contract('c1', [obj('o1', 'A', 'B', 4)])], { manualOrder: ['B'], currentLocation: 'D' })
    const plan = buildPlan(s, ref, DEFAULT_COSTS)
    expect(order(plan)).toEqual(['A', 'B'])
    expect(plan.unfittable).toEqual([])
  })

  it('reports both fields when pickup and destination are unknown', () => {
    const s = stateOf([contract('c1', [obj('o1', null, null, 4)])])
    expect(buildPlan(s, ref, DEFAULT_COSTS).unmatched.map((u) => u.field)).toEqual(['destination', 'pickup'])
  })

  it('delivers aboard cargo larger than the hold instead of flagging it', () => {
    const s = stateOf([contract('c1', [obj('o1', null, 'B', 16)])], { shipName: 'Small', aboard: { o1: 16 } })
    const plan = buildPlan(s, ref, DEFAULT_COSTS)
    expect(plan.unfittable).toEqual([])
    expect(order(plan)).toEqual(['B'])
  })

  it('skips a fully delivered objective without listing it as unmatched', () => {
    const s = stateOf([contract('c1', [obj('o1', null, null, 4)])], { delivered: { o1: 4 } })
    const plan = buildPlan(s, ref, DEFAULT_COSTS)
    expect(plan.method).toBe('empty')
    expect(plan.unmatched).toEqual([])
  })

  it('lists an objective once in unfittable', () => {
    const s = stateOf([contract('c1', [obj('o1', 'A', 'B', 32)], { maxBoxSize: 16 })], { shipName: 'Small' })
    const plan = buildPlan(s, ref, DEFAULT_COSTS)
    expect(plan.unfittable).toEqual([{ contractId: 'c1', objectiveId: 'o1', commodity: 'Iron', scu: 32, boxes: [16, 16] }])
  })

  it('an empty manual order means automatic planning', () => {
    const s = stateOf([contract('c1', [obj('o1', 'A', 'B', 4)])], { manualOrder: [] })
    expect(buildPlan(s, ref, DEFAULT_COSTS).method).not.toBe('manual')
  })

  it('flags near-full at or above the threshold', () => {
    const s = stateOf([contract('c1', [obj('o1', 'A', 'B', 9)])], { shipName: 'Tiny' })
    const plan = buildPlan(s, ref, DEFAULT_COSTS)
    expect(plan.stops[0].loadPct).toBeCloseTo(0.9, 9)
    expect(plan.stops[0].flags).toEqual(['near-full'])
    expect(plan.stops[1].flags).toEqual([])
  })

  it('flags a lightly loaded or mid-route empty hold as near-empty, but not an empty hold at the end', () => {
    // 10 of 100 SCU leaves A at 10 %: near-empty. The hold is empty at B, the last stop: no flag.
    const light = buildPlan(stateOf([contract('c1', [obj('o1', 'A', 'B', 10)])]), ref, DEFAULT_COSTS)
    expect(light.stops[0].flags).toEqual(['near-empty'])
    expect(light.stops[1].loadAfter).toBe(0)
    expect(light.stops[1].flags).toEqual([])
    // two separate legs with a manual order: the hold is empty at B, which is not the last stop
    const split = buildPlan(
      stateOf([contract('c1', [obj('o1', 'A', 'B', 50), obj('o2', 'C', 'D', 50)])], { manualOrder: ['A', 'B', 'C', 'D'] }),
      ref,
      DEFAULT_COSTS
    )
    expect(order(split)).toEqual(['A', 'B', 'C', 'D'])
    expect(split.stops[1].loadAfter).toBe(0)
    expect(split.stops[1].flags).toEqual(['near-empty'])
    expect(split.stops[3].flags).toEqual([])
  })

  it('honours elevator overrides in both directions', () => {
    const base = stateOf([contract('c1', [obj('o1', 'A', 'B', 4)])])
    expect(buildPlan(base, ref, DEFAULT_COSTS).stops[1].hasElevator).toBe(true)
    const off = { ...base, elevatorOverrides: { B: false } }
    expect(buildPlan(off, ref, DEFAULT_COSTS).stops[1].hasElevator).toBe(false)
    const on = stateOf([contract('c1', [obj('o1', 'A', 'E', 4)])], { elevatorOverrides: { E: true } })
    expect(buildPlan(on, ref, DEFAULT_COSTS).stops[1].hasElevator).toBe(true)
  })

  it('starts at the earliest-accepted pickup when the ship location is unknown', () => {
    const s = stateOf(
      [
        contract('late', [obj('o2', 'D', 'C', 2)], { acceptedAt: '2026-11-26T12:00:00Z' }),
        contract('early', [obj('o1', 'B', 'C', 2)], { acceptedAt: '2026-11-26T09:00:00Z' })
      ],
      { currentLocation: null }
    )
    const plan = buildPlan(s, ref, DEFAULT_COSTS)
    expect(plan.stops[0].locationId).toBe('B')
    expect(plan.stops[0].legGm).toBe(0)
  })
})

describe('buildPlan performance', () => {
  it('plans 10 contracts on real Pyro locations in under 200 ms', () => {
    const data = loadReferenceData(resolve(__dirname, '../../../data/reference'))
    const pyro = data.locations.filter((l) => l.system === 'pyro' && l.pos !== null)
    let seed = 12345
    const rand = (n: number): number => {
      seed = (seed * 1664525 + 1013904223) % 4294967296
      return Math.floor((seed / 4294967296) * n)
    }
    const contracts = Array.from({ length: 10 }, (_, i) => {
      const from = pyro[rand(pyro.length)]
      let to = pyro[rand(pyro.length)]
      if (to.id === from.id) to = pyro[(pyro.indexOf(to) + 1) % pyro.length]
      return contract(`c${i}`, [obj(`o${i}`, from.id, to.id, 8 + rand(40))])
    })
    const s = stateOf(contracts, { shipName: 'Drake Caterpillar', currentLocation: pyro[0].id })
    buildPlan(s, data, DEFAULT_COSTS)
    const t0 = performance.now()
    const plan = buildPlan(s, data, DEFAULT_COSTS)
    const ms = performance.now() - t0
    expect(plan.stops.length).toBeGreaterThan(0)
    expect(ms).toBeLessThan(200)
  })
})
