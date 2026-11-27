// Polish 4 fix round 1: archived contracts are tombstones (a log replay never brings them back, a late payment goes
// to their history entry), no empty run after an archive or a migration, placeless cargo still counts, the history
// a client gets is bounded, and the archive's UNDO is known to the store.
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { loadReferenceData } from '@core/data/load'
import { linesToCommands, logContextFor } from '@core/log/toCommands'
import type { Command } from '@core/model/commands'
import { earningsFor } from '@core/model/earnings'
import { historyForClients, migratedRun, reconcileHistory, runSummary, RECENT_HISTORY_MS } from '@core/model/run'
import { Store } from '@core/model/store'
import { emptyState, type AppState, type ArchivedRun, type PickupLeg } from '@core/model/types'
import { DEFAULT_COSTS } from '@core/plan/travel'

const ref = loadReferenceData(resolve(__dirname, '../../../data/reference'))
const LOG = readFileSync(resolve(__dirname, '../../fixtures/logs/run-01.log'), 'utf8').split(/\r?\n/)
const COVALEX = 'b59cf0ad-ee2b-488e-a50a-a2a565ae4f5b'
const REDWIND = 'd4f92798-4557-4aaa-9f89-a0e9b47a631e'
const T0 = '2026-11-27T10:00:00.000Z'
const locId = (name: string): string => ref.locations.find((l) => l.name === name)!.id
const A = locId('Port Tressler')
const B = locId('Everus Harbor')

const ok = (r: { ok: boolean; error?: string }): void => expect(r.ok, r.ok ? '' : r.error).toBe(true)
const clock = { now: Date.parse('2026-11-28T10:00:00.000Z'), openedAt: null, dayStart: 0 }

function clocked(initial: AppState = emptyState()): { store: Store; at: (min: number) => void } {
  let now = Date.parse(T0)
  const store = new Store(initial, ref, DEFAULT_COSTS, () => new Date(now).toISOString())
  return { store, at: (min) => void (now = Date.parse(T0) + min * 60_000) }
}
/** what startup and RESYNC do: the whole Game.log again, with a fresh context */
const resync = (store: Store): void => void store.dispatchSettled(linesToCommands(LOG, logContextFor(store.state)))

const leg = (id: string, location: string | null, scu: number | null = null): PickupLeg => ({ id, location, rawLocation: null, scu, source: 'user' })
const manual = (id: string, destination: string | null, pickup: string | null = B, status: 'active' | 'candidate' = 'active'): Command => ({
  type: 'contract.manual',
  origin: 'user',
  contract: {
    id, title: id, status, origin: 'user', acceptedAt: T0, reward: 1000, maxBoxSize: 8,
    objectives: [{ id: `${id}:0`, commodity: 'Iron', rawCommodity: 'Iron', scuTotal: 8, destination, rawDestination: null, pickups: [leg(`${id}:0~p0`, pickup, 8)] }],
    provenance: {}, conflicts: []
  }
})

describe('C1: archived contracts are tombstones', () => {
  it('archive, RESYNC, archive again: nothing comes back, no duplicates, ALL TIME unchanged', () => {
    const { store, at } = clocked()
    resync(store)
    expect(store.state.contracts[COVALEX]?.status).toBe('completed')
    expect(store.state.contracts[REDWIND]?.status).toBe('abandoned')
    const finished = Object.values(store.state.contracts).filter((c) => c.status !== 'active').map((c) => c.id)
    at(60)
    ok(store.dispatch({ type: 'run.archive', origin: 'user' }))
    const archived = store.state
    const all = earningsFor(archived, 'all', clock)
    expect(all.earned).toBeGreaterThan(0)
    expect(archived.history[0]!.contracts.map((c) => c.id).sort()).toEqual(finished.sort())
    expect(Object.keys(archived.contracts).some((id) => finished.includes(id))).toBe(false)

    resync(store)
    // the active contracts carried over stay as they were; no archived one is back
    expect(store.state.contracts).toEqual(archived.contracts)
    expect(store.state.history).toEqual(archived.history)
    expect(earningsFor(store.state, 'all', clock)).toEqual(all)
    at(120)
    // a second archive finds nothing new to archive
    expect(store.dispatch({ type: 'run.archive', origin: 'user' }).ok).toBe(false)
    const ids = store.state.history.flatMap((h) => h.contracts.map((c) => c.id))
    expect(new Set(ids).size).toBe(ids.length)
  })

  it('a late payment for an archived contract goes into its history entry, counted once', () => {
    const { store } = clocked()
    ok(store.dispatchAll([manual('K', A), { type: 'contract.ended', origin: 'user', id: 'K', status: 'completed' }, { type: 'run.archive', origin: 'user' }]))
    expect(earningsFor(store.state, 'all', clock)).toMatchObject({ earned: 1000, earnedEstimated: true })
    ok(store.dispatch({ type: 'contract.reward', origin: 'log', id: 'K', amount: 1200, at: '2026-11-27T11:00:00.000Z' }))
    const h = store.state.history[0]!
    expect(h.contracts[0]!.awarded).toEqual({ amount: 1200, at: '2026-11-27T11:00:00.000Z' })
    expect(h.totals).toMatchObject({ earned: 1200, earnedEstimated: 0 })
    expect(store.state.contracts).toEqual({})
    expect(earningsFor(store.state, 'all', clock)).toMatchObject({ earned: 1200, earnedEstimated: false })
    // the same line again (a resync) changes nothing
    const after = store.state
    ok(store.dispatch({ type: 'contract.reward', origin: 'log', id: 'K', amount: 1200, at: '2026-11-27T11:00:00.000Z' }))
    expect(store.state).toBe(after)
  })

  it('a new game session’s log still reaches an archived contract (its id is known to the log context)', () => {
    const { store } = clocked()
    ok(store.dispatchAll([manual('K', A), { type: 'contract.ended', origin: 'user', id: 'K', status: 'completed' }, { type: 'run.archive', origin: 'user' }]))
    expect(logContextFor(store.state).haulingIds.has('K')).toBe(true)
  })
})

describe('I4: no empty run', () => {
  it('an archive that leaves no active contract leaves no run; the next active contract starts one', () => {
    const { store, at } = clocked()
    ok(store.dispatchAll([manual('K', A), { type: 'contract.ended', origin: 'user', id: 'K', status: 'completed' }]))
    at(30)
    ok(store.dispatch({ type: 'run.archive', origin: 'user' }))
    expect(store.state.run).toBeNull()
    at(600)
    ok(store.dispatch(manual('L', A)))
    expect(store.state.run).toMatchObject({ startedAt: '2026-11-27T20:00:00.000Z', contractIds: ['L'] })
  })

  it('a migrated state without an active contract has no run', () => {
    expect(migratedRun({ contracts: {}, history: [], currentLocation: null }, T0)).toBeNull()
  })

  it('THIS RUN without a run: the last archived run’s totals, or nothing', () => {
    const { store } = clocked()
    expect(earningsFor(store.state, 'run', clock)).toMatchObject({ earned: 0, ms: 0, stops: 0 })
    ok(store.dispatchAll([manual('K', A), { type: 'contract.ended', origin: 'user', id: 'K', status: 'completed' }, { type: 'run.archive', origin: 'user' }]))
    expect(earningsFor(store.state, 'run', clock)).toMatchObject({ earned: 1000, earnedEstimated: true, scu: 0 })
  })
})

describe('M1 and M7', () => {
  it('cargo whose place is unknown is a stop with an unknown place, and counts in DELIVERED', () => {
    const { store } = clocked()
    ok(store.dispatchAll([manual('K', null), { type: 'cargo.pickedUp', origin: 'user', objectiveId: 'K:0', scu: 8 }, { type: 'cargo.delivered', origin: 'user', objectiveId: 'K:0', scu: 8 }]))
    const stops = store.state.run!.stops
    expect(stops.at(-1)).toMatchObject({ place: null, leg: null, cargo: [{ contractId: 'K', side: 'drop', scu: 8 }] })
    expect(earningsFor(store.state, 'run', clock)).toMatchObject({ scu: 8, boxes: 1 })
  })

  it('a candidate contract does not join the new run at an archive', () => {
    const { store } = clocked()
    ok(store.dispatchAll([manual('K', A), manual('C', A, B, 'active'), { type: 'contract.ended', origin: 'user', id: 'K', status: 'completed' }]))
    const s = store.state
    const withCandidate: AppState = { ...s, contracts: { ...s.contracts, C: { ...s.contracts.C!, status: 'candidate' } } }
    const { store: other } = clocked(withCandidate)
    ok(other.dispatchAll([manual('L', A), { type: 'run.archive', origin: 'user' }]))
    expect(other.state.run!.contractIds).toEqual(['L'])
  })
})

describe('I2: loading is idempotent', () => {
  it('contracts already in history leave the state, and a run already archived is not kept', () => {
    const { store, at } = clocked()
    ok(store.dispatchAll([manual('K', A), manual('M', A), { type: 'contract.ended', origin: 'user', id: 'K', status: 'completed' }]))
    const before = store.state
    at(30)
    ok(store.dispatch({ type: 'run.archive', origin: 'user' }))
    // a crash between the two writes: history.json has the archive, state.json still the state before it
    const stale: AppState = { ...before, history: store.state.history }
    const fixed = reconcileHistory(stale)
    expect(Object.keys(fixed.contracts)).toEqual(['M'])
    expect(fixed.aboard['K:0']).toBeUndefined()
    expect(fixed.run).toMatchObject({ startedAt: store.state.history[0]!.endedAt, contractIds: ['M'], stops: [] })
    expect(fixed.run!.id).not.toBe(before.run!.id)
    expect(earningsFor(fixed, 'all', clock).earned).toBe(earningsFor(store.state, 'all', clock).earned)
    // nothing to reconcile: the same state back
    expect(reconcileHistory(store.state)).toBe(store.state)
  })
})

describe('I5: the history clients get', () => {
  const heavyRun = (i: number): ArchivedRun => {
    const at = new Date(Date.parse('2026-01-01T00:00:00.000Z') + i * 86_400_000).toISOString()
    return {
      id: `run-${i}`, startedAt: at, endedAt: new Date(Date.parse(at) + 3_600_000).toISOString(), systems: ['stanton', 'pyro'],
      stops: Array.from({ length: 30 }, (_, k) => ({ place: `place-${k}`, at, cargo: [{ contractId: `c-${i}-${k}`, side: 'drop' as const, scu: 32, boxes: 2 }], leg: { jumpsGm: [12.3456, 7.89], gateways: 1 } })),
      contracts: Array.from({ length: 15 }, (_, k) => ({
        id: `c-${i}-${k}-0123456789abcdef`, title: 'A long hauling contract title with several words', status: 'completed' as const, reward: 123_456, awarded: { amount: 123_456, at },
        acceptedAt: at, endedAt: at, objectives: [{ commodity: 'Agricium', scu: 64, delivered: 64, pickups: ['a', 'b'], destination: 'c' }]
      })),
      totals: { earned: 1_851_840, earnedEstimated: 0, scu: 960, boxes: 60, ms: 3_600_000, gm: 606, stops: 30, contracts: 15 }
    }
  }

  it('a summary for every run, full detail only for the recent ones; bounded with 100 heavy runs', () => {
    const history = Array.from({ length: 100 }, (_, i) => heavyRun(i))
    const now = Date.parse(history[99]!.endedAt) + 3_600_000
    const { recent, index } = historyForClients(history, now, null)
    expect(index).toHaveLength(100)
    expect(index[0]).toEqual(runSummary(history[0]!))
    expect(index[0]).toEqual({ id: 'run-0', startedAt: history[0]!.startedAt, endedAt: history[0]!.endedAt, systems: ['stanton', 'pyro'], totals: history[0]!.totals })
    expect(recent.map((r) => r.id)).toEqual(['run-98', 'run-99'].filter((id) => Date.parse(history[Number(id.slice(4))]!.endedAt) >= now - RECENT_HISTORY_MS))
    const full = JSON.stringify(history).length
    const sent = JSON.stringify({ recent, index }).length
    expect(sent).toBeLessThan(60_000)
    expect(sent).toBeLessThan(full / 10)
  })

  it('runs since BCA opened stay in full even when older than the recent window', () => {
    const history = [heavyRun(0), heavyRun(1), heavyRun(2)]
    const now = Date.parse(history[2]!.endedAt) + 10 * 86_400_000
    expect(historyForClients(history, now, Date.parse(history[1]!.startedAt)).recent.map((r) => r.id)).toEqual(['run-1', 'run-2'])
    expect(historyForClients(history, now, null).recent).toEqual([])
  })
})

describe('I3: the archive’s UNDO', () => {
  it('the store knows while the archive is still the latest user command', () => {
    const { store } = clocked()
    ok(store.dispatchAll([manual('K', A), manual('M', A), { type: 'contract.ended', origin: 'user', id: 'K', status: 'completed' }]))
    expect(store.undoableArchive).toBe(false)
    ok(store.dispatch({ type: 'run.archive', origin: 'user' }))
    expect(store.undoableArchive).toBe(true)
    // a log line is no user command: the archive is still the one UNDO reverts
    store.dispatchSettled([{ type: 'parse.warning', origin: 'log', line: 'x', at: T0 }])
    expect(store.undoableArchive).toBe(true)
    ok(store.dispatch({ type: 'location.setCurrent', origin: 'user', id: A }))
    expect(store.undoableArchive).toBe(false)
  })
})
