// COMPLETE CONTRACT (2026-12-08, rulings CC-R1..): a contract the owner or the game log completes takes its cargo still
// aboard as delivered (a final drop, recorded as STOP DONE records one); RESTORE brings a contract the owner completed
// back with its cargo aboard; a log completion clears phantom cargo.
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { loadReferenceData } from '@core/data/load'
import { holdFor } from '@core/hold/grids'
import type { BoxPlacement } from '@core/hold/types'
import type { Command } from '@core/model/commands'
import { canRestore, completionSummary } from '@core/model/complete'
import { earningsFor } from '@core/model/earnings'
import { Store } from '@core/model/store'
import { emptyState, type AppState, type PickupLeg } from '@core/model/types'
import { qtLeg } from '@core/plan/qt'
import { DEFAULT_COSTS } from '@core/plan/travel'

const ref = loadReferenceData(resolve(__dirname, '../../../data/reference'))
const T0 = '2026-12-08T10:00:00.000Z'
const locId = (name: string): string => ref.locations.find((l) => l.name === name)!.id
const A = locId('Port Tressler')
const B = locId('Everus Harbor')
const C = locId('Baijini Point')
const legOf = (from: string, to: string) => qtLeg(ref.locationById.get(from), ref.locationById.get(to), ref.locations)
const SHIP = 'Crusader C2 Hercules Starlifter'
const bay = holdFor(SHIP, ref.holdData, ref.ships.find((s) => s.name === SHIP)!.scu).bays.find((b) => b.autoLoad)!
const place = (boxId: string, x = 0): BoxPlacement => ({ boxId, bayId: bay.id, x, y: 0, z: 0, w: 2, l: 2, h: 2, rotated: false })

const ok = (r: { ok: boolean; error?: string }): void => expect(r.ok, r.ok ? '' : r.error).toBe(true)
const clock = { now: Date.parse('2026-12-08T12:00:00.000Z'), openedAt: null, dayStart: 0 }

function clocked(initial: AppState = emptyState()): { store: Store; at: (min: number) => void } {
  let now = Date.parse(T0)
  const store = new Store(initial, ref, DEFAULT_COSTS, () => new Date(now).toISOString())
  return { store, at: (min) => void (now = Date.parse(T0) + min * 60_000) }
}

const leg = (id: string, location: string | null, scu: number | null = null): PickupLeg => ({ id, location, rawLocation: null, scu, source: 'user' })
/** K: 16 Iron from B to A, reward 1000 */
const manual = (id: string, scuTotal = 16, reward: number | null = 1000, destination = A): Command => ({
  type: 'contract.manual',
  origin: 'user',
  contract: {
    id, title: id, status: 'active', origin: 'user', acceptedAt: T0, reward, maxBoxSize: 8,
    objectives: [{ id: `${id}:0`, commodity: 'Iron', rawCommodity: 'Iron', scuTotal, destination, rawDestination: null, pickups: [leg(`${id}:0~p0`, B, scuTotal)] }],
    provenance: {}, conflicts: []
  }
})
const end = (id: string, status: 'completed' | 'abandoned' | 'failed' = 'completed', origin: 'user' | 'log' = 'user'): Command =>
  ({ type: 'contract.ended', origin, id, status, ...(origin === 'log' && { at: '2026-12-08T11:00:00.000Z' }) })
const restore = (id: string): Command => ({ type: 'contract.restore', origin: 'user', id })
const pick = (id: string, scu: number): Command => ({ type: 'cargo.pickedUp', origin: 'user', objectiveId: `${id}:0`, scu })
const drop = (id: string, scu: number): Command => ({ type: 'cargo.delivered', origin: 'user', objectiveId: `${id}:0`, scu })

/** K with 16 picked up (two 8s confirmed in the hold) and the ship selected */
function loaded(): { store: Store; at: (min: number) => void } {
  const c = clocked()
  ok(c.store.dispatchAll([{ type: 'ship.select', origin: 'user', name: SHIP }, manual('K'), manual('M'), pick('K', 16)]))
  ok(c.store.dispatch({ type: 'box.placeConfirmed', origin: 'user', placements: [place('K:0#0'), place('K:0#1', 2)] }))
  expect(Object.keys(c.store.state.boxPlacements).sort()).toEqual(['K:0#0', 'K:0#1'])
  return c
}

describe('COMPLETE CONTRACT (contract.ended completed by the owner)', () => {
  it('takes the cargo still aboard as delivered, at its destination, and the boxes leave the hold', () => {
    const { store, at } = loaded()
    at(30)
    ok(store.dispatch(end('K')))
    const s = store.state
    expect(s.contracts.K!.status).toBe('completed')
    expect(s.aboard['K:0']).toBe(0)
    expect(s.delivered['K:0']).toBe(16)
    expect(s.contracts.K!.completedAboard).toEqual({ 'K:0': { scu: 16, sizes: [8, 8] } })
    expect(Object.keys(s.boxPlacements)).toEqual([])
    // recorded as a final drop at the destination, like STOP DONE
    const last = s.run!.stops.at(-1)!
    expect(last.place).toBe(A)
    expect(last.cargo).toEqual([{ contractId: 'K', side: 'drop', scu: 16, boxes: 2 }])
    expect(last.moves).toEqual([{ contractId: 'K', objectiveId: 'K:0', legId: null, side: 'drop', scu: 16, boxes: 2 }])
    expect(earningsFor(s, 'run', clock)).toMatchObject({ earned: 1000, earnedEstimated: true, scu: 16 })
  })

  it('leaves the cargo never picked up uncollected', () => {
    const { store } = clocked()
    ok(store.dispatchAll([manual('K', 16), pick('K', 8)]))
    ok(store.dispatch(end('K')))
    const s = store.state
    expect(s.delivered['K:0']).toBe(8)
    expect(s.collected['K:0~p0']).toBe(8)
    expect(s.contracts.K!.completedAboard).toEqual({ 'K:0': { scu: 8, sizes: [8] } })
  })

  it('with nothing aboard records no stop and no completedAboard', () => {
    const { store } = clocked()
    ok(store.dispatchAll([manual('K'), pick('K', 16), drop('K', 16)]))
    const stops = store.state.run!.stops.length
    ok(store.dispatch(end('K')))
    expect(store.state.run!.stops).toHaveLength(stops)
    expect(store.state.contracts.K!.completedAboard).toBeUndefined()
  })

  it('UNDO restores everything exactly', () => {
    const { store, at } = loaded()
    const before = store.state
    at(30)
    ok(store.dispatch(end('K')))
    expect(store.undo()).toBe(true)
    // the run's planned-route snapshots are diagnosis only, carried over an UNDO on purpose (reader-asks §6)
    const noPlans = (s: AppState): AppState => ({ ...s, run: s.run && { ...s.run, plans: [] } })
    expect(noPlans(store.state)).toEqual(noPlans(before))
  })

  it('ABANDON and FAILED keep the cargo aboard (unload it in game)', () => {
    for (const [status, origin] of [['abandoned', 'user'], ['failed', 'log'], ['abandoned', 'log']] as const) {
      const { store } = loaded()
      ok(store.dispatch(end('K', status, origin)))
      expect(store.state.aboard['K:0'], `${status} ${origin}`).toBe(16)
      expect(store.state.delivered['K:0'] ?? 0).toBe(0)
      expect(store.state.contracts.K!.completedAboard).toBeUndefined()
    }
  })
})

describe('the game log completes a contract', () => {
  it('its cargo still aboard is delivered (no phantom cargo)', () => {
    const { store } = loaded()
    ok(store.dispatch(end('K', 'completed', 'log')))
    const s = store.state
    expect(s.aboard['K:0']).toBe(0)
    expect(s.delivered['K:0']).toBe(16)
    expect(s.run!.stops.at(-1)).toMatchObject({ place: A, at: '2026-12-08T11:00:00.000Z', cargo: [{ contractId: 'K', side: 'drop', scu: 16 }] })
  })

  it('after STOP DONE delivered it, nothing is counted twice', () => {
    const { store } = loaded()
    ok(store.dispatch(drop('K', 16)))
    const stops = store.state.run!.stops
    ok(store.dispatch(end('K', 'completed', 'log')))
    expect(store.state.delivered['K:0']).toBe(16)
    expect(store.state.run!.stops).toEqual(stops)
  })

  it('a pending GAME LOG drop-off line goes with the contract, and a later STOP DONE delivers nothing twice', () => {
    const { store } = loaded()
    ok(store.dispatch({ type: 'log.objectiveCompleted', origin: 'log', missionId: 'K', side: 'dropoff', index: 0, at: T0 }))
    expect(Object.keys(store.state.logCompletions ?? {})).toHaveLength(1)
    ok(store.dispatch(end('K', 'completed', 'log')))
    expect(store.state.logCompletions).toEqual({})
    expect(store.plan.stops.some((st) => st.drops.some((d) => d.contractId === 'K'))).toBe(false)
    // a stale tap on the old card changes nothing (CC-R8): nothing aboard, nothing delivered twice
    const s = store.state
    ok(store.dispatch(drop('K', 16)))
    expect(store.state.delivered).toEqual(s.delivered)
    expect(store.state.run!.stops).toEqual(s.run!.stops)
  })

  it('a replay of the completion repairs phantom cargo already saved on a completed contract', () => {
    const { store } = loaded()
    const s = store.state
    // a state saved before this change: completed, with its cargo still aboard
    const phantom: AppState = { ...s, contracts: { ...s.contracts, K: { ...s.contracts.K!, status: 'completed', provenance: { ...s.contracts.K!.provenance, status: { origin: 'log', at: T0 } } } } }
    const { store: again } = clocked(phantom)
    ok(again.dispatch(end('K', 'completed', 'log')))
    expect(again.state.aboard['K:0']).toBe(0)
    expect(again.state.delivered['K:0']).toBe(16)
    // and a second replay changes nothing
    const repaired = again.state
    ok(again.dispatch(end('K', 'completed', 'log')))
    expect(again.state).toBe(repaired)
  })

  it('a log completion after the owner completed it changes nothing', () => {
    const { store } = loaded()
    ok(store.dispatch(end('K')))
    const s = store.state
    ok(store.dispatch(end('K', 'completed', 'log')))
    expect(store.state.delivered).toEqual(s.delivered)
    expect(store.state.run).toEqual(s.run)
  })
})

describe('RESTORE of a completed contract', () => {
  it('canRestore: abandoned, and completed by the owner only while the log has not confirmed it', () => {
    const { store } = loaded()
    ok(store.dispatchAll([end('K'), end('M', 'abandoned')]))
    expect(canRestore(store.state.contracts.K!)).toBe(true)
    expect(canRestore(store.state.contracts.M!)).toBe(true)
    ok(store.dispatch(end('K', 'completed', 'log')))
    expect(canRestore(store.state.contracts.K!)).toBe(false)
    const { store: logged } = loaded()
    ok(logged.dispatch(end('K', 'completed', 'log')))
    expect(canRestore(logged.state.contracts.K!)).toBe(false)
    ok(logged.dispatch(end('M', 'failed', 'log')))
    expect(canRestore(logged.state.contracts.M!)).toBe(false)
  })

  it('a payment the log reports means the game finished it: no RESTORE (CC-R10)', () => {
    const { store } = loaded()
    ok(store.dispatch(end('K')))
    ok(store.dispatch({ type: 'contract.reward', origin: 'log', id: 'K', amount: 1000, at: T0 }))
    expect(canRestore(store.state.contracts.K!)).toBe(false)
    const r = store.dispatch(restore('K'))
    expect(r.ok ? '' : r.error).toBe('0: contract K was completed by the game')
  })

  it('brings a contract the owner completed back, its cargo aboard and its drop out of the run', () => {
    const { store, at } = loaded()
    const before = store.state
    at(30)
    ok(store.dispatch(end('K')))
    at(40)
    ok(store.dispatch(restore('K')))
    const s = store.state
    expect(s.contracts.K!.status).toBe('active')
    expect(s.contracts.K!.endedAt).toBeUndefined()
    expect(s.contracts.K!.completedAboard).toBeUndefined()
    expect(s.aboard['K:0']).toBe(16)
    expect(s.delivered['K:0']).toBe(0)
    expect(s.run!.stops).toEqual(before.run!.stops)
    expect(earningsFor(s, 'run', clock)).toMatchObject({ earned: 0, scu: 0 })
  })

  it('keeps an earlier drop at the same stop when only part was taken back', () => {
    const { store, at } = loaded()
    ok(store.dispatch(drop('K', 8)))
    at(5)
    ok(store.dispatch(end('K')))
    // SA-R3: the completion five minutes later is a record of its own (no same-place merge window any more)
    const count = store.state.run!.stops.length
    expect(store.state.run!.stops.slice(-2).map((s) => s.cargo)).toEqual([[{ contractId: 'K', side: 'drop', scu: 8, boxes: 1 }], [{ contractId: 'K', side: 'drop', scu: 8, boxes: 1 }]])
    ok(store.dispatch(restore('K')))
    expect(store.state.aboard['K:0']).toBe(8)
    expect(store.state.delivered['K:0']).toBe(8)
    expect(store.state.run!.stops).toHaveLength(count - 1)
    expect(store.state.run!.stops.at(-1)!.cargo).toEqual([{ contractId: 'K', side: 'drop', scu: 8, boxes: 1 }])
  })

  it('is refused for a contract the log completed', () => {
    const { store } = loaded()
    ok(store.dispatch(end('K', 'completed', 'log')))
    const r = store.dispatch(restore('K'))
    expect(r.ok ? '' : r.error).toBe('0: contract K was completed by the game')
  })

  it('a restored contract still completes from the game log', () => {
    const { store } = loaded()
    ok(store.dispatchAll([end('K'), restore('K')]))
    ok(store.dispatch(end('K', 'completed', 'log')))
    expect(store.state.contracts.K!.status).toBe('completed')
    expect(store.state.aboard['K:0']).toBe(0)
    expect(store.state.delivered['K:0']).toBe(16)
  })
})

describe('completionSummary (the COMPLETE CONTRACT question)', () => {
  it('names the SCU aboard, the SCU never picked up and the reward', () => {
    const { store } = clocked()
    ok(store.dispatchAll([manual('K', 24, 1691000), pick('K', 16), drop('K', 4)]))
    expect(completionSummary(store.state, store.state.contracts.K!)).toEqual({ aboard: 12, notPickedUp: 8, reward: 1691000 })
    ok(store.dispatch(manual('N', 8, null)))
    expect(completionSummary(store.state, store.state.contracts.N!)).toEqual({ aboard: 0, notPickedUp: 8, reward: null })
  })
})

describe('cargo commands on a contract that is no longer active (CC-R7, CC-R8)', () => {
  it('a pickup or a raised ADJUST ABOARD is refused, so a stale tap never puts cargo aboard a finished contract', () => {
    for (const status of ['completed', 'abandoned', 'failed'] as const) {
      const { store } = clocked()
      ok(store.dispatchAll([manual('K'), pick('K', 8), end('K', status)]))
      expect(store.dispatch(pick('K', 8)).ok, status).toBe(false)
      expect(store.dispatch({ type: 'cargo.setAboard', origin: 'user', objectiveId: 'K:0', scu: 16 }).ok, status).toBe(false)
    }
    // lowering what an abandoned contract has aboard (unloaded in game) stays possible
    const { store } = clocked()
    ok(store.dispatchAll([manual('K'), pick('K', 8), end('K', 'abandoned')]))
    ok(store.dispatch({ type: 'cargo.setAboard', origin: 'user', objectiveId: 'K:0', scu: 0 }))
  })

  it('a stale STOP DONE batch: the drop of a contract the log just completed is a no-op and the rest lands', () => {
    const { store, at } = loaded()
    // M waits at B; K is aboard for A
    ok(store.dispatch(end('K', 'completed', 'log')))
    const stops = store.state.run!.stops.length
    at(90)
    // built from the hold view before the completion: K's boxes settled, then delivered, then M picked up
    ok(store.dispatchAll([
      { type: 'box.placeConfirmed', origin: 'user', placements: [place('K:0#0'), place('K:0#1', 2)] },
      { type: 'cargo.delivered', origin: 'user', objectiveId: 'K:0', scu: 16, boxIds: ['K:0#0', 'K:0#1'] },
      pick('M', 16)
    ]))
    const s = store.state
    expect(s.delivered['K:0']).toBe(16)
    expect(s.aboard['M:0']).toBe(16)
    expect(Object.keys(s.boxPlacements).some((id) => id.startsWith('K:'))).toBe(false)
    // only M's pickup was recorded
    expect(s.run!.stops).toHaveLength(stops + 1)
    expect(s.run!.stops.at(-1)!.cargo).toEqual([{ contractId: 'M', side: 'pick', scu: 16, boxes: 2 }])
  })
})

describe('the stops a completion records keep the run in time order (CC-R9)', () => {
  /** K (B→A) and N (B→C) picked up at B at T0, N delivered at C at T0+120 */
  function twoRuns(): Store {
    const { store, at } = clocked()
    ok(store.dispatchAll([manual('K'), manual('N', 16, 1000, C), pick('K', 16), pick('N', 16)]))
    at(120)
    ok(store.dispatch(drop('N', 16)))
    return store
  }
  const places = (s: AppState): (string | null)[] => s.run!.stops.map((x) => x.place)

  it('a log completion stamped before the last stop goes in its place, and the next stop’s leg starts there', () => {
    const store = twoRuns()
    ok(store.dispatch({ type: 'contract.ended', origin: 'log', id: 'K', status: 'completed', at: '2026-12-08T11:00:00.000Z' }))
    const stops = store.state.run!.stops
    expect(places(store.state)).toEqual([B, A, C])
    expect(stops[1]!.at).toBe('2026-12-08T11:00:00.000Z')
    expect(stops[1]!.leg).toEqual(legOf(B, A))
    expect(stops[2]!.leg).toEqual(legOf(A, C))
  })

  it('an earlier completion at the same place is a stop of its own, before the later one (SA-R3)', () => {
    const { store, at } = clocked()
    ok(store.dispatchAll([manual('K'), manual('L'), pick('K', 16), pick('L', 16)]))
    at(120)
    ok(store.dispatch(drop('L', 16)))
    // K's completion logged 90 min before L's drop at the same place: its own stop, before it
    ok(store.dispatch({ type: 'contract.ended', origin: 'log', id: 'K', status: 'completed', at: '2026-12-08T10:30:00.000Z' }))
    expect(places(store.state)).toEqual([B, A, A])
    expect(store.state.run!.stops[1]!.cargo).toEqual([{ contractId: 'K', side: 'drop', scu: 16, boxes: 2 }])
  })

  it('a completion logged a few minutes before the last stop there is a record of its own (SA-R3), the later one with no leg', () => {
    const { store, at } = clocked()
    ok(store.dispatchAll([manual('K'), manual('L'), pick('K', 16), pick('L', 16)]))
    at(120)
    ok(store.dispatch(drop('L', 16)))
    ok(store.dispatch({ type: 'contract.ended', origin: 'log', id: 'K', status: 'completed', at: '2026-12-08T11:50:00.000Z' }))
    expect(places(store.state)).toEqual([B, A, A])
    expect(store.state.run!.stops.slice(1).map((s) => s.cargo.map((c) => c.contractId))).toEqual([['K'], ['L']])
    expect(store.state.run!.stops[2]!.leg).toBeNull()
  })

  it('RESTORE that takes out a stop in the middle measures the next stop’s leg from the one before (CC-R3)', () => {
    const { store, at } = clocked()
    ok(store.dispatchAll([manual('K'), manual('N', 16, 1000, C), pick('K', 16), pick('N', 16)]))
    at(30)
    ok(store.dispatch(end('K')))
    at(120)
    ok(store.dispatch(drop('N', 16)))
    expect(places(store.state)).toEqual([B, A, C])
    ok(store.dispatch(restore('K')))
    expect(places(store.state)).toEqual([B, C])
    expect(store.state.run!.stops[1]!.leg).toEqual(legOf(B, C))
  })
})

describe('box sizes across COMPLETE and RESTORE (hold clusters HC-R1, CC-R11)', () => {
  /** K's 16 SCU picked up as 4 + 4 + 8: kept as [4, 4, 8], where a fresh split would be [8, 8] */
  function picked(): Store {
    const { store } = clocked()
    ok(store.dispatchAll([{ type: 'ship.select', origin: 'user', name: SHIP }, manual('K'), pick('K', 4), pick('K', 4), pick('K', 8)]))
    expect(store.state.aboardBoxes?.['K:0']).toEqual([4, 4, 8])
    return store
  }

  it('COMPLETE keeps the sizes on the contract and leaves no sizes aboard; RESTORE puts them back', () => {
    const store = picked()
    ok(store.dispatch(end('K')))
    expect(store.state.aboardBoxes?.['K:0']).toBeUndefined()
    expect(store.state.contracts.K!.completedAboard).toEqual({ 'K:0': { scu: 16, sizes: [4, 4, 8] } })
    ok(store.dispatch(restore('K')))
    expect(store.state.aboard['K:0']).toBe(16)
    expect(store.state.aboardBoxes?.['K:0']).toEqual([4, 4, 8])
    expect(store.plan.hold.boxes.filter((b) => b.objectiveId === 'K:0').map((b) => b.size)).toEqual([4, 4, 8])
  })

  it('a log completion leaves no sizes aboard, and so does the CC-R4 repair of phantom cargo', () => {
    const store = picked()
    ok(store.dispatch(end('K', 'completed', 'log')))
    expect(store.state.aboard['K:0']).toBe(0)
    expect(store.state.aboardBoxes?.['K:0']).toBeUndefined()
    const s = picked().state
    const phantom: AppState = { ...s, contracts: { ...s.contracts, K: { ...s.contracts.K!, status: 'completed', provenance: { ...s.contracts.K!.provenance, status: { origin: 'log', at: T0 } } } } }
    const { store: again } = clocked(phantom)
    ok(again.dispatch(end('K', 'completed', 'log')))
    expect(again.state.delivered['K:0']).toBe(16)
    expect(again.state.aboardBoxes?.['K:0']).toBeUndefined()
  })

  it('RESTORE after a ship switch that takes no 4 SCU boxes re-splits the cargo', () => {
    const store = picked()
    ok(store.dispatch(end('K')))
    ok(store.dispatch({ type: 'ship.select', origin: 'user', name: 'Gatac Hyun' }))
    ok(store.dispatch(restore('K')))
    expect(store.state.aboard['K:0']).toBe(16)
    expect(store.state.aboardBoxes?.['K:0']).toBeUndefined()
    expect(store.plan.hold.boxes.filter((b) => b.objectiveId === 'K:0').map((b) => b.size)).toEqual([8, 8])
  })
})
