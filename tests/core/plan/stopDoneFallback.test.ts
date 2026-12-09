// Owner bug (after Polish 3): CONFIRM STOP sent an empty batch and nothing happened. The client's plan comes from
// the snapshot's JSON, where `nextStop` is no longer the same object as `stops[0]`: the hold step was looked up by
// identity, not found, and the batch came out empty (not even location.setCurrent). CONFIRM STOP must always record
// the stop from the plan's cargo lines: the hold step's boxes when there are any, else by amount, and always arrive.
// The real reducer, plan and hold; made-up contracts.
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { loadReferenceData } from '@core/data/load'
import { logConfirmCommands, type LogHint } from '@core/log/stopConfirm'
import type { Command } from '@core/model/commands'
import { Store } from '@core/model/store'
import { emptyState, type AppState, type PickupLeg } from '@core/model/types'
import type { PlanView } from '@core/plan/buildPlan'
import { nextStopIndex } from '@core/plan/buildPlan'
import { stopDoneCommands } from '@core/plan/stopDone'
import { DEFAULT_COSTS } from '@core/plan/travel'
import { withoutPlans } from '../../builders'

const ref = loadReferenceData(resolve(__dirname, '../../../data/reference'))
const locId = (name: string): string => ref.locations.find((l) => l.name === name)!.id
const A = locId('Port Tressler')
const B = locId('Everus Harbor')
const D = locId('Seraphim Station')
const SHIP = 'Crusader C2 Hercules Starlifter'

const leg = (id: string, location: string, scu: number | null = null): PickupLeg => ({ id, location, rawLocation: null, scu, source: 'log' })
const fromLog = (id: string, objectives: { commodity: string; scuTotal: number; destination: string; pickups: PickupLeg[] }[]): Command => ({
  type: 'contract.manual',
  origin: 'user',
  contract: {
    id, title: `${id}-TITLE`, status: 'active', origin: 'user', acceptedAt: '2026-11-26T09:00:00.000Z', reward: null, maxBoxSize: 16,
    objectives: objectives.map((o, i) => ({ id: `${id}:${i}`, rawCommodity: o.commodity, rawDestination: null, ...o })),
    provenance: {}, conflicts: []
  }
})

/** what the client holds: the snapshot after JSON (nextStop is a copy, not stops[0] itself) */
const wire = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T

/**
 * The owner's case: K (64 Iron, picked up at Everus long ago and aboard) drops at Tressler, the next stop; then M picks
 * 32 Gold at Tressler for Seraphim. `ship` false: no ship selected, so no hold plan.
 */
function setup(ship = true, pick = true): Store {
  const store = new Store(emptyState(), ref, DEFAULT_COSTS)
  const cmds: Command[] = [
    ...(ship ? [{ type: 'ship.select', origin: 'user', name: SHIP } as Command] : []),
    { type: 'location.setCurrent', origin: 'user', id: B },
    fromLog('K', [{ commodity: 'Iron', scuTotal: 64, destination: A, pickups: [leg('K:0~p0', B, 64)] }]),
    { type: 'cargo.setAboard', origin: 'user', objectiveId: 'K:0', scu: 64 },
    ...(pick ? [fromLog('M', [{ commodity: 'Gold', scuTotal: 32, destination: D, pickups: [leg('M:0~p0', A, 32)] }])] : [])
  ]
  const r = store.dispatchAll(cmds)
  expect(r.ok, r.ok ? '' : r.error).toBe(true)
  expect(store.plan.nextStop?.locationId).toBe(A)
  return store
}
/** the batch's command types, without the boxes aboard settling at their arrival spots first */
const types = (batch: Command[]): string[] => batch.map((c) => c.type).filter((t) => t !== 'box.placeConfirmed')
const ctxOf = (state: AppState, plan: PlanView) => ({ state, plan, ships: ref.ships })

/** applies a batch and checks the route advanced past Tressler, with K delivered (and M aboard) */
function applyAndCheck(store: Store, batch: Command[], pick = true): void {
  const before = store.state
  expect(batch.length).toBeGreaterThan(0)
  const r = store.dispatchAll(batch)
  expect(r.ok, r.ok ? '' : r.error).toBe(true)
  expect(store.state.delivered['K:0']).toBe(64)
  expect(store.state.aboard['K:0'] ?? 0).toBe(0)
  if (pick) expect(store.state.aboard['M:0']).toBe(32)
  expect(store.state.currentLocation).toBe(A)
  expect(store.plan.nextStop?.locationId).not.toBe(A)
  // UNDO reverts it in one step
  expect(store.undo()).toBe(true)
  expect(withoutPlans(store.state)).toEqual(withoutPlans(before))
}

describe('nextStopIndex', () => {
  it('finds the next stop in the plan by identity, or in a JSON copy by its place', () => {
    const plan = setup().plan
    expect(nextStopIndex(plan)).toBe(0)
    expect(wire(plan).stops.indexOf(wire(plan).nextStop!)).toBe(-1)
    expect(nextStopIndex(wire(plan))).toBe(0)
    expect(nextStopIndex({ stops: [], nextStop: null })).toBe(-1)
  })
})

describe('CONFIRM STOP on the client (the plan after JSON)', () => {
  it("the owner's case: the drop stop is recorded and the route advances, as on the server's own plan", () => {
    const store = setup(true, false)
    const server = stopDoneCommands(ctxOf(store.state, store.plan))
    const client = stopDoneCommands(ctxOf(wire(store.state), wire(store.plan)))
    expect(client).toEqual(server)
    expect(types(client)).toEqual(['stop.run', 'cargo.delivered', 'stop.done'])
    applyAndCheck(store, client, false)
  })

  it('a stop with both a drop and a pickup', () => {
    const store = setup()
    const client = stopDoneCommands(ctxOf(wire(store.state), wire(store.plan)))
    expect(types(client)).toEqual(['stop.run', 'cargo.delivered', 'cargo.pickedUp', 'stop.done'])
    applyAndCheck(store, client)
  })

  it('ADJUST SCU and a GAME LOG confirm use the same lookup', () => {
    const store = setup()
    const adjusted = stopDoneCommands(ctxOf(wire(store.state), wire(store.plan)), { values: { 'drop:K:0': 64, 'pick:M:0~p0': 32 } })
    expect(adjusted.some((c) => c.type === 'cargo.delivered')).toBe(true)
    const hint: LogHint = { keys: [], side: 'dropoff', contractId: 'K', title: 'K-TITLE', specific: true, automatic: true, commodities: ['Iron'], parts: [{ objectiveId: 'K:0', legId: null }] }
    const scoped = stopDoneCommands(ctxOf(wire(store.state), wire(store.plan)), { scope: hint })
    expect(types(scoped)).toEqual(['stop.run', 'cargo.delivered'])
    expect(types(logConfirmCommands(hint, { state: wire(store.state), plan: wire(store.plan) }))).toEqual(['stop.run', 'cargo.delivered'])
  })
})

describe('CONFIRM STOP without hold boxes: by amount from the cargo lines', () => {
  it('no ship selected (no hold plan): the pickup and the drop are recorded and the route advances', () => {
    const store = setup(false)
    expect(store.plan.hold.hold).toBeNull()
    applyAndCheck(store, stopDoneCommands(ctxOf(wire(store.state), wire(store.plan))))
  })

  it('a hold step without the stop’s boxes (unplaced): delivered and picked up by amount, no box ids', () => {
    const store = setup()
    const plan = wire(store.plan)
    const bare = { ...plan, hold: { ...plan.hold, steps: plan.hold.steps.map((s) => ({ ...s, load: [], unload: [], placements: [] })) } }
    const batch = stopDoneCommands(ctxOf(wire(store.state), bare))
    expect(batch.filter((c) => c.type !== 'box.placeConfirmed' && c.type !== 'stop.run')).toEqual([
      { type: 'cargo.delivered', origin: 'user', objectiveId: 'K:0', scu: 64, stop: expect.objectContaining({ id: `${A}#1` }) },
      { type: 'cargo.pickedUp', origin: 'user', objectiveId: 'M:0', scu: 32, stop: expect.objectContaining({ id: `${A}#1` }) },
      expect.objectContaining({ type: 'stop.done', origin: 'user', id: `${A}#1`, place: A, start: true })
    ])
    applyAndCheck(store, batch)
  })

  it('no hold step at all: the whole stop by amount, and it still arrives', () => {
    const store = setup()
    const plan = wire(store.plan)
    const batch = stopDoneCommands(ctxOf(wire(store.state), { ...plan, hold: { ...plan.hold, steps: [] } }))
    expect(batch.filter((c) => c.type !== 'stop.run')).toEqual([
      { type: 'cargo.delivered', origin: 'user', objectiveId: 'K:0', scu: 64, stop: expect.objectContaining({ id: `${A}#1` }) },
      { type: 'cargo.pickedUp', origin: 'user', objectiveId: 'M:0', scu: 32, stop: expect.objectContaining({ id: `${A}#1` }) },
      expect.objectContaining({ type: 'stop.done', origin: 'user', id: `${A}#1`, place: A, start: true })
    ])
    applyAndCheck(store, batch)
  })

  it('a drop whose cargo was never recorded aboard (a log contract from before): recorded aboard first, then delivered', () => {
    const store = setup(true, false)
    const plan = wire(store.plan)
    // the plan still drops 64, but the state says nothing is aboard (the pickup was never recorded)
    const state: AppState = { ...wire(store.state), aboard: {} }
    const batch = stopDoneCommands(ctxOf(state, { ...plan, hold: { ...plan.hold, steps: [] } }))
    expect(batch.filter((c) => c.type !== 'stop.run')).toEqual([
      { type: 'cargo.setAboard', origin: 'user', objectiveId: 'K:0', scu: 64 },
      { type: 'cargo.delivered', origin: 'user', objectiveId: 'K:0', scu: 64, stop: expect.objectContaining({ id: `${A}#1` }) },
      expect.objectContaining({ type: 'stop.done', origin: 'user', id: `${A}#1`, place: A, start: true })
    ])
  })
})
