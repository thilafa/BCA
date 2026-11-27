import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { loadReferenceData } from '@core/data/load'
import type { Location, ReferenceData, Ship } from '@core/data/reference'
import type { Bay, BoxPlacement, HoldView } from '@core/hold/types'
import { applyCommand, type Command } from '@core/model/commands'
import { Store } from '@core/model/store'
import { emptyState } from '@core/model/types'
import type { AppState, Contract, Objective } from '@core/model/types'
import { buildPlan } from '@core/plan/buildPlan'
import { DEFAULT_COSTS } from '@core/plan/travel'
import { objective } from '../../builders'

const real = loadReferenceData(resolve(__dirname, '../../../data/reference'))
const C2 = 'Crusader C2 Hercules Starlifter'

const GM = 1e9
const loc = (id: string, x: number): Location => ({
  id, name: `${id} Station`, system: 'stanton', pos: { x: x * GM, y: 0, z: 0 }, body: null, maxContainerSize: 32,
  hasElevator: true, isCity: false, isGateway: false, aliases: []
})
const locations = [loc('A', 0), loc('B', 10), loc('C', 20)]
const extraShips: Ship[] = [
  { name: 'Hauler', scu: 100, containerSizes: [1, 2, 4, 8, 16, 24, 32] },
  { name: 'Shuttle', scu: 40, containerSizes: [1, 2, 4, 8, 16, 24, 32] },
  { name: 'Box', scu: 100, containerSizes: [16] },
  { name: 'Crate', scu: 100, containerSizes: [16] },
  { name: 'Snug', scu: 50, containerSizes: [16] }
]
/**
 * real ships and cargo grids, synthetic locations; 'Box' has one 2x4x2 bay (room for a single 16),
 * 'Crate' the same bay taking boxes up to 8 SCU (no 16 ever fits)
 */
const ref: ReferenceData = {
  ...real,
  locations,
  ships: [...real.ships, ...extraShips],
  locationById: new Map(locations.map((l) => [l.id, l])),
  holdData: {
    grids: {
      ships: {
        ...(real.holdData.grids as { ships: Record<string, unknown> }).ships,
        Box: { layout: 'sccargo', grids: [{ id: 'bay', name: 'Bay', x: 0, y: 0, z: 0, w: 2, l: 4, h: 2, scu: 16 }] },
        Crate: { layout: 'sccargo', grids: [{ id: 'bay', name: 'Bay', x: 0, y: 0, z: 0, w: 2, l: 4, h: 2, scu: 16, maxSize: 8 }] },
        Snug: { layout: 'sccargo', grids: [{ id: 'bay', name: 'Bay', x: 0, y: 0, z: 0, w: 2, l: 4, h: 2, scu: 16 }] }
      }
    },
    faces: real.holdData.faces
  }
}

const obj = (id: string, pickup: string, destination: string, scuTotal: number): Objective =>
  objective({ id, scuTotal, pickup, rawPickup: pickup, destination, rawDestination: destination })
const contract = (id: string, objectives: Objective[], opts: Partial<Contract> = {}): Contract => ({
  id, title: id, status: 'active', origin: 'user', acceptedAt: '2026-11-26T10:00:00Z', reward: null,
  maxBoxSize: null, objectives, provenance: {}, conflicts: [], ...opts
})
const stateOf = (contracts: Contract[], opts: Partial<AppState> = {}): AppState => ({
  ...emptyState(),
  contracts: Object.fromEntries(contracts.map((c) => [c.id, c])),
  shipName: C2,
  currentLocation: 'A',
  ...opts
})
function run(state: AppState, cmd: Command): AppState {
  const r = applyCommand(state, cmd, ref, '2026-11-26T11:00:00Z')
  if (!r.ok) throw new Error(r.error)
  return r.state
}
const bigBox = (boxId: string, x: number): BoxPlacement => ({ boxId, bayId: 'large-c2', x, y: 0, z: 0, w: 2, l: 8, h: 2, rotated: false })
const holdOf = (state: AppState): { hold: HoldView; stops: string[] } => {
  const plan = buildPlan(state, ref, DEFAULT_COSTS)
  return { hold: plan.hold, stops: plan.stops.map((s) => s.locationId) }
}

/** cells between a placed box and its bay's exit face */
function exitDistance(bay: Bay, p: BoxPlacement): number {
  const { axis, dir } = bay.exit
  if (axis === 'z') return dir === -1 ? p.z : bay.l - (p.z + p.l)
  return dir === -1 ? p.x : bay.w - (p.x + p.w)
}

describe('buildHoldView', () => {
  it('MISC Hull B: cargo is split only into box sizes with known dimensions, so every box gets a spot', () => {
    // Hull B lists 6 and 12 SCU containers; 28 SCU would otherwise be 16 + 12
    const state = stateOf([contract('c1', [obj('o1', 'A', 'B', 28), obj('o2', 'A', 'B', 6)])], { shipName: 'MISC Hull B' })
    const { hold } = holdOf(state)
    expect(hold.boxes.map((b) => b.size)).toEqual([16, 8, 4, 4, 2])
    expect(hold.steps[0]!.unplaced).toEqual([])
    expect(hold.warnings).toEqual([])
  })

  it('two-stop C2 run: loads at the pickup, unloads at the drop nearest the exit first, then top-down', () => {
    const state = stateOf([
      contract('c1', [obj('o1', 'A', 'B', 64)]),
      contract('c2', [obj('o2', 'A', 'B', 32)], { maxBoxSize: 4 })
    ])
    const { hold, stops } = holdOf(state)
    expect(stops).toEqual(['A', 'B'])
    expect(hold.warnings).toEqual([])
    expect(hold.hold?.ship).toBe(C2)
    const ids = ['o1~p0#0', 'o1~p0#1', ...Array.from({ length: 8 }, (_, k) => `o2~p0#${k}`)]
    expect(hold.boxes.map((b) => b.id)).toEqual(ids)
    expect(hold.boxes.map((b) => b.size)).toEqual([32, 32, 4, 4, 4, 4, 4, 4, 4, 4])
    expect(hold.boxSizes).toEqual({ o1: [], 'o1~p0': [32, 32], o2: [], 'o2~p0': [4, 4, 4, 4, 4, 4, 4, 4] })
    expect(hold.boxes.every((b) => b.destId === 'B')).toBe(true)
    expect(hold.steps.map((s) => s.stopIndex)).toEqual([0, 1])

    const [atA, atB] = hold.steps
    expect([...atA!.load].sort()).toEqual([...ids].sort())
    expect(atA!.unload).toEqual([])
    expect(atA!.unplaced).toEqual([])
    expect(atA!.placements.map((p) => p.boxId).sort()).toEqual([...ids].sort())

    expect(atB!.load).toEqual([])
    expect(atB!.placements).toEqual([])
    expect(atB!.unload.map((u) => u.order)).toEqual(ids.map((_, i) => i + 1))
    const bays = new Map(hold.hold!.bays.map((b) => [b.id, b]))
    const at = new Map(atA!.placements.map((p) => [p.boxId, p]))
    // [distance to the exit, minus the box top]: must rise along the unload order
    const keys = atB!.unload.map((u) => {
      const p = at.get(u.boxId)!
      return [exitDistance(bays.get(p.bayId)!, p), -(p.y + p.h)] as const
    })
    expect(new Set(keys.map(([d]) => d)).size).toBeGreaterThan(1)
    for (let i = 1; i < keys.length; i++) {
      const [d0, t0] = keys[i - 1]!
      const [d1, t1] = keys[i]!
      expect(d0 < d1 || (d0 === d1 && t0 <= t1)).toBe(true)
    }
  })

  it('aboard boxes with stored placements appear in current and keep their coordinates in every step', () => {
    const placed: BoxPlacement = { boxId: 'o1#0', bayId: 'large-c2', x: 0, y: 0, z: 0, w: 2, l: 8, h: 2, rotated: false }
    const state = stateOf([contract('c1', [obj('o1', 'A', 'C', 64)]), contract('c2', [obj('o2', 'B', 'C', 32)])], {
      aboard: { o1: 32 },
      boxPlacements: { 'o1#0': placed }
    })
    const { hold, stops } = holdOf(state)
    expect(stops).toEqual(['A', 'B', 'C'])
    expect(hold.warnings).toEqual([])
    expect(hold.current).toEqual([placed])
    expect(hold.steps[0]!.load).toEqual(['o1~p0#0'])
    expect(hold.steps[1]!.load).toEqual(['o2~p0#0'])
    for (const step of hold.steps.slice(0, 2)) expect(step.placements.find((p) => p.boxId === 'o1#0')).toEqual(placed)
    expect(hold.steps[2]!.unload.map((u) => u.boxId).sort()).toEqual(['o1#0', 'o1~p0#0', 'o2~p0#0'])
  })

  it('an aboard box without a placement is planned before the route and unloaded at its first stop', () => {
    const state = stateOf([contract('c1', [obj('o1', 'A', 'B', 16)])], { aboard: { o1: 16 }, currentLocation: 'A' })
    const { hold, stops } = holdOf(state)
    expect(stops).toEqual(['B'])
    expect(hold.current).toEqual([])
    expect(hold.steps[0]!.load).toEqual([])
    expect(hold.steps[0]!.unload).toEqual([{ boxId: 'o1#0', order: 1 }])
    expect(hold.steps[0]!.unplaced).toEqual([])
    expect(hold.warnings).toEqual([])
  })

  it('stale placements are not fixed and are counted in a warning', () => {
    const ended = contract('c9', [obj('o9', 'A', 'B', 32)], { status: 'completed' })
    const state = stateOf([contract('c1', [obj('o1', 'A', 'B', 64)]), ended], {
      aboard: { o1: 32 },
      boxPlacements: {
        // an ended contract's leftover is not counted
        'o9#0': { boxId: 'o9#0', bayId: 'large-c2', x: 6, y: 0, z: 0, w: 2, l: 8, h: 2, rotated: false },
        // wrong extents for a 32-SCU box
        'o1#0': { boxId: 'o1#0', bayId: 'large-c2', x: 0, y: 0, z: 0, w: 2, l: 2, h: 2, rotated: false },
        // o1#1 is not aboard (its 32 still waits at the pickup)
        'o1#1': { boxId: 'o1#1', bayId: 'large-c2', x: 4, y: 0, z: 0, w: 2, l: 8, h: 2, rotated: false }
      }
    })
    const { hold } = holdOf(state)
    expect(hold.current).toEqual([])
    expect(hold.warnings).toEqual(['2 PLACEMENTS NO LONGER VALID'])
    expect(hold.steps[0]!.load).toEqual(['o1~p0#0'])
    expect(hold.steps[0]!.placements.map((p) => p.boxId).sort()).toEqual(['o1#0', 'o1~p0#0'])
  })

  it('aboard and waiting SCU split on their own: the plan lines are exactly the hold boxes', () => {
    // 40 SCU with 8 aboard: aboard [8] = #0, waiting [32] = the leg's ~p0#0 — never a 32 counted aboard for 8 SCU
    const state = stateOf([contract('c1', [obj('o1', 'A', 'B', 40)])], { aboard: { o1: 8 } })
    const { hold, stops } = holdOf(state)
    expect(stops).toEqual(['A', 'B'])
    expect(hold.warnings).toEqual([])
    expect(hold.boxSizes).toEqual({ o1: [8], 'o1~p0': [32] })
    expect(hold.initial.placements.map((p) => p.boxId)).toEqual(['o1#0'])
    expect(hold.steps[0]!.load).toEqual(['o1~p0#0'])
    expect(hold.steps[1]!.unload.map((u) => u.boxId).sort()).toEqual(['o1#0', 'o1~p0#0'])
  })

  it('a delivered segment off the old boundaries leaves whole boxes aboard and waiting', () => {
    // 52 SCU, 8 delivered and 20 aboard: delivered [8], aboard [16, 4], waiting [24] (~p0#0)
    const state = stateOf([contract('c1', [obj('o1', 'A', 'B', 52)])], { delivered: { o1: 8 }, aboard: { o1: 20 } })
    const { hold, stops } = holdOf(state)
    expect(stops).toEqual(['A', 'B'])
    expect(hold.warnings).toEqual([])
    expect(hold.boxSizes).toEqual({ o1: [8, 16, 4], 'o1~p0': [24] })
    expect(hold.steps[0]!.load).toEqual(['o1~p0#0'])
    expect(hold.steps[1]!.unload.map((u) => u.boxId).sort()).toEqual(['o1#1', 'o1#2', 'o1~p0#0'])
  })

  it('a placement the reducer accepts is fixed in the view', () => {
    let s = stateOf([contract('c1', [obj('o1', 'A', 'B', 64)])])
    s = run(s, { type: 'cargo.pickedUp', origin: 'user', objectiveId: 'o1', scu: 32 })
    s = run(s, { type: 'box.placeConfirmed', origin: 'user', placements: [bigBox('o1#0', 0)] })
    const { hold } = holdOf(s)
    expect(hold.current).toEqual([bigBox('o1#0', 0)])
    expect(hold.warnings).toEqual([])
    expect(hold.steps[0]!.placements.find((p) => p.boxId === 'o1#0')).toEqual(bigBox('o1#0', 0))
  })

  it('a partial delivery keeps the remaining box and its spot under its new id', () => {
    let s = stateOf([contract('c1', [obj('o1', 'A', 'B', 64)])], { currentLocation: 'C' })
    s = run(s, { type: 'cargo.pickedUp', origin: 'user', objectiveId: 'o1', scu: 64 })
    s = run(s, { type: 'box.placeConfirmed', origin: 'user', placements: [bigBox('o1#0', 0), bigBox('o1#1', 4)] })
    s = run(s, { type: 'cargo.delivered', origin: 'log', objectiveId: 'o1', scu: 32 })
    expect(Object.keys(s.boxPlacements)).toEqual(['o1#1'])
    const { hold, stops } = holdOf(s)
    expect(stops).toEqual(['B'])
    expect(hold.boxes.map((b) => b.id)).toEqual(['o1#1'])
    expect(hold.current).toEqual([bigBox('o1#1', 4)])
    expect(hold.warnings).toEqual([])
    expect(hold.steps[0]!.unload).toEqual([{ boxId: 'o1#1', order: 1 }])
  })

  it('is deterministic: the same state gives the same ids and steps', () => {
    const state = stateOf(
      [contract('c1', [obj('o1', 'A', 'C', 64)]), contract('c2', [obj('o2', 'B', 'C', 40)], { maxBoxSize: 8 })],
      { aboard: { o1: 32 }, boxPlacements: { 'o1#0': bigBox('o1#0', 0) } }
    )
    expect(holdOf(state).hold).toEqual(holdOf(state).hold)
  })

  it('a cargo split over several trips loads and drops every box exactly once', () => {
    const state = stateOf([contract('c1', [obj('o1', 'A', 'B', 96)], { maxBoxSize: 16 })], { shipName: 'Shuttle' })
    const { hold, stops } = holdOf(state)
    expect(stops).toEqual(['A', 'B', 'A', 'B', 'A', 'B'])
    const loads = hold.steps.flatMap((s) => s.load.map((id) => [id, s.stopIndex] as const))
    const drops = hold.steps.flatMap((s) => s.unload.map((u) => [u.boxId, s.stopIndex] as const))
    const ids = ['o1~p0#0', 'o1~p0#1', 'o1~p0#2', 'o1~p0#3', 'o1~p0#4', 'o1~p0#5']
    expect(loads.map(([id]) => id).sort()).toEqual(ids)
    expect(drops.map(([id]) => id).sort()).toEqual(ids)
    for (const [id, at] of loads) {
      expect(stops[at]).toBe('A')
      const dropAt = drops.find(([d]) => d === id)![1]
      expect(dropAt).toBe(at + 1)
    }
  })

  it('no ship: hold null, NO SHIP SELECTED, steps still list loads and unloads', () => {
    const state = stateOf([contract('c1', [obj('o1', 'A', 'B', 16)])], { shipName: null })
    const { hold } = holdOf(state)
    expect(hold.hold).toBeNull()
    expect(hold.warnings).toEqual(['NO SHIP SELECTED'])
    expect(hold.current).toEqual([])
    expect(hold.steps[0]!.load).toEqual(['o1~p0#0'])
    expect(hold.steps[0]!.placements).toEqual([])
    expect(hold.steps[1]!.unload).toEqual([{ boxId: 'o1~p0#0', order: 1 }])
  })

  it('a ship without a mapped grid falls back to one bay with GRID NOT MAPPED', () => {
    const state = stateOf([contract('c1', [obj('o1', 'A', 'B', 16)])], { shipName: 'Hauler' })
    const { hold } = holdOf(state)
    expect(hold.hold?.layout).toBe('fallback')
    expect(hold.warnings).toEqual(['GRID NOT MAPPED'])
    expect(hold.steps[0]!.placements.map((p) => p.boxId)).toEqual(['o1~p0#0'])
  })

  it('boxes without a spot are listed as unplaced with one warning at the stop that loads them', () => {
    // the ship's 100 SCU are not over: a layout miss is not off-grid cargo
    const state = stateOf([contract('c1', [obj('o1', 'A', 'B', 32)])], { shipName: 'Box' })
    const { hold } = holdOf(state)
    expect(hold.steps[0]!.load.sort()).toEqual(['o1~p0#0', 'o1~p0#1'])
    expect(hold.steps[0]!.placements).toHaveLength(1)
    expect(hold.steps[0]!.offGrid).toEqual([])
    expect(hold.steps[0]!.unplaced).toHaveLength(1)
    expect(hold.warnings).toEqual(["1 BOX DOESN'T FIT THE DELIVERY-ORDER LAYOUT AT A STATION"])
    // the unplaced box is still unloaded, after the placed one
    const unload = hold.steps[1]!.unload
    expect(unload.map((u) => u.order)).toEqual([1, 2])
    expect(unload[1]!.boxId).toBe(hold.steps[0]!.unplaced[0])
  })

  it('near full (90% of the ship or more) the layout miss warning reads NO PLANNED SPOT — PLACE WHERE THEY FIT (MP-R9)', () => {
    // 'Snug': 50 SCU on the same one-16 bay; 48 aboard after A is 96% of the ship and not over it, so not off-grid
    const state = stateOf([contract('c1', [obj('o1', 'A', 'B', 48)])], { shipName: 'Snug' })
    const { hold } = holdOf(state)
    expect(hold.steps[0]!.unplaced).toHaveLength(2)
    expect(hold.steps[0]!.offGrid).toEqual([])
    expect(hold.warnings).toEqual(['2 BOXES HAVE NO PLANNED SPOT — PLACE WHERE THEY FIT AT A STATION'])
  })

  it('a box no bay can take at all is listed as unplaced with one warning at the stop that loads it', () => {
    const state = stateOf([contract('c1', [obj('o1', 'A', 'B', 16)])], { shipName: 'Crate' })
    const { hold } = holdOf(state)
    expect(hold.steps[0]!.load).toEqual(['o1~p0#0'])
    expect(hold.steps[0]!.placements).toEqual([])
    expect(hold.steps[0]!.offGrid).toEqual([])
    expect(hold.steps[0]!.unplaced).toEqual(['o1~p0#0'])
    expect(hold.warnings).toEqual(["1 BOX DOESN'T FIT THE DELIVERY-ORDER LAYOUT AT A STATION"])
    expect(hold.steps[1]!.unload).toEqual([{ boxId: 'o1~p0#0', order: 1 }])
  })

  it('initial is the hold before the first stop: every box aboard, confirmed or planned; steps carry no arrival copy', () => {
    // o1 aboard without a placement: planned before the route, delivered at B (the first stop)
    const state = stateOf([contract('c1', [obj('o1', 'A', 'B', 16)]), contract('c2', [obj('o2', 'B', 'C', 16)])], {
      aboard: { o1: 16 },
      currentLocation: 'A'
    })
    const { hold, stops } = holdOf(state)
    expect(stops).toEqual(['B', 'C'])
    expect(hold.initial.placements.map((p) => p.boxId)).toEqual(['o1#0'])
    expect(hold.initial.unplaced).toEqual([])
    expect(hold.steps[0]!.placements.map((p) => p.boxId)).toEqual(['o2~p0#0'])
    // later stops arrive with the hold the previous stop left: the snapshot does not repeat it
    for (const step of hold.steps) expect(step).not.toHaveProperty('arrival')
  })

  it('no ship: the initial hold is empty', () => {
    const { hold } = holdOf(stateOf([contract('c1', [obj('o1', 'A', 'B', 16)])], { shipName: null, aboard: { o1: 16 } }))
    expect(hold.initial).toEqual({ placements: [], offGrid: [], moveBack: [], unplaced: [], concessions: [] })
  })

  it('an empty plan gives an empty hold view', () => {
    const { hold } = holdOf(stateOf([]))
    expect(hold.steps).toEqual([])
    expect(hold.boxes).toEqual([])
    expect(hold.current).toEqual([])
    expect(hold.warnings).toEqual([])
  })
})

describe('moving a box in AFTER LOADING (Polish 1 §9): a pin on the box still waiting', () => {
  const move = (placement: BoxPlacement): Command => ({ type: 'box.move', origin: 'user', placement })
  /** the first floor spot of the box's bay clear of every other box after the stop, other than its own */
  function freeSpot(hold: HoldView, at: BoxPlacement, after: BoxPlacement[]): BoxPlacement {
    const bay = hold.hold!.bays.find((b) => b.id === at.bayId)!
    const others = after.filter((p) => p.boxId !== at.boxId && p.bayId === at.bayId)
    const clash = (p: BoxPlacement): boolean =>
      others.some((o) => p.x < o.x + o.w && o.x < p.x + p.w && p.y < o.y + o.h && o.y < p.y + p.h && p.z < o.z + o.l && o.z < p.z + p.l)
    for (let z = bay.l - at.l; z >= 0; z--)
      for (let x = bay.w - at.w; x >= 0; x--) {
        const p = { ...at, x, y: 0, z }
        if ((x !== at.x || z !== at.z || at.y !== 0) && !clash(p)) return p
      }
    throw new Error('no free spot')
  }

  it('the moved box keeps its new spot at every stop it stays aboard; the other loads keep theirs; UNDO reverts the batch', () => {
    const state = stateOf([contract('c1', [obj('o1', 'A', 'C', 32)]), contract('c2', [obj('o2', 'A', 'B', 32)])])
    const store = new Store(state, ref, DEFAULT_COSTS, () => '2026-11-26T11:00:00Z')
    const before = store.plan.hold
    expect(store.plan.stops.map((s) => s.locationId)).toEqual(['A', 'B', 'C'])
    const [atA] = before.steps
    const loads = new Set(atA!.load)
    const moved = atA!.placements.find((p) => p.boxId.startsWith('o1~'))!
    const target = freeSpot(before, moved, atA!.placements)
    const kept = atA!.placements.filter((p) => loads.has(p.boxId) && p.boxId !== moved.boxId)
    expect(store.dispatchAll([...kept, target].map(move)).ok).toBe(true)

    const after = store.plan.hold
    const spotOf = (step: number, id: string) => after.steps[step]!.placements.find((p) => p.boxId === id)
    // at A, where it is loaded, and at B, which it passes aboard
    expect(spotOf(0, moved.boxId)).toEqual(target)
    expect(spotOf(1, moved.boxId)).toEqual(target)
    for (const p of kept) expect(spotOf(0, p.boxId)).toEqual(p)

    expect(store.undo()).toBe(true)
    expect(store.state.boxPins).toEqual({})
    expect(store.plan.hold.steps[0]!.placements.find((p) => p.boxId === moved.boxId)).toEqual(moved)
  })

  it('no reshuffle: with loads of the stop stacked, moving another load keeps the stack and every other load where it was shown', () => {
    const state0 = stateOf([contract('c1', [obj('o1', 'A', 'C', 32)]), contract('c2', [obj('o2', 'A', 'B', 32)]), contract('c3', [obj('o3', 'A', 'B', 16)])])
    // an earlier move stacked o2's box on o1's (o2 leaves first, so o1 carries it for its whole stay)
    const stacked = [bigBox('o1~p0#0', 0), { ...bigBox('o2~p0#0', 0), y: 2 }]
    const store = new Store(stacked.reduce((s, p) => run(s, move(p)), state0), ref, DEFAULT_COSTS, () => '2026-11-26T11:00:00Z')
    const [atA] = store.plan.hold.steps
    for (const p of stacked) expect(atA!.placements.find((q) => q.boxId === p.boxId)).toEqual(p)
    const loads = new Set(atA!.load)
    const moved = atA!.placements.find((p) => p.boxId.startsWith('o3~'))!
    const target = freeSpot(store.plan.hold, moved, atA!.placements)
    const kept = atA!.placements.filter((p) => loads.has(p.boxId) && p.boxId !== moved.boxId)
    expect(store.dispatchAll([...kept, target].map(move)).ok).toBe(true)
    const after = store.plan.hold.steps[0]!.placements
    expect(after.find((p) => p.boxId === moved.boxId)).toEqual(target)
    for (const p of kept) expect(after.find((q) => q.boxId === p.boxId)).toEqual(p)
  })

  it('a load may take the spot of a confirmed box delivered at the same stop: the reducer accepts the pin, the planner honors it after the delivery', () => {
    const state = stateOf([contract('c1', [obj('o1', 'A', 'B', 32)]), contract('c2', [obj('o2', 'B', 'C', 32)])], {
      aboard: { o1: 32 },
      boxPlacements: { 'o1#0': bigBox('o1#0', 0) }
    })
    expect(holdOf(state).stops).toEqual(['B', 'C'])
    const pinned = run(state, move(bigBox('o2~p0#0', 0)))
    expect(pinned.boxPins['o2~p0#0']).toEqual(bigBox('o2~p0#0', 0))
    const { hold } = holdOf(pinned)
    expect(hold.initial.placements.find((p) => p.boxId === 'o1#0')).toEqual(bigBox('o1#0', 0))
    expect(hold.steps[0]!.placements.find((p) => p.boxId === 'o2~p0#0')).toEqual(bigBox('o2~p0#0', 0))
  })
})
