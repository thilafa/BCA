// Polish 2 §1-2: the reducer side of log completions and START from the log.
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { loadReferenceData } from '@core/data/load'
import { applyCommand, type Command } from '@core/model/commands'
import { completionKey, emptyState, type AppState } from '@core/model/types'

const ref = loadReferenceData(resolve(__dirname, '../../../data/reference'))
const NOW = '2026-11-27T02:00:00.000Z'
const MID = 'C1'

const run = (state: AppState, ...cmds: Command[]): AppState =>
  cmds.reduce((s, c) => {
    const r = applyCommand(s, c, ref, NOW)
    if (!r.ok) throw new Error(r.error)
    return r.state
  }, state)
const attempt = (state: AppState, cmd: Command, now = NOW) => applyCommand(state, cmd, ref, now)

const withContract = (): AppState =>
  run(emptyState(), { type: 'contract.accepted', origin: 'log', id: MID, title: 'T', acceptedAt: NOW, rawPickup: null })
const done = (side: 'pickup' | 'dropoff', index: number, at = '2026-11-27T01:00:00.000Z'): Command => ({ type: 'log.objectiveCompleted', origin: 'log', missionId: MID, side, index, at })

describe('log.objectiveCompleted', () => {
  it('records the completion once, keyed by contract, side and index', () => {
    const s = run(withContract(), done('pickup', 1))
    expect(s.logCompletions).toEqual({ [completionKey(MID, 'pickup', 1)]: { missionId: MID, side: 'pickup', index: 1, at: '2026-11-27T01:00:00.000Z', handled: false, stop: null } })
    // a resync replays the line: nothing changes
    expect(run(s, done('pickup', 1, '2026-11-27T01:00:01.000Z'))).toBe(s)
  })

  it('needs a known contract and a valid index', () => {
    expect(attempt(emptyState(), done('pickup', 0)).ok).toBe(false)
    expect(attempt(withContract(), { ...done('pickup', 0), index: -1 } as Command).ok).toBe(false)
    expect(attempt(withContract(), { ...done('pickup', 0), side: 'elsewhere' } as unknown as Command).ok).toBe(false)
  })
})

describe('log.completionHandled', () => {
  it('marks a recorded completion handled, once', () => {
    const key = completionKey(MID, 'dropoff', 0)
    const s = run(withContract(), done('dropoff', 0), { type: 'log.completionHandled', origin: 'user', key })
    expect(s.logCompletions?.[key]?.handled).toBe(true)
    // a second confirm (another tablet) is refused, so its batch changes nothing
    expect(attempt(s, { type: 'log.completionHandled', origin: 'user', key }).ok).toBe(false)
    expect(attempt(withContract(), { type: 'log.completionHandled', origin: 'user', key }).ok).toBe(false)
  })
})

describe('objective.added logIndex', () => {
  const added = (commodity: string, logIndex?: number): Command => ({
    type: 'objective.added', origin: 'log', contractId: MID, commodity, scuTotal: 12, rawDestination: 'Ruin Station', ...(logIndex !== undefined && { logIndex })
  })

  it('keeps the drop-off index the notification carried', () => {
    const s = run(withContract(), added('Iron', 2), added('Gold'))
    expect(s.contracts[MID]!.objectives.map((o) => o.logIndex)).toEqual([2, undefined])
  })

  it('fills it in on an objective that arrived without one; another index with the same texts is another drop-off (RVF-R11)', () => {
    const s = run(withContract(), added('Iron'), added('Iron', 1), added('Iron', 4), added('Iron', 1))
    expect(s.contracts[MID]!.objectives.map((o) => o.logIndex)).toEqual([1, 4])
  })

  it('refuses an index that is not a whole number >= 0', () => {
    expect(attempt(withContract(), added('Iron', -1)).ok).toBe(false)
    expect(attempt(withContract(), added('Iron', 1.5)).ok).toBe(false)
  })
})

describe('location.fromLog', () => {
  const code = (c: string, at: string): Command => ({ type: 'location.fromLog', origin: 'log', at, code: c })
  const name = (n: string, at: string): Command => ({ type: 'location.fromLog', origin: 'log', at, name: n })

  it('sets the start from an inventory code in the table, saying it came from the log', () => {
    const s = run(emptyState(), code('RR_P6_LEO', '2026-11-27T01:00:00.000Z'))
    expect(s.currentLocation).toBe('Ruin Station')
    expect(s.currentLocationSet).toEqual({ origin: 'log', at: '2026-11-27T01:00:00.000Z' })
  })

  it('sets the start from a projected start name that is a BCA place', () => {
    expect(run(emptyState(), name('Seraphim Station', '2026-11-27T01:00:00.000Z')).currentLocation).toBe('Seraphim')
    expect(run(emptyState(), name('CRU L1', '2026-11-27T01:00:00.000Z')).currentLocation).toBe('CRU-L1')
  })

  it('ignores system and planet names, unknown codes and unknown names', () => {
    const start = run(emptyState(), { type: 'location.setCurrent', origin: 'user', id: 'Gaslight' })
    for (const cmd of [name('Stanton', NOW), name('Stanton System', NOW), name('Hurston', NOW), name('Pyro V', NOW), name('Daymar', NOW), code('Nyx_Kaboos', NOW), name('Nowhere At All', NOW)]) {
      expect(attempt(start, cmd, '2026-11-27T00:00:00.000Z').ok, JSON.stringify(cmd)).toBe(false)
    }
  })

  it('a manual change wins until the next log location event', () => {
    const fromLog = run(emptyState(), code('RR_P6_LEO', '2026-11-27T01:00:00.000Z'))
    const manual = run(fromLog, { type: 'location.setCurrent', origin: 'user', id: 'Gaslight' })
    expect(manual.currentLocation).toBe('Gaslight')
    expect(manual.currentLocationSet).toEqual({ origin: 'user', at: NOW })
    // a replay of the earlier event (resync) does not take it back
    expect(run(manual, code('RR_P6_LEO', '2026-11-27T01:00:00.000Z'))).toBe(manual)
    // the next event does
    const later = run(manual, code('RR_P3_LEO', '2026-11-27T02:10:00.000Z'))
    expect(later.currentLocation).toBe('Orbituary')
    expect(later.currentLocationSet).toEqual({ origin: 'log', at: '2026-11-27T02:10:00.000Z' })
  })

  it('applies events in log order only: an older one never replaces a newer one', () => {
    const s = run(emptyState(), code('RR_P3_LEO', '2026-11-27T01:10:00.000Z'))
    expect(run(s, code('RR_P6_LEO', '2026-11-27T01:00:00.000Z'))).toBe(s)
  })
})

describe('fix round 1: where a completion was raised, and when it goes', () => {
  const at = (iso: string): Command => ({ type: 'log.objectiveCompleted', origin: 'log', missionId: MID, side: 'dropoff', index: 0, at: iso })
  const fromLog = (code: string, iso: string): Command => ({ type: 'location.fromLog', origin: 'log', at: iso, code })

  /** two objectives without notification indices: Ruin Station and Gaslight, so a drop-off completion names the contract only */
  const twoDrops = (): AppState =>
    run(
      withContract(),
      { type: 'objective.added', origin: 'log', contractId: MID, commodity: 'Iron', scuTotal: 8, rawDestination: 'Ruin Station' },
      { type: 'objective.added', origin: 'log', contractId: MID, commodity: 'Gold', scuTotal: 8, rawDestination: 'Gaslight' }
    )
  const stopOf = (s: AppState): string | null | undefined => s.logCompletions?.[completionKey(MID, 'dropoff', 0)]?.stop

  it('binds a contract-only completion to the fresh inventory code the log sent with it, when that is one of its stops', () => {
    expect(stopOf(run(twoDrops(), { ...at('2026-11-27T01:03:00.000Z'), inventoryCode: 'RR_P6_LEO' } as Command))).toBe('Ruin Station')
    expect(stopOf(run(twoDrops(), { ...at('2026-11-27T01:03:00.000Z'), inventoryCode: 'RR_P3_LEO' } as Command))).toBeNull()
  })

  it('never binds from the START (a projected start, a manual change, an older log location)', () => {
    const viaRoute = run(twoDrops(), { type: 'location.fromLog', origin: 'log', at: '2026-11-27T01:00:00.000Z', name: 'Ruin Station' }, at('2026-11-27T01:01:00.000Z'))
    expect(viaRoute.currentLocation).toBe('Ruin Station')
    expect(stopOf(viaRoute)).toBeNull()
    expect(stopOf(run(twoDrops(), fromLog('RR_P6_LEO', '2026-11-27T01:00:00.000Z'), at('2026-11-27T01:01:00.000Z')))).toBeNull()
  })

  it('binds to the only stop left on that side, whatever the log location (rule 1)', () => {
    const one = run(withContract(), { type: 'objective.added', origin: 'log', contractId: MID, commodity: 'Iron', scuTotal: 8, rawDestination: 'Ruin Station' }, {
      type: 'objective.added', origin: 'log', contractId: MID, commodity: 'Gold', scuTotal: 8, rawDestination: 'Ruin Station'
    })
    expect(stopOf(run(one, { ...at('2026-11-27T01:03:00.000Z'), inventoryCode: 'RR_P3_LEO' } as Command))).toBe('Ruin Station')
  })

  it('a specific completion records no stop: it belongs to its part', () => {
    const indexed = run(withContract(), { type: 'objective.added', origin: 'log', contractId: MID, commodity: 'Iron', scuTotal: 8, rawDestination: 'Ruin Station', logIndex: 0 })
    expect(stopOf(run(indexed, { ...at('2026-11-27T01:03:00.000Z'), inventoryCode: 'RR_P3_LEO' } as Command))).toBeNull()
  })

  it('a quiet handled mark never fails: a stop batch settles what is still open', () => {
    const key = completionKey(MID, 'dropoff', 0)
    const s = run(withContract(), done('dropoff', 0), { type: 'log.completionHandled', origin: 'user', key })
    expect(run(s, { type: 'log.completionHandled', origin: 'user', key, quiet: true })).toBe(s)
    expect(run(withContract(), { type: 'log.completionHandled', origin: 'user', key, quiet: true }).logCompletions).toBeUndefined()
  })

  it('an ended contract drops its completions and records no new ones (a resync replays nothing)', () => {
    const s = run(withContract(), done('pickup', 0), done('dropoff', 0), { type: 'contract.ended', origin: 'log', id: MID, status: 'completed' })
    expect(s.logCompletions).toEqual({})
    expect(attempt(s, done('dropoff', 0)).ok).toBe(false)
  })

  it('ignores the bare gateway names the route logs: they name no single place', () => {
    for (const n of ['Stanton Gateway', 'Pyro Gateway', 'Nyx Gateway']) {
      expect(attempt(emptyState(), { type: 'location.fromLog', origin: 'log', at: NOW, name: n }).ok, n).toBe(false)
    }
  })
})
