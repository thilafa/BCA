import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { loadReferenceData } from '@core/data/load'
import { holdFor } from '@core/hold/grids'
import type { BoxPlacement } from '@core/hold/types'
import { applyCommand, type Command } from '@core/model/commands'
import { emptyState, type AppState } from '@core/model/types'

const ref = loadReferenceData(resolve(__dirname, '../../../data/reference'))
const NOW = '2026-11-26T10:00:00.000Z'

function deepFreeze<T>(o: T): T {
  if (o && typeof o === 'object' && !Object.isFrozen(o)) {
    Object.freeze(o)
    for (const v of Object.values(o as object)) deepFreeze(v)
  }
  return o
}

function run(state: AppState, cmd: Command): AppState {
  const r = applyCommand(deepFreeze(state), cmd, ref, NOW)
  if (!r.ok) throw new Error(r.error)
  return r.state
}
const fails = (s: AppState, cmd: Command): boolean => !applyCommand(deepFreeze(s), cmd, ref, NOW).ok
/** the rejection text of a command, or null when it applies */
const placementProblemOf = (s: AppState, cmd: Command): string | null => {
  const r = applyCommand(deepFreeze(s), cmd, ref, NOW)
  return r.ok ? null : r.error
}

const SHIP = 'Crusader C2 Hercules Starlifter'
const OTHER_SHIP = 'Aegis Avenger Titan'
const scuOf = (name: string): number => ref.ships.find((s) => s.name === name)!.scu
const bays = (name: string) => holdFor(name, ref.holdData, scuOf(name)).bays
const bay = bays(SHIP).find((b) => b.autoLoad)!

const place = (boxId: string, x = 0, y = 0, z = 0, w = 2, l = 8, h = 2, bayId = bay.id): BoxPlacement => ({
  boxId, bayId, x, y, z, w, l, h, rotated: false
})
const placed = (p: BoxPlacement[]): Command => ({ type: 'box.placeConfirmed', origin: 'user', placements: p })
const move = (p: BoxPlacement): Command => ({ type: 'box.move', origin: 'user', placement: p })

// Iron 64 SCU, ship selected, 32 SCU aboard
function setup(): AppState {
  let s = run(emptyState(), {
    type: 'contract.accepted', origin: 'log', id: 'c1', title: 'Haul', acceptedAt: '2026-11-26T09:00:00Z', rawPickup: 'Area 18'
  })
  s = run(s, { type: 'objective.added', origin: 'log', contractId: 'c1', commodity: 'Iron', scuTotal: 64, rawDestination: 'Ruin Station' })
  s = run(s, { type: 'ship.select', origin: 'user', name: SHIP })
  return run(s, { type: 'cargo.pickedUp', origin: 'user', objectiveId: 'c1:0', scu: 32 })
}
// both 32 SCU boxes aboard
const full = (): AppState => run(setup(), { type: 'cargo.pickedUp', origin: 'user', objectiveId: 'c1:0', scu: 32 })
const deliver = (scu: number, origin: 'user' | 'log' = 'user'): Command => ({ type: 'cargo.delivered', origin, objectiveId: 'c1:0', scu })

describe('hold placements', () => {
  it('box.placeConfirmed records placements and clears matching pins', () => {
    let s = run(setup(), move(place('c1:0~p0#0', 4, 0, 0)))
    expect(s.boxPins['c1:0~p0#0']).toBeDefined()
    s = run(s, { type: 'cargo.pickedUp', origin: 'user', objectiveId: 'c1:0', scu: 32 })
    s = run(s, placed([place('c1:0#0'), place('c1:0#1', 4, 0, 0)]))
    expect(Object.keys(s.boxPlacements)).toEqual(['c1:0#0', 'c1:0#1'])
    expect(s.boxPins).toEqual({})
  })

  it('box.placeConfirmed rejects bad spots', () => {
    const s = full()
    expect(fails(s, placed([place('c1:0#0', 0, 0, 0, 2, 8, 2, 'no-such-bay')]))).toBe(true)
    expect(fails(s, placed([place('c1:0#0', bay.w, 0, 0)]))).toBe(true) // outside the bay
    expect(fails(s, placed([place('c1:0#0', -1)]))).toBe(true)
    expect(fails(s, placed([place('c1:0#0', 0, 0, 0, 0, 8, 2)]))).toBe(true)
    expect(fails(s, placed([place('ghost:9#0')]))).toBe(true) // unknown objective
    expect(fails(s, placed([place('nohash')]))).toBe(true)
    expect(fails(s, placed([place('c1:0#0'), place('c1:0#1', 1, 1, 1)]))).toBe(true) // overlap inside the batch
    expect(fails(run(s, placed([place('c1:0#0')])), placed([place('c1:0#1', 1, 0, 1)]))).toBe(true) // overlap with a confirmed box
    expect(fails({ ...s, shipName: null }, placed([place('c1:0#0')]))).toBe(true)
  })

  it('box.placeConfirmed replaces its boxes at once: a spot left by a box re-placed in the same command is free', () => {
    const s = run(full(), placed([place('c1:0#0'), place('c1:0#1', 4, 0, 0)]))
    const swapped = run(s, placed([place('c1:0#0', 4, 0, 0), place('c1:0#1')]))
    expect(swapped.boxPlacements).toEqual({ 'c1:0#0': place('c1:0#0', 4, 0, 0), 'c1:0#1': place('c1:0#1') })
    // a box not in the command still blocks its spot
    expect(fails(s, placed([place('c1:0#0', 4, 0, 0)]))).toBe(true)
  })

  it('placement size must match the box, honoring rotation', () => {
    const s = setup() // boxes c1:0#0 and #1 are 32 SCU = 2x8x2
    expect(fails(s, placed([place('c1:0#0', 0, 0, 0, 2, 2, 2)]))).toBe(true) // wrong size
    expect(fails(s, placed([place('c1:0#0', 0, 0, 0, 8, 2, 2)]))).toBe(true) // swapped but not flagged
    const turned = { ...place('c1:0#0', 0, 0, 0, 8, 2, 2), rotated: true }
    expect(fails(s, placed([turned]))).toBe(bay.w < 8)
    expect(fails(s, placed([{ ...place('c1:0#0'), rotated: true }]))).toBe(true) // flagged but not swapped
    expect(fails(s, move(place('c1:0~p0#0', 0, 0, 0, 2, 2, 2)))).toBe(true) // pins too
    expect(fails(s, placed([{ ...place('c1:0#0'), rotated: 'yes' as unknown as boolean }]))).toBe(true)
    // a 1x1x1 box cannot be turned
    let tiny = run(s, { type: 'field.edit', origin: 'user', contractId: 'c1', objectiveId: 'c1:0', field: 'scuTotal', value: 33 })
    tiny = run(tiny, { type: 'cargo.pickedUp', origin: 'user', objectiveId: 'c1:0', scu: 1 })
    expect(fails(tiny, placed([{ ...place('c1:0#1', 0, 0, 0, 1, 1, 1), rotated: true }]))).toBe(true)
    expect(fails(tiny, placed([place('c1:0#1', 0, 0, 0, 1, 1, 1)]))).toBe(false)
  })

  it('a box index beyond the objective box count is rejected', () => {
    const s = setup()
    expect(fails(s, placed([place('c1:0#2', 0, 0, 0, 2, 8, 2)]))).toBe(true)
    expect(fails(s, move(place('c1:0#2', 0, 0, 0, 2, 8, 2)))).toBe(true)
  })

  it('confirming a box needs it in the aboard segment', () => {
    const idle = run(setup(), { type: 'cargo.setAboard', origin: 'user', objectiveId: 'c1:0', scu: 0 })
    expect(fails(idle, placed([place('c1:0#0')]))).toBe(true)
    // 32 of 64 aboard: box #0 is aboard, the other 32 still waits at the pickup (its leg's box)
    expect(fails(setup(), placed([place('c1:0~p0#0', 4, 0, 0)]))).toBe(true)
    // after delivering box #0 it can be neither confirmed nor pinned
    const done = run(setup(), deliver(32))
    expect(fails(done, placed([place('c1:0#0')]))).toBe(true)
    expect(fails(done, move(place('c1:0#0')))).toBe(true)
  })

  it('a partial delivery without box ids removes the box nearest the exit; the other keeps its spot under its new id', () => {
    let s = run(full(), placed([place('c1:0#0'), place('c1:0#1', 4, 0, 0)]))
    s = run(s, deliver(32))
    expect(Object.keys(s.boxPlacements)).toEqual(['c1:0#1'])
    expect(s.boxPlacements['c1:0#1']).toEqual(place('c1:0#1', 4, 0, 0))
  })

  it('lowering aboard releases the boxes that left the aboard segment', () => {
    const s = run(full(), placed([place('c1:0#0'), place('c1:0#1', 4, 0, 0)]))
    const lowered = run(s, { type: 'cargo.setAboard', origin: 'user', objectiveId: 'c1:0', scu: 32 })
    expect(Object.keys(lowered.boxPlacements)).toEqual(['c1:0#0'])
  })

  it('an ended contract releases its placements and pins', () => {
    let s = run(setup(), placed([place('c1:0#0')]))
    s = run(s, move(place('c1:0~p0#0', 4, 0, 0)))
    s = run(s, { type: 'contract.ended', origin: 'log', id: 'c1', status: 'abandoned' })
    expect(s.boxPlacements).toEqual({})
    expect(s.boxPins).toEqual({})
  })

  it('delivering part of a box releases that box; delivering the last aboard cargo leaves nothing placed', () => {
    let s = run(setup(), placed([place('c1:0#0')]))
    // 16 of the one 32-SCU box: no aboard boxes sum to 16, so the box nearest the exit left; 16 stays aboard as a new box
    s = run(s, deliver(16))
    expect(s.boxPlacements).toEqual({})
    s = run(s, placed([{ ...place('c1:0#1', 0, 0, 0, 2, 4, 2) }]))
    s = run(s, deliver(16, 'log'))
    expect(s.boxPlacements).toEqual({})
  })

  it('ship switch drops a placement whose bay id exists on the new ship but no longer fits', () => {
    // both ships are gridless, so they share the bay id 'hold' at different sizes (8x5x2 vs 8x1x2)
    const big = 'Aegis Retaliator Bomber'
    const small = 'C.O. Mustang Alpha Vindicator'
    expect(bays(big)[0].id).toBe(bays(small)[0].id)
    let s = run(emptyState(), { type: 'contract.accepted', origin: 'log', id: 'c1', title: 'Haul', acceptedAt: '2026-11-26T09:00:00Z', rawPickup: 'Area 18' })
    s = run(s, { type: 'objective.added', origin: 'log', contractId: 'c1', commodity: 'Iron', scuTotal: 2, rawDestination: 'Ruin Station' })
    s = run(s, { type: 'ship.select', origin: 'user', name: big })
    s = run(s, { type: 'cargo.pickedUp', origin: 'user', objectiveId: 'c1:0', scu: 2 })
    const box = (z: number): BoxPlacement => ({ boxId: 'c1:0#0', bayId: 'hold', x: 0, y: 0, z, w: 1, l: 2, h: 1, rotated: false })
    s = run(s, placed([box(3)]))
    const dropped = run(s, { type: 'ship.select', origin: 'user', name: small }) // z 3..5 is outside 8x1x2
    expect(dropped.boxPlacements).toEqual({})
    expect(dropped.parseWarnings.at(-1)?.line).toBe('PLACEMENTS CLEARED: ship changed')
    // turned (2x1x1) at z 0 it is still legal in the 1-long bay: kept, no warning
    const turned: BoxPlacement = { ...box(0), w: 2, l: 1, rotated: true }
    s = run(run(s, { type: 'box.release', origin: 'user', boxIds: ['c1:0#0'] }), placed([turned]))
    const kept = run(s, { type: 'ship.select', origin: 'user', name: small })
    expect(kept.boxPlacements['c1:0#0']).toEqual(turned)
    expect(kept.parseWarnings).toEqual([])
  })

  it('a bay that is not auto-loaded is rejected', () => {
    const shown = bays(SHIP).find((b) => !b.autoLoad)
    if (!shown) return
    expect(fails(setup(), placed([place('c1:0#0', 0, 0, 0, 2, 8, 2, shown.id)]))).toBe(true)
  })

  it('box.placeConfirmed and box.move follow the support rule: on the floor or on boxes at least as large', () => {
    // 64 = 32 + 32 aboard; a third objective-free check uses the two 32s
    const s = full()
    // floating: nothing under it
    expect(placementProblemOf(s, placed([place('c1:0#0', 0, 2, 0)]))).toMatch(/not supported/)
    expect(fails(s, move(place('c1:0#0', 0, 2, 0)))).toBe(true)
    // on top of the other 32: carried
    const stacked = run(s, placed([place('c1:0#0'), place('c1:0#1', 0, 2, 0)]))
    expect(Object.keys(stacked.boxPlacements).sort()).toEqual(['c1:0#0', 'c1:0#1'])
    // half overhanging the box below
    expect(fails(run(s, placed([place('c1:0#0')])), move(place('c1:0#1', 0, 2, 4)))).toBe(true)
    // moving the carrier away would leave the top box floating
    expect(placementProblemOf(stacked, move(place('c1:0#0', 4, 0, 0)))).toMatch(/carries c1:0#1/)
    // a pin of a waiting box is only a planner target: no support check
    const half = run(setup(), placed([place('c1:0#0')]))
    expect(run(half, move(place('c1:0~p0#0', 4, 2, 0))).boxPins['c1:0~p0#0']).toBeDefined()
  })

  it('a smaller box cannot carry a larger one', () => {
    // Iron 40 = 32 + 8 aboard
    let s = run(emptyState(), { type: 'contract.accepted', origin: 'log', id: 'c1', title: 'Haul', acceptedAt: '2026-11-26T09:00:00Z', rawPickup: 'Area 18' })
    s = run(s, { type: 'objective.added', origin: 'log', contractId: 'c1', commodity: 'Iron', scuTotal: 40, rawDestination: 'Ruin Station' })
    s = run(s, { type: 'ship.select', origin: 'user', name: SHIP })
    s = run(s, { type: 'cargo.pickedUp', origin: 'user', objectiveId: 'c1:0', scu: 40 })
    const small = place('c1:0#1', 0, 0, 0, 2, 2, 2)
    expect(placementProblemOf(s, placed([small, place('c1:0#0', 0, 2, 0)]))).toMatch(/not supported/)
    expect(fails(s, placed([place('c1:0#0'), place('c1:0#1', 0, 2, 0, 2, 2, 2)]))).toBe(false)
  })

  it('box.move of an aboard box without a confirmed spot confirms it there (never a pin)', () => {
    const s = run(setup(), move(place('c1:0#0', 4, 0, 0)))
    expect(s.boxPlacements).toEqual({ 'c1:0#0': place('c1:0#0', 4, 0, 0) })
    expect(s.boxPins).toEqual({})
    // a stale pin on that box goes
    const pinned = { ...setup(), boxPins: { 'c1:0#0': place('c1:0#0') } }
    expect(run(pinned, move(place('c1:0#0', 4, 0, 0))).boxPins).toEqual({})
  })

  it('box.move updates a placement of an aboard box, else pins', () => {
    let s = run(setup(), placed([place('c1:0#0')]))
    s = run(s, move(place('c1:0#0', 4, 0, 0)))
    expect(s.boxPlacements['c1:0#0'].x).toBe(4)
    expect(s.boxPins).toEqual({})
    s = run(s, move(place('c1:0~p0#0', bay.w - 2, 0, 0)))
    expect(s.boxPins['c1:0~p0#0'].x).toBe(bay.w - 2)
    expect(Object.keys(s.boxPlacements)).toEqual(['c1:0#0'])
    // nothing aboard: even a known box id is a pin
    const idle = run(setup(), { type: 'cargo.setAboard', origin: 'user', objectiveId: 'c1:0', scu: 0 })
    expect(run(idle, move(place('c1:0~p0#0'))).boxPins['c1:0~p0#0']).toBeDefined()
  })

  it('box.move of a box aboard rejects overlap with confirmed boxes and out-of-bay coordinates, but allows moving onto its own spot', () => {
    const s = run(full(), placed([place('c1:0#0')]))
    expect(fails(s, move(place('c1:0#1', 1, 0, 0)))).toBe(true)
    expect(fails(s, move(place('c1:0#1', 0, 0, bay.l)))).toBe(true)
    expect(fails(s, move(place('c1:0#0', 1, 0, 0)))).toBe(false)
  })

  it('a pin may overlap a confirmed box (that box may leave before it loads: the planner checks it against the route), never leave its bay', () => {
    const s = run(setup(), placed([place('c1:0#0')]))
    expect(run(s, move(place('c1:0~p0#0', 1, 0, 0))).boxPins['c1:0~p0#0']).toEqual(place('c1:0~p0#0', 1, 0, 0))
    expect(fails(s, move(place('c1:0~p0#0', 0, 0, bay.l)))).toBe(true)
  })

  it('releasing a carrier unconfirms the box resting on it, and so does ending its contract', () => {
    const stacked = run(full(), placed([place('c1:0#0'), place('c1:0#1', 0, 2, 0)]))
    const released = run(stacked, { type: 'box.release', origin: 'user', boxIds: ['c1:0#0'] })
    expect(released.boxPlacements).toEqual({})
    // a passenger of another contract: the carrier's contract ends, the passenger is unconfirmed
    let s = run(setup(), placed([place('c1:0#0')]))
    s = run(s, { type: 'contract.accepted', origin: 'log', id: 'c2', title: 'Other', acceptedAt: '2026-11-26T09:30:00Z', rawPickup: 'Area 18' })
    s = run(s, { type: 'objective.added', origin: 'log', contractId: 'c2', commodity: 'Iron', scuTotal: 1, rawDestination: 'Ruin Station' })
    s = run(s, { type: 'cargo.pickedUp', origin: 'user', objectiveId: 'c2:0', scu: 1 })
    s = run(s, placed([place('c2:0#0', 0, 2, 0, 1, 1, 1)]))
    expect(s.boxPlacements['c2:0#0']).toBeDefined()
    const ended = run(s, { type: 'contract.ended', origin: 'log', id: 'c1', status: 'abandoned' })
    expect(ended.boxPlacements).toEqual({})
  })

  it('box.release drops placements and pins', () => {
    let s = run(setup(), placed([place('c1:0#0')]))
    s = run(s, move(place('c1:0~p0#0', 4, 0, 0)))
    s = run(s, { type: 'box.release', origin: 'user', boxIds: ['c1:0#0', 'c1:0~p0#0', 'unknown#0'] })
    expect(s.boxPlacements).toEqual({})
    expect(s.boxPins).toEqual({})
  })

  it('cargo.setAboard corrects the picked-up amount within bounds and releases placements at 0', () => {
    const set = (scu: number): Command => ({ type: 'cargo.setAboard', origin: 'user', objectiveId: 'c1:0', scu })
    let s = run(setup(), set(20))
    expect(s.aboard['c1:0']).toBe(20)
    s = run(s, { type: 'cargo.delivered', origin: 'user', objectiveId: 'c1:0', scu: 4 })
    expect(fails(s, set(61))).toBe(true) // 64 - 4 delivered = 60
    expect(run(s, set(60)).aboard['c1:0']).toBe(60)
    expect(fails(s, set(-1))).toBe(true)
    expect(fails(s, set(1.5))).toBe(true)
    expect(fails(s, { type: 'cargo.setAboard', origin: 'user', objectiveId: 'nope', scu: 1 })).toBe(true)
    // 4 delivered = box #0, the 16 aboard = box #1
    s = run(s, placed([place('c1:0#1', 0, 0, 0, 2, 4, 2)]))
    expect(run(s, set(0)).boxPlacements).toEqual({})
  })

  it('cargo.setDelivered sets delivered and reduces aboard when the total would be exceeded', () => {
    const set = (scu: number): Command => ({ type: 'cargo.setDelivered', origin: 'user', objectiveId: 'c1:0', scu })
    let s = run(setup(), set(10))
    expect(s.delivered['c1:0']).toBe(10)
    expect(s.aboard['c1:0']).toBe(32)
    s = run(s, set(50))
    expect(s.aboard['c1:0']).toBe(14)
    expect(fails(s, set(65))).toBe(true)
    expect(fails(s, set(-1))).toBe(true)
    // delivered 50 = 32 + 16 + 2 (#0..#2), aboard 14 = 8 + 4 + 2 (#3..#5)
    expect(fails(s, placed([place('c1:0#0', 0, 0, 0, 2, 8, 2)]))).toBe(true)
    s = run(s, placed([place('c1:0#3', 0, 0, 0, 2, 2, 2)]))
    s = run(s, set(64))
    expect(s.aboard['c1:0']).toBe(0)
    expect(s.boxPlacements).toEqual({})
  })

  it('edit after placement keeps surviving boxes', () => {
    // 64 SCU on this ship splits into two 32 SCU boxes: c1:0#0 and c1:0#1
    let s = run(setup(), placed([place('c1:0#0', 0, 0, 0, 2, 8, 2)]))
    s = run(s, move(place('c1:0~p0#0', 4, 0, 0, 2, 8, 2)))
    const edit = (value: number): Command => ({ type: 'field.edit', origin: 'user', contractId: 'c1', objectiveId: 'c1:0', field: 'scuTotal', value })
    const shrunk = run(s, edit(32))
    expect(shrunk.contracts.c1.objectives[0].scuTotal).toBe(32)
    expect(Object.keys(shrunk.boxPlacements)).toEqual(['c1:0#0'])
    expect(shrunk.boxPins).toEqual({})
    const grown = run(s, edit(96))
    expect(Object.keys(grown.boxPlacements)).toEqual(['c1:0#0'])
    expect(Object.keys(grown.boxPins)).toEqual(['c1:0~p0#0'])
  })

  it('ship switch drops foreign placements and records a warning', () => {
    expect(bays(OTHER_SHIP).some((b) => b.id === bay.id)).toBe(false)
    let s = run(setup(), placed([place('c1:0#0')]))
    s = run(s, move(place('c1:0~p0#0', 4, 0, 0)))
    expect(run(s, { type: 'ship.select', origin: 'user', name: SHIP })).toEqual(s)
    const switched = run(s, { type: 'ship.select', origin: 'user', name: OTHER_SHIP })
    expect(switched.shipName).toBe(OTHER_SHIP)
    expect(switched.boxPlacements).toEqual({})
    expect(switched.boxPins).toEqual({})
    expect(switched.parseWarnings).toEqual([{ line: 'PLACEMENTS CLEARED: ship changed', at: NOW }])
    // nothing to clear: no warning
    const bare = run(setup(), { type: 'ship.select', origin: 'user', name: OTHER_SHIP })
    expect(bare.parseWarnings).toEqual([])
  })

  it('placement commands are user-only', () => {
    const s = setup()
    const forged = (c: object): Command => ({ ...c, origin: 'log' }) as unknown as Command
    expect(fails(s, forged({ type: 'box.placeConfirmed', placements: [place('c1:0#0')] }))).toBe(true)
    expect(fails(s, forged({ type: 'box.move', placement: place('c1:0#0') }))).toBe(true)
    expect(fails(s, forged({ type: 'box.release', boxIds: [] }))).toBe(true)
    expect(fails(s, forged({ type: 'cargo.setAboard', objectiveId: 'c1:0', scu: 1 }))).toBe(true)
    expect(fails(s, forged({ type: 'cargo.setDelivered', objectiveId: 'c1:0', scu: 1 }))).toBe(true)
  })
})
