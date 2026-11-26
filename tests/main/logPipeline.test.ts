import { appendFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { loadReferenceData } from '@core/data/load'
import { Store } from '@core/model/store'
import { emptyState } from '@core/model/types'
import { DEFAULT_COSTS } from '@core/plan/travel'
import type { LogStatus } from '@shared/protocol'
import { LOG_NOT_FOUND, startLogPipeline, type LogPipeline } from '../../src/main/logPipeline'
import { LogWatcher } from '../../src/main/logWatcher'

const ref = loadReferenceData(resolve(__dirname, '../../data/reference'))
const FIXTURE = readFileSync(resolve(__dirname, '../fixtures/logs/run-09.log'), 'utf8').split(/\r?\n/).filter(Boolean)
const FIRST = '6283199e-ac2b-4947-87c4-af147ec83542'
const SECOND = '18ef8c29-9623-4f64-a4f5-c28b94546790'
const POLL = 20

let dir: string
let file: string
let store: Store
let pipeline: LogPipeline | null

const fastWatcher = (path: string): LogWatcher => new LogWatcher(path, POLL)

async function until(cond: () => boolean, ms = 2000): Promise<void> {
  const end = Date.now() + ms
  while (!cond()) {
    if (Date.now() > end) throw new Error('timed out waiting for condition')
    await new Promise((r) => setTimeout(r, 5))
  }
}
const settle = () => new Promise((r) => setTimeout(r, POLL * 4))

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'bca-pipeline-'))
  file = join(dir, 'Game.log')
  store = new Store(emptyState(), ref, DEFAULT_COSTS)
  pipeline = null
})
afterEach(() => {
  pipeline?.stop()
  rmSync(dir, { recursive: true, force: true })
})

describe('log pipeline', () => {
  it('resyncs the existing log at startup, then tails new lines with the same context', async () => {
    // lines 1..15: markers, first contract + objective, second contract accepted (no objective yet)
    writeFileSync(file, FIXTURE.slice(0, 15).join('\n') + '\n')
    pipeline = startLogPipeline({ store, path: file, createWatcher: fastWatcher })

    expect(store.state.contracts[FIRST]?.objectives).toHaveLength(1)
    expect(store.state.contracts[SECOND]?.objectives).toHaveLength(0)

    // the objective line only counts because the startup pass registered SECOND as hauling
    appendFileSync(file, FIXTURE[15] + '\n')
    await until(() => store.state.contracts[SECOND]?.objectives.length === 1)
    expect(store.state.contracts[SECOND]!.objectives[0]).toMatchObject({ commodity: 'Waste', scuTotal: 450 })
  })

  it('resync() re-reads the whole file idempotently and keeps tailing', async () => {
    writeFileSync(file, FIXTURE.join('\n') + '\n')
    pipeline = startLogPipeline({ store, path: file, createWatcher: fastWatcher })
    const once = store.state
    expect(Object.keys(once.contracts).length).toBeGreaterThan(0)

    pipeline.resync()
    expect(store.state.contracts).toEqual(once.contracts)

    const before = Object.keys(store.state.contracts).length
    const renamed = (line: string): string => line.replaceAll(FIRST, '00000000-0000-4000-8000-000000000001')
    // its marker line, then its accept notification
    appendFileSync(file, renamed(FIXTURE[1]!) + '\n' + renamed(FIXTURE[12]!) + '\n')
    await until(() => Object.keys(store.state.contracts).length === before + 1)
  })

  it('ends a log contract accepted in an earlier game session (startup pass and live tailing)', async () => {
    // session 1: both contracts accepted
    writeFileSync(file, FIXTURE.slice(0, 16).join('\n') + '\n')
    pipeline = startLogPipeline({ store, path: file, createWatcher: fastWatcher })
    pipeline.stop()
    expect(store.state.contracts[FIRST]?.status).toBe('active')

    // session 2: a new Game.log that never saw the accept lines
    writeFileSync(file, FIXTURE[18]! + '\n')
    pipeline = startLogPipeline({ store, path: file, createWatcher: fastWatcher })
    expect(store.state.contracts[FIRST]?.status).toBe('completed')

    appendFileSync(file, FIXTURE[19]! + '\n')
    await until(() => store.state.contracts[SECOND]?.status === 'completed')
  })

  it('resync keeps ending contracts from earlier sessions', () => {
    writeFileSync(file, FIXTURE.slice(0, 16).join('\n') + '\n')
    pipeline = startLogPipeline({ store, path: file, createWatcher: fastWatcher })
    writeFileSync(file, FIXTURE[19]! + '\n')
    pipeline.resync()
    expect(store.state.contracts[SECOND]?.status).toBe('completed')
  })

  it('does not let the log end a manual contract', () => {
    store.dispatch({
      type: 'contract.manual',
      origin: 'user',
      contract: {
        id: FIRST, title: 'Manual', status: 'active', origin: 'user', acceptedAt: '2026-11-26T05:00:00.000Z', reward: null,
        maxBoxSize: null, objectives: [], provenance: {}, conflicts: []
      }
    })
    writeFileSync(file, FIXTURE[18]! + '\n')
    pipeline = startLogPipeline({ store, path: file, createWatcher: fastWatcher })
    expect(store.state.contracts[FIRST]?.status).toBe('active')
  })

  it('a line being written during the startup pass is read once it is complete', async () => {
    const accept = FIXTURE[12]!
    const cut = Math.floor(accept.length / 2)
    writeFileSync(file, FIXTURE.slice(0, 12).join('\n') + '\n' + accept.slice(0, cut))
    pipeline = startLogPipeline({ store, path: file, createWatcher: fastWatcher })
    expect(store.state.contracts[FIRST]).toBeUndefined()
    appendFileSync(file, accept.slice(cut) + '\n')
    await until(() => store.state.contracts[FIRST] !== undefined)
  })

  it('applies the whole startup pass as one settled commit', () => {
    writeFileSync(file, FIXTURE.join('\n') + '\n')
    const settled = vi.spyOn(store, 'dispatchSettled')
    const notified = vi.fn()
    store.subscribe(notified)
    pipeline = startLogPipeline({ store, path: file, createWatcher: fastWatcher })
    expect(settled).toHaveBeenCalledTimes(1)
    expect(settled.mock.calls[0]![0].length).toBeGreaterThan(1)
    expect(notified).toHaveBeenCalledTimes(1)
    expect(Object.keys(store.state.contracts).length).toBeGreaterThan(0)
  })

  it('a dispatch that throws at startup is a parse warning, and tailing still starts', async () => {
    writeFileSync(file, FIXTURE.slice(0, 15).join('\n') + '\n')
    vi.spyOn(store, 'dispatchSettled').mockImplementationOnce(() => {
      throw new Error('plan exploded')
    })
    pipeline = startLogPipeline({ store, path: file, createWatcher: fastWatcher })
    expect(store.state.parseWarnings).toEqual([{ line: expect.stringContaining('plan exploded'), at: expect.any(String) }])

    const renamed = (line: string): string => line.replaceAll(FIRST, '00000000-0000-4000-8000-000000000001')
    appendFileSync(file, renamed(FIXTURE[1]!) + '\n' + renamed(FIXTURE[12]!) + '\n')
    await until(() => store.state.contracts['00000000-0000-4000-8000-000000000001'] !== undefined)
  })

  it('a live line whose dispatch throws is a parse warning, and tailing goes on', async () => {
    writeFileSync(file, FIXTURE.slice(0, 15).join('\n') + '\n')
    pipeline = startLogPipeline({ store, path: file, createWatcher: fastWatcher })
    vi.spyOn(store, 'dispatchSettled').mockImplementationOnce(() => {
      throw new Error('plan exploded')
    })
    appendFileSync(file, FIXTURE[15] + '\n')
    await until(() => store.state.parseWarnings.length === 1)
    expect(store.state.parseWarnings[0]!.line).toBe(FIXTURE[15])
    expect(store.state.contracts[SECOND]?.objectives).toHaveLength(0)

    appendFileSync(file, FIXTURE[18]! + '\n')
    await until(() => store.state.contracts[FIRST]?.status === 'completed')
  })

  it('reports status changes from the watcher', async () => {
    writeFileSync(file, '')
    const seen: LogStatus[] = []
    pipeline = startLogPipeline({ store, path: file, createWatcher: fastWatcher, onStatus: (s) => seen.push(s) })
    await until(() => seen.length > 0)
    expect(pipeline.status).toEqual({ connected: true, path: file })
    expect(seen.at(-1)).toEqual({ connected: true, path: file })
  })

  it('reports a missing file through the watcher status', async () => {
    pipeline = startLogPipeline({ store, path: join(dir, 'missing.log'), createWatcher: fastWatcher })
    await until(() => pipeline!.status.error !== undefined)
    expect(pipeline.status).toMatchObject({ connected: false, path: join(dir, 'missing.log') })
  })

  it('without a path it reports Game.log not found and does nothing', () => {
    const onStatus = vi.fn()
    pipeline = startLogPipeline({ store, path: null, createWatcher: fastWatcher, onStatus })
    expect(pipeline.status).toEqual({ connected: false, path: null, error: LOG_NOT_FOUND })
    expect(LOG_NOT_FOUND).toBe('Game.log not found')
    pipeline.resync()
    expect(store.state).toEqual(emptyState())
  })

  it('stop() stops tailing', async () => {
    writeFileSync(file, '')
    pipeline = startLogPipeline({ store, path: file, createWatcher: fastWatcher })
    pipeline.stop()
    appendFileSync(file, FIXTURE.slice(0, 15).join('\n') + '\n')
    await settle()
    expect(store.state.contracts).toEqual({})
  })
})
