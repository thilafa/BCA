// reader-asks §6: the run keeps snapshots of the planned route (start, stop order, contract SCU picked and dropped
// per stop), for diagnosis only. One is appended only when a committed plan differs from the run's last snapshot;
// at most 50 are kept; ARCHIVE RUN carries them into history. The real reducer, store and plan.
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { loadReferenceData } from '@core/data/load'
import type { Command } from '@core/model/commands'
import { MAX_PLAN_SNAPSHOTS, recordPlan } from '@core/model/run'
import { Store } from '@core/model/store'
import { emptyState, type AppState, type PickupLeg, type PlanSnapshot } from '@core/model/types'
import { buildPlan } from '@core/plan/buildPlan'
import { DEFAULT_COSTS } from '@core/plan/travel'

const ref = loadReferenceData(resolve(__dirname, '../../../data/reference'))
const locId = (name: string): string => ref.locations.find((l) => l.name === name)!.id
const A = locId('Port Tressler')
const B = locId('Everus Harbor')
const D = locId('Seraphim Station')
const SHIP = 'Crusader C2 Hercules Starlifter'
const T0 = '2026-11-27T10:00:00.000Z'

const leg = (id: string, location: string, scu: number): PickupLeg => ({ id, location, rawLocation: null, scu, source: 'user' })
const manual = (id: string, from: string, to: string, scu: number): Command => ({
  type: 'contract.manual',
  origin: 'user',
  contract: {
    id, title: `${id}-TITLE`, status: 'active', origin: 'user', acceptedAt: T0, reward: 1000, maxBoxSize: 16,
    objectives: [{ id: `${id}:0`, rawCommodity: 'Iron', rawDestination: null, commodity: 'Iron', scuTotal: scu, destination: to, pickups: [leg(`${id}:0~p0`, from, scu)] }],
    provenance: {}, conflicts: []
  }
})
const rename = (title: string): Command => ({ type: 'field.edit', origin: 'user', contractId: 'K', objectiveId: null, field: 'title', value: title })

const ok = (r: { ok: boolean; error?: string }): void => expect(r.ok, r.ok ? '' : r.error).toBe(true)

/** a store whose clock the test moves (minutes after T0) */
function clocked(): { store: Store; at: (min: number) => void } {
  let now = Date.parse(T0)
  const store = new Store(emptyState(), ref, DEFAULT_COSTS, () => new Date(now).toISOString())
  return { store, at: (min) => void (now = Date.parse(T0) + min * 60_000) }
}

/** START Everus, ship set, K: 32 Iron Everus → Tressler */
function withK(): { store: Store; at: (min: number) => void } {
  const c = clocked()
  ok(c.store.dispatchAll([{ type: 'ship.select', origin: 'user', name: SHIP }, { type: 'location.setCurrent', origin: 'user', id: B }, manual('K', B, A, 32)]))
  return c
}

const plans = (store: Store): PlanSnapshot[] => store.state.run?.plans ?? []

describe('the run keeps the planned route', () => {
  it('records the start, the stop order and per stop the contract SCU picked and dropped', () => {
    const { store } = withK()
    expect(plans(store)).toEqual([
      {
        at: T0,
        start: B,
        stops: [
          { place: B, pick: [{ contractId: 'K', scu: 32 }], drop: [] },
          { place: A, pick: [], drop: [{ contractId: 'K', scu: 32 }] }
        ]
      }
    ])
  })

  it('adding a contract that changes the order appends one snapshot', () => {
    const { store, at } = withK()
    at(1)
    ok(store.dispatch(manual('M', A, D, 16)))
    expect(plans(store)).toHaveLength(2)
    const last = plans(store)[1]!
    expect(last.at).toBe('2026-11-27T10:01:00.000Z')
    expect(last.stops.map((s) => s.place)).toEqual(store.plan.stops.map((s) => s.locationId))
    expect(last.stops.map((s) => s.place)).toContain(D)
  })

  it('a command that leaves the stop order and amounts the same appends none', () => {
    const { store, at } = withK()
    at(1)
    ok(store.dispatch(rename('Other')))
    ok(store.dispatchAll([rename('Again'), rename('Once more')]))
    store.setCosts(DEFAULT_COSTS)
    expect(plans(store)).toHaveLength(1)
  })

  it('an undo whose replay yields the same plan appends nothing and keeps the snapshots', () => {
    const { store, at } = withK()
    at(1)
    ok(store.dispatch(manual('M', A, D, 16)))
    at(2)
    ok(store.dispatch(rename('Other')))
    const before = plans(store)
    expect(store.undo()).toBe(true)
    expect(plans(store)).toEqual(before)
  })

  it('an undo that changes the plan appends one snapshot and drops none', () => {
    const { store, at } = withK()
    at(1)
    ok(store.dispatch(manual('M', A, D, 16)))
    const before = plans(store)
    at(2)
    expect(store.undo()).toBe(true)
    expect(plans(store)).toHaveLength(3)
    expect(plans(store).slice(0, 2)).toEqual(before)
    expect(plans(store)[2]).toEqual({ ...before[0], at: '2026-11-27T10:02:00.000Z' })
  })

  it('ARCHIVE RUN carries the snapshots into the history run, and UNDO restores them', () => {
    const { store, at } = withK()
    at(1)
    ok(store.dispatch(manual('M', A, D, 16)))
    at(2)
    ok(store.dispatch({ type: 'contract.ended', origin: 'user', id: 'K', status: 'abandoned' }))
    const before = store.state
    const kept = plans(store)
    at(3)
    ok(store.dispatch({ type: 'run.archive', origin: 'user' }))
    expect(store.state.history[0]!.plans).toEqual(kept)
    // the next run starts its own record
    expect(store.state.run!.id).not.toBe(before.run!.id)
    expect(plans(store)).toEqual([expect.objectContaining({ at: '2026-11-27T10:03:00.000Z' })])
    expect(store.undo()).toBe(true)
    expect(store.state).toEqual(before)
  })

  it('a state without plans loads unchanged; no snapshot is appended until a commit', () => {
    const { store } = withK()
    const { plans: _plans, ...run } = store.state.run!
    const old: AppState = { ...store.state, run }
    const loaded = new Store(old, ref, DEFAULT_COSTS, () => T0)
    expect(loaded.state.run).toEqual(run)
  })
})

describe('recordPlan', () => {
  const state = (): AppState => ({ ...emptyState(), run: { id: 'r', startedAt: T0, stops: [], contractIds: [] } })
  const snap = (i: number): PlanSnapshot => ({ at: T0, start: `s${i}`, stops: [] })

  it('the 51st snapshot drops the first', () => {
    const s = state()
    const full: AppState = { ...s, run: { ...s.run!, plans: Array.from({ length: MAX_PLAN_SNAPSHOTS }, (_, i) => snap(i)) } }
    expect(MAX_PLAN_SNAPSHOTS).toBe(50)
    const next = recordPlan({ ...full, currentLocation: B }, buildPlan(full, ref, DEFAULT_COSTS), '2026-11-27T11:00:00.000Z')
    expect(next.run!.plans).toHaveLength(50)
    expect(next.run!.plans![0]).toEqual(snap(1))
    expect(next.run!.plans![49]).toEqual({ at: '2026-11-27T11:00:00.000Z', start: B, stops: [] })
  })

  it('without a run, or with nothing planned yet, records nothing', () => {
    const none = { ...emptyState(), currentLocation: B }
    expect(recordPlan(none, buildPlan(none, ref, DEFAULT_COSTS), T0)).toBe(none)
    const idle = { ...state(), currentLocation: B }
    expect(recordPlan(idle, buildPlan(idle, ref, DEFAULT_COSTS), T0)).toBe(idle)
  })
})
