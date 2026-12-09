// Polish 4: runs. A run starts with the first active contract; every path that moves cargo records its stop (place,
// time, cargo per contract, the leg flown); ARCHIVE RUN moves the finished contracts and the stops to history and
// starts the next run with the active contracts; UNDO reverts it. The real reducer, store, plan and hold.
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { loadReferenceData } from '@core/data/load'
import { autoConfirmBatch, logConfirmCommands, logHints } from '@core/log/stopConfirm'
import { STOP_ALREADY_DONE, type Command } from '@core/model/commands'
import { MAX_HISTORY_RUNS, NOTHING_TO_ARCHIVE, contractEarning, migratedRun } from '@core/model/run'
import { Store } from '@core/model/store'
import { completionKey, emptyState, type AppState, type PickupLeg } from '@core/model/types'
import { nextStopIndex } from '@core/plan/buildPlan'
import { qtLeg } from '@core/plan/qt'
import { allChecked, confirmLegCommands, stopCompleteCommands } from '@core/plan/stopCommands'
import { stopDoneCommands, stopDoneRows } from '@core/plan/stopDone'
import { DEFAULT_COSTS } from '@core/plan/travel'
import { withoutPlans } from '../../builders'

const ref = loadReferenceData(resolve(__dirname, '../../../data/reference'))
const locId = (name: string): string => ref.locations.find((l) => l.name === name)!.id
const A = locId('Port Tressler')
const B = locId('Everus Harbor')
const D = locId('Seraphim Station')
const SHIP = 'Crusader C2 Hercules Starlifter'
const T0 = '2026-11-27T10:00:00.000Z'

const leg = (id: string, location: string, scu: number | null = null): PickupLeg => ({ id, location, rawLocation: null, scu, source: 'user' })
const manual = (id: string, objectives: { commodity: string; scuTotal: number; destination: string; pickups: PickupLeg[] }[], reward: number | null = null): Command => ({
  type: 'contract.manual',
  origin: 'user',
  contract: {
    id, title: `${id}-TITLE`, status: 'active', origin: 'user', acceptedAt: '2026-11-27T09:00:00.000Z', reward, maxBoxSize: 16,
    objectives: objectives.map((o, i) => ({ id: `${id}:${i}`, rawCommodity: o.commodity, rawDestination: null, ...o })),
    provenance: {}, conflicts: []
  }
})

/** a store whose clock the test moves (ms after T0) */
function clocked(initial: AppState = emptyState()): { store: Store; at: (min: number) => void } {
  let now = Date.parse(T0)
  const store = new Store(initial, ref, DEFAULT_COSTS, () => new Date(now).toISOString())
  return { store, at: (min) => void (now = Date.parse(T0) + min * 60_000) }
}

const ok = (r: { ok: boolean; error?: string }): void => expect(r.ok, r.ok ? '' : r.error).toBe(true)

/** K: 32 Iron aboard for Tressler; M: 300 Gold from Tressler (estimate) and Everus to Seraphim. START Everus. */
function setup(): { store: Store; at: (min: number) => void } {
  const c = clocked()
  ok(
    c.store.dispatchAll([
      { type: 'ship.select', origin: 'user', name: SHIP },
      { type: 'location.setCurrent', origin: 'user', id: B },
      manual('K', [{ commodity: 'Iron', scuTotal: 32, destination: A, pickups: [leg('K:0~p0', B, 32)] }], 40_000),
      { type: 'cargo.setAboard', origin: 'user', objectiveId: 'K:0', scu: 32 },
      manual('M', [{ commodity: 'Gold', scuTotal: 300, destination: D, pickups: [leg('M:0~p0', A), leg('M:0~p1', B)] }], 90_000),
      { type: 'route.setManualOrder', origin: 'user', order: [A, B, D] }
    ])
  )
  expect(c.store.plan.nextStop?.locationId).toBe(A)
  return c
}
const ctx = (store: Store) => ({ state: store.state, plan: store.plan, ships: ref.ships })

describe('the run', () => {
  it('starts when a contract becomes active, with every active contract; none before', () => {
    const { store } = clocked()
    ok(store.dispatch({ type: 'ship.select', origin: 'user', name: SHIP }))
    expect(store.state.run).toBeNull()
    ok(store.dispatch(manual('K', [{ commodity: 'Iron', scuTotal: 32, destination: A, pickups: [leg('K:0~p0', B, 32)] }])))
    expect(store.state.run).toEqual({ id: `run-${T0}`, startedAt: T0, stops: [], contractIds: ['K'], origin: null, plans: [expect.objectContaining({ at: T0 })] })
    ok(store.dispatch(manual('M', [{ commodity: 'Gold', scuTotal: 8, destination: D, pickups: [leg('M:0~p0', A, 8)] }])))
    expect(store.state.run?.contractIds).toEqual(['K', 'M'])
  })

  it('a contract the log accepts joins it too, and an ended contract stays in it', () => {
    const { store } = setup()
    ok(store.dispatch({ type: 'contract.accepted', origin: 'log', id: 'L', title: 'Log', acceptedAt: T0, rawPickup: null }))
    ok(store.dispatch({ type: 'contract.ended', origin: 'log', id: 'L', status: 'failed' }))
    expect(store.state.run?.contractIds).toEqual(['K', 'M', 'L'])
  })
})

describe('recording stops from every completion path', () => {
  it('CONFIRM STOP: the place, the time, PICK and DROP per contract with boxes, and the leg from the START', () => {
    const { store, at } = setup()
    at(5)
    const pick = stopDoneRows(ctx(store)).find((r) => r.side === 'pick')!
    ok(store.dispatchAll(stopDoneCommands(ctx(store))))
    const stops = store.state.run!.stops
    expect(stops).toHaveLength(1)
    expect(stops[0]).toEqual({
      id: `${A}#1`,
      place: A,
      at: '2026-11-27T10:05:00.000Z',
      cargo: [
        { contractId: 'K', side: 'drop', scu: 32, boxes: 2 },
        { contractId: 'M', side: 'pick', scu: pick.planned, boxes: pick.boxes.length }
      ],
      moves: [
        { contractId: 'K', objectiveId: 'K:0', legId: null, side: 'drop', scu: 32, boxes: 2 },
        { contractId: 'M', objectiveId: 'M:0', legId: 'M:0~p0', side: 'pick', scu: pick.planned, boxes: pick.boxes.length }
      ],
      leg: qtLeg(ref.locationById.get(B), ref.locationById.get(A), ref.locations)
    })
    expect(stops[0]!.leg!.jumpsGm[0]).toBeGreaterThan(0)
  })

  it('ADJUST SCU (CONFIRM & NEXT with typed amounts) records what was typed', () => {
    const { store } = setup()
    ok(store.dispatchAll(stopDoneCommands(ctx(store), { values: { 'pick:M:0~p0': 48, 'drop:K:0': 16 } })))
    expect(store.state.run!.stops[0]!.cargo).toEqual([
      { contractId: 'K', side: 'drop', scu: 16, boxes: 1 },
      { contractId: 'M', side: 'pick', scu: 48, boxes: 3 }
    ])
  })

  it('STOP COMPLETE (the Hold view) records the boxes it checked', () => {
    const { store } = setup()
    const plan = store.plan
    const step = plan.hold.steps[nextStopIndex(plan)]!
    const checks = { ...allChecked(step), load: [] }
    ok(store.dispatchAll(stopCompleteCommands(step, plan.nextStop!, checks, plan.nextStop!.locationId, { state: store.state, hold: plan.hold })))
    expect(store.state.run!.stops).toHaveLength(1)
    expect(store.state.run!.stops[0]).toMatchObject({ place: A, cargo: [{ contractId: 'K', side: 'drop', scu: 32, boxes: 2 }] })
  })

  it('SCU HERE? CONFIRM records the pickup at its leg', () => {
    const { store } = setup()
    const plan = store.plan
    const step = plan.hold.steps[nextStopIndex(plan)]!
    ok(store.dispatchAll(confirmLegCommands(step, { objectiveId: 'M:0', legId: 'M:0~p0' }, 20, { state: store.state, hold: plan.hold, stop: plan.nextStop! })))
    expect(store.state.run!.stops[0]).toMatchObject({ place: A, cargo: [{ contractId: 'M', side: 'pick', scu: 20 }] })
  })

  it('a GAME LOG CONFIRM, and the same batch applied AUTOMATICALLY, record the part', () => {
    for (const auto of [false, true]) {
      const { store } = clocked()
      ok(
        store.dispatchAll([
          { type: 'ship.select', origin: 'user', name: SHIP },
          { type: 'contract.accepted', origin: 'log', id: 'L', title: 'Port Tressler > Everus Harbor', acceptedAt: T0, rawPickup: 'Port Tressler' },
          { type: 'objective.added', origin: 'log', contractId: 'L', commodity: 'Iron', scuTotal: 16, rawDestination: 'Everus Harbor', logIndex: 0 },
          { type: 'location.setCurrent', origin: 'user', id: D }
        ])
      )
      ok(store.dispatch({ type: 'log.objectiveCompleted', origin: 'log', missionId: 'L', side: 'pickup', index: 0, at: T0 }))
      const batch = auto
        ? autoConfirmBatch(store.state, store.plan, new Set([completionKey('L', 'pickup', 0)]))!
        : logConfirmCommands(logHints(store.state, store.plan)[0]!, { state: store.state, plan: store.plan })
      ok(store.dispatchAll(batch))
      expect(store.state.run!.stops).toEqual([expect.objectContaining({ place: A, cargo: [{ contractId: 'L', side: 'pick', scu: 16, boxes: 1 }] })])
    }
  })

  it('a plain cargo command records its stop too; corrections (ADJUST ABOARD / DELIVERED) do not', () => {
    const { store } = setup()
    ok(store.dispatch({ type: 'cargo.setDelivered', origin: 'user', objectiveId: 'K:0', scu: 8 }))
    ok(store.dispatch({ type: 'cargo.setAboard', origin: 'user', objectiveId: 'K:0', scu: 24 }))
    expect(store.state.run!.stops).toEqual([])
    ok(store.dispatch({ type: 'cargo.delivered', origin: 'user', objectiveId: 'K:0', scu: 8 }))
    expect(store.state.run!.stops).toEqual([expect.objectContaining({ place: A, cargo: [{ contractId: 'K', side: 'drop', scu: 8, boxes: 1 }] })])
  })

  it('untagged cargo joins a record only at the same place and the very same time; later is a stop of its own (SA-R3)', () => {
    const { store, at } = setup()
    ok(store.dispatchAll([
      { type: 'cargo.delivered', origin: 'user', objectiveId: 'K:0', scu: 8 },
      { type: 'cargo.delivered', origin: 'user', objectiveId: 'K:0', scu: 8 }
    ]))
    expect(store.state.run!.stops).toHaveLength(1)
    expect(store.state.run!.stops[0]!.cargo).toEqual([{ contractId: 'K', side: 'drop', scu: 16, boxes: 2 }])
    at(10)
    ok(store.dispatch({ type: 'cargo.delivered', origin: 'user', objectiveId: 'K:0', scu: 8 }))
    expect(store.state.run!.stops).toHaveLength(2)
    // the same place again: no leg flown
    expect(store.state.run!.stops[1]!.leg).toBeNull()
  })

  it('a visit’s work joins its record whatever the time; the next visit to the place is its own (SA-R2)', () => {
    const { store, at } = setup()
    ok(store.dispatch({ type: 'cargo.delivered', origin: 'user', objectiveId: 'K:0', scu: 8, stop: { id: `${A}#1` } }))
    at(45)
    ok(store.dispatchAll([
      { type: 'cargo.delivered', origin: 'user', objectiveId: 'K:0', scu: 8, stop: { id: `${A}#1` } },
      { type: 'stop.done', origin: 'user', id: `${A}#1`, place: A }
    ]))
    expect(store.state.run!.stops).toEqual([expect.objectContaining({ id: `${A}#1`, at: T0, cargo: [{ contractId: 'K', side: 'drop', scu: 16, boxes: 2 }] })])
    expect(store.state.run!.doneStops).toEqual([`${A}#1`])
    // the same visit again is refused whole (SA-R4)
    const again = store.dispatchAll([
      { type: 'cargo.delivered', origin: 'user', objectiveId: 'K:0', scu: 8, stop: { id: `${A}#1` } },
      { type: 'stop.done', origin: 'user', id: `${A}#1`, place: A }
    ])
    expect(again).toEqual({ ok: false, error: `1: ${STOP_ALREADY_DONE}` })
    at(50)
    ok(store.dispatch({ type: 'cargo.delivered', origin: 'user', objectiveId: 'K:0', scu: 8, stop: { id: `${A}#2` } }))
    expect(store.state.run!.stops.map((s) => s.id)).toEqual([`${A}#1`, `${A}#2`])
  })

  it('a catch-up record goes where its work time puts it, its leg from where the ship was then', () => {
    const { store, at } = setup()
    at(60)
    // stamped at minute 5 (the work time), recorded at minute 60
    ok(store.dispatch({ type: 'cargo.delivered', origin: 'user', objectiveId: 'K:0', scu: 8, stop: { id: `${A}#1`, at: '2026-11-27T10:05:00.000Z' } }))
    expect(store.state.run!.stops[0]).toMatchObject({ id: `${A}#1`, at: '2026-11-27T10:05:00.000Z', leg: qtLeg(ref.locationById.get(B), ref.locationById.get(A), ref.locations) })
  })

  it('UNDO takes the stop record back with its cargo', () => {
    const { store } = setup()
    const before = store.state
    ok(store.dispatchAll(stopDoneCommands(ctx(store))))
    expect(store.state.run!.stops).toHaveLength(1)
    expect(store.undo()).toBe(true)
    expect(withoutPlans(store.state)).toEqual(withoutPlans(before))
  })
})

describe('stop moves (past stops)', () => {
  it('records the objective and leg of a pickup', () => {
    const { store } = setup()
    ok(store.dispatch({ type: 'cargo.pickedUp', origin: 'user', objectiveId: 'M:0', legId: 'M:0~p0', scu: 48 }))
    const stop = store.state.run!.stops[0]!
    const cargo = stop.cargo.find((c) => c.contractId === 'M' && c.side === 'pick')!
    expect(stop.moves).toEqual([{ contractId: 'M', objectiveId: 'M:0', legId: 'M:0~p0', side: 'pick', scu: 48, boxes: cargo.boxes }])
  })

  it('a delivery records legId null', () => {
    const { store } = setup()
    ok(store.dispatch({ type: 'cargo.delivered', origin: 'user', objectiveId: 'K:0', scu: 8 }))
    expect(store.state.run!.stops[0]!.moves).toEqual([{ contractId: 'K', objectiveId: 'K:0', legId: null, side: 'drop', scu: 8, boxes: 1 }])
  })

  it('merges moves of the same objective, leg and side within one stop', () => {
    const { store, at } = clocked()
    ok(
      store.dispatchAll([
        { type: 'ship.select', origin: 'user', name: SHIP },
        manual('N', [
          { commodity: 'Iron', scuTotal: 64, destination: D, pickups: [leg('N:0~p0', A, 64)] },
          { commodity: 'Gold', scuTotal: 32, destination: D, pickups: [leg('N:1~p0', A, 32)] }
        ])
      ])
    )
    const stop = { id: `${A}#1` }
    ok(store.dispatch({ type: 'cargo.pickedUp', origin: 'user', objectiveId: 'N:0', legId: 'N:0~p0', scu: 16, stop }))
    at(5)
    ok(store.dispatch({ type: 'cargo.pickedUp', origin: 'user', objectiveId: 'N:0', legId: 'N:0~p0', scu: 16, stop }))
    ok(store.dispatch({ type: 'cargo.pickedUp', origin: 'user', objectiveId: 'N:1', legId: 'N:1~p0', scu: 16, stop }))
    const stops = store.state.run!.stops
    expect(stops).toHaveLength(1)
    expect(stops[0]!.cargo).toEqual([{ contractId: 'N', side: 'pick', scu: 48, boxes: 3 }])
    expect(stops[0]!.moves).toEqual([
      { contractId: 'N', objectiveId: 'N:0', legId: 'N:0~p0', side: 'pick', scu: 32, boxes: 2 },
      { contractId: 'N', objectiveId: 'N:1', legId: 'N:1~p0', side: 'pick', scu: 16, boxes: 1 }
    ])
  })

  it('removeContract drops its moves', () => {
    const { store } = setup()
    ok(store.dispatchAll(stopDoneCommands(ctx(store))))
    expect(store.state.run!.stops[0]!.moves!.map((m) => m.objectiveId)).toEqual(['K:0', 'M:0'])
    ok(store.dispatch({ type: 'contract.ended', origin: 'user', id: 'K', status: 'completed' }))
    ok(store.dispatch({ type: 'contract.remove', origin: 'user', id: 'K' }))
    const moves = store.state.run!.stops.flatMap((s) => s.moves ?? [])
    expect(moves.map((m) => m.objectiveId)).toEqual(['M:0'])
  })
})

describe('earnings per contract', () => {
  it('the log’s awarded amount, else a completed contract’s reward (estimated); nothing for a failed one', () => {
    const { store, at } = setup()
    at(30)
    ok(store.dispatch({ type: 'contract.ended', origin: 'log', id: 'K', status: 'completed', at: '2026-11-27T10:29:00.000Z' }))
    const k = store.state.contracts.K!
    expect(k.endedAt).toBe('2026-11-27T10:29:00.000Z')
    expect(contractEarning(k)).toEqual({ amount: 40_000, at: '2026-11-27T10:29:00.000Z', estimated: true })
    ok(store.dispatch({ type: 'contract.reward', origin: 'log', id: 'K', amount: 41_500, at: '2026-11-27T10:29:30.000Z' }))
    const paid = store.state.contracts.K!
    // the owner typed the reward: the payment is a conflict there, but it is what was paid
    expect(paid.awarded).toEqual({ amount: 41_500, at: '2026-11-27T10:29:30.000Z' })
    expect(contractEarning(paid)).toEqual({ amount: 41_500, at: '2026-11-27T10:29:30.000Z', estimated: false })
    ok(store.dispatch({ type: 'contract.ended', origin: 'user', id: 'M', status: 'failed' }))
    expect(store.state.contracts.M!.endedAt).toBe('2026-11-27T10:30:00.000Z')
    expect(contractEarning(store.state.contracts.M!)).toBeNull()
  })

  it('a reward the owner sets is no payment', () => {
    const { store } = setup()
    ok(store.dispatch({ type: 'contract.reward', origin: 'user', id: 'K', amount: 5 }))
    expect(store.state.contracts.K!.awarded).toBeUndefined()
  })
})

describe('ARCHIVE RUN', () => {
  function finishedRun(): { store: Store; at: (min: number) => void } {
    const c = setup()
    c.at(5)
    ok(c.store.dispatchAll(stopDoneCommands(ctx(c.store))))
    c.at(6)
    ok(c.store.dispatch({ type: 'contract.ended', origin: 'user', id: 'K', status: 'completed' }))
    c.at(60)
    return c
  }

  it('moves the finished contracts and the stop records to history and starts a new run with the active ones', () => {
    const { store } = finishedRun()
    const before = store.state
    ok(store.dispatch({ type: 'run.archive', origin: 'user' }))
    const s = store.state
    expect(Object.keys(s.contracts)).toEqual(['M'])
    expect(s.delivered['K:0']).toBeUndefined()
    // M carries over: its cargo aboard and its remaining stops continue
    expect(s.aboard['M:0']).toBe(before.aboard['M:0'])
    expect(store.plan.stops.map((x) => x.locationId)).toEqual([B, D])
    expect(s.run).toEqual({ id: `run-2026-11-27T11:00:00.000Z`, startedAt: '2026-11-27T11:00:00.000Z', stops: [], contractIds: ['M'], origin: A, plans: [expect.objectContaining({ at: '2026-11-27T11:00:00.000Z' })] })
    expect(s.history).toHaveLength(1)
    const h = s.history[0]!
    expect(h).toMatchObject({ id: `run-${T0}`, startedAt: T0, endedAt: '2026-11-27T11:00:00.000Z', systems: ['stanton'] })
    expect(h.stops).toEqual(before.run!.stops)
    expect(h.contracts).toEqual([
      expect.objectContaining({ id: 'K', title: 'K-TITLE', status: 'completed', reward: 40_000, awarded: null, endedAt: '2026-11-27T10:06:00.000Z', objectives: [{ commodity: 'Iron', scu: 32, delivered: 32, pickups: [B], destination: A }] })
    ])
    expect(h.totals).toMatchObject({ earned: 40_000, earnedEstimated: 40_000, scu: 32, boxes: 2, ms: 3_600_000, stops: 1, contracts: 1 })
    expect(h.totals.gm).toBeGreaterThan(0)
  })

  it('UNDO reverts an archive', () => {
    const { store } = finishedRun()
    const before = store.state
    ok(store.dispatch({ type: 'run.archive', origin: 'user' }))
    expect(store.undo()).toBe(true)
    expect(store.state).toEqual(before)
  })

  it('is refused while the run has neither a finished contract nor a stop', () => {
    const { store } = setup()
    expect(store.dispatch({ type: 'run.archive', origin: 'user' })).toEqual({ ok: false, error: `0: ${NOTHING_TO_ARCHIVE}` })
  })

  it('keeps at most MAX_HISTORY_RUNS runs in full and folds the oldest into one total', () => {
    const { store, at } = clocked()
    for (let i = 0; i <= MAX_HISTORY_RUNS; i++) {
      at(i * 10)
      ok(store.dispatchAll([manual(`C${i}`, [{ commodity: 'Iron', scuTotal: 8, destination: A, pickups: [leg(`C${i}:0~p0`, B, 8)] }], 1000), { type: 'contract.ended', origin: 'user', id: `C${i}`, status: 'completed' }]))
      at(i * 10 + 5)
      ok(store.dispatch({ type: 'run.archive', origin: 'user' }))
    }
    expect(store.state.history).toHaveLength(MAX_HISTORY_RUNS)
    expect(store.state.history[0]!.contracts[0]!.id).toBe('C1')
    expect(store.state.historyFolded).toMatchObject({ earned: 1000, contracts: 1 })
  })
})

describe('migratedRun (schema v3 → v4)', () => {
  it('starts at the earliest active contract’s acceptance, holding every contract; none without an active one', () => {
    const s = setup().store.state
    const contracts = { ...s.contracts, X: { ...s.contracts.K!, id: 'X', status: 'completed' as const, acceptedAt: '2026-11-01T00:00:00.000Z' } }
    expect(migratedRun({ contracts, history: [], currentLocation: B }, T0)).toEqual({
      id: 'run-2026-11-27T09:00:00.000Z', startedAt: '2026-11-27T09:00:00.000Z', stops: [], contractIds: ['K', 'M', 'X'], origin: B
    })
    expect(migratedRun({ contracts: {}, history: [], currentLocation: null }, T0)).toBeNull()
  })
})
