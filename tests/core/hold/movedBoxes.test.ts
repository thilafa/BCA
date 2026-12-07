// Spec 2026-12-05 reader-asks §7.1: boxes the owner moved stay the reference through replanning.
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { loadReferenceData } from '@core/data/load'
import type { Location, ReferenceData } from '@core/data/reference'
import { buildHoldView } from '@core/hold/routeHold'
import type { BoxPlacement, HoldView } from '@core/hold/types'
import type { Command, ManualContract } from '@core/model/commands'
import { lostSpotLine, Store } from '@core/model/store'
import { emptyState, type AppState, type Contract, type Objective, type PickupLeg } from '@core/model/types'
import { buildPlan } from '@core/plan/buildPlan'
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
/** real ships and grids, plus 'Snug': one 2x4x2 bay, room for a single 16 SCU box */
const ref: ReferenceData = {
  ...real,
  locations,
  locationById: new Map(locations.map((l) => [l.id, l])),
  ships: [...real.ships, { name: 'Snug', scu: 16, containerSizes: [16] }],
  holdData: {
    grids: {
      ships: {
        ...(real.holdData.grids as { ships: Record<string, unknown> }).ships,
        Snug: { layout: 'sccargo', grids: [{ id: 'bay', name: 'Bay', x: 0, y: 0, z: 0, w: 2, l: 4, h: 2, scu: 16 }] }
      }
    },
    faces: real.holdData.faces
  }
}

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
const lostLines = (store: Store): string[] => store.state.parseWarnings.map((w) => w.line).filter((l) => l.includes('LOST THEIR SPOT'))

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

  it('a pin unhonored only because a box aboard holds its spot stays, counted on every plan, and applies again once the spot is free', () => {
    // o1 is aboard (to C) without a spot; o2 loads at B (to C), pinned at the front of large-c2
    const spot = (boxId: string, x = 0): BoxPlacement => ({ boxId, bayId: 'large-c2', x, y: 0, z: 0, w: 2, l: 8, h: 2, rotated: false })
    const store = storeOf(stateOf([contract('c1', [obj('o1', 'A', 'C', 32)]), contract('c2', [obj('o2', 'B', 'C', 32)])], { aboard: { o1: 32 } }))
    dispatch(store, move(spot('o2~p0#0')))
    expect(plannedAt(store.plan.hold, 'o2~p0#0')).toBe(where(spot('x')))
    expect(noLongerValid(store.plan.hold)).toEqual([])
    // the owner puts o1's real box there: it stays aboard while o2 loads, so the pin cannot apply in this plan
    dispatch(store, move(spot('o1#0')))
    expect(store.state.boxPlacements['o1#0']).toEqual(spot('o1#0'))
    expect(noLongerValid(store.plan.hold)).toEqual(['1 PLACEMENT NO LONGER VALID'])
    expect(store.state.boxPins).toEqual({ 'o2~p0#0': spot('o2~p0#0') })
    expect(store.plan.hold.droppedPins).toBeUndefined()
    // still unhonored on the next plan: counted again, still kept
    dispatch(store, { type: 'location.setCurrent', origin: 'user', id: 'A' })
    expect(noLongerValid(store.plan.hold)).toEqual(['1 PLACEMENT NO LONGER VALID'])
    expect(store.state.boxPins).toEqual({ 'o2~p0#0': spot('o2~p0#0') })
    // o1's box moves away: the pin applies again
    dispatch(store, move(spot('o1#0', 4)))
    expect(plannedAt(store.plan.hold, 'o2~p0#0')).toBe(where(spot('x')))
    expect(noLongerValid(store.plan.hold)).toEqual([])
  })

  it('a pin stacked on a box that drops at C survives a reroute that drops its carrier first, and applies again after a reroute back', () => {
    // o1's 32 is aboard (to C) on the floor of large-c2; o2's 16 loads at A (to B), pinned on top of it
    const carrier: BoxPlacement = { boxId: 'o1#0', bayId: 'large-c2', x: 0, y: 0, z: 0, w: 2, l: 8, h: 2, rotated: false }
    const store = storeOf(stateOf([contract('c1', [obj('o1', 'A', 'C', 32)]), contract('c2', [obj('o2', 'A', 'B', 16)])], { aboard: { o1: 32 } }))
    dispatch(store, move(carrier))
    expect(store.plan.stops.map((s) => s.locationId)).toEqual(['A', 'B', 'C'])
    const pin: BoxPlacement = { boxId: 'o2~p0#0', bayId: 'large-c2', x: 0, y: 2, z: 0, w: 2, l: 4, h: 2, rotated: false }
    dispatch(store, move(pin))
    expect(plannedAt(store.plan.hold, 'o2~p0#0')).toBe(where(pin))
    expect(noLongerValid(store.plan.hold)).toEqual([])
    // A, C, B: the carrier leaves at C while o2 stays aboard until B, so the pin is not carried for its whole stay
    dispatch(store, { type: 'route.setManualOrder', origin: 'user', order: ['A', 'C', 'B'] })
    expect(store.plan.stops.map((s) => s.locationId)).toEqual(['A', 'C', 'B'])
    expect(plannedAt(store.plan.hold, 'o2~p0#0')).not.toBe(where(pin))
    expect(noLongerValid(store.plan.hold)).toEqual(['1 PLACEMENT NO LONGER VALID'])
    expect(store.state.boxPins['o2~p0#0']).toEqual(pin)
    // back to A, B, C: honored again
    dispatch(store, { type: 'route.setManualOrder', origin: 'user', order: ['A', 'B', 'C'] })
    expect(plannedAt(store.plan.hold, 'o2~p0#0')).toBe(where(pin))
    expect(noLongerValid(store.plan.hold)).toEqual([])
    expect(store.state.boxPins['o2~p0#0']).toEqual(pin)
  })

  it('a pin whose bay is gone, or whose spot no longer fits its box, leaves boxPins when the store is built, and is reported', () => {
    // as after a reference-data update: a pin in a bay the ship no longer has, and one at a 16 SCU box's extents for a 32
    const gone: BoxPlacement = { boxId: 'o1~p0#0', bayId: 'no-such-bay', x: 0, y: 0, z: 0, w: 2, l: 8, h: 2, rotated: false }
    const misfit: BoxPlacement = { boxId: 'o2~p0#0', bayId: 'large-c2', x: 0, y: 0, z: 0, w: 2, l: 4, h: 2, rotated: false }
    const store = storeOf(stateOf([contract('c1', [obj('o1', 'A', 'C', 32)]), contract('c2', [obj('o2', 'A', 'B', 32)])], {
      boxPins: { 'o1~p0#0': gone, 'o2~p0#0': misfit }
    }))
    expect(store.state.boxPins).toEqual({})
    expect(lostLines(store)).toEqual(['2 MOVED BOXES LOST THEIR SPOT'])
    expect(store.plan.hold.droppedPins).toBeUndefined()
    expect(noLongerValid(store.plan.hold)).toEqual([])
  })

  it('a pinned box whose leg shrinks below it is reported once and leaves boxPins (never dropped silently)', () => {
    // A holds 28 = 24 (~p0#0) + 4 (~p0#1); the 24 is pinned, then only 4 is there: the 24 is gone
    const legs: PickupLeg[] = [
      { id: 'o1~p0', location: 'A', rawLocation: 'A', scu: 28, source: 'user' },
      { id: 'o1~p1', location: 'B', rawLocation: 'B', scu: null, source: 'user' }
    ]
    const store = storeOf(stateOf([contract('c1', [obj('o1', 'A', 'C', 40, legs)])]))
    dispatch(store, move(freeSpot(store.plan.hold, 'o1~p0#0')))
    dispatch(store, { type: 'leg.setScu', origin: 'user', objectiveId: 'o1', legId: 'o1~p0', scu: 4 })
    expect(lostLines(store)).toEqual(['1 MOVED BOX LOST THEIR SPOT'])
    expect(noLongerValid(store.plan.hold)).toEqual([])
    expect(store.state.boxPins).toEqual({})
    expect(store.state.lostPins).toBeUndefined()
    dispatch(store, { type: 'location.setElevatorOverride', origin: 'user', id: 'D', value: true })
    expect(lostLines(store)).toEqual(['1 MOVED BOX LOST THEIR SPOT'])
  })

  it('a pinned box whose size no longer exists in the new split is reported', () => {
    // 40 = 32 + 8 (pinned); at 48 = 32 + 16 there is no 8
    const store = storeOf(stateOf([contract('c1', [obj('o1', 'A', 'C', 40)])]))
    dispatch(store, move(freeSpot(store.plan.hold, 'o1~p0#1')))
    dispatch(store, { type: 'field.edit', origin: 'user', contractId: 'c1', objectiveId: 'o1', field: 'scuTotal', value: 48 })
    expect(lostLines(store)).toEqual(['1 MOVED BOX LOST THEIR SPOT'])
    expect(store.state.boxPins).toEqual({})
  })

  it('a pinned box that comes aboard is not counted', () => {
    // 40 = 32 + 8 (pinned); the log picks up 8 without naming boxes: the pinned 8 came aboard
    const store = storeOf(stateOf([contract('c1', [obj('o1', 'A', 'C', 40)])]))
    dispatch(store, move(freeSpot(store.plan.hold, 'o1~p0#1')))
    dispatch(store, { type: 'cargo.pickedUp', origin: 'log', objectiveId: 'o1', scu: 8 })
    expect(store.state.aboard['o1']).toBe(8)
    expect(noLongerValid(store.plan.hold)).toEqual([])
  })

  it('a pickup at another leg never covers a pinned box whose leg shrank: reported once and removed', () => {
    // 64 = A 32 known + B deduced 32 (~p1#0, pinned); 40 collected at A leaves 24 for B: B's 32 no longer exists
    const legs: PickupLeg[] = [
      { id: 'o1~p0', location: 'A', rawLocation: 'A', scu: 32, source: 'user' },
      { id: 'o1~p1', location: 'B', rawLocation: 'B', scu: null, source: 'user' }
    ]
    const store = storeOf(stateOf([contract('c1', [obj('o1', 'A', 'C', 64, legs)])]))
    dispatch(store, move(freeSpot(store.plan.hold, 'o1~p1#0')))
    expect(Object.keys(store.state.boxPins)).toEqual(['o1~p1#0'])
    dispatch(store, { type: 'cargo.pickedUp', origin: 'user', objectiveId: 'o1', legId: 'o1~p0', scu: 40 })
    expect(store.plan.hold.boxSizes['o1~p1']).toEqual([24])
    expect(lostLines(store)).toEqual(['1 MOVED BOX LOST THEIR SPOT'])
    expect(store.state.boxPins).toEqual({})
    dispatch(store, { type: 'location.setElevatorOverride', origin: 'user', id: 'D', value: true })
    expect(lostLines(store)).toEqual(['1 MOVED BOX LOST THEIR SPOT'])
  })

  it('a pin follows its box when a pickup is added (leg.add)', () => {
    // 64 at A = 32 (~p0#0) + 32 (~p0#1, pinned); with a second pickup A is estimated at 32: the pinned box is ~p0#0
    const store = storeOf(stateOf([contract('c1', [obj('o1', 'A', 'C', 64)])]))
    const pin = freeSpot(store.plan.hold, 'o1~p0#1')
    dispatch(store, move(pin))
    dispatch(store, { type: 'leg.add', origin: 'user', objectiveId: 'o1', location: 'B' })
    expect(store.state.boxPins).toEqual({ 'o1~p0#0': { ...pin, boxId: 'o1~p0#0' } })
    expect(plannedAt(store.plan.hold, 'o1~p0#0')).toBe(where(pin))
    expect(noLongerValid(store.plan.hold)).toEqual([])
  })

  it('a pin follows its box when another pickup is removed (leg.remove)', () => {
    // A 32 known, B deduced 8 (~p1#0, pinned); without A, B holds 40 = 32 + 8: the pinned 8 is ~p1#1
    const legs: PickupLeg[] = [
      { id: 'o1~p0', location: 'A', rawLocation: 'A', scu: 32, source: 'user' },
      { id: 'o1~p1', location: 'B', rawLocation: 'B', scu: null, source: 'user' }
    ]
    const store = storeOf(stateOf([contract('c1', [obj('o1', 'A', 'C', 40, legs)])]))
    const pin = freeSpot(store.plan.hold, 'o1~p1#0')
    dispatch(store, move(pin))
    dispatch(store, { type: 'leg.remove', origin: 'user', objectiveId: 'o1', legId: 'o1~p0' })
    expect(store.state.boxPins).toEqual({ 'o1~p1#1': { ...pin, boxId: 'o1~p1#1' } })
    expect(plannedAt(store.plan.hold, 'o1~p1#1')).toBe(where(pin))
    expect(noLongerValid(store.plan.hold)).toEqual([])
  })

  it('UNDO of a later, unrelated command does not bring a dropped pin back', () => {
    const store = storeOf(stateOf([contract('c1', [obj('o1', 'A', 'C', 40)])]))
    dispatch(store, move(freeSpot(store.plan.hold, 'o1~p0#1')))
    // N drops the pin (40 = 32 + 8, at 48 there is no 8); N+1, unrelated, is undone: N replays
    dispatch(store, { type: 'field.edit', origin: 'user', contractId: 'c1', objectiveId: 'o1', field: 'scuTotal', value: 48 })
    expect(store.state.boxPins).toEqual({})
    dispatch(store, { type: 'location.setElevatorOverride', origin: 'user', id: 'D', value: true })
    expect(store.undo()).toBe(true)
    expect(store.state.boxPins).toEqual({})
    expect(store.plan.hold.droppedPins).toBeUndefined()
    expect(noLongerValid(store.plan.hold)).toEqual([])
  })

  it('a pin dropped for good is a LOG WARNINGS line that stays until DISMISS, once through UNDO and replay', () => {
    const store = storeOf(stateOf([contract('c1', [obj('o1', 'A', 'C', 40)])]))
    dispatch(store, move(freeSpot(store.plan.hold, 'o1~p0#1')))
    dispatch(store, { type: 'field.edit', origin: 'user', contractId: 'c1', objectiveId: 'o1', field: 'scuTotal', value: 48 })
    expect(store.state.parseWarnings).toEqual([{ line: lostSpotLine(1), at: NOW }])
    // the next, unrelated command keeps it; its UNDO replays the drop without adding it twice
    dispatch(store, { type: 'location.setElevatorOverride', origin: 'user', id: 'D', value: true })
    expect(lostLines(store)).toEqual(['1 MOVED BOX LOST THEIR SPOT'])
    expect(store.undo()).toBe(true)
    expect(lostLines(store)).toEqual(['1 MOVED BOX LOST THEIR SPOT'])
    // DISMISS clears it, and an UNDO of a later command does not bring it back
    dispatch(store, { type: 'parse.warnings.dismiss', origin: 'user' })
    expect(store.state.parseWarnings).toEqual([])
    dispatch(store, { type: 'location.setElevatorOverride', origin: 'user', id: 'D', value: true })
    expect(store.undo()).toBe(true)
    expect(store.state.parseWarnings).toEqual([])
  })

  it('the line counts every pin a command drops, pluralised', () => {
    expect(lostSpotLine(1)).toBe('1 MOVED BOX LOST THEIR SPOT')
    expect(lostSpotLine(3)).toBe('3 MOVED BOXES LOST THEIR SPOT')
  })

  it('a pinned box the excess over the ship sends off the grid keeps its pin', () => {
    // the route never loads past the ship's SCU, so the excess comes from a route planned on a C2 replayed on
    // Snug (16 SCU): o1 (pinned, delivered first) and o2 both load at A, and o1 goes off the grid until B
    const pinAt: BoxPlacement = { boxId: 'o1~p0#0', bayId: 'bay', x: 0, y: 0, z: 0, w: 2, l: 4, h: 2, rotated: false }
    const state = stateOf([contract('c1', [obj('o1', 'A', 'B', 16)]), contract('c2', [obj('o2', 'A', 'C', 16)])], { boxPins: { 'o1~p0#0': pinAt } })
    const route = buildPlan(state, ref, DEFAULT_COSTS)
    const hold = buildHoldView(route, { ...state, shipName: 'Snug' }, ref)
    const atA = hold.steps[0]!
    expect(atA.load).toEqual(['o1~p0#0', 'o2~p0#0'])
    expect(atA.offGrid.map((p) => p.boxId)).toEqual(['o1~p0#0'])
    expect(hold.droppedPins).toBeUndefined()
    expect(noLongerValid(hold)).toEqual([])
  })
})
