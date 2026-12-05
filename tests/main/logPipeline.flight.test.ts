import { appendFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { loadReferenceData } from '@core/data/load'
import { initialLogFlight } from '@core/log/flightLog'
import { Store } from '@core/model/store'
import { emptyState } from '@core/model/types'
import { DEFAULT_COSTS } from '@core/plan/travel'
import type { LogFlightState } from '@shared/telemetry'
import { startLogPipeline, type LogPipeline } from '../../src/main/logPipeline'
import { LogWatcher } from '../../src/main/logWatcher'

const ref = loadReferenceData(resolve(__dirname, '../../data/reference'))
const POLL = 20
const N = (text: string) => `<2026-12-04T19:03:50.332Z> [Notice] <SHUDEvent_OnNotification> Added notification "${text}: " [0] to queue. New queue size: 1, MissionId: [00000000-0000-0000-0000-000000000000], ObjectiveId: [] [Team_CoreGameplayFeatures][Missions][Comms]`
const JOIN = '<2026-12-04T19:03:51.000Z> [Notice] <Join PU> address[1.2.3.4]'

let dir: string
let file: string
let store: Store
let pipeline: LogPipeline | null

const fastWatcher = (path: string): LogWatcher => new LogWatcher(path, POLL)
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))
async function until(cond: () => boolean, ms = 2000): Promise<void> {
  const end = Date.now() + ms
  while (!cond()) {
    if (Date.now() > end) throw new Error('timed out waiting for condition')
    await wait(5)
  }
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'bca-pipeline-flight-'))
  file = join(dir, 'Game.log')
  store = new Store(emptyState(), ref, DEFAULT_COSTS)
  pipeline = null
})
afterEach(() => {
  pipeline?.stop()
  rmSync(dir, { recursive: true, force: true })
})

describe('log pipeline flight state', () => {
  it('reports once after the startup pass with the session state, then per live change', async () => {
    writeFileSync(file, [N('Entering Armistice Zone - Combat Prohibited'), N('Entered Rough & Ready Jurisdiction')].join('\n') + '\n')
    const calls: LogFlightState[] = []
    pipeline = startLogPipeline({ store, path: file, createWatcher: fastWatcher, onLogFlight: (s) => calls.push(s) })
    expect(calls).toHaveLength(1)
    expect(calls[0]).toMatchObject({ armistice: true, jurisdiction: 'Rough & Ready' })
    expect(pipeline.logFlight).toBe(calls[0])

    appendFileSync(file, N('Leaving Armistice Zone - Caution Advised') + '\n')
    await until(() => calls.length === 2)
    expect(calls[1]).toMatchObject({ armistice: false, jurisdiction: 'Rough & Ready' })
    expect(pipeline.logFlight).toBe(calls[1])

    appendFileSync(file, JOIN + '\n')
    await wait(POLL * 5)
    expect(calls).toHaveLength(2)
  })

  it('a resync starts from unknown', async () => {
    writeFileSync(file, N('Entering Armistice Zone - Combat Prohibited') + '\n')
    const calls: LogFlightState[] = []
    pipeline = startLogPipeline({ store, path: file, createWatcher: fastWatcher, onLogFlight: (s) => calls.push(s) })
    appendFileSync(file, N('Entered Rough & Ready Jurisdiction') + '\n')
    await until(() => calls.length === 2)

    writeFileSync(file, N('Entered Monitored Space') + '\n')
    pipeline.resync()
    expect(calls).toHaveLength(3)
    expect(calls[2]).toEqual({ ...initialLogFlight(), monitored: true })
    expect(pipeline.logFlight).toBe(calls[2])
  })

  it('keeps the log flowing when the listener throws, and exposes the initial state without a log', () => {
    writeFileSync(file, N('Entering Armistice Zone - Combat Prohibited') + '\n')
    const errors: unknown[] = []
    pipeline = startLogPipeline({
      store,
      path: file,
      createWatcher: fastWatcher,
      onLogFlight: () => {
        throw new Error('down')
      },
      onSignalError: (e) => errors.push(e)
    })
    expect(pipeline.logFlight.armistice).toBe(true)
    expect(errors).toHaveLength(1)
    expect(startLogPipeline({ store, path: null }).logFlight).toEqual(initialLogFlight())
  })
})
