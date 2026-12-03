// Overlay Task 3: live log signals for the shared view. An AUTOMATIC confirmation batch reports the plan before it
// (the held stop), a live arrival reports where the owner arrived; the startup pass and a resync report nothing.
import { appendFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { loadReferenceData } from '@core/data/load'
import { Store } from '@core/model/store'
import { completionKey, emptyState } from '@core/model/types'
import type { PlanView } from '@core/plan/buildPlan'
import { DEFAULT_COSTS } from '@core/plan/travel'
import type { ArrivalSignal } from '../../src/shared/protocol'
import { startLogPipeline, type LogPipeline } from '../../src/main/logPipeline'
import { LogWatcher } from '../../src/main/logWatcher'

const ref = loadReferenceData(resolve(__dirname, '../../data/reference'))
const POLL = 20
const MID = '11111111-2222-4333-8444-555555555555'
const OBJ = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee'
const TS = (s: number): string => `<2026-11-27T01:00:${String(s).padStart(2, '0')}.000Z> [Notice] `
const marker =
  `${TS(1)}<CLocalMissionPhaseMarker::CreateMarker> Creating objective marker: missionId [${MID}], generator name [RedWind_Hauling], ` +
  `contract [RedWind_Stanton_AToB], contractDefinitionId[${OBJ}], objectiveId [dropoff_${OBJ}_0], markerEntityId [1], zoneHostId [2], ` +
  'position [x: 1.0, y: 2.0, z: 3.0] [Team_MissionFeatures][Missions]'
const accepted =
  `${TS(2)}<SHUDEvent_OnNotification> Added notification "Contract Accepted:  Port Tressler > Everus Harbor | Junior - S: " ` +
  `[0] to queue. New queue size: 1, MissionId: [${MID}], ObjectiveId: [] [Team_CoreGameplayFeatures][Missions][Comms]`
const objective =
  `${TS(3)}<SHUDEvent_OnNotification> Added notification "New Objective: Deliver 0/16 SCU of Iron to Everus Harbor: " ` +
  `[1] to queue. New queue size: 2, MissionId: [${MID}], ObjectiveId: [dropoff_${OBJ}_0] [Team_CoreGameplayFeatures][Missions][Comms]`
const pickupDone =
  `${TS(9)}<ObjectiveUpserted> Received ObjectiveUpserted push message for: mission_id ${MID} - objective_id pickup_${OBJ}_0 - ` +
  'state MISSION_OBJECTIVE_STATE_COMPLETED - created 0 - flags=ShowInLog| [Team_GameServices][Missions]'
const inventory = (code: string, s: number): string =>
  `${TS(s)}<RequestLocationInventory> Player[TEST_PILOT] requested inventory for Location[${code}] [Team_CoreGameplayFeatures][Inventory]`
const arrival = (s: number): string =>
  `${TS(s)}<Quantum Drive Arrived - Arrived at Final Destination> [ItemNavigation][CL][1234] | NOT AUTH | DRAK_Ironclad_1000000001[2000000001]|` +
  'CSCItemNavigation::OnQuantumDriveArrived|Quantum Drive has arrived at final destination [Team_CGP4][QuantumTravel]'
const KEY = completionKey(MID, 'pickup', 0)

let dir = ''
let file = ''
let store: Store
let pipeline: LogPipeline | null = null
let mode: 'ask' | 'automatic' = 'ask'
let onAutoBatch: ReturnType<typeof vi.fn<(before: PlanView) => void>>
let onLiveArrival: ReturnType<typeof vi.fn<(signal: ArrivalSignal) => void>>

async function until(cond: () => boolean, ms = 2000): Promise<void> {
  const end = Date.now() + ms
  while (!cond()) {
    if (Date.now() > end) throw new Error('timed out waiting for condition')
    await new Promise((r) => setTimeout(r, 5))
  }
}
const settle = () => new Promise((r) => setTimeout(r, POLL * 4))
const start = (): LogPipeline =>
  startLogPipeline({
    store,
    path: file,
    createWatcher: (p) => new LogWatcher(p, POLL),
    autoConfirm: () => mode === 'automatic',
    onAutoBatch,
    onLiveArrival
  })

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'bca-pipeline-view-'))
  file = join(dir, 'Game.log')
  store = new Store(emptyState(), ref, DEFAULT_COSTS)
  store.dispatchAll([{ type: 'ship.select', origin: 'user', name: 'Crusader C2 Hercules Starlifter' }])
  writeFileSync(file, '')
  mode = 'ask'
  onAutoBatch = vi.fn<(before: PlanView) => void>()
  onLiveArrival = vi.fn<(signal: ArrivalSignal) => void>()
})
afterEach(() => {
  pipeline?.stop()
  pipeline = null
  rmSync(dir, { recursive: true, force: true })
})

describe('log pipeline: automatic batches hold the stop', () => {
  beforeEach(() => {
    store.dispatchAll([{ type: 'location.setCurrent', origin: 'user', id: 'Seraphim' }])
    writeFileSync(file, [marker, accepted, objective].join('\n') + '\n')
  })

  it('calls onAutoBatch with the plan before an AUTOMATIC confirmation', async () => {
    mode = 'automatic'
    pipeline = start()
    appendFileSync(file, pickupDone + '\n')
    await until(() => store.state.logCompletions?.[KEY]?.handled === true)
    expect(onAutoBatch).toHaveBeenCalledTimes(1)
    const before = onAutoBatch.mock.calls[0]![0]
    expect(before.stops[0]!.locationId).toBe('Port Tressler')
    expect(before.stops[0]!.picks.length).toBeGreaterThan(0)
    expect(store.plan).not.toBe(before)
    expect(store.plan.stops[0]?.picks ?? []).not.toEqual(before.stops[0]!.picks)
  })

  it('does not call onAutoBatch in ASK mode', async () => {
    pipeline = start()
    appendFileSync(file, pickupDone + '\n')
    await until(() => store.state.logCompletions?.[KEY] !== undefined)
    await settle()
    expect(store.state.logCompletions?.[KEY]?.handled).toBe(false)
    expect(onAutoBatch).not.toHaveBeenCalled()
  })
})

describe('log pipeline: live arrivals release the stop', () => {
  it('a live quantum arrival signals quantum', async () => {
    pipeline = start()
    appendFileSync(file, arrival(5) + '\n')
    await until(() => onLiveArrival.mock.calls.length > 0)
    await settle()
    expect(onLiveArrival).toHaveBeenCalledTimes(1)
    expect(onLiveArrival).toHaveBeenCalledWith({ kind: 'quantum' })
  })

  it('a live inventory line signals its location', async () => {
    pipeline = start()
    appendFileSync(file, inventory('RR_CRU_LEO', 6) + '\n')
    await until(() => onLiveArrival.mock.calls.length > 0)
    await settle()
    expect(store.state.currentLocation).toBe('Seraphim')
    expect(onLiveArrival).toHaveBeenCalledTimes(1)
    expect(onLiveArrival).toHaveBeenCalledWith({ kind: 'location', locationId: 'Seraphim', inventory: true })
  })

  it('an unknown inventory code signals nothing', async () => {
    pipeline = start()
    appendFileSync(file, inventory('RR_ZZZ_NOWHERE', 6) + '\n' + arrival(7) + '\n')
    // the arrival after it proves the unknown code's line was read first
    await until(() => onLiveArrival.mock.calls.length > 0)
    await settle()
    expect(store.state.currentLocation).toBeNull()
    expect(onLiveArrival.mock.calls).toEqual([[{ kind: 'quantum' }]])
  })

  it('lines already in the file at start signal nothing', async () => {
    writeFileSync(file, [arrival(5), inventory('RR_CRU_LEO', 6)].join('\n') + '\n')
    pipeline = start()
    // the startup pass applied them
    expect(store.state.currentLocation).toBe('Seraphim')
    await settle()
    expect(onLiveArrival).not.toHaveBeenCalled()
  })

  it('a listener that throws is reported and the log keeps flowing', async () => {
    const boom = new Error('view broke')
    onLiveArrival.mockImplementation(() => {
      throw boom
    })
    const onSignalError = vi.fn<(e: unknown) => void>()
    pipeline = startLogPipeline({ store, path: file, createWatcher: (p) => new LogWatcher(p, POLL), onLiveArrival, onSignalError })
    appendFileSync(file, arrival(5) + '\n')
    await until(() => onSignalError.mock.calls.length > 0)
    expect(onSignalError).toHaveBeenCalledWith(boom)
    // the next line is still read and applied
    appendFileSync(file, inventory('RR_CRU_LEO', 6) + '\n')
    await until(() => store.state.currentLocation === 'Seraphim')
    await until(() => onSignalError.mock.calls.length === 2)
  })

  it('a report that throws too never stops the log', async () => {
    onLiveArrival.mockImplementation(() => {
      throw new Error('view broke')
    })
    const onSignalError = vi.fn<(e: unknown) => void>(() => {
      throw new Error('log broke')
    })
    pipeline = startLogPipeline({ store, path: file, createWatcher: (p) => new LogWatcher(p, POLL), onLiveArrival, onSignalError })
    appendFileSync(file, arrival(5) + '\n' + inventory('RR_CRU_LEO', 6) + '\n')
    await until(() => store.state.currentLocation === 'Seraphim')
    await until(() => onSignalError.mock.calls.length === 2)
  })

  it('a resync signals nothing', async () => {
    pipeline = start()
    // written and re-read in one synchronous turn: the tail never sees them as live lines
    appendFileSync(file, [arrival(5), inventory('RR_CRU_LEO', 6)].join('\n') + '\n')
    pipeline.resync()
    expect(store.state.currentLocation).toBe('Seraphim')
    await settle()
    expect(onLiveArrival).not.toHaveBeenCalled()
  })
})
