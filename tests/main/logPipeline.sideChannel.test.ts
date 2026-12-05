// The flight side channels (telemetry info, flight state) are best effort: a throw inside the parser or the reducer
// never skips the store dispatch of a live line and never leaves the watcher stopped during a resync.
import { appendFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { loadReferenceData } from '@core/data/load'
import { Store } from '@core/model/store'
import { emptyState } from '@core/model/types'
import { DEFAULT_COSTS } from '@core/plan/travel'
import { startLogPipeline, type LogPipeline } from '../../src/main/logPipeline'
import { LogWatcher } from '../../src/main/logWatcher'

// a line naming RR_CRU_LEO makes the flight reducer and the version parser throw; the store still understands it
vi.mock('@core/log/flightLog', async (importOriginal) => {
  const real = await importOriginal<typeof import('@core/log/flightLog')>()
  return {
    ...real,
    reduceLogFlight: (state: Parameters<typeof real.reduceLogFlight>[0], line: string) => {
      if (line.includes('RR_CRU_LEO')) throw new Error('reducer down')
      return real.reduceLogFlight(state, line)
    }
  }
})
vi.mock('@core/log/servicesLine', async (importOriginal) => {
  const real = await importOriginal<typeof import('@core/log/servicesLine')>()
  return {
    ...real,
    parseProductVersion: (line: string) => {
      if (line.includes('RR_CRU_LEO')) throw new Error('parser down')
      return real.parseProductVersion(line)
    }
  }
})

const ref = loadReferenceData(resolve(__dirname, '../../data/reference'))
const POLL = 20
const inventory = (s: number): string =>
  `<2026-11-27T01:00:${String(s).padStart(2, '0')}.000Z> [Notice] <RequestLocationInventory> Player[TEST_PILOT] requested inventory for Location[RR_CRU_LEO] [Team_CoreGameplayFeatures][Inventory]`
const armistice = (s: number): string =>
  `<2026-11-27T01:00:${String(s).padStart(2, '0')}.000Z> [Notice] <SHUDEvent_OnNotification> Added notification "Entering Armistice Zone - Combat Prohibited: " [0] to queue. New queue size: 1, MissionId: [00000000-0000-0000-0000-000000000000], ObjectiveId: [] [Team_CoreGameplayFeatures][Missions][Comms]`

let dir = ''
let file = ''
let store: Store
let pipeline: LogPipeline | null = null

async function until(cond: () => boolean, ms = 2000): Promise<void> {
  const end = Date.now() + ms
  while (!cond()) {
    if (Date.now() > end) throw new Error('timed out waiting for condition')
    await new Promise((r) => setTimeout(r, 5))
  }
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'bca-pipeline-sidechannel-'))
  file = join(dir, 'Game.log')
  store = new Store(emptyState(), ref, DEFAULT_COSTS)
  writeFileSync(file, '')
})
afterEach(() => {
  pipeline?.stop()
  pipeline = null
  rmSync(dir, { recursive: true, force: true })
})

describe('the flight side channels never stop the log', () => {
  it('a live line the reducer and the parser throw on still reaches the store, and later lines still flow', async () => {
    const errors: unknown[] = []
    pipeline = startLogPipeline({ store, path: file, createWatcher: (p) => new LogWatcher(p, POLL), onSignalError: (e) => errors.push(e) })
    appendFileSync(file, inventory(1) + '\n')
    await until(() => store.state.currentLocation !== null)
    expect(errors.map((e) => (e as Error).message)).toEqual(expect.arrayContaining(['reducer down', 'parser down']))
    appendFileSync(file, armistice(2) + '\n')
    await until(() => pipeline!.logFlight.armistice === true)
  })

  it('a resync over such a line keeps the watcher running and keeps what the other lines said', async () => {
    writeFileSync(file, [armistice(1), inventory(2)].join('\n') + '\n')
    const errors: unknown[] = []
    pipeline = startLogPipeline({ store, path: file, createWatcher: (p) => new LogWatcher(p, POLL), onSignalError: (e) => errors.push(e) })
    expect(errors).not.toHaveLength(0)
    expect(pipeline.logFlight.armistice).toBe(true)
    expect(store.state.currentLocation).not.toBeNull()
    appendFileSync(file, armistice(3).replace('Entering Armistice Zone - Combat Prohibited', 'Leaving Armistice Zone - Caution Advised') + '\n')
    await until(() => pipeline!.logFlight.armistice === false)
  })
})
