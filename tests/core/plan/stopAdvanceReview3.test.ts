// Stop advance, third fix wave (Codex peer review, 2026-12-08): each finding reproduced first. Made-up data.
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { loadReferenceData } from '@core/data/load'
import type { Command } from '@core/model/commands'
import { Store } from '@core/model/store'
import { emptyState, type AppState, type PickupLeg } from '@core/model/types'
import { nextStopIndex } from '@core/plan/buildPlan'
import { allChecked, confirmLegCommands } from '@core/plan/stopCommands'
import { stopDoneCommands, stopDoneRows, valuesFromChecks } from '@core/plan/stopDone'
import { stopVisit } from '@core/plan/stopVisit'
import { DEFAULT_COSTS } from '@core/plan/travel'

const ref = loadReferenceData(resolve(__dirname, '../../../data/reference'))
const locId = (name: string): string => ref.locations.find((l) => l.name === name)!.id
const A = locId('Port Tressler')
const B = locId('Everus Harbor')
const D = locId('Seraphim Station')
const SHIP = 'Crusader C2 Hercules Starlifter'
const T0 = '2026-12-08T20:00:00.000Z'
const leg = (id: string, location: string, scu: number | null = null): PickupLeg => ({ id, location, rawLocation: null, scu, source: 'user' })
const manual = (id: string, objectives: { commodity: string; scuTotal: number; destination: string; pickups: PickupLeg[] }[], maxBoxSize = 16): Command =>
  ({
    type: 'contract.manual',
    origin: 'user',
    contract: {
      id, title: `${id}-TITLE`, status: 'active', origin: 'user', acceptedAt: T0, reward: null, maxBoxSize,
      objectives: objectives.map((o, i) => ({ id: `${id}:${i}`, rawCommodity: o.commodity, rawDestination: null, ...o })),
      provenance: {}, conflicts: []
    }
  }) as Command
const ok = (r: { ok: boolean; error?: string }): void => expect(r.ok, r.ok ? '' : r.error).toBe(true)
function clocked(initial: AppState = emptyState()): { store: Store; at: (n: number) => void } {
  let now = Date.parse(T0)
  const store = new Store(initial, ref, DEFAULT_COSTS, () => new Date(now).toISOString())
  return { store, at: (n) => void (now = Date.parse(T0) + n * 60_000) }
}
const ctx = (s: Store) => ({ state: s.state, plan: s.plan, ships: ref.ships })
const of = (batch: Command[], type: Command['type']): Command[] => batch.filter((c) => c.type === type)

describe('finding 1: an estimated pickup leg follows the Hold’s ticks', () => {
  /** M: 64 Gold over Tressler and Everus, both amounts unknown (estimates); Tressler first */
  function estimated(): Store {
    const { store } = clocked()
    ok(store.dispatchAll([
      { type: 'ship.select', origin: 'user', name: SHIP },
      { type: 'location.setCurrent', origin: 'user', id: D },
      manual('M', [{ commodity: 'Gold', scuTotal: 64, destination: D, pickups: [leg('M:0~p0', A), leg('M:0~p1', B)] }]),
      { type: 'route.setManualOrder', origin: 'user', order: [A, B, D] }
    ]))
    const row = stopDoneRows(ctx(store)).find((r) => r.key === 'pick:M:0~p0')!
    expect(row).toMatchObject({ estimated: true, legAmount: true, planned: 32 })
    return store
  }
  const loadsAt = (s: Store): string[] => s.plan.hold.steps[nextStopIndex(s.plan)]!.load

  it('one of two boxes unticked: picks the ticked box only and leaves the leg’s amount open', () => {
    const store = estimated()
    const step = store.plan.hold.steps[nextStopIndex(store.plan)]!
    const load = loadsAt(store)
    expect(load).toHaveLength(2)
    const checks = { ...allChecked(step), load: [load[0]!] }
    const batch = stopDoneCommands(ctx(store), { checks })
    expect(of(batch, 'cargo.pickedUp')).toEqual([expect.objectContaining({ objectiveId: 'M:0', legId: 'M:0~p0', scu: 16 })])
    expect(of(batch, 'leg.setScu')).toEqual([])
    // the FINISH check's summary says what the ticks record
    const rows = stopDoneRows(ctx(store))
    expect(valuesFromChecks(rows, store.plan, nextStopIndex(store.plan), checks)['pick:M:0~p0']).toBe(16)
    ok(store.dispatchAll(batch))
    expect(store.state.aboard['M:0']).toBe(16)
  })

  it('both boxes unticked: nothing picked up there and no amount recorded', () => {
    const store = estimated()
    const step = store.plan.hold.steps[nextStopIndex(store.plan)]!
    const batch = stopDoneCommands(ctx(store), { checks: { ...allChecked(step), load: [] } })
    expect(of(batch, 'cargo.pickedUp')).toEqual([])
    expect(of(batch, 'leg.setScu')).toEqual([])
  })

  it('every box ticked: DONE AS PLANNED records the estimate as loaded, as before (SA-R5)', () => {
    const store = estimated()
    const step = store.plan.hold.steps[nextStopIndex(store.plan)]!
    const batch = stopDoneCommands(ctx(store), { checks: allChecked(step) })
    expect(of(batch, 'cargo.pickedUp')).toEqual([expect.objectContaining({ scu: 32 })])
    expect(of(batch, 'leg.setScu')).toEqual([expect.objectContaining({ legId: 'M:0~p0', scu: 32 })])
  })

  it('a typed SCU HERE? amount stays the owner’s explicit override, whatever was ticked', () => {
    const store = estimated()
    const step = store.plan.hold.steps[nextStopIndex(store.plan)]!
    const batch = stopDoneCommands(ctx(store), { checks: { ...allChecked(step), load: [] }, typed: { 'M:0~p0': 20 } })
    expect(of(batch, 'leg.setScu')).toEqual([expect.objectContaining({ legId: 'M:0~p0', scu: 20 })])
  })
})

describe('finding 2: STOP DONE that moves START leaves the open visits elsewhere', () => {
  it('a part at A, A moved behind B (SKIP), B finished, back at A: a new A visit, never the first A record', () => {
    const { store, at } = clocked()
    ok(store.dispatchAll([
      { type: 'location.setCurrent', origin: 'user', id: D },
      manual('K', [{ commodity: 'Iron', scuTotal: 16, destination: D, pickups: [leg('K:0~p0', A, 16)] }]),
      manual('L', [{ commodity: 'Gold', scuTotal: 16, destination: D, pickups: [leg('L:0~p0', A, 16)] }]),
      manual('N', [{ commodity: 'Tin', scuTotal: 16, destination: D, pickups: [leg('N:0~p0', B, 16)] }]),
      { type: 'route.setManualOrder', origin: 'user', order: [A, B, D] }
    ]))
    // one part at A (as a SCU HERE? / GAME LOG part would tag it), other A work left
    ok(store.dispatch({ type: 'cargo.pickedUp', origin: 'user', objectiveId: 'K:0', scu: 16, stop: { id: `${A}#1` } }))
    // A moved behind B (the reorder's SKIP), then B finished: START moves to B
    ok(store.dispatch({ type: 'route.setManualOrder', origin: 'user', order: [B, A, D] }))
    at(10)
    ok(store.dispatchAll(stopDoneCommands(ctx(store))))
    expect(store.state.currentLocation).toBe(B)
    // back at A
    at(20)
    ok(store.dispatchAll(stopDoneCommands(ctx(store))))
    expect(store.state.run!.stops.map((s) => s.id)).toEqual([`${A}#1`, `${B}#1`, `${A}#2`])
  })
})

describe('finding 3: a stop batch belongs to its run', () => {
  it('a delayed second-device batch, refused before ARCHIVE RUN, is refused after it too (no cargo counted twice)', () => {
    const { store } = clocked()
    ok(store.dispatchAll([{ type: 'location.setCurrent', origin: 'user', id: D }, manual('K', [{ commodity: 'Iron', scuTotal: 64, destination: D, pickups: [leg('K:0~p0', A, 64)] }])]))
    // both devices built ADJUST 16 at A from the same snapshot
    const batch = stopDoneCommands(ctx(store), { values: { 'pick:K:0~p0': 16 } })
    ok(store.dispatchAll(batch))
    expect(store.dispatchAll(batch).ok).toBe(false)
    ok(store.dispatch({ type: 'run.archive', origin: 'user' }))
    const late = store.dispatchAll(batch)
    expect(late.ok).toBe(false)
    expect(store.state.aboard['K:0']).toBe(16)
  })
})

describe('finding 4: a completion counts the boxes kept aboard', () => {
  it('maxBoxSize 8, aboard [4, 4, 8]: COMPLETE CONTRACT records 3 boxes, not a fresh split of 16 SCU', () => {
    const { store } = clocked()
    ok(store.dispatchAll([{ type: 'location.setCurrent', origin: 'user', id: A }, manual('K', [{ commodity: 'Iron', scuTotal: 16, destination: D, pickups: [leg('K:0~p0', A, 16)] }], 8)]))
    // three boxes came aboard: 4, 4 and 8 SCU
    ok(store.dispatch({ type: 'cargo.pickedUp', origin: 'user', objectiveId: 'K:0', scu: 4 }))
    ok(store.dispatch({ type: 'cargo.pickedUp', origin: 'user', objectiveId: 'K:0', scu: 4 }))
    ok(store.dispatch({ type: 'cargo.pickedUp', origin: 'user', objectiveId: 'K:0', scu: 8 }))
    const kept = [...(store.state.aboardBoxes?.['K:0'] ?? [])].sort((a, b) => a - b)
    expect(kept).toEqual([4, 4, 8])
    ok(store.dispatch({ type: 'contract.ended', origin: 'user', id: 'K', status: 'completed' }))
    const drop = store.state.run!.stops.flatMap((s) => s.cargo).find((c) => c.side === 'drop')!
    expect(drop).toMatchObject({ scu: 16, boxes: 3 })
  })
})

describe('residual of finding 3: a cargo-free stop batch belongs to its run too', () => {
  it('a delayed NONE HERE (only leg.setScu 0) built before ARCHIVE RUN is refused after it; the 16 SCU collected stay', () => {
    const { store } = clocked()
    ok(store.dispatchAll([
      { type: 'ship.select', origin: 'user', name: SHIP },
      { type: 'location.setCurrent', origin: 'user', id: A },
      manual('K', [{ commodity: 'Iron', scuTotal: 64, destination: D, pickups: [leg('K:0~p0', A), leg('K:0~p1', B)] }]),
      manual('L', [{ commodity: 'Gold', scuTotal: 16, destination: D, pickups: [leg('L:0~p0', A, 16)] }]),
      { type: 'route.setManualOrder', origin: 'user', order: [A, B, D] }
    ]))
    // tablet T prepares NONE HERE for K's unknown leg at A while L's work remains there
    const plan = store.plan
    const i = nextStopIndex(plan)
    const visit = stopVisit(store.state, plan, i)!
    const noneHere = confirmLegCommands(plan.hold.steps[i], { objectiveId: 'K:0', legId: 'K:0~p0' }, 0, { state: store.state, hold: plan.hold, stop: plan.stops[i]!, visit })
    expect(noneHere.some((c) => c.type === 'leg.setScu')).toBe(true)
    // the PC records 16 on that leg, then archives the run with K still active
    ok(store.dispatch({ type: 'cargo.pickedUp', origin: 'user', objectiveId: 'K:0', legId: 'K:0~p0', scu: 16, stop: { id: visit.id, run: visit.run } }))
    ok(store.dispatch({ type: 'run.archive', origin: 'user' }))
    const late = store.dispatchAll(noneHere)
    expect(late.ok ? '' : late.error).toMatch(/STOP FROM AN ARCHIVED RUN/)
    expect(store.state.collected['K:0~p0']).toBe(16)
    expect(store.state.aboard['K:0']).toBe(16)
  })
})