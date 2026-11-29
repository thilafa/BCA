// Auto-scan on contract accept (spec 2026-11-29 §3.1): only a live hauling "Contract Accepted" line asks for a scan.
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

const ref = loadReferenceData(resolve(__dirname, '../../data/reference'))
const POLL = 20
const TS = (s: number): string => `<2026-11-29T01:00:${String(s).padStart(2, '0')}.000Z> [Notice] `
const mid = (n: number): string => `11111111-2222-4333-8444-55555555555${n}`
const marker = (n: number, s: number): string =>
  `${TS(s)}<CLocalMissionPhaseMarker::CreateMarker> Creating objective marker: missionId [${mid(n)}], generator name [RedWind_Hauling], ` +
  `contract [RedWind_Stanton_AToB], contractDefinitionId[aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee], objectiveId [dropoff_x_0], markerEntityId [1], ` +
  'zoneHostId [2], position [x: 1.0, y: 2.0, z: 3.0] [Team_MissionFeatures][Missions]'
const accepted = (n: number, s: number, title = 'Port Tressler > Everus Harbor | Junior - S'): string =>
  `${TS(s)}<SHUDEvent_OnNotification> Added notification "Contract Accepted:  ${title}: " ` +
  `[0] to queue. New queue size: 1, MissionId: [${mid(n)}], ObjectiveId: [] [Team_CoreGameplayFeatures][Missions][Comms]`

let dir = ''
let file = ''
let store: Store
let pipeline: LogPipeline | null = null
const onLiveAcceptedHauling = vi.fn()

async function until(cond: () => boolean, ms = 2000): Promise<void> {
  const end = Date.now() + ms
  while (!cond()) {
    if (Date.now() > end) throw new Error('timed out waiting for condition')
    await new Promise((r) => setTimeout(r, 5))
  }
}
const settle = () => new Promise((r) => setTimeout(r, POLL * 4))
const start = (): LogPipeline => startLogPipeline({ store, path: file, createWatcher: (p) => new LogWatcher(p, POLL), onLiveAcceptedHauling })

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'bca-pipeline-autoscan-'))
  file = join(dir, 'Game.log')
  store = new Store(emptyState(), ref, DEFAULT_COSTS)
  onLiveAcceptedHauling.mockReset()
})
afterEach(() => {
  pipeline?.stop()
  rmSync(dir, { recursive: true, force: true })
})

describe('log pipeline: auto-scan on contract accept', () => {
  it('a live hauling accept asks for one scan', async () => {
    writeFileSync(file, '')
    pipeline = start()
    appendFileSync(file, marker(1, 1) + '\n' + accepted(1, 2) + '\n')
    await until(() => store.state.contracts[mid(1)] !== undefined)
    await settle()
    expect(onLiveAcceptedHauling).toHaveBeenCalledTimes(1)
  })

  it('accepts in the startup pass and a resync never ask for a scan', async () => {
    writeFileSync(file, [marker(1, 1), accepted(1, 2), marker(2, 3), accepted(2, 4)].join('\n') + '\n')
    pipeline = start()
    expect(Object.keys(store.state.contracts)).toHaveLength(2)
    pipeline.resync()
    await settle()
    expect(onLiveAcceptedHauling).not.toHaveBeenCalled()
  })

  it('a live accept of a contract that is not hauling does not ask for a scan', async () => {
    writeFileSync(file, '')
    pipeline = start()
    appendFileSync(file, accepted(3, 5, 'Eliminate Specific Target') + '\n' + marker(4, 6) + '\n' + accepted(4, 7) + '\n')
    await until(() => store.state.contracts[mid(4)] !== undefined)
    await settle()
    expect(store.state.contracts[mid(3)]).toBeUndefined()
    // only the hauling one
    expect(onLiveAcceptedHauling).toHaveBeenCalledTimes(1)
  })

  it('a live accept of a contract BCA already has (a re-logged accept) does not ask for a scan', async () => {
    writeFileSync(file, marker(1, 1) + '\n' + accepted(1, 2) + '\n')
    pipeline = start()
    expect(store.state.contracts[mid(1)]).toBeDefined()
    appendFileSync(file, accepted(1, 9) + '\n' + marker(6, 10) + '\n' + accepted(6, 11) + '\n')
    await until(() => store.state.contracts[mid(6)] !== undefined)
    await settle()
    // only the new one
    expect(onLiveAcceptedHauling).toHaveBeenCalledTimes(1)
  })

  it('a live accept that binds a contract the owner already scanned (P3-BIND) does not ask for a scan', async () => {
    writeFileSync(file, '')
    const r = store.dispatchAll([
      {
        type: 'contract.manual',
        origin: 'user',
        contract: {
          id: 'read-R1',
          title: 'Port Tressler > Everus Harbor | Junior - S',
          status: 'active',
          origin: 'user',
          acceptedAt: '2026-11-29T00:59:00.000Z',
          reward: 21000,
          maxBoxSize: 8,
          objectives: [],
          rawPickup: 'Port Tressler',
          provenance: {},
          conflicts: []
        }
      }
    ])
    expect(r.ok).toBe(true)
    pipeline = start()
    appendFileSync(file, marker(7, 1) + '\n' + accepted(7, 2) + '\n')
    await until(() => store.state.contracts[mid(7)] !== undefined)
    await settle()
    expect(store.state.contracts[mid(7)]!.boundFrom).toBe('read-R1')
    expect(onLiveAcceptedHauling).not.toHaveBeenCalled()
  })

  it('other live lines do not ask for a scan', async () => {
    writeFileSync(file, marker(1, 1) + '\n' + accepted(1, 2) + '\n')
    pipeline = start()
    appendFileSync(file, marker(5, 8) + '\n')
    await settle()
    expect(onLiveAcceptedHauling).not.toHaveBeenCalled()
  })
})
