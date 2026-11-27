// Polish 2: log completions and the START provenance survive a restart; malformed entries are dropped.
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { emptyState } from '../../src/core/model/types'
import { loadState, saveState } from '../../src/main/persistence'

let dir = ''
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'bca-persist-log-'))
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

const entry = { missionId: 'C1', side: 'pickup', index: 0, at: '2026-11-27T01:00:00.000Z', handled: false }

describe('log fields in state.json', () => {
  it('round-trips the completions and who set the start', async () => {
    const file = join(dir, 'state.json')
    const state = { ...emptyState(), currentLocation: 'Gaslight', currentLocationSet: { origin: 'log' as const, at: '2026-11-27T01:00:00.000Z' }, logCompletions: { 'C1/pickup/0': { ...entry, side: 'pickup' as const, stop: 'Gaslight' } } }
    await saveState(file, state)
    const loaded = loadState(file)
    expect(loaded.logCompletions).toEqual(state.logCompletions)
    expect(loaded.currentLocationSet).toEqual(state.currentLocationSet)
  })

  it('keeps the owner cargo stamps and drops malformed ones', () => {
    const file = join(dir, 'state.json')
    writeFileSync(file, JSON.stringify({ ...emptyState(), userCargoAt: { 'C1/pickup': '2026-11-27T01:00:00.000Z', 'C1/dropoff': 7 } }))
    expect(loadState(file).userCargoAt).toEqual({ 'C1/pickup': '2026-11-27T01:00:00.000Z' })
  })

  it('drops malformed entries one by one', () => {
    const file = join(dir, 'state.json')
    writeFileSync(
      file,
      JSON.stringify({
        ...emptyState(),
        currentLocationSet: { origin: 'tablet', at: 5 },
        logCompletions: { 'C1/pickup/0': entry, 'C1/pickup/1': { ...entry, index: 'one' }, 'C1/dropoff/0': 'done', 'C1/other/0': { ...entry, side: 'other' }, 'C1/dropoff/1': { ...entry, side: 'dropoff', index: 1, stop: 5 } }
      })
    )
    const loaded = loadState(file)
    expect(loaded.logCompletions).toEqual({ 'C1/pickup/0': entry })
    expect(loaded.currentLocationSet).toBeUndefined()
  })
})
