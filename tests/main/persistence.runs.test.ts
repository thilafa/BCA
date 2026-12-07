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

  it('without an active contract there is no run (one starts with the next active contract)', () => {
    writeFileSync(file, JSON.stringify({ ...emptyState(), version: 3, run: undefined, history: undefined }))
    expect(loadState(file, NOW).run).toBeNull()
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

describe('stop moves (past stops)', () => {
  const move = { contractId: 'X', objectiveId: 'X:0', legId: null, side: 'drop', scu: 8, boxes: 1 }
  const pickMove = { contractId: 'X', objectiveId: 'X:0', legId: 'X:0~p0', side: 'pick', scu: 2.5, boxes: 0 }
  const malformed = [
    5,
    { ...move, contractId: undefined },
    { ...move, contractId: 7 },
    { ...move, objectiveId: 7 },
    { ...move, legId: 3 },
    { ...move, side: 'load' },
    { ...move, scu: -1 },
    { ...move, scu: 'x' },
    { ...move, boxes: 1.5 },
    { ...move, boxes: -2 }
  ]

  it('keeps valid moves and drops malformed ones on load', () => {
    const stop = { ...archivedRun.stops[0]!, moves: [move, ...malformed, pickMove] }
    writeFileSync(file, JSON.stringify({ ...emptyState(), run: { id: 'r', startedAt: '2026-11-27T08:00:00.000Z', stops: [stop], contractIds: [], origin: null } }))
    expect(loadState(file, NOW).run!.stops[0]!.moves).toEqual([move, pickMove])
    const hf = historyFileOf(file)
    writeFileSync(hf, JSON.stringify({ version: 1, runs: [{ ...archivedRun, stops: [stop] }] }))
    expect(loadHistory(hf).history[0]!.stops[0]!.moves).toEqual([move, pickMove])
  })

  it('loads a stop without moves', () => {
    writeFileSync(file, JSON.stringify({ ...emptyState(), run: { id: 'r', startedAt: '2026-11-27T08:00:00.000Z', stops: archivedRun.stops, contractIds: [], origin: null } }))
    expect(loadState(file, NOW).run!.stops[0]).not.toHaveProperty('moves')
    const notArray = { ...archivedRun.stops[0]!, moves: 'x' }
    writeFileSync(file, JSON.stringify({ ...emptyState(), run: { id: 'r', startedAt: '2026-11-27T08:00:00.000Z', stops: [notArray], contractIds: [], origin: null } }))
    expect(loadState(file, NOW).run!.stops[0]).not.toHaveProperty('moves')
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
    expect(loadHistory(hf)).toEqual({ history: [], reset: true })
    expect(readFileSync(hf + '.bad', 'utf8')).toBe('{not json')
    writeFileSync(hf, JSON.stringify({ version: 1, runs: [archivedRun, { id: 'broken' }] }))
    expect(loadHistory(hf)).toEqual({ history: [archivedRun] })
  })

  it('a malformed archived contract or stop is dropped alone (M6)', () => {
    const hf = historyFileOf(file)
    const bad = [{ ...archivedRun.contracts[0]!, id: 'no-status', status: undefined }, { ...archivedRun.contracts[0]!, id: 'bad-objectives', objectives: [5] }, { ...archivedRun.contracts[0]!, id: 'bad-award', awarded: { amount: 'x' } }]
    const placeless = { ...archivedRun.stops[0]!, place: null }
    writeFileSync(hf, JSON.stringify({ version: 1, runs: [{ ...archivedRun, contracts: [...archivedRun.contracts, ...bad], stops: [...archivedRun.stops, placeless, { place: 3, at: 'x' }] }] }))
    expect(loadHistory(hf)).toEqual({ history: [{ ...archivedRun, stops: [...archivedRun.stops, placeless] }] })
  })

  it('a malformed file is reported as reset (M5); a later version is not read and must not be saved over', () => {
    const hf = historyFileOf(file)
    writeFileSync(hf, '[1, 2')
    expect(loadHistory(hf)).toEqual({ history: [], reset: true })
    writeFileSync(hf, JSON.stringify({ version: 2, runs: [] }))
    expect(() => loadHistory(hf)).toThrow(/history.json is a later version/)
    expect(readFileSync(hf, 'utf8')).toBe(JSON.stringify({ version: 2, runs: [] }))
  })
})

describe('planned routes (reader-asks §6)', () => {
  const snapshot = { at: '2026-11-26T10:30:00.000Z', start: 'a', stops: [{ place: 'p', pick: [], drop: [{ contractId: 'X', scu: 8 }] }] }
  const malformed = [{ at: 'x', start: 'a', stops: [] }, { at: snapshot.at, start: 5, stops: [] }, { ...snapshot, stops: [{ place: 'p', pick: [{ contractId: 1, scu: 8 }], drop: [] }] }]

  it('a run and an archived run keep their plans through state.json and history.json; malformed ones are dropped', async () => {
    const s: AppState = {
      ...emptyState(),
      contracts: { A: contract('A', 'active', '2026-11-27T08:15:00.000Z') },
      run: { id: 'r', startedAt: '2026-11-27T08:00:00.000Z', stops: [], contractIds: ['A'], origin: 'p', plans: [snapshot] },
      history: [{ ...archivedRun, plans: [snapshot] }]
    }
    await saveState(file, s)
    expect(loadState(file, NOW).run).toEqual(s.run)
    const hf = historyFileOf(file)
    await saveHistory(hf, s)
    expect(loadHistory(hf)).toEqual({ history: s.history })

    const saved = JSON.parse(readFileSync(file, 'utf8'))
    saved.run.plans.push(...malformed)
    writeFileSync(file, JSON.stringify(saved))
    expect(loadState(file, NOW).run!.plans).toEqual([snapshot])
    writeFileSync(hf, JSON.stringify({ version: 1, runs: [{ ...archivedRun, plans: [snapshot, ...malformed] }] }))
    expect(loadHistory(hf)).toEqual({ history: [{ ...archivedRun, plans: [snapshot] }] })
  })

  it('a run and a history file without plans load without the field', () => {
    writeFileSync(file, JSON.stringify({ ...emptyState(), run: { id: 'r', startedAt: '2026-11-27T08:00:00.000Z', stops: [], contractIds: [], origin: null } }))
    expect(loadState(file, NOW).run).not.toHaveProperty('plans')
    const hf = historyFileOf(file)
    writeFileSync(hf, JSON.stringify({ version: 1, runs: [archivedRun] }))
    expect(loadHistory(hf).history[0]).not.toHaveProperty('plans')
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

  it('I1: a history file that cannot be read is never saved over, and ARCHIVE RUN is refused with the reason', async () => {
    mkdirSync(historyFileOf(file))
    const p = open()
    expect(p.health.warning).toMatch(/^HISTORY NOT LOADED: history.json could not be read/)
    expect(p.store.dispatchAll([manual, { type: 'contract.ended', origin: 'user', id: 'K', status: 'completed' }]).ok).toBe(true)
    await p.flush()
    const saved = readFileSync(file, 'utf8')
    const r = p.store.dispatch({ type: 'run.archive', origin: 'user' })
    expect(r).toEqual({ ok: false, error: expect.stringMatching(/^ARCHIVE RUN UNAVAILABLE: history.json could not be read/) })
    await p.flush()
    expect(readFileSync(file, 'utf8')).toBe(saved)
    expect(statSync(historyFileOf(file)).isDirectory()).toBe(true)
    p.stop()
    // the contract survives a restart
    rmSync(historyFileOf(file), { recursive: true })
    const again = open()
    expect(again.store.state.contracts.K?.status).toBe('completed')
    again.stop()
  })

  it('I2: a history save that fails is reported apart, never blocks state.json, keeps the run in state.json and retries', async () => {
    const p = open()
    p.store.dispatchAll([manual, { type: 'contract.ended', origin: 'user', id: 'K', status: 'completed' }])
    await p.flush()
    // history.json cannot be written now (its temp file's place is taken)
    mkdirSync(historyFileOf(file) + '.tmp')
    expect(p.store.dispatch({ type: 'run.archive', origin: 'user' }).ok).toBe(true)
    await p.flush()
    expect(p.health.historyError).toMatch(/^HISTORY NOT SAVED: .*history\.json/)
    expect(p.health.saveError).toBeNull()
    // state.json was saved, and carries the archived run until history.json has it
    const saved = JSON.parse(readFileSync(file, 'utf8'))
    expect(saved.contracts).toEqual({})
    expect(saved.history.map((r: ArchivedRun) => r.contracts[0]!.id)).toEqual(['K'])
    // while history cannot be saved, another archive is refused
    p.store.dispatchAll([{ ...manual, contract: { ...manual.contract, id: 'L', objectives: [{ ...objective({ id: 'L:0', scuTotal: 8, pickup: a, destination: b }) }] } }, { type: 'contract.ended', origin: 'user', id: 'L', status: 'completed' }])
    expect(p.store.dispatch({ type: 'run.archive', origin: 'user' })).toEqual({ ok: false, error: expect.stringMatching(/^ARCHIVE RUN UNAVAILABLE: HISTORY NOT SAVED/) })
    // a restart now loses nothing and counts nothing twice
    const crashed = open()
    expect(crashed.store.state.history.map((r) => r.contracts[0]!.id)).toEqual(['K'])
    expect(crashed.store.state.contracts.K).toBeUndefined()
    crashed.stop()
    // the retry writes history.json once it can, and state.json drops its copy
    rmSync(historyFileOf(file) + '.tmp', { recursive: true })
    await p.flush()
    expect(p.health.historyError).toBeNull()
    expect(JSON.parse(readFileSync(historyFileOf(file), 'utf8')).runs).toHaveLength(1)
    expect(JSON.parse(readFileSync(file, 'utf8'))).not.toHaveProperty('history')
    p.stop()
  })

  it('a failed history write followed by UNDO of the archive clears the error: the next archive is accepted', async () => {
    const p = open()
    p.store.dispatchAll([manual, { type: 'contract.ended', origin: 'user', id: 'K', status: 'completed' }])
    await p.flush()
    mkdirSync(historyFileOf(file) + '.tmp')
    expect(p.store.dispatch({ type: 'run.archive', origin: 'user' }).ok).toBe(true)
    await p.flush()
    expect(p.health.historyError).toMatch(/^HISTORY NOT SAVED/)
    // UNDO brings the history back to what history.json already holds: nothing is left unsaved
    expect(p.store.undo()).toBe(true)
    await p.flush()
    expect(p.health.historyError).toBeNull()
    rmSync(historyFileOf(file) + '.tmp', { recursive: true })
    expect(p.store.dispatch({ type: 'run.archive', origin: 'user' }).ok).toBe(true)
    await p.flush()
    expect(JSON.parse(readFileSync(historyFileOf(file), 'utf8')).runs).toHaveLength(1)
    p.stop()
  })

  it('I2: loading is idempotent — a state.json from before the archive does not count the archived run twice', async () => {
    const p = open()
    p.store.dispatchAll([manual, { type: 'contract.ended', origin: 'user', id: 'K', status: 'completed' }])
    await p.flush()
    const before = readFileSync(file, 'utf8')
    p.store.dispatch({ type: 'run.archive', origin: 'user' })
    await p.flush()
    p.stop()
    // a crash after history.json and before state.json
    writeFileSync(file, before)
    const again = open()
    expect(again.store.state.contracts).toEqual({})
    expect(again.store.state.history).toHaveLength(1)
    expect(again.store.state.run).toBeNull()
    expect(again.store.dispatch({ type: 'run.archive', origin: 'user' }).ok).toBe(false)
    again.stop()
  })

  it('M5: a malformed history.json is moved aside with a warning', () => {
    writeFileSync(historyFileOf(file), '{oops')
    const p = open()
    expect(p.health.warning).toBe('HISTORY RESET: history.json was malformed; moved to history.json.bad')
    p.stop()
  })

  it('M10: UNDO of an archive rewrites history.json', async () => {
    const p = open()
    p.store.dispatchAll([manual, { type: 'contract.ended', origin: 'user', id: 'K', status: 'completed' }])
    p.store.dispatch({ type: 'run.archive', origin: 'user' })
    await p.flush()
    expect(JSON.parse(readFileSync(historyFileOf(file), 'utf8')).runs).toHaveLength(1)
    expect(p.store.undo()).toBe(true)
    await p.flush()
    expect(JSON.parse(readFileSync(historyFileOf(file), 'utf8')).runs).toEqual([])
    expect(JSON.parse(readFileSync(file, 'utf8')).contracts.K.status).toBe('completed')
    p.stop()
  })
})
