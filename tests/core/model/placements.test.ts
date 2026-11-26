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

const SHIP = 'Crusader C2 Hercules Starlifter'
const OTHER_SHIP = 'Aegis Avenger Titan'
const scuOf = (name: string): number => ref.ships.find((s) => s.name === name)!.scu
const bays = (name: string) => holdFor(name, ref.holdData, scuOf(name)).bays
const bay = bays(SHIP).find((b) => b.autoLoad)!

const place = (boxId: string, x = 0, y = 0, z = 0, w = 2, l = 2, h = 2, bayId = bay.id): BoxPlacement => ({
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

describe('hold placements', () => {
  it('box.placeConfirmed records placements and clears matching pins', () => {
    let s = run(setup(), move(place('c1:0#1', 4, 0, 0)))
    expect(s.boxPins['c1:0#1']).toBeDefined()
    s = run(s, placed([place('c1:0#0'), place('c1:0#1', 4, 0, 0)]))
    expect(Object.keys(s.boxPlacements)).toEqual(['c1:0#0', 'c1:0#1'])
    expect(s.boxPins).toEqual({})
  })

  it('box.placeConfirmed rejects bad spots', () => {
    const s = setup()
    expect(fails(s, placed([place('c1:0#0', 0, 0, 0, 2, 2, 2, 'no-such-bay')]))).toBe(true)
    expect(fails(s, placed([place('c1:0#0', bay.w, 0, 0)]))).toBe(true) // outside the bay
    expect(fails(s, placed([place('c1:0#0', -1)]))).toBe(true)
    expect(fails(s, placed([place('c1:0#0', 0, 0, 0, 0, 2, 2)]))).toBe(true)
    expect(fails(s, placed([place('ghost:9#0')]))).toBe(true) // unknown objective
    expect(fails(s, placed([place('nohash')]))).toBe(true)
    expect(fails(s, placed([place('c1:0#0'), place('c1:0#1', 1, 1, 1)]))).toBe(true) // overlap inside the batch
    expect(fails(run(s, placed([place('c1:0#0')])), placed([place('c1:0#1', 1, 0, 1)]))).toBe(true) // overlap with a confirmed box
    expect(fails({ ...s, shipName: null }, placed([place('c1:0#0')]))).toBe(true)
  })

  it('a bay that is not auto-loaded is rejected', () => {
    const shown = bays(SHIP).find((b) => !b.autoLoad)
    if (!shown) return
    expect(fails(setup(), placed([place('c1:0#0', 0, 0, 0, 1, 1, 1, shown.id)]))).toBe(true)
  })

  it('box.move updates a placement of an aboard box, else pins', () => {
    let s = run(setup(), placed([place('c1:0#0')]))
    s = run(s, move(place('c1:0#0', 4, 0, 0)))
    expect(s.boxPlacements['c1:0#0'].x).toBe(4)
    expect(s.boxPins).toEqual({})
    s = run(s, move(place('c1:0#1', bay.w - 2, 0, 0)))
    expect(s.boxPins['c1:0#1'].x).toBe(bay.w - 2)
    expect(Object.keys(s.boxPlacements)).toEqual(['c1:0#0'])
    // nothing aboard: even a known box id is a pin
    const idle = run(setup(), { type: 'cargo.setAboard', origin: 'user', objectiveId: 'c1:0', scu: 0 })
    expect(run(idle, move(place('c1:0#0'))).boxPins['c1:0#0']).toBeDefined()
  })

  it('box.move rejects overlap with confirmed boxes and out-of-bay coordinates, but allows moving onto its own spot', () => {
    const s = run(setup(), placed([place('c1:0#0')]))
    expect(fails(s, move(place('c1:0#1', 1, 0, 0)))).toBe(true)
    expect(fails(s, move(place('c1:0#1', 0, 0, bay.l)))).toBe(true)
    expect(fails(s, move(place('c1:0#0', 1, 0, 0)))).toBe(false)
  })

  it('box.release drops placements and pins', () => {
    let s = run(setup(), placed([place('c1:0#0')]))
    s = run(s, move(place('c1:0#1', 4, 0, 0)))
    s = run(s, { type: 'box.release', origin: 'user', boxIds: ['c1:0#0', 'c1:0#1', 'unknown#0'] })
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
    s = run(s, placed([place('c1:0#0')]))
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
    s = run(s, placed([place('c1:0#0')]))
    s = run(s, set(64))
    expect(s.aboard['c1:0']).toBe(0)
    expect(s.boxPlacements).toEqual({})
  })

  it('edit after placement keeps surviving boxes', () => {
    // 64 SCU on this ship splits into two 32 SCU boxes: c1:0#0 and c1:0#1
    let s = run(setup(), placed([place('c1:0#0', 0, 0, 0, 2, 8, 2)]))
    s = run(s, move(place('c1:0#1', 4, 0, 0, 2, 8, 2)))
    const edit = (value: number): Command => ({ type: 'field.edit', origin: 'user', contractId: 'c1', objectiveId: 'c1:0', field: 'scuTotal', value })
    const shrunk = run(s, edit(32))
    expect(shrunk.contracts.c1.objectives[0].scuTotal).toBe(32)
    expect(Object.keys(shrunk.boxPlacements)).toEqual(['c1:0#0'])
    expect(shrunk.boxPins).toEqual({})
    const grown = run(s, edit(96))
    expect(Object.keys(grown.boxPlacements)).toEqual(['c1:0#0'])
    expect(Object.keys(grown.boxPins)).toEqual(['c1:0#1'])
  })

  it('ship switch drops foreign placements and records a warning', () => {
    expect(bays(OTHER_SHIP).some((b) => b.id === bay.id)).toBe(false)
    let s = run(setup(), placed([place('c1:0#0')]))
    s = run(s, move(place('c1:0#1', 4, 0, 0)))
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
