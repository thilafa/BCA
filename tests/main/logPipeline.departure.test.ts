// Stop advance §4: a live log line that shows the ship moved raises the YOU LEFT card for the stop it was working at;
// the startup pass and a resync never do, and nothing is recorded on its own.
import { appendFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { loadReferenceData } from '@core/data/load'
import { Store } from '@core/model/store'
import { emptyState } from '@core/model/types'
import { DEFAULT_COSTS } from '@core/plan/travel'
import { startLogPipeline, type LogPipeline } from '../../src/main/logPipeline'
import { LogWatcher } from '../../src/main/logWatcher'

const ref = loadReferenceData(resolve(__dirname, '../../data/reference'))
const TRESSLER = ref.locations.find((l) => l.name === 'Port Tressler')!.id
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
const arrival = (s: number): string =>
  `${TS(s)}<Quantum Drive Arrived - Arrived at Final Destination> [ItemNavigation][CL][1234] | NOT AUTH | DRAK_Ironclad_1000000001[2000000001]|` +
  'CSCItemNavigation::OnQuantumDriveArrived|Quantum Drive has arrived at final destination [Team_CGP4][QuantumTravel]'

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
const settle = () => new Promise((r) => setTimeout(r, POLL * 4))
const start = (): LogPipeline => startLogPipeline({ store, path: file, createWatcher: (p) => new LogWatcher(p, POLL) })

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'bca-pipeline-departure-'))
  file = join(dir, 'Game.log')
  store = new Store(emptyState(), ref, DEFAULT_COSTS)
  // the owner is at Tressler, where the contract's pickup waits
  store.dispatchAll([{ type: 'location.setCurrent', origin: 'user', id: TRESSLER }])
  writeFileSync(file, [marker, accepted, objective].join('\n') + '\n')
})
afterEach(() => {
  pipeline?.stop()
  pipeline = null
  rmSync(dir, { recursive: true, force: true })
})

describe('log pipeline: the departure card', () => {
  it('a live quantum arrival asks about the stop left with its work not recorded', async () => {
    pipeline = start()
    expect(store.plan.nextStop?.locationId).toBe(TRESSLER)
    expect(store.state.departures).toBeUndefined()
    appendFileSync(file, arrival(20) + '\n')
    await until(() => (store.state.departures?.length ?? 0) > 0)
    // since: when the owner set START there (SA-R15); the card names the visit it asks about (SA-R16)
    expect(store.state.departures).toEqual([{ place: TRESSLER, at: '2026-11-27T01:00:20.000Z', scu: 16, since: store.state.currentLocationSet!.at, visit: `${TRESSLER}#1`, parts: [expect.stringMatching(/^pick:/)] }])
    // nothing recorded on its own
    expect(store.state.run?.stops ?? []).toEqual([])
    expect(Object.values(store.state.aboard).every((n) => n === 0)).toBe(true)
  })

  it('the startup pass and a resync raise none', async () => {
    writeFileSync(file, [marker, accepted, objective, arrival(20)].join('\n') + '\n')
    pipeline = start()
    pipeline.resync()
    await settle()
    expect(store.state.departures).toBeUndefined()
  })

  it('a place from the game telemetry moves START and asks about the stop left, like a log location', () => {
    pipeline = start()
    const later = new Date(Date.now() + 1000).toISOString()
    pipeline.gameLocation('Everus Harbor', later)
    expect(store.state.currentLocation).toBe(ref.locations.find((l) => l.name === 'Everus Harbor')!.id)
    expect(store.state.currentLocationSet).toEqual({ origin: 'log', at: later })
    expect(store.state.departures?.map((d) => d.place)).toEqual([TRESSLER])
  })

  it('after a quantum arrival asked about the stop, landing at the next place asks no second time', async () => {
    pipeline = start()
    appendFileSync(file, arrival(20) + '\n')
    await until(() => (store.state.departures?.length ?? 0) > 0)
    pipeline.gameLocation('Everus Harbor', new Date(Date.now() + 1000).toISOString())
    expect(store.state.departures?.map((d) => d.place)).toEqual([TRESSLER])
  })

  it('a place the game names that BCA does not know, or a planet, changes nothing', () => {
    pipeline = start()
    const at = new Date(Date.now() + 1000).toISOString()
    pipeline.gameLocation('Somewhere Unmapped', at)
    pipeline.gameLocation('Hurston', at)
    expect(store.state.currentLocation).toBe(TRESSLER)
    expect(store.state.departures).toBeUndefined()
  })
})
