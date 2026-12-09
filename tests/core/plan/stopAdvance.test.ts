// Stop advance (spec 2026-12-08): stop visits, START only when the owner is at the stop, departures, REOPEN, and the
// regression of the owner's 2026-12-08 catch-up (made-up data).
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { loadReferenceData } from '@core/data/load'
import { departureCommands } from '@core/log/departure'
import { completionMapping } from '@core/log/completionParts'
import { STOP_ALREADY_DONE, type Command } from '@core/model/commands'
import { NOT_REOPENABLE, REOPEN_LATER_FIRST, Store } from '@core/model/store'
import { emptyState, type AppState, type PickupLeg } from '@core/model/types'
import { qtLeg } from '@core/plan/qt'
import { stopDoneCommands } from '@core/plan/stopDone'
import { stopVisit, visitKey, visitPlace } from '@core/plan/stopVisit'
import { DEFAULT_COSTS } from '@core/plan/travel'

const ref = loadReferenceData(resolve(__dirname, '../../../data/reference'))
const locId = (name: string): string => ref.locations.find((l) => l.name === name)!.id
const A = locId('Port Tressler')
const B = locId('Everus Harbor')
const D = locId('Seraphim Station')
const T0 = '2026-12-08T20:00:00.000Z'
const min = (n: number): string => new Date(Date.parse(T0) + n * 60_000).toISOString()

const leg = (id: string, location: string, scu: number | null = null): PickupLeg => ({ id, location, rawLocation: null, scu, source: 'user' })
const manual = (id: string, objectives: { commodity: string; scuTotal: number; destination: string; pickups: PickupLeg[] }[]): Command => ({
  type: 'contract.manual',
  origin: 'user',
  contract: {
    id, title: `${id}-TITLE`, status: 'active', origin: 'user', acceptedAt: T0, reward: null, maxBoxSize: 16,
    objectives: objectives.map((o, i) => ({ id: `${id}:${i}`, rawCommodity: o.commodity, rawDestination: null, ...o })),
    provenance: {}, conflicts: []
  }
})
const fromLog = (name: string, at: string): Command => ({ type: 'location.fromLog', origin: 'log', at, name })
const ok = (r: { ok: boolean; error?: string }): void => expect(r.ok, r.ok ? '' : r.error).toBe(true)

function clocked(): { store: Store; at: (n: number) => void } {
  let now = Date.parse(T0)
  const store = new Store(emptyState(), ref, DEFAULT_COSTS, () => new Date(now).toISOString())
  return { store, at: (n) => void (now = Date.parse(T0) + n * 60_000) }
}
const ctx = (store: Store) => ({ state: store.state, plan: store.plan, ships: ref.ships })

describe('stop visits', () => {
  it('a visit key counts the finished visits to the place and the plan stops there before it', () => {
    const state = { run: { id: 'r', startedAt: T0, stops: [], contractIds: [], doneStops: [`${A}#1`, `${B}#1`] } } as unknown as AppState
    const stop = (locationId: string) => ({ locationId, picks: [], drops: [] })
    const plan = { stops: [stop(A), stop(D), stop(A)] } as never
    expect([0, 1, 2].map((i) => visitKey(state, plan, i))).toEqual([`${A}#2`, `${D}#1`, `${A}#3`])
    expect(visitKey(state, plan, 3)).toBeNull()
    expect(visitPlace(`${A}#12`)).toBe(A)
  })
})

describe('START moves only when the owner is at the stop (SA-R1)', () => {
  function atA(): { store: Store; at: (n: number) => void } {
    const c = clocked()
    ok(c.store.dispatchAll([{ type: 'location.setCurrent', origin: 'user', id: B }, manual('K', [{ commodity: 'Iron', scuTotal: 32, destination: D, pickups: [leg('K:0~p0', A, 32)] }])]))
    expect(c.store.plan.nextStop?.locationId).toBe(A)
    return c
  }

  it('STOP DONE of the next stop moves START there when the owner set START', () => {
    const { store } = atA()
    ok(store.dispatchAll(stopDoneCommands(ctx(store))))
    expect(store.state.currentLocation).toBe(A)
  })

  it('a game-log START at another place within 30 minutes wins: STOP DONE leaves it', () => {
    const { store, at } = atA()
    ok(store.dispatch(fromLog('Seraphim Station', min(1))))
    at(20)
    ok(store.dispatchAll(stopDoneCommands(ctx(store))))
    expect(store.state.currentLocation).toBe(D)
    expect(store.state.run!.stops.map((s) => s.place)).toEqual([A])
  })

  it('an older log START gives way to STOP DONE', () => {
    const { store, at } = atA()
    ok(store.dispatch(fromLog('Seraphim Station', min(1))))
    at(45)
    ok(store.dispatchAll(stopDoneCommands(ctx(store))))
    expect(store.state.currentLocation).toBe(A)
  })

  it('no stop batch carries location.setCurrent any more', () => {
    const { store } = atA()
    expect(stopDoneCommands(ctx(store)).some((c) => c.type === 'location.setCurrent')).toBe(false)
  })
})

describe('departures (the YOU LEFT card)', () => {
  it('a move away from a place with work left raises one card; none for the place arrived at or without work', () => {
    const { store } = clocked()
    ok(store.dispatchAll([fromLog('Port Tressler', min(1)), manual('K', [{ commodity: 'Iron', scuTotal: 32, destination: D, pickups: [leg('K:0~p0', A, 32)] }])]))
    const before = store.state
    expect(departureCommands(before, store.plan, A, A, min(5))).toEqual([])
    expect(departureCommands(before, store.plan, B, D, min(5))).toEqual([])
    expect(departureCommands(before, store.plan, A, null, min(5))).toEqual([{ type: 'stop.left', origin: 'log', place: A, at: min(5), scu: 32, since: min(1), visit: `${A}#1`, parts: ['pick:K:0~p0'] }])
    ok(store.dispatchAll(departureCommands(before, store.plan, A, null, min(5))))
    // one card per place
    expect(departureCommands(store.state, store.plan, A, null, min(9))).toEqual([])
    ok(store.dispatch({ type: 'departure.dismiss', origin: 'user', place: A }))
    // answered, kept and hidden so the same stay never asks again (SA-R23)
    expect(store.state.departures).toEqual([expect.objectContaining({ place: A, notDone: true })])
    expect(store.dispatch({ type: 'departure.dismiss', origin: 'user', place: A }).ok).toBe(false)
  })

  it('a client can never pose as the log: stop.left from the user is refused', () => {
    const { store } = clocked()
    expect(store.dispatch({ type: 'stop.left', origin: 'user', place: A, at: T0, scu: 1 } as unknown as Command).ok).toBe(false)
  })
})

describe('the owner’s catch-up of 2026-12-08, made-up data (regression)', () => {
  it('YOU LEFT appears for an unconfirmed stop; answering it neither moves START nor invents a leg; a second confirm is refused; a later pickup there is its own record', () => {
    const { store, at } = clocked()
    // START Everus from the log; K picks 32 at Tressler for Seraphim
    ok(store.dispatchAll([fromLog('Everus Harbor', T0), manual('K', [{ commodity: 'Iron', scuTotal: 32, destination: D, pickups: [leg('K:0~p0', A, 32)] }])]))
    expect(store.state.run!.origin).toBe(B)
    // the ship reaches Tressler (an inventory there), works, and nobody taps anything
    at(10)
    ok(store.dispatch(fromLog('Port Tressler', min(10))))
    // it flies on to Seraphim: the log places it there
    at(30)
    const before = store.state
    ok(store.dispatch(fromLog('Seraphim Station', min(30))))
    const left = departureCommands(before, store.plan, before.currentLocation, store.state.currentLocation, min(30))
    expect(left).toEqual([{ type: 'stop.left', origin: 'log', place: A, at: min(30), scu: 32, since: min(10), visit: `${A}#1`, parts: ['pick:K:0~p0'] }])
    ok(store.dispatchSettled(left).applied === 1 ? { ok: true } : { ok: false })
    expect(store.state.departures).toEqual([{ place: A, at: min(30), scu: 32, since: min(10), visit: `${A}#1`, parts: ['pick:K:0~p0'] }])

    // DONE on the card, later: Tressler's visit at its work time, START untouched
    at(40)
    const index = store.plan.stops.findIndex((s) => s.locationId === A)
    const visit = stopVisit(store.state, store.plan, index)!
    expect(visit).toEqual({ id: `${A}#1`, place: A, at: min(10), start: false, run: store.state.run!.id })
    const done = stopDoneCommands(ctx(store), { index })
    expect(done.at(-1)).toEqual({ type: 'stop.done', origin: 'user', id: `${A}#1`, place: A, at: min(10), start: false, run: store.state.run!.id })
    ok(store.dispatchAll(done))
    expect(store.state.currentLocation).toBe(D)
    expect(store.state.departures).toBeUndefined()
    expect(store.state.run!.stops).toEqual([expect.objectContaining({ id: `${A}#1`, place: A, at: min(10), leg: qtLeg(ref.locationById.get(B), ref.locationById.get(A), ref.locations) })])

    // the same visit again: refused, nothing changes
    const state = store.state
    expect(store.dispatch({ type: 'stop.done', origin: 'user', id: `${A}#1`, place: A })).toEqual({ ok: false, error: `0: ${STOP_ALREADY_DONE}` })
    expect(store.state).toBe(state)

    // a later contract picks at Tressler too: the next visit there is its own record, never merged into the first
    ok(store.dispatch(manual('L', [{ commodity: 'Gold', scuTotal: 16, destination: D, pickups: [leg('L:0~p0', A, 16)] }])))
    at(70)
    const again = store.plan.stops.findIndex((s) => s.locationId === A)
    expect(stopVisit(store.state, store.plan, again)!.id).toBe(`${A}#2`)
    ok(store.dispatchAll(stopDoneCommands(ctx(store), { index: again })))
    expect(store.state.run!.stops.map((s) => [s.id, s.place])).toEqual([[`${A}#1`, A], [`${A}#2`, A]])
  })
})

describe('REOPEN (SA-R8)', () => {
  function twoStops(): { store: Store; before: AppState } {
    const { store, at } = clocked()
    ok(store.dispatchAll([{ type: 'location.setCurrent', origin: 'user', id: B }, manual('K', [{ commodity: 'Iron', scuTotal: 32, destination: D, pickups: [leg('K:0~p0', A, 32)] }])]))
    const before = store.state
    at(5)
    ok(store.dispatchAll(stopDoneCommands(ctx(store))))
    return { store, before }
  }

  it('takes back the stop’s cargo, record, visit and START', () => {
    const { store, before } = twoStops()
    expect(store.reopenable).toEqual([`${A}#1`])
    expect(store.state.currentLocation).toBe(A)
    expect(store.reopen(`${A}#1`)).toEqual({ ok: true })
    const { run, ...rest } = store.state
    const { run: runBefore, ...restBefore } = before
    expect(rest).toEqual(restBefore)
    expect(run!.stops).toEqual([])
    expect(run!.doneStops ?? []).toEqual([])
    expect(store.plan.nextStop?.locationId).toBe(A)
    expect(store.reopen(`${A}#1`)).toEqual({ ok: false, error: NOT_REOPENABLE })
  })

  it('is refused, changing nothing, while a later stop moved the same cargo', () => {
    const { store } = twoStops()
    ok(store.dispatchAll(stopDoneCommands(ctx(store))))
    expect(store.state.delivered['K:0']).toBe(32)
    const state = store.state
    expect(store.reopen(`${A}#1`)).toEqual({ ok: false, error: REOPEN_LATER_FIRST })
    expect(store.state).toBe(state)
    // the later one first, then this one
    expect(store.reopen(`${D}#1`)).toEqual({ ok: true })
    expect(store.reopen(`${A}#1`)).toEqual({ ok: true })
    expect(store.state.aboard['K:0'] ?? 0).toBe(0)
  })
})

describe('multi-pickup log mapping (SA-R11)', () => {
  it('a pickup N shared by two objectives at one place covers both legs; at two places it stays ambiguous', () => {
    const logLeg = (id: string, location: string | null): PickupLeg => ({ id, location, rawLocation: null, scu: null, source: 'log' })
    const contract = (p1: string | null) =>
      ({
        contracts: {
          C: {
            id: 'C', title: 'C', status: 'active', objectives: [
              { id: 'C:0', commodity: 'Iron', scuTotal: 10, destination: D, pickups: [logLeg('C:0~p0', A), logLeg('C:0~p1', B)] },
              { id: 'C:1', commodity: 'Gold', scuTotal: 10, destination: D, pickups: [logLeg('C:1~p0', p1)] }
            ]
          }
        }
      }) as unknown as AppState
    const completion = { missionId: 'C', side: 'pickup' as const, index: 0, at: T0, handled: false }
    expect(completionMapping(contract(A), completion)).toEqual({ parts: [{ objectiveId: 'C:0', legId: 'C:0~p0' }, { objectiveId: 'C:1', legId: 'C:1~p0' }], automatic: true })
    expect(completionMapping(contract(B), completion)).toBeNull()
    expect(completionMapping(contract(A), { ...completion, index: 1 })).toEqual({ parts: [{ objectiveId: 'C:0', legId: 'C:0~p1' }], automatic: true })
  })
})
