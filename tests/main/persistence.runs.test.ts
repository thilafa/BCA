// Polish 4: state schema v4 (the run) and history.json (archived runs, saved apart from state.json).
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { loadReferenceData } from '@core/data/load'
import type { Command } from '@core/model/commands'
import { emptyState, type AppState, type ArchivedRun, type Contract } from '@core/model/types'
import { DEFAULT_COSTS } from '@core/plan/travel'
import { historyFileOf, loadHistory, loadState, saveHistory, saveState } from '../../src/main/persistence'
import { openPersistentStore } from '../../src/main/stateStore'
import { objective } from '../builders'

const ref = loadReferenceData(resolve(__dirname, '../../data/reference'))
const NOW = '2026-11-27T12:00:00.000Z'

let dir = ''
let file = ''
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'bca-persist-runs-'))
  file = join(dir, 'state.json')
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

const contract = (id: string, status: Contract['status'], acceptedAt: string): Contract => ({
  id, title: id, status, origin: 'user', acceptedAt, reward: 100, maxBoxSize: null, objectives: [objective({ id: `${id}:0`, scuTotal: 8 })], provenance: {}, conflicts: []
})

const archivedRun: ArchivedRun = {
  id: 'run-a', startedAt: '2026-11-26T10:00:00.000Z', endedAt: '2026-11-26T12:00:00.000Z',
  stops: [{ place: 'p', at: '2026-11-26T11:00:00.000Z', cargo: [{ contractId: 'X', side: 'drop', scu: 8, boxes: 1 }], leg: { jumpsGm: [12.5], gateways: 0 } }],
  contracts: [{ id: 'X', title: 'X', status: 'completed', reward: 100, awarded: { amount: 120, at: '2026-11-26T11:30:00.000Z' }, acceptedAt: '2026-11-26T10:00:00.000Z', endedAt: '2026-11-26T11:30:00.000Z', objectives: [{ commodity: 'Iron', scu: 8, delivered: 8, pickups: ['a'], destination: 'p' }] }],
  totals: { earned: 120, earnedEstimated: 0, scu: 8, boxes: 1, ms: 7_200_000, gm: 12.5, stops: 1, contracts: 1 },
  systems: ['stanton']
}

describe('state v3 → v4: the run', () => {
  it('starts the run at the earliest active contract’s acceptance and holds every contract', () => {
    const v3 = {
      ...emptyState(),
      version: 3,
      contracts: { B: contract('B', 'active', '2026-11-27T09:30:00.000Z'), A: contract('A', 'active', '2026-11-27T08:15:00.000Z'), C: contract('C', 'completed', '2026-11-20T00:00:00.000Z') },
      currentLocation: null
    } as Record<string, unknown>
    delete v3.run
    delete v3.history
    writeFileSync(file, JSON.stringify(v3))
    const s = loadState(file, NOW)
    expect(s.version).toBe(4)
    expect(s.run).toEqual({ id: 'run-2026-11-27T08:15:00.000Z', startedAt: '2026-11-27T08:15:00.000Z', stops: [], contractIds: ['B', 'A', 'C'], origin: null })
    expect(s.history).toEqual([])
    expect(existsSync(file + '.bad')).toBe(false)
  })

  it('without an active contract the run starts now', () => {
    writeFileSync(file, JSON.stringify({ ...emptyState(), version: 3, run: undefined, history: undefined }))
    expect(loadState(file, NOW).run).toMatchObject({ startedAt: NOW, contractIds: [] })
  })

  it('round-trips a v4 run with its stop records; a malformed record is dropped, a malformed run rebuilt', async () => {
    const s: AppState = {
      ...emptyState(),
      contracts: { A: contract('A', 'active', '2026-11-27T08:15:00.000Z') },
      run: { id: 'r', startedAt: '2026-11-27T08:00:00.000Z', stops: archivedRun.stops, contractIds: ['A'], origin: 'p' }
    }
    await saveState(file, s)
    expect(loadState(file, NOW)).toEqual(s)
    const saved = JSON.parse(readFileSync(file, 'utf8'))
    saved.run.stops.push({ place: 5 })
    writeFileSync(file, JSON.stringify(saved))
    expect(loadState(file, NOW).run!.stops).toEqual(archivedRun.stops)
    writeFileSync(file, JSON.stringify({ ...saved, run: { id: 7 } }))
    expect(loadState(file, NOW).run).toMatchObject({ startedAt: '2026-11-27T08:15:00.000Z', contractIds: ['A'] })
  })
})

describe('history.json', () => {
  it('state.json never carries the history; history.json round-trips it with the folded totals', async () => {
    const s: AppState = { ...emptyState(), history: [archivedRun], historyFolded: { ...archivedRun.totals, stops: 40 } }
    await saveState(file, s)
    expect(JSON.parse(readFileSync(file, 'utf8'))).not.toHaveProperty('history')
    expect(JSON.parse(readFileSync(file, 'utf8'))).not.toHaveProperty('historyFolded')
    const hf = historyFileOf(file)
    expect(hf).toBe(join(dir, 'history.json'))
    await saveHistory(hf, s)
    expect(loadHistory(hf)).toEqual({ history: [archivedRun], historyFolded: s.historyFolded })
  })

  it('missing: no history; malformed: moved aside as .bad; a malformed run is dropped alone', () => {
    const hf = historyFileOf(file)
    expect(loadHistory(hf)).toEqual({ history: [] })
    writeFileSync(hf, '{not json')
    expect(loadHistory(hf)).toEqual({ history: [] })
    expect(readFileSync(hf + '.bad', 'utf8')).toBe('{not json')
    writeFileSync(hf, JSON.stringify({ version: 1, runs: [archivedRun, { id: 'broken' }] }))
    expect(loadHistory(hf)).toEqual({ history: [archivedRun] })
  })
})

describe('openPersistentStore with history', () => {
  const open = () => openPersistentStore({ file, ref, costs: DEFAULT_COSTS, debounceMs: 10_000 })
  const a = ref.locations[0]!.id
  const b = ref.locations[1]!.id
  const manual: Command = {
    type: 'contract.manual', origin: 'user',
    contract: { id: 'K', title: 'K', status: 'active', origin: 'user', acceptedAt: NOW, reward: 10, maxBoxSize: null, objectives: [{ ...objective({ id: 'K:0', scuTotal: 8, pickup: a, destination: b }) }], provenance: {}, conflicts: [] }
  }

  it('loads history.json into the state, writes it on an archive only, and keeps state.json without it', async () => {
    writeFileSync(historyFileOf(file), JSON.stringify({ version: 1, runs: [archivedRun] }, null, 2))
    const written = readFileSync(historyFileOf(file), 'utf8')
    const p = open()
    expect(p.store.state.history).toEqual([archivedRun])
    p.store.dispatchAll([manual, { type: 'contract.ended', origin: 'user', id: 'K', status: 'completed' }])
    await p.flush()
    // no archive yet: history.json is left as it was (not even rewritten)
    expect(readFileSync(historyFileOf(file), 'utf8')).toBe(written)
    p.store.dispatch({ type: 'run.archive', origin: 'user' })
    await p.flush()
    expect(JSON.parse(readFileSync(historyFileOf(file), 'utf8')).runs.map((r: ArchivedRun) => r.id)).toEqual(['run-a', expect.stringMatching(/^run-/)])
    expect(JSON.parse(readFileSync(file, 'utf8'))).not.toHaveProperty('history')
    p.stop()
    const again = open()
    expect(again.store.state.history).toHaveLength(2)
    expect(again.store.state.contracts).toEqual({})
    again.stop()
  })

  it('a state that cannot be planned is reset, but the archived runs stay', () => {
    writeFileSync(historyFileOf(file), JSON.stringify({ version: 1, runs: [archivedRun] }))
    const broken = { ...emptyState(), contracts: { x: { id: 'x', status: 'active', acceptedAt: 'a', objectives: 5 } } }
    writeFileSync(file, JSON.stringify(broken))
    const p = open()
    expect(p.health.warning).toMatch(/^STATE RESET/)
    expect(p.store.state.contracts).toEqual({})
    expect(p.store.state.history).toEqual([archivedRun])
    p.stop()
  })

  it('a history file that cannot be read is never saved over, with a warning', async () => {
    mkdirSync(historyFileOf(file))
    const p = open()
    expect(p.health.warning).toMatch(/^HISTORY NOT LOADED: history.json could not be read/)
    p.store.dispatchAll([manual, { type: 'contract.ended', origin: 'user', id: 'K', status: 'completed' }, { type: 'run.archive', origin: 'user' }])
    await p.flush()
    expect(statSync(historyFileOf(file)).isDirectory()).toBe(true)
    expect(existsSync(file)).toBe(true)
    p.stop()
  })
})
