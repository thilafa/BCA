// Stop advance, second fix wave (scoped re-review, 2026-12-08): the reviewer's probes P1..P5 as real tests, and the
// minors. Made-up data.
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { loadReferenceData } from '@core/data/load'
import { departureCommands } from '@core/log/departure'
import type { Command } from '@core/model/commands'
import { Store } from '@core/model/store'
import { emptyState, type PickupLeg } from '@core/model/types'
import { stopDoneCommands } from '@core/plan/stopDone'
import { visitKey } from '@core/plan/stopVisit'
import { DEFAULT_COSTS } from '@core/plan/travel'

const ref = loadReferenceData(resolve(__dirname, '../../../data/reference'))
const locId = (name: string): string => ref.locations.find((l) => l.name === name)!.id
const A = locId('Port Tressler')
const B = locId('Everus Harbor')
const D = locId('Seraphim Station')
const T0 = '2026-12-08T20:00:00.000Z'
const min = (n: number): string => new Date(Date.parse(T0) + n * 60_000).toISOString()
const leg = (id: string, location: string, scu: number | null = null): PickupLeg => ({ id, location, rawLocation: null, scu, source: 'user' })
const manual = (id: string, objectives: { commodity: string; scuTotal: number; destination: string; pickups: PickupLeg[] }[]): Command =>
  ({
    type: 'contract.manual',
    origin: 'user',
    contract: {
      id, title: `${id}-TITLE`, status: 'active', origin: 'user', acceptedAt: T0, reward: null, maxBoxSize: 16,
      objectives: objectives.map((o, i) => ({ id: `${id}:${i}`, rawCommodity: o.commodity, rawDestination: null, ...o })),
      provenance: {}, conflicts: []
    }
  }) as Command
const fromLog = (name: string, at: string): Command => ({ type: 'location.fromLog', origin: 'log', at, name })
const ok = (r: { ok: boolean; error?: string }): void => expect(r.ok, r.ok ? '' : r.error).toBe(true)
function clocked(): { store: Store; at: (n: number) => void } {
  let now = Date.parse(T0)
  const store = new Store(emptyState(), ref, DEFAULT_COSTS, () => new Date(now).toISOString())
  return { store, at: (n) => void (now = Date.parse(T0) + n * 60_000) }
}
const ctx = (s: Store) => ({ state: s.state, plan: s.plan, ships: ref.ships })
const K32 = manual('K', [{ commodity: 'Iron', scuTotal: 32, destination: D, pickups: [leg('K:0~p0', A, 32)] }])
const archivedIds = (s: Store): (string | undefined)[][] => s.state.history.map((h) => h.stops.map((x) => x.id))

describe('X2: leaving a place is a recorded fact (P1, P1b)', () => {
  it('P1: partial work at #1, the log at Everus, back at Tressler: a new visit #2, never the minute-1 record', () => {
    const { store, at } = clocked()
    ok(store.dispatchAll([fromLog('Port Tressler', min(0)), K32]))
    ok(store.dispatch({ type: 'cargo.pickedUp', origin: 'user', objectiveId: 'K:0', scu: 16, stop: { id: `${A}#1`, at: min(1) } }))
    ok(store.dispatch(fromLog('Everus Harbor', min(30))))
    expect(visitKey(store.state, store.plan, 0)).toBe(`${A}#2`)
    at(60)
    ok(store.dispatch(fromLog('Port Tressler', min(60))))
    expect(visitKey(store.state, store.plan, 0)).toBe(`${A}#2`)
    at(65)
    ok(store.dispatchAll(stopDoneCommands(ctx(store))))
    expect(store.state.run!.stops.map((s) => [s.id, s.at])).toEqual([[`${A}#1`, min(1)], [`${A}#2`, min(65)]])
  })

  it('P1b: with an unanswered card, coming back still starts a new visit', () => {
    const { store, at } = clocked()
    ok(store.dispatchAll([fromLog('Port Tressler', min(0)), K32]))
    ok(store.dispatch({ type: 'cargo.pickedUp', origin: 'user', objectiveId: 'K:0', scu: 16, stop: { id: `${A}#1`, at: min(1) } }))
    const left = departureCommands(store.state, store.plan, A, B, min(30))
    ok(store.dispatchAll([fromLog('Everus Harbor', min(30)), ...left]))
    // while away, the card's DONE still finishes the visit it asks about
    expect(visitKey(store.state, store.plan, store.plan.stops.findIndex((s) => s.locationId === A))).toBe(`${A}#1`)
    at(60)
    ok(store.dispatch(fromLog('Port Tressler', min(60))))
    expect(visitKey(store.state, store.plan, 0)).toBe(`${A}#2`)
  })

  it('the visit key does not flip with a START change that is not a move', () => {
    const { store } = clocked()
    ok(store.dispatchAll([fromLog('Port Tressler', min(0)), K32]))
    ok(store.dispatch({ type: 'cargo.pickedUp', origin: 'user', objectiveId: 'K:0', scu: 16, stop: { id: `${A}#1`, at: min(1) } }))
    // the same place again from the log: still the open visit
    ok(store.dispatch(fromLog('Port Tressler', min(10))))
    expect(visitKey(store.state, store.plan, 0)).toBe(`${A}#1`)
  })
})

describe('X3: NOT DONE stays answered for that stay (P2)', () => {
  it('P2: another quantum arrival with START unchanged raises no card again', () => {
    const { store, at } = clocked()
    ok(store.dispatchAll([fromLog('Port Tressler', min(0)), K32]))
    ok(store.dispatchAll(departureCommands(store.state, store.plan, A, null, min(5))))
    ok(store.dispatch({ type: 'departure.dismiss', origin: 'user', place: A }))
    at(10)
    expect(departureCommands(store.state, store.plan, A, null, min(10))).toEqual([])
    // a new stay there (the log places the ship back) asks again
    ok(store.dispatch(fromLog('Port Tressler', min(20))))
    expect(departureCommands(store.state, store.plan, A, null, min(30))).toEqual([expect.objectContaining({ type: 'stop.left', place: A, at: min(30) })])
  })

  it('minor 4: NOT DONE for a visit with no recorded work burns no visit number', () => {
    const { store } = clocked()
    ok(store.dispatchAll([fromLog('Port Tressler', min(0)), K32]))
    ok(store.dispatchAll(departureCommands(store.state, store.plan, A, null, min(5))))
    ok(store.dispatch({ type: 'departure.dismiss', origin: 'user', place: A }))
    expect(store.state.run!.closedStops ?? []).toEqual([])
    ok(store.dispatch(fromLog('Port Tressler', min(20))))
    expect(visitKey(store.state, store.plan, 0)).toBe(`${A}#1`)
  })
})

describe('X1: REOPEN is scoped to the current run (P4, P5)', () => {
  /** run 1: K picked at Tressler (#1) and delivered at Seraphim (#1), completed by the log and archived */
  function archived(): { store: Store; at: (n: number) => void } {
    const c = clocked()
    const { store, at } = c
    ok(store.dispatchAll([{ type: 'location.setCurrent', origin: 'user', id: B }, manual('K', [{ commodity: 'Iron', scuTotal: 16, destination: D, pickups: [leg('K:0~p0', A, 16)] }])]))
    at(5)
    ok(store.dispatchAll(stopDoneCommands(ctx(store))))
    at(10)
    ok(store.dispatch({ type: 'contract.ended', origin: 'log', id: 'K', status: 'completed', at: min(10) }))
    at(11)
    ok(store.dispatch({ type: 'run.archive', origin: 'user' }))
    return c
  }

  it('P5: the new run’s Tressler#1 reopens alone; the archived run keeps its stops', () => {
    const { store, at } = archived()
    const before = archivedIds(store)
    at(20)
    ok(store.dispatch(manual('M', [{ commodity: 'Gold', scuTotal: 16, destination: D, pickups: [leg('M:0~p0', A, 16)] }])))
    at(25)
    ok(store.dispatchAll(stopDoneCommands(ctx(store))))
    expect(store.reopenable).toEqual([`${A}#1`])
    ok(store.reopen(`${A}#1`))
    expect(archivedIds(store)).toEqual(before)
    expect(store.state.aboard['M:0'] ?? 0).toBe(0)
  })

  it('P4: entries of the archived run never make a new-run REOPEN refused', () => {
    const { store, at } = archived()
    at(20)
    ok(store.dispatch(manual('M', [{ commodity: 'Gold', scuTotal: 16, destination: D, pickups: [leg('M:0~p0', A, 16)] }])))
    at(25)
    ok(store.dispatchAll(stopDoneCommands(ctx(store))))
    expect(store.reopen(`${A}#1`)).toEqual({ ok: true })
  })
})

describe('minor 2: REOPEN of an independent multi-pickup leg (P3)', () => {
  it('a pickup leg reopens while another leg of the objective was picked later', () => {
    const { store, at } = clocked()
    ok(store.dispatchAll([{ type: 'location.setCurrent', origin: 'user', id: D }, manual('K', [{ commodity: 'Iron', scuTotal: 32, destination: D, pickups: [leg('K:0~p0', A, 16), leg('K:0~p1', B, 16)] }])]))
    at(5)
    const first = store.plan.stops[0]!.locationId
    ok(store.dispatchAll(stopDoneCommands(ctx(store))))
    at(10)
    ok(store.dispatchAll(stopDoneCommands(ctx(store))))
    expect(store.reopen(`${first}#1`)).toEqual({ ok: true })
  })
})

describe('minor 1: the card covers only the work pending when it was raised', () => {
  it('a contract accepted after leaving is not recorded by the card’s DONE', () => {
    const { store } = clocked()
    ok(store.dispatchAll([fromLog('Port Tressler', min(0)), K32]))
    ok(store.dispatchAll(departureCommands(store.state, store.plan, A, null, min(5))))
    const parts = store.state.departures![0]!.parts
    expect(parts).toEqual(['pick:K:0~p0'])
    ok(store.dispatch(manual('N', [{ commodity: 'Gold', scuTotal: 16, destination: D, pickups: [leg('N:0~p0', A, 16)] }])))
    const index = store.plan.stops.findIndex((s) => s.locationId === A)
    const batch = stopDoneCommands(ctx(store), { index, only: parts })
    expect(batch.filter((c) => c.type === 'cargo.pickedUp').map((c) => (c as { objectiveId: string }).objectiveId)).toEqual(['K:0'])
    expect(batch.at(-1)).toMatchObject({ type: 'stop.done', place: A })
  })
})
