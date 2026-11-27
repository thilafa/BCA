// Polish 2 §1: AUTOMATIC applies the GAME LOG CONFIRM batch for a completion the live log reports.
import { appendFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { loadReferenceData } from '@core/data/load'
import { Store } from '@core/model/store'
import { completionKey, emptyState } from '@core/model/types'
import { DEFAULT_COSTS } from '@core/plan/travel'
import { startLogPipeline, type LogPipeline } from '../../src/main/logPipeline'
import { LogWatcher } from '../../src/main/logWatcher'

const ref = loadReferenceData(resolve(__dirname, '../../data/reference'))
const POLL = 20
const MID = '11111111-2222-4333-8444-555555555555'
const OBJ = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee'
const TS = (s: number): string => `<2026-11-27T01:00:${String(s).padStart(2, '0')}.000Z> [Notice] `
const lines = {
  marker:
    `${TS(1)}<CLocalMissionPhaseMarker::CreateMarker> Creating objective marker: missionId [${MID}], generator name [RedWind_Hauling], ` +
    `contract [RedWind_Stanton_AToB], contractDefinitionId[${OBJ}], objectiveId [dropoff_${OBJ}_0], markerEntityId [1], zoneHostId [2], ` +
    'position [x: 1.0, y: 2.0, z: 3.0] [Team_MissionFeatures][Missions]',
  accepted:
    `${TS(2)}<SHUDEvent_OnNotification> Added notification "Contract Accepted:  Port Tressler > Everus Harbor | Junior - S: " ` +
    `[0] to queue. New queue size: 1, MissionId: [${MID}], ObjectiveId: [] [Team_CoreGameplayFeatures][Missions][Comms]`,
  objective:
    `${TS(3)}<SHUDEvent_OnNotification> Added notification "New Objective: Deliver 0/16 SCU of Iron to Everus Harbor: " ` +
    `[1] to queue. New queue size: 2, MissionId: [${MID}], ObjectiveId: [dropoff_${OBJ}_0] [Team_CoreGameplayFeatures][Missions][Comms]`,
  second:
    `${TS(4)}<SHUDEvent_OnNotification> Added notification "New Objective: Deliver 0/16 SCU of Gold to Everus Harbor: " ` +
    `[2] to queue. New queue size: 3, MissionId: [${MID}], ObjectiveId: [dropoff_${OBJ}_1] [Team_CoreGameplayFeatures][Missions][Comms]`,
  pickupDone: '',
  secondDone: ''
}
const upserted = (index: number, s: number): string =>
  `${TS(s)}<ObjectiveUpserted> Received ObjectiveUpserted push message for: mission_id ${MID} - objective_id pickup_${OBJ}_${index} - ` +
  'state MISSION_OBJECTIVE_STATE_COMPLETED - created 0 - flags=ShowInLog| [Team_GameServices][Missions]'
lines.pickupDone = upserted(0, 9)
lines.secondDone = upserted(1, 10)
const KEY = completionKey(MID, 'pickup', 0)
const OBJECTIVE = `${MID}:0`

let dir = ''
let file = ''
let store: Store
let pipeline: LogPipeline | null = null
let mode: 'ask' | 'automatic' = 'ask'

async function until(cond: () => boolean, ms = 2000): Promise<void> {
  const end = Date.now() + ms
  while (!cond()) {
    if (Date.now() > end) throw new Error('timed out waiting for condition')
    await new Promise((r) => setTimeout(r, 5))
  }
}
const settle = () => new Promise((r) => setTimeout(r, POLL * 4))
const start = (): LogPipeline =>
  startLogPipeline({ store, path: file, createWatcher: (p) => new LogWatcher(p, POLL), autoConfirm: () => mode === 'automatic' })

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'bca-pipeline-confirm-'))
  file = join(dir, 'Game.log')
  store = new Store(emptyState(), ref, DEFAULT_COSTS)
  store.dispatchAll([
    { type: 'ship.select', origin: 'user', name: 'Crusader C2 Hercules Starlifter' },
    { type: 'location.setCurrent', origin: 'user', id: 'Seraphim' }
  ])
  writeFileSync(file, [lines.marker, lines.accepted, lines.objective].join('\n') + '\n')
  mode = 'ask'
})
afterEach(() => {
  pipeline?.stop()
  rmSync(dir, { recursive: true, force: true })
})

describe('log pipeline: game log confirmation', () => {
  it('ASK records the completion and changes no cargo', async () => {
    pipeline = start()
    appendFileSync(file, lines.pickupDone + '\n')
    await until(() => store.state.logCompletions?.[KEY] !== undefined)
    await settle()
    expect(store.state.logCompletions?.[KEY]?.handled).toBe(false)
    expect(store.state.aboard[OBJECTIVE]).toBeUndefined()
  })

  it('AUTOMATIC applies the CONFIRM batch for a live completion, as one undoable entry', async () => {
    mode = 'automatic'
    pipeline = start()
    expect(store.plan.nextStop?.locationId).toBe('Port Tressler')
    appendFileSync(file, lines.pickupDone + '\n')
    await until(() => store.state.logCompletions?.[KEY]?.handled === true)
    expect(store.state.aboard[OBJECTIVE]).toBe(16)
    // UNDO reverts it like STOP DONE, and the line asks again instead of re-applying
    expect(store.undo()).toBe(true)
    await settle()
    expect(store.state.aboard[OBJECTIVE]).toBeUndefined()
    expect(store.state.logCompletions?.[KEY]?.handled).toBe(false)
  })

  it('AUTOMATIC never applies what the startup pass reads: those wait for the owner', async () => {
    mode = 'automatic'
    appendFileSync(file, lines.pickupDone + '\n')
    pipeline = start()
    await settle()
    expect(store.state.logCompletions?.[KEY]?.handled).toBe(false)
    expect(store.state.aboard[OBJECTIVE]).toBeUndefined()
  })
})

describe('log pipeline: AUTOMATIC applies only the fresh completion (fix round 1)', () => {
  const SECOND_KEY = completionKey(MID, 'pickup', 1)
  const GOLD = `${MID}:1`
  const twoObjectives = (): void => writeFileSync(file, [lines.marker, lines.accepted, lines.objective, lines.second].join('\n') + '\n')

  it('a specific completion binds to nothing: it belongs to its part, never to the next stop', async () => {
    twoObjectives()
    pipeline = start()
    appendFileSync(file, lines.pickupDone + '\n')
    await until(() => store.state.logCompletions?.[KEY] !== undefined)
    expect(store.state.logCompletions?.[KEY]?.stop).toBeNull()
  })

  it('the startup pass binds a contract-only completion from the inventory code before it, with no next stop involved', () => {
    const notice = (commodity: string, dest: string, s: number): string =>
      `${TS(s)}<SHUDEvent_OnNotification> Added notification "New Objective: Deliver 0/16 SCU of ${commodity} to ${dest}: " ` +
      `[1] to queue. New queue size: 2, MissionId: [${MID}] [Team_CoreGameplayFeatures][Missions][Comms]`
    const code = `${TS(7)}<RequestLocationInventory> Player[TEST_PILOT] requested inventory for Location[RR_CRU_LEO] [Team_CoreGameplayFeatures][Inventory]`
    const dropped =
      `${TS(9)}<ObjectiveUpserted> Received ObjectiveUpserted push message for: mission_id ${MID} - objective_id dropoff_${OBJ}_0 - ` +
      'state MISSION_OBJECTIVE_STATE_COMPLETED - created 0 - flags=ShowInLog| [Team_GameServices][Missions]'
    store = new Store(emptyState(), ref, DEFAULT_COSTS)
    expect(store.plan.nextStop).toBeNull()
    writeFileSync(file, [lines.marker, lines.accepted, notice('Iron', 'Everus Harbor', 3), notice('Gold', 'Seraphim Station', 4), code, dropped].join('\n') + '\n')
    pipeline = start()
    expect(store.state.logCompletions?.[completionKey(MID, 'dropoff', 0)]?.stop).toBe('Seraphim')
  })

  it('a QT hop from A to B with the drop-off at B: the code at A binds nothing; a code at B binds B', () => {
    const notice = (commodity: string, dest: string, sec: number): string =>
      `${TS(sec)}<SHUDEvent_OnNotification> Added notification "New Objective: Deliver 0/16 SCU of ${commodity} to ${dest}: " ` +
      `[1] to queue. New queue size: 2, MissionId: [${MID}] [Team_CoreGameplayFeatures][Missions][Comms]`
    const code = (c: string, sec: number): string => `${TS(sec)}<RequestLocationInventory> Player[TEST_PILOT] requested inventory for Location[${c}] [Team_CoreGameplayFeatures][Inventory]`
    const qt = `${TS(6)}<Calculate Route> [ItemNavigation][CL][100] | NOT AUTH | SHIP_1[1000001]|CSCItemNavigation::CalculateRoute|Projected Start Location is Everus Harbor for route to destination rs_ext_test [Team_CGP4][QuantumTravel]`
    const dropped =
      `${TS(9)}<ObjectiveUpserted> Received ObjectiveUpserted push message for: mission_id ${MID} - objective_id dropoff_${OBJ}_0 - ` +
      'state MISSION_OBJECTIVE_STATE_COMPLETED - created 0 - flags=ShowInLog| [Team_GameServices][Missions]'
    const head = [lines.marker, lines.accepted, notice('Iron', 'Everus Harbor', 3), notice('Gold', 'Seraphim Station', 4)]
    const KEY0 = completionKey(MID, 'dropoff', 0)

    writeFileSync(file, [...head, code('RR_HUR_LEO', 5), qt, dropped].join('\n') + '\n')
    pipeline = start()
    expect(store.state.logCompletions?.[KEY0]?.stop).toBeNull()
    pipeline.stop()

    store = new Store(emptyState(), ref, DEFAULT_COSTS)
    writeFileSync(file, [...head, code('RR_HUR_LEO', 5), qt, code('RR_CRU_LEO', 8), dropped].join('\n') + '\n')
    pipeline = start()
    expect(store.state.logCompletions?.[KEY0]?.stop).toBe('Seraphim')
  })

  it('a completion read at startup does not ride along with a live one', async () => {
    mode = 'automatic'
    twoObjectives()
    appendFileSync(file, lines.pickupDone + '\n')
    pipeline = start()
    appendFileSync(file, lines.secondDone + '\n')
    await until(() => store.state.logCompletions?.[SECOND_KEY]?.handled === true)
    expect(store.state.aboard[GOLD]).toBe(16)
    expect(store.state.aboard[OBJECTIVE]).toBeUndefined()
    expect(store.state.logCompletions?.[KEY]?.handled).toBe(false)
  })

  it('a completion recorded under ASK does not ride along once AUTOMATIC is on', async () => {
    twoObjectives()
    pipeline = start()
    appendFileSync(file, lines.pickupDone + '\n')
    await until(() => store.state.logCompletions?.[KEY] !== undefined)
    mode = 'automatic'
    appendFileSync(file, lines.secondDone + '\n')
    await until(() => store.state.logCompletions?.[SECOND_KEY]?.handled === true)
    expect(store.state.aboard[GOLD]).toBe(16)
    expect(store.state.aboard[OBJECTIVE]).toBeUndefined()
  })

  it('UNDO of an automatic confirm stays undone when the next completion of the contract arrives', async () => {
    mode = 'automatic'
    twoObjectives()
    pipeline = start()
    appendFileSync(file, lines.pickupDone + '\n')
    await until(() => store.state.logCompletions?.[KEY]?.handled === true)
    expect(store.undo()).toBe(true)
    expect(store.state.aboard[OBJECTIVE]).toBeUndefined()
    appendFileSync(file, lines.secondDone + '\n')
    await until(() => store.state.logCompletions?.[SECOND_KEY]?.handled === true)
    expect(store.state.aboard[GOLD]).toBe(16)
    expect(store.state.aboard[OBJECTIVE]).toBeUndefined()
    expect(store.state.logCompletions?.[KEY]?.handled).toBe(false)
  })
})
