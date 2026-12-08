import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { loadReferenceData } from '@core/data/load'
import { holdFor } from '@core/hold/grids'
import type { BoxPlacement } from '@core/hold/types'
import { applyCommand, type Command } from '@core/model/commands'
import { emptyState, type AppState } from '@core/model/types'
import { buildPlan } from '@core/plan/buildPlan'
import { DEFAULT_COSTS } from '@core/plan/travel'

const ref = loadReferenceData(resolve(__dirname, '../../../data/reference'))
const NOW = '2026-11-26T10:00:00.000Z'
const SHIP = 'Crusader C2 Hercules Starlifter'
const ship = ref.ships.find((s) => s.name === SHIP)!
const bay = holdFor(SHIP, ref.holdData, ship.scu).bays.find((b) => b.id === 'large-c2')!

function run(state: AppState, cmd: Command): AppState {
  const r = applyCommand(state, cmd, ref, NOW)
  if (!r.ok) throw new Error(r.error)
  return r.state
}

/** a box `depth` cells in from the bay's exit, against the low x wall (large-c2 exits along z) */
function at(boxId: string, depth: number, size: 8 | 16 | 32): BoxPlacement {
  const l = size === 32 ? 8 : size === 16 ? 4 : 2
  const z = bay.exit.dir === -1 ? depth : bay.l - depth - l
  return { boxId, bayId: bay.id, x: 0, y: 0, z, w: 2, l, h: 2, rotated: false }
}
const spot = (p: BoxPlacement): string => `${p.bayId}:${p.x},${p.y},${p.z}`
const spots = (s: AppState): Record<string, string> => Object.fromEntries(Object.entries(s.boxPlacements).map(([id, p]) => [id, spot(p)]))

/** Iron `total` SCU, contract box limit `max` */
function setup(total: number, max: number | null = null): AppState {
  let s = run(emptyState(), { type: 'contract.accepted', origin: 'log', id: 'c1', title: 'Haul', acceptedAt: '2026-11-26T09:00:00Z', rawPickup: 'Everus Harbor' })
  s = run(s, { type: 'objective.added', origin: 'log', contractId: 'c1', commodity: 'Iron', scuTotal: total, rawDestination: 'Seraphim Station' })
  if (max !== null) s = run(s, { type: 'field.edit', origin: 'user', contractId: 'c1', objectiveId: null, field: 'maxBoxSize', value: max })
  return run(s, { type: 'ship.select', origin: 'user', name: SHIP })
}
const pick = (scu: number, boxIds?: string[], placements?: BoxPlacement[]): Command => ({ type: 'cargo.pickedUp', origin: 'user', objectiveId: 'c1:0', scu, boxIds, placements })
const deliver = (scu: number, boxIds?: string[]): Command => ({ type: 'cargo.delivered', origin: 'user', objectiveId: 'c1:0', scu, boxIds })
const confirm = (...p: BoxPlacement[]): Command => ({ type: 'box.placeConfirmed', origin: 'user', placements: p })

// Iron 40 = 32 (#0) + 8 (#1), both aboard: the 8 near the exit, the 32 behind it
const loaded = (): AppState => run(run(setup(40), pick(40)), confirm(at('c1:0#1', 0, 8), at('c1:0#0', 2, 32)))

describe('box identity across amount changes (rekeyObjective)', () => {
  it('a delivery naming its box removes exactly that box; the other keeps its spot under its new id', () => {
    // owner delivers the 32 first although the 8 sits nearer the exit
    const s = run(loaded(), deliver(32, ['c1:0#0']))
    // delivered [32] = #0, aboard [8] = #1
    expect(spots(s)).toEqual({ 'c1:0#1': spot(at('x', 0, 8)) })
  })

  it('out-of-order delivery of the 8 leaves no phantom: the 32 is the one box aboard', () => {
    const s = run(loaded(), deliver(8, ['c1:0#1']))
    expect(s.aboard['c1:0']).toBe(32)
    // delivered [8] = #0, aboard [32] = #1 at the 32's spot
    expect(spots(s)).toEqual({ 'c1:0#1': spot(at('x', 2, 32)) })
    const hold = buildPlan(s, ref, DEFAULT_COSTS).hold
    expect(hold.current.map((p) => p.boxId)).toEqual(['c1:0#1'])
    expect(hold.warnings).toEqual([])
  })

  it('a delivery without box ids takes the boxes nearest the exit whose sizes sum exactly to the SCU', () => {
    // 8 SCU: the 8 near the exit
    expect(spots(run(loaded(), deliver(8)))).toEqual({ 'c1:0#1': spot(at('x', 2, 32)) })
    // 32 SCU: the 8 is nearer but 8 alone is not 32, so the 32 behind it leaves
    expect(spots(run(loaded(), deliver(32)))).toEqual({ 'c1:0#1': spot(at('x', 0, 8)) })
  })

  it('a pickup with box ids confirms their spots on the new ids; the 8 picked first keeps its spot', () => {
    // the 32 was not handed out: only the 8 (~p0#1 of the waiting 32 + 8) came aboard
    let s = run(setup(40), pick(8, ['c1:0~p0#1'], [{ ...at('c1:0~p0#1', 0, 8) }]))
    expect(spots(s)).toEqual({ 'c1:0#0': spot(at('x', 0, 8)) })
    // later the 32 (waiting ~p0#0 now) comes aboard after the 8: aboard [8, 32] = #0, #1 (HC-R1: a pickup appends)
    s = run(s, pick(32, ['c1:0~p0#0'], [at('c1:0~p0#0', 2, 32)]))
    expect(spots(s)).toEqual({ 'c1:0#0': spot(at('x', 0, 8)), 'c1:0#1': spot(at('x', 2, 32)) })
  })

  it('a pickup spot that is not legal is not confirmed, and the pickup still applies', () => {
    const s0 = run(run(setup(40), pick(8, ['c1:0~p0#1'])), confirm(at('c1:0#0', 0, 8)))
    // the 32 (waiting ~p0#0 now): its planned spot overlaps the 8 (the owner did not move it)
    const s = run(s0, pick(32, ['c1:0~p0#0'], [at('c1:0~p0#0', 0, 32)]))
    expect(s.aboard['c1:0']).toBe(40)
    // HC-R1: the 8 aboard keeps #0; the 32 is appended as #1 without a spot
    expect(spots(s)).toEqual({ 'c1:0#0': spot(at('x', 0, 8)) })
  })

  it('ADJUST ABOARD off a former boundary keeps the boxes that still exist', () => {
    // 64 = 4 x 16, all aboard; 40 aboard = 16 + 16 + 8: the two 16s deepest in stay where they are
    let s = run(setup(64, 16), pick(64))
    s = run(s, confirm(at('c1:0#0', 0, 16), at('c1:0#1', 4, 16), at('c1:0#2', 8, 16)))
    s = run(s, { type: 'cargo.setAboard', origin: 'user', objectiveId: 'c1:0', scu: 40 })
    // removed 24: no boxes sum to it, so boxes are pulled from the exit until covered (#3 unconfirmed last)
    expect(spots(s)).toEqual({ 'c1:0#0': spot(at('x', 8, 16)) })
    expect(buildPlan(s, ref, DEFAULT_COSTS).hold.warnings).toEqual([])
  })

  it('a box limit edit carries the spots of boxes whose size still exists and drops the others', () => {
    const edit = (value: number): Command => ({ type: 'field.edit', origin: 'user', contractId: 'c1', objectiveId: null, field: 'maxBoxSize', value })
    // 40 = 16 + 16 + 8 at limit 16: the 8 keeps its spot, the 32 no longer exists
    const s = run(loaded(), edit(16))
    expect(spots(s)).toEqual({ 'c1:0#2': spot(at('x', 0, 8)) })
    expect(buildPlan(s, ref, DEFAULT_COSTS).hold.warnings.filter((w) => w.includes('NO LONGER VALID'))).toEqual([])
  })

  it('a scuTotal increase after pickup keeps every confirmed spot', () => {
    const s = run(loaded(), { type: 'field.edit', origin: 'user', contractId: 'c1', objectiveId: 'c1:0', field: 'scuTotal', value: 52 })
    expect(spots(s)).toEqual(spots(loaded()))
  })

  it('pins of waiting boxes follow their box when an earlier one is picked', () => {
    // 40 waiting at the leg = 32 (~p0#0) + 8 (~p0#1); the 8 is pinned
    let s = run(setup(40), { type: 'box.move', origin: 'user', placement: at('c1:0~p0#1', 0, 8) })
    expect(Object.keys(s.boxPins)).toEqual(['c1:0~p0#1'])
    // the 32 comes aboard: the leg's waiting is now just the 8 at ~p0#0 (aboard [32] = #0)
    s = run(s, pick(32, ['c1:0~p0#0']))
    expect(Object.keys(s.boxPins)).toEqual(['c1:0~p0#0'])
    expect(spot(s.boxPins['c1:0~p0#0']!)).toBe(spot(at('x', 0, 8)))
  })
})
