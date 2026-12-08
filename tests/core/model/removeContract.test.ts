// REMOVE vs ABANDON (2026-11-30): contract.remove deletes a finished contract for good (a tombstone the log never
// brings back, no earnings effect), contract.restore brings an abandoned contract back to active.
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { loadReferenceData } from '@core/data/load'
import { linesToCommands, logContextFor } from '@core/log/toCommands'
import type { Command } from '@core/model/commands'
import { earningsFor, finishedContracts } from '@core/model/earnings'
import { Store } from '@core/model/store'
import { emptyState, type AppState, type PickupLeg } from '@core/model/types'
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
const manual = (id: string, destination: string | null, pickup: string | null = B): Command => ({
  type: 'contract.manual',
  origin: 'user',
  contract: {
    id, title: id, status: 'active', origin: 'user', acceptedAt: T0, reward: 1000, maxBoxSize: 8,
    objectives: [{ id: `${id}:0`, commodity: 'Iron', rawCommodity: 'Iron', scuTotal: 8, destination, rawDestination: null, pickups: [leg(`${id}:0~p0`, pickup, 8)] }],
    provenance: {}, conflicts: []
  }
})
const end = (id: string, status: 'completed' | 'abandoned' | 'failed' = 'abandoned', origin: 'user' | 'log' = 'user'): Command => ({ type: 'contract.ended', origin, id, status })
const remove = (id: string): Command => ({ type: 'contract.remove', origin: 'user', id })
const restore = (id: string): Command => ({ type: 'contract.restore', origin: 'user', id })

describe('contract.remove', () => {
  it('remove refuses an active contract', () => {
    const { store } = clocked()
    ok(store.dispatch(manual('K', A)))
    const before = store.state
    const r = store.dispatch(remove('K'))
    expect(r.ok).toBe(false)
    expect(r.ok ? '' : r.error).toBe('0: contract K is active: abandon it first')
    expect(store.state).toBe(before)
  })

  it('remove refuses an unknown contract', () => {
    const { store } = clocked()
    const r = store.dispatch(remove('nope'))
    expect(r.ok ? '' : r.error).toBe('0: unknown contract nope')
  })

  it('remove deletes an abandoned contract and tombstones it', () => {
    const { store } = clocked()
    ok(store.dispatchAll([
      manual('K', A),
      manual('M', A),
      { type: 'cargo.pickedUp', origin: 'user', objectiveId: 'K:0', scu: 8 },
      { type: 'cargo.delivered', origin: 'user', objectiveId: 'K:0', scu: 4 }
    ]))
    ok(store.dispatch({ type: 'log.objectiveCompleted', origin: 'log', missionId: 'K', side: 'pickup', index: 0, at: T0 }))
    ok(store.dispatch(end('K')))
    ok(store.dispatch(remove('K')))
    const s = store.state
    expect(s.contracts.K).toBeUndefined()
    expect(s.contracts.M).toBeDefined()
    expect(s.removedContracts).toEqual(['K'])
    expect(Object.keys(s.aboard).filter((k) => k.startsWith('K:'))).toEqual([])
    expect(Object.keys(s.delivered).filter((k) => k.startsWith('K:'))).toEqual([])
    expect(Object.keys(s.collected).filter((k) => k.startsWith('K:'))).toEqual([])
    expect(Object.values(s.logCompletions ?? {}).some((c) => c.missionId === 'K')).toBe(false)
    expect(Object.keys(s.userCargoAt ?? {}).some((k) => k.startsWith('K/'))).toBe(false)
    expect([...Object.keys(s.boxPlacements), ...Object.keys(s.boxPins), ...s.boxOffGrid].some((k) => k.startsWith('K:'))).toBe(false)
  })

  it('remove accepts completed and failed contracts too', () => {
    const { store } = clocked()
    ok(store.dispatchAll([manual('K', A), manual('L', A), end('K', 'completed'), end('L', 'failed')]))
    ok(store.dispatchAll([remove('K'), remove('L')]))
    expect(store.state.contracts).toEqual({})
    expect(store.state.removedContracts).toEqual(['K', 'L'])
  })

  it('remove strips the contract from the run', () => {
    const { store, at } = clocked()
    ok(store.dispatchAll([
      manual('K', A),
      manual('M', A),
      { type: 'cargo.pickedUp', origin: 'user', objectiveId: 'K:0', scu: 8 },
      { type: 'cargo.pickedUp', origin: 'user', objectiveId: 'M:0', scu: 8 }
    ]))
    at(60)
    ok(store.dispatch({ type: 'cargo.delivered', origin: 'user', objectiveId: 'K:0', scu: 8 }))
    const stops = store.state.run!.stops
    expect(stops.map((s) => [s.place, s.cargo.map((c) => c.contractId)])).toEqual([[B, ['K', 'M']], [A, ['K']]])
    ok(store.dispatchAll([end('K'), remove('K')]))
    const run = store.state.run!
    expect(run.contractIds).toEqual(['M'])
    expect(run.stops).toHaveLength(1)
    expect(run.stops[0]).toMatchObject({ place: B, cargo: [{ contractId: 'M', side: 'pick', scu: 8 }] })
    expect(earningsFor(store.state, 'run', clock)).toMatchObject({ scu: 0, stops: 1 })
  })

  it('removing the run’s only contract leaves no run', () => {
    const { store } = clocked()
    ok(store.dispatch(manual('K', A)))
    expect(store.state.run?.contractIds).toEqual(['K'])
    ok(store.dispatchAll([end('K', 'completed'), remove('K')]))
    expect(store.state.run).toBeNull()
    expect(earningsFor(store.state, 'run', clock)).toMatchObject({ earned: 0, earnedEstimated: false, toEarn: 0, ms: 0, stops: 0 })
  })

  it('the run stays while it holds a contract or a stop', () => {
    const { store } = clocked()
    ok(store.dispatchAll([manual('K', A), manual('M', A), { type: 'cargo.pickedUp', origin: 'user', objectiveId: 'M:0', scu: 8 }]))
    ok(store.dispatchAll([end('M', 'completed'), end('K'), remove('K')]))
    expect(store.state.run).toMatchObject({ contractIds: ['M'] })
    ok(store.dispatch(remove('M')))
    // no contract left and no stop: no run
    expect(store.state.run).toBeNull()
  })

  it('a removed log contract never comes back on resync', () => {
    const { store } = clocked()
    resync(store)
    expect(store.state.contracts[COVALEX]?.status).toBe('completed')
    expect(store.state.contracts[REDWIND]?.status).toBe('abandoned')
    ok(store.dispatchAll([remove(COVALEX), remove(REDWIND)]))
    const removed = store.state
    expect(removed.contracts[COVALEX]).toBeUndefined()
    resync(store)
    expect(store.state.contracts[COVALEX]).toBeUndefined()
    expect(store.state.contracts[REDWIND]).toBeUndefined()
    expect(store.state.contracts).toEqual(removed.contracts)
    expect(store.state.run).toEqual(removed.run)
    expect(store.state.removedContracts).toEqual([COVALEX, REDWIND])
    expect(earningsFor(store.state, 'all', clock)).toEqual(earningsFor(removed, 'all', clock))
  })

  it('every log command for a removed contract changes nothing, its payment included', () => {
    const { store } = clocked()
    ok(store.dispatchAll([manual('K', A), end('K'), remove('K')]))
    const s = store.state
    const log: Command[] = [
      { type: 'contract.accepted', origin: 'log', id: 'K', title: 'K', acceptedAt: T0, rawPickup: null },
      { type: 'objective.added', origin: 'log', contractId: 'K', commodity: 'Iron', scuTotal: 8, rawDestination: 'Port Tressler' },
      { type: 'contract.ended', origin: 'log', id: 'K', status: 'completed' },
      { type: 'contract.reward', origin: 'log', id: 'K', amount: 5000 },
      { type: 'log.objectiveCompleted', origin: 'log', missionId: 'K', side: 'dropoff', index: 0, at: T0 }
    ]
    for (const cmd of log) {
      ok(store.dispatch(cmd))
      expect(store.state, cmd.type).toBe(s)
    }
    expect(earningsFor(store.state, 'all', clock).earned).toBe(0)
  })

  it('UNDO brings a removed contract back', () => {
    const { store } = clocked()
    ok(store.dispatchAll([manual('K', A), end('K')]))
    ok(store.dispatch(remove('K')))
    store.dispatchSettled([{ type: 'location.setCurrent', origin: 'log', id: A }])
    expect(store.state.currentLocation).toBe(A)
    expect(store.undo()).toBe(true)
    expect(store.state.contracts.K?.status).toBe('abandoned')
    expect(store.state.removedContracts ?? []).not.toContain('K')
    expect(store.state.run?.contractIds).toContain('K')
    expect(store.state.currentLocation).toBe(A)
  })
})

describe('contract.restore', () => {
  it('restore makes an abandoned contract active again', () => {
    const setup = clocked()
    ok(setup.store.dispatchAll([manual('K', A), manual('M', A), end('K'), end('M')]))
    // no run any more (e.g. after an archive): the restored contract must start one again
    const { store } = clocked({ ...setup.store.state, run: null })
    expect(store.state.run).toBeNull()
    expect(store.state.contracts.K?.endedAt).toBeDefined()
    ok(store.dispatch(restore('K')))
    const k = store.state.contracts.K!
    expect(k.status).toBe('active')
    expect(k.endedAt).toBeUndefined()
    expect(k.provenance.status?.origin).toBe('user')
    expect(store.state.run?.contractIds).toEqual(['K'])
  })

  // capture-fill CF-R3: a screen read of a failed contract restores it too (FINISHED's RESTORE stays on abandoned rows, RA-R3)
  // CC-R3: a contract the owner completed may be restored; one the game log completed may not
  it('restore refuses a log-completed or active contract, and takes an abandoned or failed one', () => {
    const { store } = clocked()
    ok(store.dispatchAll([manual('K', A), manual('L', A), manual('F', A), end('K', 'completed', 'log'), end('F', 'failed')]))
    const before = store.state
    expect(store.dispatch(restore('K'))).toEqual({ ok: false, error: '0: contract K was completed by the game' })
    expect(store.dispatch(restore('L'))).toEqual({ ok: false, error: '0: contract L is not abandoned or failed' })
    expect(store.dispatch(restore('nope'))).toEqual({ ok: false, error: '0: unknown contract nope' })
    expect(store.state).toBe(before)
    ok(store.dispatch(restore('F')))
    expect(store.state.contracts.F?.status).toBe('active')
    expect(store.state.contracts.F?.endedAt).toBeUndefined()
  })

  it('restore survives a resync', () => {
    const { store } = clocked()
    resync(store)
    expect(store.state.contracts[REDWIND]?.status).toBe('abandoned')
    ok(store.dispatch(restore(REDWIND)))
    resync(store)
    const c = store.state.contracts[REDWIND]!
    expect(c.status).toBe('active')
    expect(c.endedAt).toBeUndefined()
    // the log's abandon the owner overrode is not raised again as a conflict
    expect(c.conflicts).toEqual([])
    expect(store.state.run!.contractIds).toContain(REDWIND)
  })

  // final review F1: restore is for an owner mistake, it does not pin the status against the game
  it.each(['completed', 'failed'] as const)('a restored log contract still ends %s from the log', (status) => {
    const { store, at } = clocked()
    ok(store.dispatchAll([
      { type: 'contract.accepted', origin: 'log', id: 'K', title: 'K', acceptedAt: T0, rawPickup: null },
      { type: 'objective.added', origin: 'log', contractId: 'K', commodity: 'Iron', scuTotal: 8, rawDestination: 'Port Tressler' }
    ]))
    ok(store.dispatch(end('K', 'abandoned', 'user')))
    ok(store.dispatch(restore('K')))
    expect(store.state.contracts.K?.status).toBe('active')
    at(30)
    ok(store.dispatch(end('K', status, 'log')))
    const k = store.state.contracts.K!
    expect(k.status).toBe(status)
    expect(k.endedAt).toBe(new Date(Date.parse(T0) + 30 * 60_000).toISOString())
    expect(k.conflicts.filter((x) => x.path === 'status')).toEqual([])
    expect(finishedContracts(store.state).map((c) => c.id)).toEqual(['K'])
  })

  it('a user-ended contract still keeps its status against a different log end', () => {
    const { store } = clocked()
    ok(store.dispatchAll([
      { type: 'contract.accepted', origin: 'log', id: 'K', title: 'K', acceptedAt: T0, rawPickup: null },
      end('K', 'abandoned', 'user')
    ]))
    ok(store.dispatch(end('K', 'completed', 'log')))
    const k = store.state.contracts.K!
    expect(k.status).toBe('abandoned')
    expect(k.conflicts.map((x) => [x.path, x.incoming])).toEqual([['status', 'completed']])
  })
})
