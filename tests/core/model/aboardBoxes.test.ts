// F0 of the hold clusters spec: boxes already aboard never change size; a pickup adds its own boxes, a delivery
// removes whole boxes (AppState.aboardBoxes, kept by rekeyObjective).
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { loadReferenceData } from '@core/data/load'
import { applyCommand, type Command } from '@core/model/commands'
import { Store } from '@core/model/store'
import { emptyState, type AppState } from '@core/model/types'
import { buildPlan } from '@core/plan/buildPlan'
import { DEFAULT_COSTS } from '@core/plan/travel'
import { loadState, saveState } from '../../../src/main/persistence'

const ref = loadReferenceData(resolve(__dirname, '../../../data/reference'))
const NOW = '2026-12-08T10:00:00.000Z'
const SHIP = 'Crusader C2 Hercules Starlifter'

function run(state: AppState, cmd: Command): AppState {
  const r = applyCommand(state, cmd, ref, NOW)
  if (!r.ok) throw new Error(r.error)
  return r.state
}
const runAll = (state: AppState, cmds: Command[]): AppState => cmds.reduce(run, state)

/** Iron `total` SCU, one pickup leg, on the C2 */
function setup(total: number): AppState {
  return runAll(emptyState(), [
    { type: 'contract.accepted', origin: 'log', id: 'c1', title: 'Haul', acceptedAt: '2026-12-08T09:00:00Z', rawPickup: 'Everus Harbor' },
    { type: 'objective.added', origin: 'log', contractId: 'c1', commodity: 'Iron', scuTotal: total, rawDestination: 'Seraphim Station' },
    { type: 'ship.select', origin: 'user', name: SHIP }
  ])
}
const pick = (scu: number, boxIds?: string[]): Command => ({ type: 'cargo.pickedUp', origin: 'user', objectiveId: 'c1:0', scu, boxIds })
const deliver = (scu: number, boxIds?: string[]): Command => ({ type: 'cargo.delivered', origin: 'user', objectiveId: 'c1:0', scu, boxIds })
const setAboard = (scu: number): Command => ({ type: 'cargo.setAboard', origin: 'user', objectiveId: 'c1:0', scu })

/** the hold view's aboard box sizes of c1:0, in id order */
function aboardSizes(s: AppState): number[] {
  const hold = buildPlan(s, ref, DEFAULT_COSTS).hold
  const sizes = hold.boxSizes['c1:0'] ?? []
  const aboard = new Set(hold.initial.placements.map((p) => p.boxId).concat(hold.initial.offGrid.map((p) => p.boxId), hold.initial.unplaced))
  return sizes.flatMap((size, k) => (aboard.has(`c1:0#${k}`) ? [size] : []))
}

const S179 = [32, 32, 32, 32, 32, 16, 2, 1]

describe('boxes aboard keep their sizes (F0)', () => {
  it('a second pickup appends its own boxes; the boxes aboard keep sizes and ids', () => {
    let s = run(setup(358), pick(179))
    expect(s.aboardBoxes?.['c1:0']).toEqual(S179)
    expect(aboardSizes(s)).toEqual(S179)
    s = run(s, pick(179))
    // before F0 the 358 aboard were split as one total: 32×11 + 4 + 2, and the 16, 2 and 1 lost their spots
    expect(s.aboardBoxes?.['c1:0']).toEqual([...S179, ...S179])
    expect(aboardSizes(s)).toEqual([...S179, ...S179])
  })

  it('confirmed spots of the boxes aboard survive a second pickup, every one under the same id', () => {
    let s = run(setup(358), pick(179))
    const planned = buildPlan(s, ref, DEFAULT_COSTS).hold.initial.placements
    expect(planned).toHaveLength(S179.length)
    s = run(s, { type: 'box.placeConfirmed', origin: 'user', placements: planned })
    const before = s.boxPlacements
    s = run(s, pick(179))
    for (const [id, p] of Object.entries(before)) expect(s.boxPlacements[id], id).toEqual(p)
    expect(buildPlan(s, ref, DEFAULT_COSTS).hold.current).toHaveLength(S179.length)
  })

  it('a delivery removes the named box; the others keep their sizes and spots', () => {
    // 19 + 19 aboard as [16, 2, 1, 16, 2, 1]; a re-split of the 38 would be [32, 4, 2]
    let s = runAll(setup(38), [pick(19), pick(19)])
    expect(s.aboardBoxes?.['c1:0']).toEqual([16, 2, 1, 16, 2, 1])
    const planned = buildPlan(s, ref, DEFAULT_COSTS).hold.initial.placements
    s = run(s, { type: 'box.placeConfirmed', origin: 'user', placements: planned })
    const spotOf = (id: string) => {
      const p = s.boxPlacements[id]!
      return `${p.bayId}:${p.x},${p.y},${p.z}`
    }
    const kept = ['c1:0#0', 'c1:0#1', 'c1:0#2', 'c1:0#4', 'c1:0#5'].map(spotOf)
    s = run(s, deliver(16, ['c1:0#3']))
    // the delivered 16 is box #0 now; the five boxes aboard follow it, in their order
    expect(s.aboardBoxes?.['c1:0']).toEqual([16, 2, 1, 2, 1])
    expect(['c1:0#1', 'c1:0#2', 'c1:0#3', 'c1:0#4', 'c1:0#5'].map((id) => {
      const p = s.boxPlacements[id]!
      return `${p.bayId}:${p.x},${p.y},${p.z}`
    })).toEqual(kept)
  })

  it('a delivery without box ids takes whole boxes summing exactly to it', () => {
    const s = run(runAll(setup(38), [pick(19), pick(19)]), deliver(3))
    expect(s.aboardBoxes?.['c1:0']?.reduce((a, b) => a + b, 0)).toBe(35)
    expect([...(s.aboardBoxes?.['c1:0'] ?? [])].sort((a, b) => b - a)).toEqual([16, 16, 2, 1])
  })

  it('ADJUST ABOARD up adds the difference as its own boxes', () => {
    const s = run(run(setup(38), pick(19)), setAboard(38))
    expect(s.aboardBoxes?.['c1:0']).toEqual([16, 2, 1, 16, 2, 1])
  })

  it('ADJUST ABOARD down by an amount no boxes make takes the fewest covering boxes and re-splits the rest', () => {
    const s = run(run(setup(32), pick(32)), setAboard(10))
    expect(s.aboardBoxes?.['c1:0']).toEqual([8, 2])
  })

  it('ADJUST ABOARD down takes the boxes with the least SCU covering the change, so the rest keep their spots (HC-R14)', () => {
    // aboard [32, 8] with spots; 6 SCU less: only the 8 covers it with the least SCU, the 32 keeps its spot
    let s = run(setup(40), pick(40))
    s = run(s, { type: 'box.placeConfirmed', origin: 'user', placements: buildPlan(s, ref, DEFAULT_COSTS).hold.initial.placements })
    const spot32 = s.boxPlacements['c1:0#0']!
    expect(spot32.w * spot32.l * spot32.h).toBe(32)
    const down6 = run(s, setAboard(34))
    expect(down6.aboardBoxes?.['c1:0']).toEqual([32, 2])
    expect(down6.boxPlacements['c1:0#0']).toEqual(spot32)
    // 10 SCU less: the 32 alone covers it with less SCU than both boxes; the 8 keeps its spot, 22 come back re-split
    const spot8 = s.boxPlacements['c1:0#1']!
    const down10 = run(s, setAboard(30))
    expect(down10.aboardBoxes?.['c1:0']).toEqual([8, 16, 4, 2])
    expect(down10.boxPlacements['c1:0#0']).toEqual({ ...spot8, boxId: 'c1:0#0' })
  })

  it('everything delivered leaves no list behind', () => {
    const s = run(run(setup(19), pick(19)), deliver(19))
    expect(s.aboardBoxes?.['c1:0']).toBeUndefined()
  })

  it('a state saved before the list splits the aboard SCU as before, and the first change keeps those boxes', () => {
    const old = { ...run(setup(76), pick(38)) }
    delete old.aboardBoxes
    // [32, 4, 2] as every version before F0 split 38
    expect(aboardSizes(old)).toEqual([32, 4, 2])
    const s = run(old, pick(38))
    expect(s.aboardBoxes?.['c1:0']).toEqual([32, 4, 2, 32, 4, 2])
  })

  it('a box limit below a kept size re-splits the boxes aboard', () => {
    let s = runAll(setup(38), [pick(19), pick(19)])
    s = run(s, { type: 'field.edit', origin: 'user', contractId: 'c1', objectiveId: null, field: 'maxBoxSize', value: 8 })
    expect(s.aboardBoxes?.['c1:0']).toEqual([8, 8, 8, 8, 4, 2])
    expect(aboardSizes(s)).toEqual([8, 8, 8, 8, 4, 2])
  })

  it('an invalid list is ignored: the aboard SCU is split as before', () => {
    const s = { ...run(setup(38), pick(19)), aboardBoxes: { 'c1:0': [16, 2] } }
    expect(aboardSizes(s)).toEqual([16, 2, 1])
  })

  it('survives a save and a load; malformed entries are dropped', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'bca-aboard-'))
    try {
      const file = join(dir, 'state.json')
      const s = runAll(setup(38), [pick(19), pick(19)])
      await saveState(file, s)
      expect(loadState(file).aboardBoxes).toEqual({ 'c1:0': [16, 2, 1, 16, 2, 1] })
      await saveState(file, { ...s, aboardBoxes: { 'c1:0': [16, 'x', 3] as unknown as number[], 'c1:1': 5 as unknown as number[] } })
      expect(loadState(file).aboardBoxes).toEqual({})
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe('boxes aboard keep their sizes (F0): review cases', () => {
  const spotOf = (s: AppState, id: string): string => {
    const p = s.boxPlacements[id]!
    return `${p.bayId}:${p.x},${p.y},${p.z}`
  }

  it('a ship switch keeps the sizes when the new ship takes them, and re-splits when it does not', () => {
    const s = runAll(setup(38), [pick(19), pick(19)])
    const ironclad = run(s, { type: 'ship.select', origin: 'user', name: 'Drake Ironclad' })
    expect(ironclad.aboardBoxes?.['c1:0']).toEqual([16, 2, 1, 16, 2, 1])
    // the Caterpillar takes no 32: 32 + 8 re-split as 24 + 16
    const big = run(setup(40), pick(40))
    expect(big.aboardBoxes?.['c1:0']).toEqual([32, 8])
    expect(run(big, { type: 'ship.select', origin: 'user', name: 'Drake Caterpillar' }).aboardBoxes?.['c1:0']).toEqual([24, 16])
  })

  it('UNDO replays the commands and gives back the same list', () => {
    const store = new Store(setup(38), ref, DEFAULT_COSTS, () => NOW)
    expect(store.dispatch(pick(19)).ok).toBe(true)
    const once = store.state.aboardBoxes
    expect(store.dispatch(pick(19)).ok).toBe(true)
    expect(store.state.aboardBoxes?.['c1:0']).toEqual([16, 2, 1, 16, 2, 1])
    expect(store.undo()).toBe(true)
    expect(store.state.aboardBoxes).toEqual(once)
  })

  it('a middle box delivered: the others keep spots and off-grid toggles, and pins of waiting boxes stay', () => {
    // 57 = 19 + 19 aboard, 19 still waiting with a pin on its 16
    let s = runAll(setup(57), [pick(19), pick(19)])
    const plan = buildPlan(s, ref, DEFAULT_COSTS).hold
    s = run(s, { type: 'box.placeConfirmed', origin: 'user', placements: plan.initial.placements.filter((p) => p.boxId !== 'c1:0#4') })
    s = run(s, { type: 'box.setOffGrid', origin: 'user', boxIds: ['c1:0#4'], offGrid: true })
    const pinAt = plan.steps.flatMap((st) => st.placements).find((p) => p.boxId === 'c1:0~p0#0')!
    s = run(s, { type: 'box.move', origin: 'user', placement: pinAt })
    expect(s.boxPins['c1:0~p0#0']).toBeDefined()
    const kept = ['c1:0#0', 'c1:0#1', 'c1:0#2', 'c1:0#5'].map((id) => spotOf(s, id))
    s = run(s, deliver(16, ['c1:0#3']))
    // delivered [16] = #0; aboard [16, 2, 1, 2, 1] = #1..#5 in their order
    expect(s.aboardBoxes?.['c1:0']).toEqual([16, 2, 1, 2, 1])
    expect(['c1:0#1', 'c1:0#2', 'c1:0#3', 'c1:0#5'].map((id) => spotOf(s, id))).toEqual(kept)
    expect(s.boxOffGrid).toEqual(['c1:0#4'])
    expect(s.boxPins['c1:0~p0#0']).toEqual(pinAt)
  })

  it('a partial pickup at one leg, then another leg: each pickup keeps its own boxes', () => {
    const legs: Command = {
      type: 'contract.manual', origin: 'user',
      contract: {
        id: 'm', title: 'Legs', status: 'active', origin: 'user', acceptedAt: '2026-12-08T09:30:00Z', reward: null, maxBoxSize: null,
        objectives: [{ id: 'm:0', commodity: 'Iron', rawCommodity: 'Iron', scuTotal: 459, destination: 'Seraphim', rawDestination: null, pickups: [
          { id: 'm:0~p0', location: 'Everus Harbor', rawLocation: null, scu: 179, source: 'user' },
          { id: 'm:0~p1', location: 'Port Tressler', rawLocation: null, scu: 280, source: 'user' }
        ] }],
        provenance: {}, conflicts: []
      }
    }
    let s = runAll(emptyState(), [legs, { type: 'ship.select', origin: 'user', name: SHIP }])
    s = run(s, { type: 'cargo.pickedUp', origin: 'user', objectiveId: 'm:0', legId: 'm:0~p0', scu: 100 })
    expect(s.aboardBoxes?.['m:0']).toEqual([32, 32, 32, 4])
    s = run(s, { type: 'cargo.pickedUp', origin: 'user', objectiveId: 'm:0', legId: 'm:0~p1', scu: 280 })
    expect(s.aboardBoxes?.['m:0']).toEqual([32, 32, 32, 4, 32, 32, 32, 32, 32, 32, 32, 32, 24])
    s = run(s, { type: 'cargo.pickedUp', origin: 'user', objectiveId: 'm:0', legId: 'm:0~p0', scu: 79 })
    expect(s.aboardBoxes?.['m:0']).toEqual([32, 32, 32, 4, 32, 32, 32, 32, 32, 32, 32, 32, 24, 32, 32, 8, 4, 2, 1])
  })
})
