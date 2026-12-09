// Stop advance fix wave (independent review, 2026-12-08): the reviewer's probes (B1, B2) as real tests, and the core of
// I2, I3, I4 and the minors. Made-up data.
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { loadReferenceData } from '@core/data/load'
import { departureCommands } from '@core/log/departure'
import type { Command } from '@core/model/commands'
import { NOT_REOPENABLE, REOPEN_LATER_FIRST, Store } from '@core/model/store'
import { emptyState, type AppState, type PickupLeg } from '@core/model/types'
import { stopDoneCommands } from '@core/plan/stopDone'
import { stopVisit, visitKey } from '@core/plan/stopVisit'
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

describe('B1: visit ids are allocated, never counted; REOPEN checks what depends on it', () => {
  it('the reviewer’s repro: REOPEN of #1 is refused while the remainder #2 at that place is done', () => {
    const { store, at } = clocked()
    ok(store.dispatchAll([{ type: 'location.setCurrent', origin: 'user', id: B }, manual('K', [{ commodity: 'Iron', scuTotal: 32, destination: D, pickups: [leg('K:0~p0', A, 32)] }])]))
    at(5)
    ok(store.dispatchAll(stopDoneCommands(ctx(store), { values: { 'pick:K:0~p0': 16 } })))
    at(10)
    ok(store.dispatchAll(stopDoneCommands(ctx(store))))
    expect(store.state.run!.doneStops).toEqual([`${A}#1`, `${A}#2`])
    const state = store.state
    expect(store.reopen(`${A}#1`)).toEqual({ ok: false, error: REOPEN_LATER_FIRST })
    expect(store.state).toBe(state)
    // the later one first, then the earlier: each finishes again under a key nobody used
    ok(store.reopen(`${A}#2`))
    ok(store.reopen(`${A}#1`))
    ok(store.dispatchAll(stopDoneCommands(ctx(store))))
  })

  it('a visit key is the highest number used at the place + 1, whatever was reopened in between', () => {
    const state = { run: { id: 'r', startedAt: T0, stops: [], contractIds: [], doneStops: [`${A}#2`] } } as unknown as AppState
    const stop = (locationId: string) => ({ locationId, picks: [], drops: [] })
    expect(visitKey(state, { stops: [stop(A), stop(A)] } as never, 0)).toBe(`${A}#3`)
    expect(visitKey(state, { stops: [stop(A), stop(A)] } as never, 1)).toBe(`${A}#4`)
  })

  it('REOPEN is refused while a later visit moved the same objective, or a later COMPLETE CONTRACT replays differently (I4)', () => {
    const { store, at } = clocked()
    ok(store.dispatchAll([{ type: 'location.setCurrent', origin: 'user', id: B }, manual('K', [{ commodity: 'Iron', scuTotal: 32, destination: D, pickups: [leg('K:0~p0', A, 32)] }])]))
    at(5)
    ok(store.dispatchAll(stopDoneCommands(ctx(store))))
    at(10)
    ok(store.dispatch({ type: 'contract.ended', origin: 'user', id: 'K', status: 'completed' }))
    expect(store.reopen(`${A}#1`)).toEqual({ ok: false, error: REOPEN_LATER_FIRST })
  })
})

describe('B2: the YOU LEFT card is only for the visit the ship was at', () => {
  /** START Everus; L picks at Seraphim for Tressler, K picks at Tressler for Seraphim: Seraphim → Tressler → Seraphim */
  function route(): { store: Store; at: (n: number) => void } {
    const c = clocked()
    ok(c.store.dispatchAll([
      { type: 'location.setCurrent', origin: 'user', id: B },
      manual('K', [{ commodity: 'Iron', scuTotal: 16, destination: D, pickups: [leg('K:0~p0', A, 16)] }]),
      manual('L', [{ commodity: 'Gold', scuTotal: 16, destination: A, pickups: [leg('L:0~p0', D, 16)] }]),
      { type: 'route.setManualOrder', origin: 'user', order: [D, A, D] }
    ]))
    expect(c.store.plan.stops.map((s) => s.locationId)).toEqual([D, A, D])
    return c
  }

  it('the reviewer’s repro: after STOP DONE at Seraphim, a quantum arrival raises no card for the later Seraphim visit', () => {
    const { store, at } = route()
    at(5)
    ok(store.dispatchAll(stopDoneCommands(ctx(store))))
    expect(store.state.currentLocation).toBe(D)
    expect(departureCommands(store.state, store.plan, store.state.currentLocation, null, min(20))).toEqual([])
  })

  it('a stop that is not next never puts cargo aboard on DONE: no cargo.setAboard', () => {
    const { store } = route()
    const later = 2
    const batch = stopDoneCommands(ctx(store), { index: later })
    expect(batch.some((c) => c.type === 'cargo.setAboard')).toBe(false)
    expect(batch.some((c) => c.type === 'cargo.delivered')).toBe(false)
  })

  it('no card right after a deliberate ADJUST there (LEFT AT covers it)', () => {
    const { store, at } = clocked()
    ok(store.dispatchAll([{ type: 'location.setCurrent', origin: 'user', id: B }, manual('K', [{ commodity: 'Iron', scuTotal: 32, destination: D, pickups: [leg('K:0~p0', A, 32)] }])]))
    at(5)
    ok(store.dispatchAll(stopDoneCommands(ctx(store), { values: { 'pick:K:0~p0': 16 } })))
    expect(store.state.currentLocation).toBe(A)
    expect(departureCommands(store.state, store.plan, A, null, min(20))).toEqual([])
  })
})

describe('I2 / I3: a card and a visit belong to one visit', () => {
  it('a card for an old visit neither blocks a later visit’s START nor its card', () => {
    const { store, at } = clocked()
    ok(store.dispatchAll([fromLog('Port Tressler', min(1)), manual('K', [{ commodity: 'Iron', scuTotal: 32, destination: D, pickups: [leg('K:0~p0', A, 32)] }])]))
    ok(store.dispatchAll(departureCommands(store.state, store.plan, A, null, min(5))))
    expect(store.state.departures).toEqual([expect.objectContaining({ place: A, visit: `${A}#1` })])
    // the work ends another way (abandoned), a new contract picks at Tressler: its visit is #1 again, or a new one — never the old card's
    ok(store.dispatch({ type: 'contract.ended', origin: 'user', id: 'K', status: 'abandoned' }))
    ok(store.dispatch(manual('M', [{ commodity: 'Gold', scuTotal: 16, destination: D, pickups: [leg('M:0~p0', A, 16)] }])))
    at(60)
    ok(store.dispatch(fromLog('Port Tressler', min(60))))
    const left = departureCommands(store.state, store.plan, A, null, min(70))
    expect(left).toEqual([expect.objectContaining({ type: 'stop.left', place: A, at: min(70) })])
  })

  it('NOT DONE closes the visit: work there later is a visit of its own, never the old record', () => {
    const { store, at } = clocked()
    ok(store.dispatchAll([{ type: 'location.setCurrent', origin: 'user', id: A }, manual('K', [{ commodity: 'Iron', scuTotal: 32, destination: D, pickups: [leg('K:0~p0', A, 32)] }])]))
    // partial work at #1 (a GAME LOG part / SCU HERE? would tag it so), then the ship leaves
    ok(store.dispatch({ type: 'cargo.pickedUp', origin: 'user', objectiveId: 'K:0', scu: 16, stop: { id: `${A}#1` } }))
    expect(visitKey(store.state, store.plan, 0)).toBe(`${A}#1`)
    ok(store.dispatchAll(departureCommands(store.state, store.plan, A, null, min(5))))
    ok(store.dispatch({ type: 'departure.dismiss', origin: 'user', place: A }))
    at(120)
    expect(visitKey(store.state, store.plan, 0)).toBe(`${A}#2`)
  })

  it('a visit the log saw the ship leave (another place later) is not reopened by new work', () => {
    const { store } = clocked()
    ok(store.dispatchAll([fromLog('Port Tressler', min(0)), manual('K', [{ commodity: 'Iron', scuTotal: 32, destination: D, pickups: [leg('K:0~p0', A, 32)] }])]))
    ok(store.dispatch({ type: 'cargo.pickedUp', origin: 'user', objectiveId: 'K:0', scu: 16, stop: { id: `${A}#1`, at: min(1) } }))
    ok(store.dispatch(fromLog('Everus Harbor', min(30))))
    expect(stopVisit(store.state, store.plan, store.plan.stops.findIndex((s) => s.locationId === A))!.id).toBe(`${A}#2`)
  })
})

describe('minor: REOPEN of a visit whose entries were folded past the history limit', () => {
  it('is refused clearly and not offered', () => {
    const { store } = clocked()
    ok(store.dispatchAll([{ type: 'location.setCurrent', origin: 'user', id: B }, manual('K', [{ commodity: 'Iron', scuTotal: 32, destination: D, pickups: [leg('K:0~p0', A, 32)] }])]))
    ok(store.dispatchAll(stopDoneCommands(ctx(store))))
    for (let i = 0; i < 501; i++) ok(store.dispatch({ type: 'location.setElevatorOverride', origin: 'user', id: B, value: i % 2 === 0 }))
    expect(store.reopenable).toEqual([])
    expect(store.reopen(`${A}#1`)).toEqual({ ok: false, error: NOT_REOPENABLE })
  })
})
