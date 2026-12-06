// Spec 2026-12-05 reader-asks §7.1: boxes the owner moved stay the reference through replanning.
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { loadReferenceData } from '@core/data/load'
import type { Location, ReferenceData } from '@core/data/reference'
import type { BoxPlacement, HoldView } from '@core/hold/types'
import type { Command, ManualContract } from '@core/model/commands'
import { Store } from '@core/model/store'
import { emptyState, type AppState, type Contract, type Objective, type PickupLeg } from '@core/model/types'
import { DEFAULT_COSTS } from '@core/plan/travel'
import { objective } from '../../builders'

const real = loadReferenceData(resolve(__dirname, '../../../data/reference'))
const C2 = 'Crusader C2 Hercules Starlifter'
const NOW = '2026-12-05T11:00:00Z'

const GM = 1e9
const loc = (id: string, x: number): Location => ({
  id, name: `${id} Station`, system: 'stanton', pos: { x: x * GM, y: 0, z: 0 }, body: null, maxContainerSize: 32,
  hasElevator: true, isCity: false, isGateway: false, aliases: []
})
const locations = [loc('A', 0), loc('B', 10), loc('C', 20), loc('D', 30)]
const ref: ReferenceData = { ...real, locations, locationById: new Map(locations.map((l) => [l.id, l])) }

const obj = (id: string, pickup: string, destination: string, scuTotal: number, pickups?: PickupLeg[]): Objective =>
  objective({ id, scuTotal, pickup, rawPickup: pickup, destination, rawDestination: destination, pickups })
const contract = (id: string, objectives: Objective[], opts: Partial<Contract> = {}): Contract => ({
  id, title: id, status: 'active', origin: 'user', acceptedAt: '2026-12-05T10:00:00Z', reward: null,
  maxBoxSize: null, objectives, provenance: {}, conflicts: [], ...opts
})
const stateOf = (contracts: Contract[], opts: Partial<AppState> = {}): AppState => ({
  ...emptyState(),
  contracts: Object.fromEntries(contracts.map((c) => [c.id, c])),
  shipName: C2,
  currentLocation: 'A',
  ...opts
})
const storeOf = (state: AppState): Store => new Store(state, ref, DEFAULT_COSTS, () => NOW)
const move = (placement: BoxPlacement): Command => ({ type: 'box.move', origin: 'user', placement })
const dispatch = (store: Store, cmd: Command): void => {
  const r = store.dispatch(cmd)
  if (!r.ok) throw new Error(r.error)
}
const where = (p: BoxPlacement | undefined): string | undefined => p && `${p.bayId}:${p.x},${p.y},${p.z}`
/** where the plan puts a box at the stop that loads it */
function plannedAt(hold: HoldView, boxId: string): string | undefined {
  const step = hold.steps.find((s) => s.load.includes(boxId))
  return where(step?.placements.find((p) => p.boxId === boxId))
}

/** the first floor spot of the box's bay, away from its planned one, clear of every other box planned at that stop */
function freeSpot(hold: HoldView, boxId: string): BoxPlacement {
  const step = hold.steps.find((s) => s.load.includes(boxId))!
  const at = step.placements.find((p) => p.boxId === boxId)!
  const bay = hold.hold!.bays.find((b) => b.id === at.bayId)!
  const others = step.placements.filter((p) => p.boxId !== boxId && p.bayId === at.bayId)
  const clash = (p: BoxPlacement): boolean =>
    others.some((o) => p.x < o.x + o.w && o.x < p.x + p.w && p.y < o.y + o.h && o.y < p.y + p.h && p.z < o.z + o.l && o.z < p.z + p.l)
  for (let z = bay.l - at.l; z >= 0; z--)
    for (let x = bay.w - at.w; x >= 0; x--) {
      const p = { ...at, x, y: 0, z }
      if ((x !== at.x || z !== at.z || at.y !== 0) && !clash(p)) return p
    }
  throw new Error('no free spot')
}

const noLongerValid = (hold: HoldView): string[] => hold.warnings.filter((w) => w.includes('NO LONGER VALID'))

describe('moved boxes survive replanning (§7.1)', () => {
  it('a pin survives adding a contract', () => {
    const store = storeOf(stateOf([contract('c1', [obj('o1', 'A', 'C', 32)])]))
    const pin = freeSpot(store.plan.hold, 'o1~p0#0')
    dispatch(store, move(pin))
    const added: ManualContract = {
      ...contract('c2', []),
      objectives: [obj('o2', 'A', 'B', 48)]
    }
    dispatch(store, { type: 'contract.manual', origin: 'user', contract: added })
    // the new cargo loads with it, at the same stop
    expect(store.plan.hold.steps[0]!.load).toEqual(expect.arrayContaining(['o1~p0#0', 'o2~p0#0']))
    expect(store.state.boxPins['o1~p0#0']).toEqual(pin)
    expect(plannedAt(store.plan.hold, 'o1~p0#0')).toBe(where(pin))
    expect(noLongerValid(store.plan.hold)).toEqual([])
  })

  it('a pin survives a reroute', () => {
    const store = storeOf(stateOf([contract('c1', [obj('o1', 'A', 'C', 32)]), contract('c2', [obj('o2', 'A', 'B', 16)])]))
    expect(store.plan.stops.map((s) => s.locationId)).toEqual(['A', 'B', 'C'])
    const pin = freeSpot(store.plan.hold, 'o1~p0#0')
    dispatch(store, move(pin))
    dispatch(store, { type: 'route.setManualOrder', origin: 'user', order: ['A', 'C', 'B'] })
    expect(store.plan.stops.map((s) => s.locationId)).toEqual(['A', 'C', 'B'])
    expect(store.state.boxPins['o1~p0#0']).toEqual(pin)
    expect(plannedAt(store.plan.hold, 'o1~p0#0')).toBe(where(pin))
    expect(noLongerValid(store.plan.hold)).toEqual([])
  })

  it('a pin survives a scuTotal edit that re-keys its box', () => {
    // 40 waiting = 32 (~p0#0) + 8 (~p0#1); at 72 = 32 + 32 + 8, the 8 is ~p0#2
    const store = storeOf(stateOf([contract('c1', [obj('o1', 'A', 'C', 40)])]))
    const pin = freeSpot(store.plan.hold, 'o1~p0#1')
    dispatch(store, move(pin))
    dispatch(store, { type: 'field.edit', origin: 'user', contractId: 'c1', objectiveId: 'o1', field: 'scuTotal', value: 72 })
    expect(store.state.boxPins).toEqual({ 'o1~p0#2': { ...pin, boxId: 'o1~p0#2' } })
    expect(plannedAt(store.plan.hold, 'o1~p0#2')).toBe(where(pin))
  })

  it('a pin survives a pickup amount entered before anything is collected there (SCU HERE?), on the same physical box', () => {
    // o1 40 SCU from two pickups: A holds 28 = 24 (~p0#0) + 4 (~p0#1), B the rest; the 4 is pinned
    const legs: PickupLeg[] = [
      { id: 'o1~p0', location: 'A', rawLocation: 'A', scu: 28, source: 'user' },
      { id: 'o1~p1', location: 'B', rawLocation: 'B', scu: null, source: 'user' }
    ]
    const store = storeOf(stateOf([contract('c1', [obj('o1', 'A', 'C', 40, legs)])]))
    const pin = freeSpot(store.plan.hold, 'o1~p0#1')
    dispatch(store, move(pin))
    // at A only 4: the pinned 4 is the one box there, now ~p0#0
    dispatch(store, { type: 'leg.setScu', origin: 'user', objectiveId: 'o1', legId: 'o1~p0', scu: 4 })
    expect(store.state.boxPins).toEqual({ 'o1~p0#0': { ...pin, boxId: 'o1~p0#0' } })
    expect(plannedAt(store.plan.hold, 'o1~p0#0')).toBe(where(pin))
  })

  it('a pin whose spot is no longer legal is counted in the warning and leaves boxPins in the same command', () => {
    // o1 is aboard (to C) without a spot; o2 loads at B (to C), pinned at the front of large-c2
    const spot = (boxId: string): BoxPlacement => ({ boxId, bayId: 'large-c2', x: 0, y: 0, z: 0, w: 2, l: 8, h: 2, rotated: false })
    const store = storeOf(stateOf([contract('c1', [obj('o1', 'A', 'C', 32)]), contract('c2', [obj('o2', 'B', 'C', 32)])], { aboard: { o1: 32 } }))
    dispatch(store, move(spot('o2~p0#0')))
    expect(plannedAt(store.plan.hold, 'o2~p0#0')).toBe(where(spot('x')))
    expect(noLongerValid(store.plan.hold)).toEqual([])
    // the owner puts o1's real box there: it stays aboard while o2 loads, so the pin can no longer apply
    dispatch(store, move(spot('o1#0')))
    expect(store.state.boxPlacements['o1#0']).toEqual(spot('o1#0'))
    expect(noLongerValid(store.plan.hold)).toEqual(['1 PLACEMENT NO LONGER VALID'])
    expect(store.state.boxPins).toEqual({})
    // dropped once: the next command neither counts it again nor brings it back
    dispatch(store, { type: 'location.setCurrent', origin: 'user', id: 'A' })
    expect(noLongerValid(store.plan.hold)).toEqual([])
    expect(store.state.boxPins).toEqual({})
  })
})
