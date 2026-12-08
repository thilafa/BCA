// HOLD LOAD ship picker: the server keeps the last 3 distinct ships chosen, most recent first.
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { loadReferenceData } from '@core/data/load'
import { applyCommand } from '@core/model/commands'
import { MAX_RECENT_SHIPS, recentShipsOf, withRecentShip } from '@core/model/recentShips'
import { emptyState, type AppState } from '@core/model/types'
import { loadState, saveState } from '../../../src/main/persistence'
import { Store } from '@core/model/store'
import { DEFAULT_COSTS } from '@core/plan/travel'
import type { ManualContract } from '@core/model/commands'

const ref = loadReferenceData(resolve(__dirname, '../../../data/reference'))
const NOW = '2026-12-08T10:00:00.000Z'
const [A, B, C, D] = ref.ships.slice(0, 4).map((s) => s.name) as [string, string, string, string]

function select(state: AppState, name: string | null): AppState {
  const r = applyCommand(state, { type: 'ship.select', origin: 'user', name }, ref, NOW)
  if (!r.ok) throw new Error(r.error)
  return r.state
}
const manual: ManualContract = {
  id: 'M-RS',
  title: 'Made-up haul',
  status: 'active',
  origin: 'user',
  acceptedAt: NOW,
  reward: null,
  maxBoxSize: null,
  objectives: [{ id: 'M-RS:0', commodity: 'Waste', rawCommodity: 'Waste', scuTotal: 4, destination: null, rawDestination: null }],
  rawPickup: null,
  provenance: {},
  conflicts: []
}
const selectAll = (names: (string | null)[]): AppState => names.reduce(select, emptyState())

describe('withRecentShip', () => {
  it('puts the name first, drops its older entry and keeps at most 3', () => {
    expect(withRecentShip(undefined, 'x')).toEqual(['x'])
    expect(withRecentShip(['a', 'b', 'c'], 'b')).toEqual(['b', 'a', 'c'])
    expect(withRecentShip(['a', 'b', 'c'], 'd')).toEqual(['d', 'a', 'b'])
    expect(MAX_RECENT_SHIPS).toBe(3)
  })
})

describe('ship.select keeps the recent ships', () => {
  it('records each selection, most recent first', () => {
    expect(selectAll([A]).recentShips).toEqual([A])
    expect(selectAll([A, B]).recentShips).toEqual([B, A])
  })

  it('dedupes: choosing an older ship again moves it to the front', () => {
    expect(selectAll([A, B, C, A]).recentShips).toEqual([A, C, B])
  })

  it('caps the list at 3', () => {
    expect(selectAll([A, B, C, D]).recentShips).toEqual([D, C, B])
  })

  it('choosing the current ship again changes nothing, also when the list lacks it (RVF-R8)', () => {
    const old = { ...selectAll([A]), recentShips: undefined }
    expect(select(old, A)).toBe(old)
  })

  it('choosing the current ship again makes no UNDO entry (RVF-R8)', () => {
    const store = new Store({ ...selectAll([A]), recentShips: undefined }, ref, DEFAULT_COSTS, () => NOW)
    expect(store.dispatch({ type: 'contract.manual', origin: 'user', contract: manual }).ok).toBe(true)
    expect(store.dispatch({ type: 'ship.select', origin: 'user', name: A }).ok).toBe(true)
    // UNDO takes back the contract, not an invisible ship entry
    expect(store.undo()).toBe(true)
    expect(store.state.contracts['M-RS']).toBeUndefined()
  })

  it('a state saved before the list keeps the ship it replaces right behind the new one', () => {
    const old = { ...selectAll([A]), recentShips: undefined }
    expect(select(old, B).recentShips).toEqual([B, A])
  })

  it('leaves the state untouched when the current ship already leads the list', () => {
    const s = selectAll([A])
    expect(select(s, A)).toBe(s)
  })

  it('no ship (null) changes nothing in the list', () => {
    expect(selectAll([A, B, null]).recentShips).toEqual([B, A])
  })

  it('a rejected (unknown) ship changes nothing', () => {
    expect(applyCommand(selectAll([A]), { type: 'ship.select', origin: 'user', name: 'No Such Ship' }, ref, NOW).ok).toBe(false)
  })
})

describe('recent ships in state.json', () => {
  let dir = ''
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'bca-persist-recent-'))
  })
  afterEach(() => rmSync(dir, { recursive: true, force: true }))

  it('round-trips the list', async () => {
    const file = join(dir, 'state.json')
    await saveState(file, selectAll([A, B]))
    expect(loadState(file).recentShips).toEqual([B, A])
  })

  it('an old file without the list loads as it was (no list), and its ship joins the list on the next change', () => {
    const file = join(dir, 'state.json')
    writeFileSync(file, JSON.stringify({ ...emptyState(), shipName: A }))
    const loaded = loadState(file)
    expect(loaded.shipName).toBe(A)
    expect(loaded.recentShips).toBeUndefined()
    expect(select(loaded, B).recentShips).toEqual([B, A])
  })

  it('drops malformed entries and duplicates, and keeps at most 3', () => {
    expect(recentShipsOf([A, 7, A, '', B, C, D])).toEqual([A, B, C])
    expect(recentShipsOf('nope')).toBeUndefined()
    expect(recentShipsOf([])).toBeUndefined()
  })
})
