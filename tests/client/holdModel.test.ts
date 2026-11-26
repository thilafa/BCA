import { describe, expect, it } from 'vitest'
import type { Location, ReferenceData, Ship } from '@core/data/reference'
import type { BoxPlacement, HoldStep, HoldView } from '@core/hold/types'
import { applyCommand, type Command } from '@core/model/commands'
import { emptyState, type AppState, type Contract, type Objective } from '@core/model/types'
import { buildPlan, type PlanStop } from '@core/plan/buildPlan'
import { DEFAULT_COSTS } from '@core/plan/travel'
import { stopCompleteCommands, type StopContext } from '../../src/client/components/hold/holdModel'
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
  locationById: new Map(locations.map((l) => [l.id, l])),
  holdData: {
    grids: { ships: { Test: { layout: 'sccargo', grids: [{ id: 'bay', name: 'Bay', x: 0, y: 0, z: 0, w: 2, l: 16, h: 2, scu: 64 }] } } },
    faces: { gridFaces: [] }
  }
}
const NOW = '2026-11-27T10:00:00Z'

const obj = (id: string, pickup: string, destination: string, scuTotal: number): Objective => ({
  id, commodity: 'Iron', rawCommodity: 'Iron', scuTotal, pickup, rawPickup: pickup, destination, rawDestination: destination
})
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
function applyAll(state: AppState, cmds: Command[]): AppState {
  let s = state
  cmds.forEach((cmd, i) => {
    const r = applyCommand(s, cmd, ref, NOW)
    if (!r.ok) throw new Error(`${i}: ${r.error}`)
    s = r.state
  })
  return s
}

const ctx = (state: AppState, hold: Pick<HoldView, 'boxSizes' | 'current'>): StopContext => ({ state, hold })
const types = (cmds: Command[]): string[] => cmds.map((c) => c.type)

describe('stopCompleteCommands on the real plan', () => {
  it('everything checked: same cargo commands as Plan 1 STOP DONE plus the planned placements of the loaded boxes', () => {
    const state = stateOf([contract('c1', [obj('o1', 'A', 'B', 64)])])
    const plan = buildPlan(state, ref, DEFAULT_COSTS)
    const step = plan.hold.steps[0]!
    expect(step.load).toHaveLength(4)
    const cmds = stopDoneCommands(step, plan.stops[0]!, ctx(state, plan.hold))
    expect(cmds).toEqual([
      { type: 'cargo.pickedUp', origin: 'user', objectiveId: 'o1', scu: 64 },
      { type: 'box.placeConfirmed', origin: 'user', placements: expect.any(Array) },
      { type: 'location.setCurrent', origin: 'user', id: 'A' }
    ])
    const placed = (cmds[1] as Extract<Command, { type: 'box.placeConfirmed' }>).placements
    expect([...placed].sort((a, b) => a.boxId.localeCompare(b.boxId))).toEqual(
      [...step.placements].sort((a, b) => a.boxId.localeCompare(b.boxId))
    )

    const after = applyAll(state, cmds)
    expect(after.aboard).toEqual({ o1: 64 })
    expect(Object.keys(after.boxPlacements).sort()).toEqual(['o1#0', 'o1#1', 'o1#2', 'o1#3'])
    const next = buildPlan(after, ref, DEFAULT_COSTS)
    expect(next.hold.warnings).toEqual([])
    expect(next.hold.current).toHaveLength(4)
  })

  it('partial pickup leaves remainder waiting', () => {
    const state = stateOf([contract('c1', [obj('o1', 'A', 'B', 64)])])
    const plan = buildPlan(state, ref, DEFAULT_COSTS)
    const step = plan.hold.steps[0]!
    const [b0, b1, b2, b3] = step.load
    // the owner leaves one box at the terminal: 48 of 64 picked
    const cmds = stopCompleteCommands(step, plan.stops[0]!, { unload: [], load: [b0!, b1!, b3!] }, 'A', ctx(state, plan.hold))
    expect(cmds.filter((c) => c.type.startsWith('cargo.'))).toEqual([{ type: 'cargo.pickedUp', origin: 'user', objectiveId: 'o1', scu: 48 }])
    expect(b2).toBe('o1#2')
    // aboard ids are the leading three: the physical spot of the box loaded as #3 is re-keyed to #2
    const at = new Map(step.placements.map((p) => [p.boxId, p]))
    const placed = (cmds.find((c) => c.type === 'box.placeConfirmed') as Extract<Command, { type: 'box.placeConfirmed' }>).placements
    expect(placed).toEqual([
      { ...at.get('o1#0')!, boxId: 'o1#0' },
      { ...at.get('o1#1')!, boxId: 'o1#1' },
      { ...at.get('o1#3')!, boxId: 'o1#2' }
    ])

    const after = applyAll(state, cmds)
    expect(after.aboard).toEqual({ o1: 48 })
    const next = buildPlan(after, ref, DEFAULT_COSTS)
    expect(next.stops[0]!.locationId).toBe('A')
    expect(next.stops[0]!.picks).toEqual([expect.objectContaining({ objectiveId: 'o1', scu: 16 })])
    expect(next.hold.steps[0]!.load).toEqual(['o1#3'])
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
      { type: 'cargo.delivered', origin: 'user', objectiveId: 'o1', scu: 16 },
      { type: 'box.placeConfirmed', origin: 'user', placements: [box16('o1#1', 8), box16('o1#2', 4)] },
      { type: 'location.setCurrent', origin: 'user', id: 'B' }
    ])

    const after = applyAll(state, cmds)
    expect(after.delivered).toEqual({ o1: 16 })
    expect(after.aboard).toEqual({ o1: 32 })
    expect(after.boxPlacements).toEqual({ 'o1#1': box16('o1#1', 8), 'o1#2': box16('o1#2', 4) })
    const next = buildPlan(after, ref, DEFAULT_COSTS)
    expect(next.hold.warnings).toEqual([])
    expect(next.hold.current).toEqual([box16('o1#1', 8), box16('o1#2', 4)])
    expect(next.hold.steps[0]!.unload).toEqual([
      { boxId: 'o1#2', order: 1 },
      { boxId: 'o1#1', order: 2 }
    ])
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
  picks: picks.map((objectiveId) => ({ contractId: 'c', objectiveId, commodity: 'Iron', scu: 0, boxes: [] })),
  drops: [],
  loadAfter: 0,
  loadPct: 0,
  hasElevator: true,
  legGm: 0,
  flags: []
})
const stepOf = (over: Partial<HoldStep>): HoldStep => ({ stopIndex: 0, arrival: { placements: [], unplaced: [], concessions: [] }, placements: [], load: [], unload: [], unplaced: [], concessions: [], ...over })
const order = (ids: string[]) => ids.map((boxId, i) => ({ boxId, order: i + 1 }))

describe('stopCompleteCommands batch shape', () => {
  it('drops of cargo aboard first, then picks, then drops of cargo picked up here; placements after the cargo', () => {
    const state = { ...emptyState(), aboard: { X: 16, Y: 16 }, contracts: {} }
    const step = stepOf({ unload: order(['X#0', 'Y#0']), load: ['Y#1'] })
    const sizes = { X: [16], Y: [16, 16] }
    const cmds = stopCompleteCommands(step, stopAt('A', ['Y']), { unload: ['X#0', 'Y#0'], load: ['Y#1'] }, 'A', ctx(state, { boxSizes: sizes, current: [] }))
    expect(cmds).toEqual([
      { type: 'cargo.delivered', origin: 'user', objectiveId: 'X', scu: 16 },
      { type: 'cargo.pickedUp', origin: 'user', objectiveId: 'Y', scu: 16 },
      { type: 'cargo.delivered', origin: 'user', objectiveId: 'Y', scu: 16 },
      { type: 'location.setCurrent', origin: 'user', id: 'A' }
    ])
  })

  it('mixed sizes [32,16,16] pulling a 16 keeps the 32 on the id of size 32', () => {
    const p32 = { boxId: 'M#0', bayId: 'bay', x: 0, y: 0, z: 8, w: 2, l: 8, h: 2, rotated: false }
    const current = [p32, box16('M#1', 4), box16('M#2', 0)]
    const state = { ...emptyState(), aboard: { M: 64 }, boxPlacements: Object.fromEntries(current.map((p) => [p.boxId, p])) }
    const step = stepOf({ unload: order(['M#2', 'M#1', 'M#0']) })
    // the owner pulls M#1 (16 SCU from the middle); delivered 16 is off a box boundary, so all three ids stay aboard
    const cmds = stopCompleteCommands(step, stopAt('B'), { unload: ['M#1'], load: [] }, 'B', ctx(state, { boxSizes: { M: [32, 16, 16] }, current }))
    expect(cmds).toEqual([
      { type: 'cargo.delivered', origin: 'user', objectiveId: 'M', scu: 16 },
      // M#2 has no physical box left but still holds a stored spot: it is released so the planner plans it
      { type: 'box.release', origin: 'user', boxIds: ['M#2'] },
      { type: 'box.placeConfirmed', origin: 'user', placements: [p32, box16('M#1', 0)] },
      { type: 'location.setCurrent', origin: 'user', id: 'B' }
    ])
  })

  it('caps counts at what is aboard and what is left to pick (boxes off the SCU boundary)', () => {
    // 20 SCU on a ship taking only 8s and 16s: boxes [16, 8], the last rounded up from 4
    const c = contract('c1', [obj('H', 'A', 'B', 20)])
    const sizes = { H: [16, 8] }
    // 8 SCU of the 16 box aboard: box H#0 counts aboard
    const half = { ...emptyState(), contracts: { c1: c }, aboard: { H: 8 } }
    const drop = stopCompleteCommands(stepOf({ unload: order(['H#0']) }), stopAt('B'), { unload: ['H#0'], load: [] }, 'B', ctx(half, { boxSizes: sizes, current: [] }))
    expect(drop[0]).toEqual({ type: 'cargo.delivered', origin: 'user', objectiveId: 'H', scu: 8 })
    // 16 aboard: the rounded-up box carries the last 4
    const most = { ...half, aboard: { H: 16 } }
    const pick = stopCompleteCommands(stepOf({ load: ['H#1'] }), stopAt('A'), { unload: [], load: ['H#1'] }, 'A', ctx(most, { boxSizes: sizes, current: [] }))
    expect(pick[0]).toEqual({ type: 'cargo.pickedUp', origin: 'user', objectiveId: 'H', scu: 4 })
  })

  it('a planned load spot still taken by a box the owner did not pull is not confirmed', () => {
    const state = { ...emptyState(), aboard: { X: 16 }, boxPlacements: { 'X#0': box16('X#0', 0) } }
    // the plan unloads X#0 at the exit and loads Z#0 there
    const step = stepOf({ unload: order(['X#0']), load: ['Z#0'], placements: [box16('Z#0', 0)] })
    const cmds = stopCompleteCommands(step, stopAt('A', ['Z']), { unload: [], load: ['Z#0'] }, 'A', ctx(state, { boxSizes: { X: [16], Z: [16] }, current: [box16('X#0', 0)] }))
    expect(types(cmds)).toEqual(['cargo.pickedUp', 'location.setCurrent'])
  })
})
