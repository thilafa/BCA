// Polish 3 STOP DONE panel: CONFIRM STOP records the stop as planned, an estimated pickup at its planned amount
// (the owner accepts it by confirming: this overrides MP-R27); ADJUST SCU records what the owner enters per pickup
// leg and per drop, as a total or as box counts. One batch, so UNDO reverts it in one step. The real reducer, plan
// and hold.
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { loadReferenceData } from '@core/data/load'
import type { LogHint } from '@core/log/stopConfirm'
import type { Command } from '@core/model/commands'
import { Store } from '@core/model/store'
import { emptyState, type PickupLeg } from '@core/model/types'
import { boxTotal, splitIntoBoxes, stopDoneCommands, stopDoneProblem, stopDoneRows, stopDoneSummary, type StopDoneRow } from '@core/plan/stopDone'
import { DEFAULT_COSTS } from '@core/plan/travel'
import { withoutPlans } from '../../builders'

const ref = loadReferenceData(resolve(__dirname, '../../../data/reference'))
const locId = (name: string): string => ref.locations.find((l) => l.name === name)!.id
const A = locId('Port Tressler')
const B = locId('Everus Harbor')
const D = locId('Seraphim Station')
const SHIP = 'Crusader C2 Hercules Starlifter'

const leg = (id: string, location: string, scu: number | null = null): PickupLeg => ({ id, location, rawLocation: null, scu, source: 'user' })
const manual = (id: string, at: string, objectives: { commodity: string; scuTotal: number; destination: string; pickups: PickupLeg[] }[], maxBoxSize = 16): Command => ({
  type: 'contract.manual',
  origin: 'user',
  contract: {
    id, title: `${id}-TITLE`, status: 'active', origin: 'user', acceptedAt: at, reward: null, maxBoxSize,
    objectives: objectives.map((o, i) => ({ id: `${id}:${i}`, rawCommodity: o.commodity, rawDestination: null, ...o })),
    provenance: {}, conflicts: []
  }
})

/**
 * At Port Tressler (the next stop): drop 32 Iron of K (aboard, 2 x 16) and pick up M's first leg, whose amount is
 * only an estimate (M: 300 Gold over Tressler and Everus, to Seraphim).
 */
function setup(): Store {
  const store = new Store(emptyState(), ref, DEFAULT_COSTS)
  const r = store.dispatchAll([
    { type: 'ship.select', origin: 'user', name: SHIP },
    { type: 'location.setCurrent', origin: 'user', id: B },
    manual('K', '2026-11-26T09:00:00.000Z', [{ commodity: 'Iron', scuTotal: 32, destination: A, pickups: [leg('K:0~p0', B, 32)] }]),
    { type: 'cargo.setAboard', origin: 'user', objectiveId: 'K:0', scu: 32 },
    manual('M', '2026-11-26T09:01:00.000Z', [{ commodity: 'Gold', scuTotal: 300, destination: D, pickups: [leg('M:0~p0', A), leg('M:0~p1', B)] }]),
    { type: 'route.setManualOrder', origin: 'user', order: [A, B, D] }
  ])
  expect(r.ok, r.ok ? '' : r.error).toBe(true)
  expect(store.plan.nextStop?.locationId).toBe(A)
  return store
}
const ctx = (store: Store) => ({ state: store.state, plan: store.plan, ships: ref.ships })
const rowOf = (rows: StopDoneRow[], side: 'pick' | 'drop'): StopDoneRow => rows.find((r) => r.side === side)!

describe('stopDoneRows and the summary', () => {
  it('one row per pickup leg and per drop at the next stop, with what is planned and the box sizes allowed', () => {
    const store = setup()
    const rows = stopDoneRows(ctx(store))
    expect(rows.map((r) => r.key)).toEqual(['pick:M:0~p0', 'drop:K:0'])
    const pick = rowOf(rows, 'pick')
    expect(pick).toMatchObject({ objectiveId: 'M:0', legId: 'M:0~p0', commodity: 'Gold', estimated: true, legAmount: true })
    expect(pick.planned).toBeGreaterThan(0)
    expect(pick.sizes).toEqual([16, 8, 4, 2, 1])
    expect(rowOf(rows, 'drop')).toMatchObject({ objectiveId: 'K:0', planned: 32, boxes: [16, 16], estimated: false, legAmount: false, max: 32 })
  })

  it('summarizes what CONFIRM STOP records: PICK n SCU · k BOX (EST), DROP — when nothing drops', () => {
    const store = setup()
    const rows = stopDoneRows(ctx(store))
    const pick = rowOf(rows, 'pick')
    expect(stopDoneSummary(rows)).toEqual({ pick: `PICK ${pick.planned} SCU · ${pick.boxes.length} BOX (EST)`, drop: 'DROP 32 SCU · 2 BOX' })
    expect(stopDoneSummary(rows.filter((r) => r.side === 'pick')).drop).toBe('DROP —')
  })
})

describe('CONFIRM STOP', () => {
  it('records the estimated pickup as the amount loaded, the drop, and advances; UNDO reverts it in one step', () => {
    const store = setup()
    const before = store.state
    const pick = rowOf(stopDoneRows(ctx(store)), 'pick')
    const batch = stopDoneCommands(ctx(store))
    expect(batch).toContainEqual({ type: 'leg.setScu', origin: 'user', objectiveId: 'M:0', legId: 'M:0~p0', scu: pick.planned })
    expect(batch).toContainEqual(expect.objectContaining({ type: 'cargo.pickedUp', objectiveId: 'M:0', legId: 'M:0~p0', scu: pick.planned }))
    expect(batch).toContainEqual(expect.objectContaining({ type: 'cargo.delivered', objectiveId: 'K:0', scu: 32 }))
    // the visit closes the batch (SA-R4); START moves only through it (SA-R1)
    expect(batch.at(-1)).toEqual({ type: 'stop.done', origin: 'user', id: `${A}#1`, place: A, start: true, run: store.state.run!.id })
    expect(batch.filter((c) => c.type === 'location.setCurrent')).toEqual([])
    const r = store.dispatchAll(batch)
    expect(r.ok, r.ok ? '' : r.error).toBe(true)
    expect(store.state.collected['M:0~p0']).toBe(pick.planned)
    expect(store.plan.nextStop?.locationId).toBe(B)
    expect(store.undo()).toBe(true)
    expect(withoutPlans(store.state)).toEqual(withoutPlans(before))
  })
})

describe('ADJUST SCU', () => {
  it('by total: the leg gets the entered amount (as SCU HERE? CONFIRM) and the drop unloads only the boxes making its amount', () => {
    const store = setup()
    const before = store.state
    const batch = stopDoneCommands(ctx(store), { values: { 'pick:M:0~p0': 120, 'drop:K:0': 16 } })
    expect(batch).toContainEqual({ type: 'leg.setScu', origin: 'user', objectiveId: 'M:0', legId: 'M:0~p0', scu: 120 })
    expect(batch).toContainEqual(expect.objectContaining({ type: 'cargo.pickedUp', legId: 'M:0~p0', scu: 120 }))
    const delivered = batch.find((c) => c.type === 'cargo.delivered')
    expect(delivered).toMatchObject({ objectiveId: 'K:0', scu: 16 })
    expect((delivered as { boxIds: string[] }).boxIds).toHaveLength(1)
    const r = store.dispatchAll(batch)
    expect(r.ok, r.ok ? '' : r.error).toBe(true)
    expect(store.state.collected['M:0~p0']).toBe(120)
    expect(store.state.aboard['K:0']).toBe(16)
    expect(store.undo()).toBe(true)
    expect(withoutPlans(store.state)).toEqual(withoutPlans(before))
  })

  it('by box counts: the counts make the total', () => {
    expect(boxTotal({ 32: 1, 16: 2, 4: 0, 1: 3 })).toBe(67)
    expect(boxTotal({})).toBe(0)
    // a total shown as boxes, largest first
    expect(splitIntoBoxes(67, [32, 16, 8, 4, 2, 1])).toEqual({ 32: 2, 2: 1, 1: 1 })
    expect(splitIntoBoxes(0, [16, 8])).toEqual({})
  })

  it('validation in plain words', () => {
    const store = setup()
    const rows = stopDoneRows(ctx(store))
    const pick = rowOf(rows, 'pick')
    const drop = rowOf(rows, 'drop')
    expect(stopDoneProblem(pick, pick.planned)).toBeNull()
    expect(stopDoneProblem(pick, 0)).toBeNull()
    expect(stopDoneProblem(pick, 301)).toBe(`MORE THAN THE ${pick.max} SCU THIS LEG CAN HOLD (CONTRACT TOTAL 300 SCU)`)
    expect(stopDoneProblem(pick, 1.5)).toBe('ENTER WHOLE SCU')
    expect(stopDoneProblem(pick, -1)).toBe('ENTER WHOLE SCU')
    expect(stopDoneProblem(drop, 48)).toBe('MORE THAN THE 32 SCU PLANNED HERE')
    expect(stopDoneProblem(drop, 20)).toBe('NO BOXES HERE MAKE 20 SCU (16 + 16)')
    expect(stopDoneProblem(drop, 16)).toBeNull()
  })
})

describe('a GAME LOG line opens the panel for its part', () => {
  const hint: LogHint = {
    keys: ['M/pickup/0'],
    side: 'pickup',
    contractId: 'M',
    title: 'M-TITLE',
    specific: true,
    automatic: true,
    commodities: ['Gold'],
    parts: [{ objectiveId: 'M:0', legId: 'M:0~p0' }]
  }

  it('its rows are the part only, and CONFIRM records that part (the stop stays next while the drop is left)', () => {
    const store = setup()
    expect(stopDoneRows(ctx(store), { scope: hint }).map((r) => r.key)).toEqual(['pick:M:0~p0'])
    const batch = stopDoneCommands(ctx(store), { scope: hint })
    expect(batch[0]).toEqual({ type: 'log.completionHandled', origin: 'user', key: 'M/pickup/0' })
    expect(batch).toContainEqual(expect.objectContaining({ type: 'leg.setScu', legId: 'M:0~p0' }))
    expect(batch.some((c) => c.type === 'cargo.delivered' || c.type === 'location.setCurrent')).toBe(false)
  })
})
