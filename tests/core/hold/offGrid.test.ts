import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { loadReferenceData } from '@core/data/load'
import { BOX_DIMS } from '@core/hold/boxGeometry'
import { holdFor } from '@core/hold/grids'
import { planHold } from '@core/hold/planner'
import { isSupported } from '@core/hold/support'
import { OFFGRID_BAY, type BoxPlacement, type HoldEvent, type PlanBox } from '@core/hold/types'
import { applyCommand, type Command } from '@core/model/commands'
import { placementProblem } from '@core/model/placement'
import { emptyState, type AppState, type Contract, type Objective, type PickupLeg } from '@core/model/types'
import { buildPlan, type PlanView } from '@core/plan/buildPlan'
import { DEFAULT_COSTS } from '@core/plan/travel'
import { loadState, saveState } from '../../../src/main/persistence'
import { objective } from '../../builders'

const ref = loadReferenceData(resolve(__dirname, '../../../data/reference'))
const SHIP = 'Crusader C2 Hercules Starlifter'
const C2 = holdFor(SHIP, ref.holdData, 0).bays
const NOW = '2026-11-26T10:00:00.000Z'
const locId = (name: string): string => ref.locations.find((l) => l.name === name)!.id
const everus = locId('Everus Harbor')
const seraphim = locId('Seraphim Station')
const baijini = locId('Baijini Point')
const tressler = locId('Port Tressler')

const spotKey = (p: BoxPlacement): string => `${p.bayId}:${p.x},${p.y},${p.z}:${p.w}x${p.l}x${p.h}`
const volume = (p: BoxPlacement): number => p.w * p.l * p.h

function run(state: AppState, cmds: Command[]): AppState {
  return cmds.reduce((s, c) => {
    const r = applyCommand(s, c, ref, NOW)
    if (!r.ok) throw new Error(`${c.type}: ${r.error}`)
    return r.state
  }, state)
}
const plan = (s: AppState): PlanView => buildPlan(s, ref, DEFAULT_COSTS)
const contract = (id: string, objectives: Objective[], acceptedAt: string): Contract => ({
  id, title: id, status: 'active', origin: 'user', acceptedAt, reward: null, maxBoxSize: 32, objectives, provenance: {}, conflicts: []
})
const cargo = (id: string, scu: number, destination: string): Objective =>
  objective({ id, scuTotal: scu, pickup: tressler, rawPickup: 'Port Tressler', destination, rawDestination: destination })

/** the stop index delivering each box aboard now (Infinity = not delivered on this route) */
function dropStops(p: PlanView): Map<string, number> {
  const at = new Map<string, number>()
  p.hold.steps.forEach((s) => s.unload.forEach((u) => at.set(u.boxId, s.stopIndex)))
  return at
}

/**
 * 760 SCU aboard a C2 (696) at Everus Harbor: a:0 200 SCU for Everus (delivered first, every box
 * confirmed), b:0 280 for Seraphim, c:0 280 for Baijini, both unconfirmed.
 */
function overGrid(): AppState {
  const base: AppState = {
    ...emptyState(),
    contracts: {
      a: contract('a', [cargo('a:0', 200, everus)], '2026-11-26T09:00:00Z'),
      b: contract('b', [cargo('b:0', 280, seraphim)], '2026-11-26T09:01:00Z'),
      c: contract('c', [cargo('c:0', 280, baijini)], '2026-11-26T09:02:00Z')
    },
    aboard: { 'a:0': 200 },
    collected: { 'a:0~p0': 200 },
    shipName: SHIP,
    currentLocation: everus
  }
  // confirm a:0 where the plan puts it while it is alone aboard
  const settled = run(base, [{ type: 'box.placeConfirmed', origin: 'user', placements: plan(base).hold.initial.placements }])
  return run(settled, [
    { type: 'cargo.setAboard', origin: 'user', objectiveId: 'b:0', scu: 280 },
    { type: 'cargo.setAboard', origin: 'user', objectiveId: 'c:0', scu: 280 }
  ])
}

/** every box aboard now appears exactly once: on the grid, off it, or unplaced (a layout miss) */
function expectAllAccounted(p: PlanView, state: AppState): void {
  const ids = [...p.hold.initial.placements, ...p.hold.initial.offGrid].map((q) => q.boxId).concat(p.hold.initial.unplaced)
  expect(new Set(ids).size).toBe(ids.length)
  const sizeOf = new Map(p.hold.boxes.map((b) => [b.id, b.size]))
  expect(ids.reduce((a, id) => a + sizeOf.get(id)!, 0)).toBe(Object.values(state.aboard).reduce((a, n) => a + n, 0))
}

describe('off-grid boxes in the hold', () => {
  it('760 aboard a 696 grid: the soonest-delivered unconfirmed boxes go off-grid; confirmed spots stay', () => {
    const state = overGrid()
    const p = plan(state)
    expect(p.offGridScu).toBe(64)
    const confirmed = Object.values(state.boxPlacements)
    expect(confirmed.map((q) => q.boxId).sort()).toEqual(['a:0#0', 'a:0#1', 'a:0#2', 'a:0#3', 'a:0#4', 'a:0#5', 'a:0#6'])
    // confirmed spots unchanged: fixed in the view, not moved, not off-grid
    expect(p.hold.current.map(spotKey).sort()).toEqual(confirmed.map(spotKey).sort())
    expect(p.hold.initial.placements.filter((q) => q.boxId.startsWith('a:0#')).map(spotKey).sort()).toEqual(confirmed.map(spotKey).sort())
    const off = p.hold.initial.offGrid
    // only the volume excess goes off-grid: exactly what the route counts (two 32s here)
    expect(off.reduce((a, q) => a + volume(q), 0)).toBe(64)
    expect(off.some((q) => q.boxId.startsWith('a:0#'))).toBe(false)
    // soonest-delivered first: no unconfirmed box left on the grid is delivered before an off-grid one
    const drop = dropStops(p)
    const confirmedIds = new Set(confirmed.map((q) => q.boxId))
    const onGrid = p.hold.initial.placements.filter((q) => !confirmedIds.has(q.boxId))
    const latestOff = Math.max(...off.map((q) => drop.get(q.boxId)!))
    for (const q of onGrid) expect(drop.get(q.boxId)!, q.boxId).toBeGreaterThanOrEqual(latestOff)
    // the pseudo-bay: slot index along x, real box extents, no height or depth position
    const sizeOf = new Map(p.hold.boxes.map((b) => [b.id, b.size]))
    off.forEach((q, i) => {
      const dims = BOX_DIMS[sizeOf.get(q.boxId)!]!
      expect(q).toEqual({ boxId: q.boxId, bayId: OFFGRID_BAY, x: i, y: 0, z: 0, w: dims.w, l: dims.l, h: dims.h, rotated: false })
    })
    expectAllAccounted(p, state)
  })

  it('after a drop frees space, MOVE BACK TO GRID lists the off-grid boxes; they are not moved automatically', () => {
    const p = plan(overGrid())
    expect(p.stops[0]!.locationId).toBe(everus)
    const off = p.hold.initial.offGrid.map((q) => q.boxId)
    expect(off.length).toBeGreaterThan(0)
    // before the drop, moving back never takes the grid over its 696 SCU
    const sizeOf = new Map(p.hold.boxes.map((b) => [b.id, b.size]))
    const onGrid = p.hold.initial.placements.reduce((a, q) => a + volume(q), 0)
    expect(onGrid + p.hold.initial.moveBack.reduce((a, id) => a + sizeOf.get(id)!, 0)).toBeLessThanOrEqual(696)
    const after = p.hold.steps[0]!
    expect(after.offGrid.map((q) => q.boxId)).toEqual(off)
    expect(after.placements.some((q) => off.includes(q.boxId))).toBe(false)
    expect([...after.moveBack].sort()).toEqual([...off].sort())
  })

  it('the stop delivering off-grid boxes pulls them first', () => {
    const p = plan(overGrid())
    const off = new Set(p.hold.initial.offGrid.map((q) => q.boxId))
    const step = p.hold.steps.find((s) => s.unload.some((u) => off.has(u.boxId)))!
    const unload = step.unload.map((u) => u.boxId)
    const offHere = unload.filter((id) => off.has(id))
    expect(offHere.length).toBe(off.size)
    expect(unload.slice(0, offHere.length)).toEqual(offHere)
  })

  it('the 760 SCU an owner says is aboard: automatic off-grid is the volume excess, layout misses stay unplaced and warn', () => {
    const state = overGrid()
    const p = plan(state)
    const auto = p.hold.initial.offGrid.reduce((a, q) => a + volume(q), 0)
    expect(auto).toBeGreaterThanOrEqual(p.offGridScu)
    expect(auto - 32).toBeLessThan(p.offGridScu)
    const missed = p.hold.initial.unplaced.length
    // 760 aboard a 696 ship is near full: a layout miss is the packing limit (MP-R9)
    expect(p.hold.warnings.some((w) => w.includes('NO PLANNED SPOT — PLACE WHERE'))).toBe(missed > 0)
    expect(p.hold.warnings.some((w) => w.includes('DELIVERY-ORDER LAYOUT'))).toBe(false)
  })

  it('a delivery without box ids takes the off-grid boxes of the objective first', () => {
    // a:0 is 16 + 16: one confirmed on the grid, one toggled off it
    const base: AppState = {
      ...emptyState(),
      contracts: { a: { ...contract('a', [cargo('a:0', 32, seraphim)], '2026-11-26T09:00:00Z'), maxBoxSize: 16 } },
      aboard: { 'a:0': 32 },
      collected: { 'a:0~p0': 32 },
      shipName: SHIP,
      currentLocation: everus
    }
    const at = plan(base).hold.initial.placements.find((q) => q.boxId === 'a:0#0')!
    const state = run(base, [
      { type: 'box.placeConfirmed', origin: 'user', placements: [at] },
      { type: 'box.setOffGrid', origin: 'user', boxIds: ['a:0#1'], offGrid: true }
    ])
    const after = run(state, [{ type: 'cargo.delivered', origin: 'log', objectiveId: 'a:0', scu: 16 }])
    expect(after.boxOffGrid).toEqual([])
    expect(Object.values(after.boxPlacements).map(spotKey)).toEqual([spotKey(at)])
  })

  it("over the grid, a delivery without box ids takes the objective's unconfirmed (off-grid) boxes before its confirmed ones", () => {
    // a:0 64 for Everus (delivered first), one 32 confirmed; b:0 680 unconfirmed: 744 on 696
    const base: AppState = {
      ...emptyState(),
      contracts: {
        a: contract('a', [cargo('a:0', 64, everus)], '2026-11-26T09:00:00Z'),
        b: contract('b', [cargo('b:0', 680, baijini)], '2026-11-26T09:01:00Z')
      },
      aboard: { 'a:0': 64 },
      collected: { 'a:0~p0': 64 },
      shipName: SHIP,
      currentLocation: everus
    }
    const at = plan(base).hold.initial.placements.find((q) => q.boxId === 'a:0#0')!
    const state = run(base, [
      { type: 'box.placeConfirmed', origin: 'user', placements: [at] },
      { type: 'cargo.setAboard', origin: 'user', objectiveId: 'b:0', scu: 680 }
    ])
    // 48 over: a:0's unconfirmed 32 (delivered first), then the least of b:0 that covers the rest
    expect(plan(state).hold.initial.offGrid.map((q) => q.boxId)).toEqual(['a:0#1', 'b:0#0'])
    const after = run(state, [{ type: 'cargo.delivered', origin: 'log', objectiveId: 'a:0', scu: 32 }])
    expect(Object.values(after.boxPlacements).map(spotKey)).toEqual([spotKey(at)])
  })

  it('a toggled box stays off-grid even where it fits, until it is delivered', () => {
    const base: AppState = {
      ...emptyState(),
      contracts: { a: contract('a', [cargo('a:0', 40, seraphim)], '2026-11-26T09:00:00Z') },
      aboard: { 'a:0': 40 },
      collected: { 'a:0~p0': 40 },
      shipName: SHIP,
      currentLocation: everus
    }
    const settled = run(base, [{ type: 'box.placeConfirmed', origin: 'user', placements: plan(base).hold.initial.placements }])
    expect(Object.keys(settled.boxPlacements).sort()).toEqual(['a:0#0', 'a:0#1'])
    // the 8 (nothing rests on a smaller box) goes off the grid
    const state = run(settled, [{ type: 'box.setOffGrid', origin: 'user', boxIds: ['a:0#1'], offGrid: true }])
    expect(state.boxOffGrid).toEqual(['a:0#1'])
    // toggling a box off the grid forgets its confirmed spot
    expect(Object.keys(state.boxPlacements)).toEqual(['a:0#0'])
    const p = plan(state)
    expect(p.offGridScu).toBe(0)
    expect(p.hold.initial.offGrid.map((q) => q.boxId)).toEqual(['a:0#1'])
    expect(p.hold.initial.placements).toEqual([settled.boxPlacements['a:0#0']])
    expect(p.hold.initial.moveBack).toEqual(['a:0#1'])
    expect(p.stops.map((s) => s.locationId)).toEqual([seraphim])
    expect(p.hold.steps[0]!.offGrid).toEqual([])
    // the off-grid box comes off first
    expect(p.hold.steps[0]!.unload.map((u) => u.boxId)).toEqual(['a:0#1', 'a:0#0'])
  })

  it('MOVE BACK by hand: box.move onto a bay clears the toggle; toggling back off and on works', () => {
    const base: AppState = {
      ...emptyState(),
      contracts: { a: contract('a', [cargo('a:0', 40, seraphim)], '2026-11-26T09:00:00Z') },
      aboard: { 'a:0': 40 },
      collected: { 'a:0~p0': 40 },
      shipName: SHIP,
      currentLocation: everus
    }
    const toggled = run(base, [{ type: 'box.setOffGrid', origin: 'user', boxIds: ['a:0#0'], offGrid: true }])
    // the spot MOVE BACK TO GRID would use: where the plan puts the box once it is back
    const spot = plan(base).hold.initial.placements.find((q) => q.boxId === 'a:0#0')!
    const moved = run(toggled, [{ type: 'box.move', origin: 'user', placement: spot }])
    expect(moved.boxOffGrid).toEqual([])
    expect(moved.boxPlacements['a:0#0']).toEqual(spot)
    expect(plan(moved).hold.initial.offGrid).toEqual([])
    // offGrid: false removes the toggle without placing the box
    const back = run(toggled, [{ type: 'box.setOffGrid', origin: 'user', boxIds: ['a:0#0'], offGrid: false }])
    expect(back.boxOffGrid).toEqual([])
    expect(plan(back).hold.initial.placements.map((q) => q.boxId).sort()).toEqual(['a:0#0', 'a:0#1'])
  })

  it('only boxes aboard can be toggled off the grid', () => {
    const base: AppState = {
      ...emptyState(),
      contracts: { a: contract('a', [cargo('a:0', 40, seraphim)], '2026-11-26T09:00:00Z') },
      aboard: { 'a:0': 8 },
      collected: { 'a:0~p0': 8 },
      shipName: SHIP,
      currentLocation: everus
    }
    for (const id of ['a:0~p0#0', 'a:0#5', 'zz:0#0', 'a:0']) {
      const r = applyCommand(base, { type: 'box.setOffGrid', origin: 'user', boxIds: [id], offGrid: true }, ref, NOW)
      expect(r.ok, id).toBe(false)
    }
  })

  it('toggles follow their box through a delivery of another box; a delivered or ended box loses its toggle', () => {
    const base: AppState = {
      ...emptyState(),
      contracts: {
        a: contract('a', [cargo('a:0', 40, seraphim)], '2026-11-26T09:00:00Z'),
        b: contract('b', [cargo('b:0', 16, baijini)], '2026-11-26T09:01:00Z')
      },
      aboard: { 'a:0': 40, 'b:0': 16 },
      collected: { 'a:0~p0': 40, 'b:0~p0': 16 },
      shipName: SHIP,
      currentLocation: everus
    }
    // a:0 is 32 + 8: the 32 is off the grid
    const state = run(base, [{ type: 'box.setOffGrid', origin: 'user', boxIds: ['a:0#0', 'b:0#0'], offGrid: true }])
    const sizeIn = (s: AppState, id: string): number => plan(s).hold.boxes.find((b) => b.id === id)!.size
    expect(sizeIn(state, 'a:0#0')).toBe(32)
    // the 8 is delivered: the 32 is renumbered and keeps its toggle
    const delivered8 = run(state, [{ type: 'cargo.delivered', origin: 'user', objectiveId: 'a:0', scu: 8, boxIds: ['a:0#1'] }])
    const kept = delivered8.boxOffGrid.filter((id) => id.startsWith('a:0#'))
    expect(kept).toHaveLength(1)
    expect(sizeIn(delivered8, kept[0]!)).toBe(32)
    expect(plan(delivered8).hold.initial.offGrid.map((q) => q.boxId).sort()).toEqual([...kept, 'b:0#0'].sort())
    // the 32 is delivered too: its toggle is pruned
    const delivered32 = run(delivered8, [{ type: 'cargo.delivered', origin: 'user', objectiveId: 'a:0', scu: 32 }])
    expect(delivered32.boxOffGrid).toEqual(['b:0#0'])
    // an ended contract's boxes lose their toggles
    const ended = run(delivered32, [{ type: 'contract.ended', origin: 'user', id: 'b', status: 'abandoned' }])
    expect(ended.boxOffGrid).toEqual([])
  })

  it('restart mid-run: unknown legs, a collected leg and off-grid toggles survive the state file', async () => {
    const leg = (id: string, location: string): PickupLeg => ({ id, location, rawLocation: location, scu: null, source: 'log' })
    const three = objective({
      id: 'm:0', scuTotal: 300, destination: baijini, rawDestination: 'Baijini Point',
      pickups: [{ ...leg('m:0~p0', tressler), scu: 64, source: 'user' }, leg('m:0~p1', everus), leg('m:0~p2', seraphim)]
    })
    const state = run(
      { ...emptyState(), contracts: { m: contract('m', [three], '2026-11-26T09:00:00Z') }, shipName: SHIP, currentLocation: tressler },
      [
        { type: 'cargo.pickedUp', origin: 'user', objectiveId: 'm:0', scu: 64, legId: 'm:0~p0' },
        { type: 'box.setOffGrid', origin: 'user', boxIds: ['m:0#1'], offGrid: true }
      ]
    )
    expect(state.collected).toEqual({ 'm:0~p0': 64 })
    expect(state.boxOffGrid).toEqual(['m:0#1'])
    const dir = mkdtempSync(join(tmpdir(), 'bca-offgrid-'))
    try {
      const file = join(dir, 'state.json')
      await saveState(file, state)
      const loaded = loadState(file)
      expect(loaded).toEqual(state)
      expect(plan(loaded).hold).toEqual(plan(state).hold)
      expect(plan(loaded).hold.initial.offGrid.map((q) => q.boxId)).toEqual(['m:0#1'])
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it("'offgrid' is a pseudo-bay: no grid spot, never support-checked, never a carrier", () => {
    const state: AppState = {
      ...emptyState(),
      contracts: { a: contract('a', [cargo('a:0', 16, seraphim)], '2026-11-26T09:00:00Z') },
      aboard: { 'a:0': 16 },
      collected: { 'a:0~p0': 16 },
      shipName: SHIP,
      currentLocation: everus
    }
    const pad: BoxPlacement = { boxId: 'a:0#0', bayId: OFFGRID_BAY, x: 0, y: 0, z: 0, w: 2, l: 4, h: 2, rotated: false }
    expect(placementProblem(state, pad, ref)).toMatch(/off-grid/i)
    expect(applyCommand(state, { type: 'box.move', origin: 'user', placement: pad }, ref, NOW).ok).toBe(false)
    const bay = C2[0]!
    expect(isSupported(bay, { ...pad, y: 5 }, [])).toBe(true)
    const high: BoxPlacement = { boxId: 'x', bayId: bay.id, x: 0, y: 2, z: 0, w: 2, l: 4, h: 2, rotated: false }
    expect(isSupported(bay, high, [{ ...high, boxId: 'under', bayId: OFFGRID_BAY, y: 0 }])).toBe(false)
  })
})

describe('planHold off-grid', () => {
  const boxes = (prefix: string, size: number, count: number, dropIndex: number): PlanBox[] =>
    Array.from({ length: count }, (_, i) => ({ id: `${prefix}-${size}-${i}`, size, dropIndex, group: prefix }))

  it('boxes beyond the full hold go off-grid at every step they are aboard, soonest-delivered first', () => {
    // 12 x 32 for the first drop, 12 x 32 for the second: 768 on 696
    const early = boxes('e', 32, 12, 1)
    const late = boxes('l', 32, 12, 2)
    const events: HoldEvent[] = [
      { load: [...early, ...late], drop: [] },
      { load: [], drop: early.map((b) => b.id) },
      { load: [], drop: late.map((b) => b.id) }
    ]
    const [s0, s1, s2] = planHold(C2, events, { fixed: [], pins: [] }).steps
    // the volume excess (72) in whole boxes: three early 32s; a layout miss stays unplaced
    const off = s0!.offGrid.map((q) => q.boxId)
    expect(off).toEqual(['e-32-0', 'e-32-1', 'e-32-2'])
    expect(s0!.placements.length + off.length + s0!.unplaced.length).toBe(24)
    // the early boxes leave at step 1: the hold has room, nothing is off-grid any more
    expect(s1!.offGrid).toEqual([])
    expect(s1!.placements).toHaveLength(12)
    expect(s2!.placements).toEqual([])
  })

  it('a toggled box wins over its confirmed spot and over a pin', () => {
    const [kept, pinned] = boxes('k', 16, 2, 1)
    const at: BoxPlacement = { boxId: kept!.id, bayId: C2[0]!.id, x: 0, y: 0, z: 0, w: 2, l: 4, h: 2, rotated: false }
    const pin: BoxPlacement = { ...at, boxId: pinned!.id, x: 2 }
    const events: HoldEvent[] = [{ load: [pinned!], drop: [] }, { load: [], drop: [kept!.id, pinned!.id] }]
    const result = planHold(C2, events, { fixed: [{ box: kept!, placement: at }], pins: [pin], offGridPinned: [kept!.id, pinned!.id] })
    const s0 = result.steps[0]!
    expect(s0.placements).toEqual([])
    expect(s0.offGrid.map((q) => [q.boxId, q.x])).toEqual([[kept!.id, 0], [pinned!.id, 1]])
    expect(s0.moveBack.sort()).toEqual([kept!.id, pinned!.id].sort())
    expect(result.steps[1]!.offGrid).toEqual([])
  })

  it('MOVE BACK is suggested only while the grid stays within capacity until the box leaves', () => {
    // 3 x 32 on the grid and a toggled 32 off it: the C2 has free cells for it, but not the SCU
    const onGrid = boxes('g', 32, 3, 2)
    const [toggled] = boxes('t', 32, 1, 2)
    const later = boxes('l', 4, 1, 2)
    const events: HoldEvent[] = [
      { load: [...onGrid, toggled!], drop: [] },
      { load: later, drop: [] },
      { load: [], drop: [...onGrid, toggled!, ...later].map((b) => b.id) }
    ]
    const plan = (capacity: number): string[][] =>
      planHold(C2, events, { fixed: [], pins: [], offGridPinned: [toggled!.id], capacity }).steps.map((s) => s.moveBack)
    // 96 + 32 = 128 fits 128 at event 0, but event 1 loads 4 more: 132 > 128
    expect(plan(128)).toEqual([[], [], []])
    expect(plan(132)).toEqual([[toggled!.id], [toggled!.id], []])
    expect(plan(100)).toEqual([[], [], []])
  })
})
