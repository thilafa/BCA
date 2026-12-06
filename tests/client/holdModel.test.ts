import { describe, expect, it } from 'vitest'
import type { Location, ReferenceData, Ship } from '@core/data/reference'
import type { BoxPlacement, HoldBox, HoldStep, HoldView } from '@core/hold/types'
import { applyCommand, type Command } from '@core/model/commands'
import { emptyState, type AppState, type Contract, type Objective } from '@core/model/types'
import { buildPlan, type PlanStop } from '@core/plan/buildPlan'
import { DEFAULT_COSTS } from '@core/plan/travel'
import { objective } from '../builders'
import { allChecked, padDestinations, stopCompleteCommands, type StopContext } from '../../src/client/components/hold/holdModel'
import { stopDoneCommands } from '../../src/client/components/route/routeModel'

// synthetic world: three stations on a line and a ship with one 2x16x2 bay (exit at z = 0)
const GM = 1e9
const loc = (id: string, x: number): Location => ({
  id, name: `${id} Station`, system: 'stanton', pos: { x: x * GM, y: 0, z: 0 }, body: null, maxContainerSize: 32,
  hasElevator: true, isCity: false, isGateway: false, aliases: []
})
const locations = [loc('A', 0), loc('B', 10), loc('C', 20)]
const ship: Ship = { name: 'Test', scu: 64, containerSizes: [1, 2, 4, 8, 16, 24, 32] }
const ref: ReferenceData = {
  locations,
  ships: [ship],
  commodities: [],
  bodies: [],
  locationById: new Map(locations.map((l) => [l.id, l])),
  holdData: {
    grids: { ships: { Test: { layout: 'sccargo', grids: [{ id: 'bay', name: 'Bay', x: 0, y: 0, z: 0, w: 2, l: 16, h: 2, scu: 64 }] } } },
    faces: { gridFaces: [] }
  }
}
const NOW = '2026-11-27T10:00:00Z'

const obj = (id: string, pickup: string, destination: string, scuTotal: number): Objective =>
  objective({ id, scuTotal, pickup, rawPickup: pickup, destination, rawDestination: destination })
const contract = (id: string, objectives: Objective[]): Contract => ({
  id, title: id, status: 'active', origin: 'user', acceptedAt: '2026-11-27T09:00:00Z', reward: null,
  maxBoxSize: 16, objectives, provenance: {}, conflicts: []
})
const stateOf = (contracts: Contract[], opts: Partial<AppState> = {}): AppState => ({
  ...emptyState(),
  contracts: Object.fromEntries(contracts.map((c) => [c.id, c])),
  shipName: 'Test',
  currentLocation: 'A',
  ...opts
})
/** a 16-SCU box (2x4x2) lying along the bay at depth z */
const box16 = (boxId: string, z: number): BoxPlacement => ({ boxId, bayId: 'bay', x: 0, y: 0, z, w: 2, l: 4, h: 2, rotated: false })

/** applies a batch the way the store does: all or nothing */
function applyAll(state: AppState, cmds: Command[], world: ReferenceData = ref): AppState {
  let s = state
  cmds.forEach((cmd, i) => {
    const r = applyCommand(s, cmd, world, NOW)
    if (!r.ok) throw new Error(`${i}: ${r.error}`)
    s = r.state
  })
  return s
}

const ctx = (state: AppState, hold: Pick<HoldView, 'boxes' | 'current' | 'initial' | 'hold'>): StopContext => ({ state, hold })
const types = (cmds: Command[]): string[] => cmds.map((c) => c.type)
const spot = (p: BoxPlacement): string => `${p.bayId}:${p.x},${p.y},${p.z}:${p.w}x${p.l}x${p.h}`
const spotsOf = (ps: BoxPlacement[]): string[] => ps.map(spot).sort()

describe('stopCompleteCommands orders pickups carriers first', () => {
  // a bay two 16-SCU boxes tall: the second box of the stack rests on the first
  const tall: ReferenceData = {
    ...ref,
    holdData: { grids: { ships: { Test: { layout: 'sccargo', grids: [{ id: 'bay', name: 'Bay', x: 0, y: 0, z: 0, w: 2, l: 4, h: 4, scu: 32 }] } } }, faces: { gridFaces: [] } }
  }

  it('two objectives stacked: the box on the floor is picked up first even when ticked last, and every spot is confirmed', () => {
    const state = stateOf([contract('c1', [obj('o1', 'A', 'B', 16)]), contract('c2', [obj('o2', 'A', 'B', 16)])])
    const plan = buildPlan(state, tall, DEFAULT_COSTS)
    const step = plan.hold.steps[0]!
    expect(step.placements).toHaveLength(2)
    const up = [...step.placements].sort((a, b) => a.y - b.y)
    const [low, high] = [up[0]!, up[1]!]
    expect(high.y).toBeGreaterThan(low.y)
    // ticked carried-box first
    const load = [high.boxId, low.boxId]
    const cmds = stopCompleteCommands(step, plan.stops[0]!, { unload: [], load }, 'A', ctx(state, plan.hold))
    const order = cmds.flatMap((c) => (c.type === 'cargo.pickedUp' ? [c.boxIds?.[0]] : []))
    // the carrier is the box whose spot the other rests on: the reducer must confirm both
    let s = state
    cmds.forEach((c, i) => {
      const r = applyCommand(s, c, tall, NOW)
      if (!r.ok) throw new Error(`${i}: ${r.error}`)
      s = r.state
    })
    expect(Object.keys(s.boxPlacements)).toHaveLength(2)
    expect(spotsOf(Object.values(s.boxPlacements))).toEqual(spotsOf(step.placements))
    expect(order).toEqual([low.boxId, high.boxId])
  })

  it('two objectives stacked and both pulled: the box on top is delivered first', () => {
    const state = stateOf([contract('c1', [obj('o1', 'A', 'B', 16)]), contract('c2', [obj('o2', 'A', 'B', 16)])])
    const loaded = applyAll(
      state,
      (() => {
        const plan = buildPlan(state, tall, DEFAULT_COSTS)
        return stopCompleteCommands(plan.hold.steps[0]!, plan.stops[0]!, allChecked(plan.hold.steps[0]!), 'A', ctx(state, plan.hold))
      })(),
      tall
    )
    const plan = buildPlan(loaded, tall, DEFAULT_COSTS)
    const step = plan.hold.steps[0]!
    const at = new Map(Object.values(loaded.boxPlacements).map((p) => [p.boxId, p]))
    const [low, high] = [...step.unload.map((u) => u.boxId)].sort((a, b) => at.get(a)!.y - at.get(b)!.y)
    // ticked carrier first
    const cmds = stopCompleteCommands(step, plan.stops[0]!, { unload: [low!, high!], load: [] }, 'B', ctx(loaded, plan.hold))
    expect(cmds.flatMap((c) => (c.type === 'cargo.delivered' ? [c.boxIds?.[0]] : []))).toEqual([high, low])
    expect(Object.keys(applyAll(loaded, cmds, tall).boxPlacements)).toEqual([])
  })
})

describe('stopCompleteCommands on the real plan', () => {
  it('everything checked: the cargo commands name the loaded boxes and carry their planned spots', () => {
    const state = stateOf([contract('c1', [obj('o1', 'A', 'B', 64)])])
    const plan = buildPlan(state, ref, DEFAULT_COSTS)
    const step = plan.hold.steps[0]!
    expect(step.load).toHaveLength(4)
    const cmds = stopDoneCommands(step, plan.stops[0]!, ctx(state, plan.hold))
    expect(cmds).toEqual([
      { type: 'cargo.pickedUp', origin: 'user', objectiveId: 'o1', scu: 64, boxIds: step.load, placements: expect.any(Array) },
      { type: 'location.setCurrent', origin: 'user', id: 'A' }
    ])
    const placed = (cmds[0] as Extract<Command, { type: 'cargo.pickedUp' }>).placements!
    expect(spotsOf(placed)).toEqual(spotsOf(step.placements))

    const after = applyAll(state, cmds)
    expect(after.aboard).toEqual({ o1: 64 })
    expect(spotsOf(Object.values(after.boxPlacements))).toEqual(spotsOf(step.placements))
    const next = buildPlan(after, ref, DEFAULT_COSTS)
    expect(next.hold.warnings).toEqual([])
    expect(next.hold.current).toHaveLength(4)
  })

  it('partial pickup leaves remainder waiting; the loaded boxes keep their planned spots', () => {
    const state = stateOf([contract('c1', [obj('o1', 'A', 'B', 64)])])
    const plan = buildPlan(state, ref, DEFAULT_COSTS)
    const step = plan.hold.steps[0]!
    const [b0, b1, , b3] = step.load
    // the owner leaves one box at the terminal: 48 of 64 picked
    const cmds = stopCompleteCommands(step, plan.stops[0]!, { unload: [], load: [b0!, b1!, b3!] }, 'A', ctx(state, plan.hold))
    const at = new Map(step.placements.map((p) => [p.boxId, p]))
    expect(cmds.filter((c) => c.type.startsWith('cargo.'))).toEqual([
      { type: 'cargo.pickedUp', origin: 'user', objectiveId: 'o1', scu: 48, boxIds: [b0, b1, b3], placements: [at.get(b0!), at.get(b1!), at.get(b3!)] }
    ])

    const after = applyAll(state, cmds)
    expect(after.aboard).toEqual({ o1: 48 })
    expect(spotsOf(Object.values(after.boxPlacements))).toEqual(spotsOf([b0!, b1!, b3!].map((id) => at.get(id)!)))
    const next = buildPlan(after, ref, DEFAULT_COSTS)
    expect(next.stops[0]!.locationId).toBe('A')
    expect(next.stops[0]!.picks).toEqual([expect.objectContaining({ objectiveId: 'o1', scu: 16 })])
    expect(next.hold.steps[0]!.load).toEqual(['o1~p0#0'])
    expect(next.hold.warnings).toEqual([])
    expect(next.hold.current.map((p) => p.boxId).sort()).toEqual(['o1#0', 'o1#1', 'o1#2'])
  })

  it('owner pulls the box nearest the exit (#2 of #0..#2): the boxes still aboard keep their physical spots', () => {
    const state = stateOf([contract('c1', [obj('o1', 'A', 'B', 48)])], {
      aboard: { o1: 48 },
      // #2 sits at the exit, #0 deepest
      boxPlacements: { 'o1#0': box16('o1#0', 8), 'o1#1': box16('o1#1', 4), 'o1#2': box16('o1#2', 0) }
    })
    const plan = buildPlan(state, ref, DEFAULT_COSTS)
    expect(plan.stops.map((s) => s.locationId)).toEqual(['B'])
    const step = plan.hold.steps[0]!
    expect(step.unload).toEqual([
      { boxId: 'o1#2', order: 1 },
      { boxId: 'o1#1', order: 2 },
      { boxId: 'o1#0', order: 3 }
    ])
    const cmds = stopCompleteCommands(step, plan.stops[0]!, { unload: ['o1#2'], load: [] }, 'B', ctx(state, plan.hold))
    expect(cmds).toEqual([
      { type: 'cargo.delivered', origin: 'user', objectiveId: 'o1', scu: 16, boxIds: ['o1#2'] },
      { type: 'location.setCurrent', origin: 'user', id: 'B' }
    ])

    const after = applyAll(state, cmds)
    expect(after.delivered).toEqual({ o1: 16 })
    expect(after.aboard).toEqual({ o1: 32 })
    // delivered [16] = #0, aboard [16, 16] = #1, #2 at the spots of the two boxes left
    expect(after.boxPlacements).toEqual({ 'o1#1': box16('o1#1', 8), 'o1#2': box16('o1#2', 4) })
    const next = buildPlan(after, ref, DEFAULT_COSTS)
    expect(next.hold.warnings).toEqual([])
    expect(next.hold.steps[0]!.unload).toEqual([
      { boxId: 'o1#2', order: 1 },
      { boxId: 'o1#1', order: 2 }
    ])
  })

  it('boxes kept aboard without a confirmed spot are confirmed where the hold view shows them on arrival', () => {
    // 48 aboard, only the box at the exit confirmed (e.g. after ADJUST ABOARD)
    const state = stateOf([contract('c1', [obj('o1', 'A', 'B', 48)])], { aboard: { o1: 48 }, boxPlacements: { 'o1#2': box16('o1#2', 0) } })
    const plan = buildPlan(state, ref, DEFAULT_COSTS)
    const step = plan.hold.steps[0]!
    const cmds = stopCompleteCommands(step, plan.stops[0]!, { unload: ['o1#2'], load: [] }, 'B', ctx(state, plan.hold))
    const settled = plan.hold.initial.placements.filter((p) => p.boxId !== 'o1#2')
    expect(settled.map((p) => p.boxId).sort()).toEqual(['o1#0', 'o1#1'])
    expect(cmds[0]).toEqual({ type: 'box.placeConfirmed', origin: 'user', placements: settled })
    expect(types(cmds)).toEqual(['box.placeConfirmed', 'cargo.delivered', 'location.setCurrent'])

    const after = applyAll(state, cmds)
    expect(spotsOf(Object.values(after.boxPlacements))).toEqual(spotsOf(settled))
    expect(buildPlan(after, ref, DEFAULT_COSTS).hold.current).toHaveLength(2)
  })

  it('in manual mode also drops the visit from the manual order', () => {
    const state = stateOf([contract('c1', [obj('o1', 'A', 'B', 16)])], { manualOrder: ['A', 'B'] })
    const plan = buildPlan(state, ref, DEFAULT_COSTS)
    const cmds = stopDoneCommands(plan.hold.steps[0]!, plan.stops[0]!, ctx(state, plan.hold))
    expect(cmds.slice(-2)).toEqual([
      { type: 'location.setCurrent', origin: 'user', id: 'A' },
      { type: 'route.setManualOrder', origin: 'user', order: ['B'] }
    ])
  })
})

/** a hand-built stop for the command shape alone */
const stopAt = (locationId: string, picks: string[] = []): PlanStop => ({
  locationId,
  picks: picks.map((objectiveId) => ({ contractId: 'c', objectiveId, legId: null, commodity: 'Iron', scu: 0, boxes: [], estimated: false })),
  drops: [],
  loadAfter: 0,
  loadRange: { min: 0, max: 0 },
  mayNotFit: false,
  loadPct: 0,
  hasElevator: true,
  legGm: 0,
  flags: []
})
const stepOf = (over: Partial<HoldStep>): HoldStep => ({ stopIndex: 0, placements: [], load: [], unload: [], offGrid: [], moveBack: [], unplaced: [], concessions: [], ...over })
const order = (ids: string[]) => ids.map((boxId, i) => ({ boxId, order: i + 1 }))
const boxesOf = (sizes: Record<string, number[]>): HoldBox[] =>
  Object.entries(sizes).flatMap(([o, list]) => list.map((size, k) => ({ id: `${o}#${k}`, size, objectiveId: o, contractId: 'c', destId: null, commodity: 'Iron' })))
const view = (sizes: Record<string, number[]>, current: BoxPlacement[] = []): Pick<HoldView, 'boxes' | 'current' | 'initial' | 'hold'> => ({
  hold: null,
  boxes: boxesOf(sizes),
  current,
  initial: { placements: current, offGrid: [], moveBack: [], unplaced: [], concessions: [] }
})

describe('stopCompleteCommands batch shape', () => {
  it('every delivery first, as at the terminal, then the pickups', () => {
    const state = { ...emptyState(), aboard: { X: 16, Y: 16 }, contracts: {} }
    const step = stepOf({ unload: order(['X#0', 'Y#0']), load: ['Y#1'], placements: [box16('Y#1', 0)] })
    const cmds = stopCompleteCommands(step, stopAt('A', ['Y']), { unload: ['X#0', 'Y#0'], load: ['Y#1'] }, 'A', ctx(state, view({ X: [16], Y: [16, 16] })))
    expect(cmds).toEqual([
      { type: 'cargo.delivered', origin: 'user', objectiveId: 'X', scu: 16, boxIds: ['X#0'] },
      { type: 'cargo.delivered', origin: 'user', objectiveId: 'Y', scu: 16, boxIds: ['Y#0'] },
      { type: 'cargo.pickedUp', origin: 'user', objectiveId: 'Y', scu: 16, boxIds: ['Y#1'], placements: [box16('Y#1', 0)] },
      { type: 'location.setCurrent', origin: 'user', id: 'A' }
    ])
  })

  it('names exactly the pulled box: mixed sizes [32,16,16] pulling the middle 16', () => {
    const p32 = { boxId: 'M#0', bayId: 'bay', x: 0, y: 0, z: 8, w: 2, l: 8, h: 2, rotated: false }
    const current = [p32, box16('M#1', 4), box16('M#2', 0)]
    const state = { ...emptyState(), aboard: { M: 64 }, boxPlacements: Object.fromEntries(current.map((p) => [p.boxId, p])) }
    const step = stepOf({ unload: order(['M#2', 'M#1', 'M#0']) })
    const cmds = stopCompleteCommands(step, stopAt('B'), { unload: ['M#1'], load: [] }, 'B', ctx(state, view({ M: [32, 16, 16] }, current)))
    expect(cmds).toEqual([
      { type: 'cargo.delivered', origin: 'user', objectiveId: 'M', scu: 16, boxIds: ['M#1'] },
      { type: 'location.setCurrent', origin: 'user', id: 'B' }
    ])
  })

  it('caps counts at what is aboard and what is left of the objective', () => {
    const c = contract('c1', [obj('H', 'A', 'B', 20)])
    const short = { ...emptyState(), contracts: { c1: c }, aboard: { H: 8 } }
    const drop = stopCompleteCommands(stepOf({ unload: order(['H#0']) }), stopAt('B'), { unload: ['H#0'], load: [] }, 'B', ctx(short, view({ H: [16, 4] })))
    expect(drop[0]).toEqual({ type: 'cargo.delivered', origin: 'user', objectiveId: 'H', scu: 8, boxIds: ['H#0'] })
    const most = { ...short, aboard: { H: 16 } }
    const pick = stopCompleteCommands(stepOf({ load: ['H#1'] }), stopAt('A'), { unload: [], load: ['H#1'] }, 'A', ctx(most, view({ H: [16, 8] })))
    expect(pick[0]).toEqual({ type: 'cargo.pickedUp', origin: 'user', objectiveId: 'H', scu: 4, boxIds: ['H#1'], placements: [] })
  })

  it('confirms every unconfirmed arrival spot, pulled boxes included (a kept box may rest on one), before the cargo', () => {
    const state = { ...emptyState(), aboard: { X: 32 } }
    const step = stepOf({ unload: order(['X#0', 'X#1']) })
    const hold = { hold: null, boxes: boxesOf({ X: [16, 16] }), current: [], initial: { placements: [box16('X#0', 0), { ...box16('X#1', 0), y: 2 }], offGrid: [], moveBack: [], unplaced: [], concessions: [] } }
    // the owner pulls the bottom box and keeps the one on top
    const cmds = stopCompleteCommands(step, stopAt('B'), { unload: ['X#0'], load: [] }, 'B', ctx(state, hold))
    expect(cmds.slice(0, 2)).toEqual([
      { type: 'box.placeConfirmed', origin: 'user', placements: hold.initial.placements },
      { type: 'cargo.delivered', origin: 'user', objectiveId: 'X', scu: 16, boxIds: ['X#0'] }
    ])
  })

  it('ignores ticks for boxes the step does not list', () => {
    const state = { ...emptyState(), aboard: { X: 16 } }
    const step = stepOf({ unload: order(['X#0']) })
    const cmds = stopCompleteCommands(step, stopAt('A'), { unload: ['X#0', 'X#9', 'Q#0'], load: ['X#1'] }, 'A', ctx(state, view({ X: [16, 16] })))
    expect(types(cmds)).toEqual(['cargo.delivered', 'location.setCurrent'])
  })
})

describe('stopCompleteCommands and the pins of AFTER LOADING moves (Polish 1 §9)', () => {
  const pin = (p: BoxPlacement): Command => ({ type: 'box.move', origin: 'user', placement: p })

  it('releases the pins of the loads left unticked, first in the same batch, so no stale pin lingers', () => {
    const state0 = stateOf([contract('c1', [obj('o1', 'A', 'B', 32)])])
    const plan0 = buildPlan(state0, ref, DEFAULT_COSTS)
    // a move in AFTER LOADING pinned every load of the stop
    const state = applyAll(state0, plan0.hold.steps[0]!.placements.map(pin))
    expect(Object.keys(state.boxPins).sort()).toEqual(['o1~p0#0', 'o1~p0#1'])
    const plan = buildPlan(state, ref, DEFAULT_COSTS)
    const step = plan.hold.steps[0]!
    const cmds = stopCompleteCommands(step, plan.stops[0]!, { unload: [], load: ['o1~p0#0'] }, 'A', ctx(state, plan.hold))
    expect(cmds[0]).toEqual({ type: 'box.release', origin: 'user', boxIds: ['o1~p0#1'] })
    const after = applyAll(state, cmds)
    expect(after.boxPins).toEqual({})
    expect(Object.keys(after.boxPlacements)).toEqual(['o1#0'])
  })

  it('releases nothing when every load is ticked, or when the unticked loads have no pin', () => {
    const state = stateOf([contract('c1', [obj('o1', 'A', 'B', 32)])])
    const plan = buildPlan(state, ref, DEFAULT_COSTS)
    const step = plan.hold.steps[0]!
    expect(types(stopCompleteCommands(step, plan.stops[0]!, { unload: [], load: ['o1~p0#0'] }, 'A', ctx(state, plan.hold)))).not.toContain('box.release')
  })

  // o1 (16 SCU) aboard and confirmed at the front of the bay, delivered at B; o2 loads at B, pinned onto that same spot
  function pinnedOverDelivery(): AppState {
    const aboard = stateOf([contract('c1', [obj('o1', 'A', 'B', 16)]), contract('c2', [obj('o2', 'B', 'C', 16)])], {
      aboard: { o1: 16 },
      boxPlacements: { 'o1#0': box16('o1#0', 0) }
    })
    return applyAll(aboard, [pin(box16('o2~p0#0', 0))])
  }

  it('a load pinned onto the spot of a box delivered at the same stop: STOP COMPLETE removes the delivered box and confirms the load there', () => {
    const state = pinnedOverDelivery()
    const plan = buildPlan(state, ref, DEFAULT_COSTS)
    expect(plan.stops.map((s) => s.locationId)).toEqual(['B', 'C'])
    const step = plan.hold.steps[0]!
    expect(step.placements).toEqual([box16('o2~p0#0', 0)])
    const after = applyAll(state, stopCompleteCommands(step, plan.stops[0]!, allChecked(step), 'B', ctx(state, plan.hold)))
    expect(after.boxPlacements).toEqual({ 'o2#0': box16('o2#0', 0) })
    expect(after.boxPins).toEqual({})
  })

  it('the same with the delivery left unticked: the delivered box stays where it is and the load comes aboard unconfirmed, never on top of it', () => {
    const state = pinnedOverDelivery()
    const plan = buildPlan(state, ref, DEFAULT_COSTS)
    const step = plan.hold.steps[0]!
    const after = applyAll(state, stopCompleteCommands(step, plan.stops[0]!, { unload: [], load: step.load }, 'B', ctx(state, plan.hold)))
    expect(after.aboard).toEqual({ o1: 16, o2: 16 })
    expect(after.boxPlacements).toEqual({ 'o1#0': box16('o1#0', 0) })
  })
})

describe('padDestinations: what each pad holds, for its chip (§7)', () => {
  const hb = (id: string, destId: string | null): HoldBox => ({ id, size: 16, objectiveId: id.split('#')[0]!, contractId: 'c', destId, commodity: 'Gold' })
  const at = (boxId: string, bayId: string): BoxPlacement => ({ boxId, bayId, x: 0, y: 0, z: 0, w: 2, l: 4, h: 2, rotated: false })
  const boxes = [hb('o1#0', 'B'), hb('o1#1', 'B'), hb('o2#0', 'C'), hb('o3#0', 'D'), hb('o4#0', null)]

  it('one entry per bay with boxes, each with its distinct drop places in drop order', () => {
    const step = { placements: [at('o2#0', 'p1'), at('o1#0', 'p1'), at('o1#1', 'p1'), at('o1#0', 'p2'), at('o3#0', 'p3')] }
    // drop order: B, then C, then D
    expect(padDestinations(step, boxes, ['B', 'C', 'D'])).toEqual([
      { bayId: 'p1', places: ['B', 'C'] },
      { bayId: 'p2', places: ['B'] },
      { bayId: 'p3', places: ['D'] }
    ])
  })

  it('an empty bay gives no entry', () => {
    expect(padDestinations({ placements: [] }, boxes, [])).toEqual([])
    expect(padDestinations({ placements: [at('o3#0', 'p3')] }, boxes, ['D']).map((p) => p.bayId)).toEqual(['p3'])
  })

  it('a destination without a drop letter follows the lettered ones; an unknown one (or a box the view does not list) comes last', () => {
    const step = { placements: [at('o4#0', 'p1'), at('zz#0', 'p1'), at('o3#0', 'p1'), at('o1#0', 'p1')] }
    expect(padDestinations(step, boxes, ['B'])).toEqual([{ bayId: 'p1', places: ['B', 'D', null] }])
  })
})
