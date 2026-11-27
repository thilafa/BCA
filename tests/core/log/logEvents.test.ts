// Polish 2 §1-2: objective completions and player locations from Game.log. Synthetic lines, made-up ids.
import { describe, expect, it } from 'vitest'
import { parseLine, type MarkerEntry } from '@core/log/parser'
import { createLogContext, linesToCommands } from '@core/log/toCommands'

const TS = '<2026-11-27T01:34:55.846Z> [Notice] '
const AT = '2026-11-27T01:34:55.846Z'
const MID = '11111111-2222-4333-8444-555555555555'
const OBJ = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee'

const upserted = (side: string, index: number, state = 'COMPLETED', mid = MID): string =>
  `${TS}<ObjectiveUpserted> Received ObjectiveUpserted push message for: mission_id ${mid} - objective_id ${side}_${OBJ}_${index} - ` +
  `state MISSION_OBJECTIVE_STATE_${state} - created 0 - flags=ShowInLog| [Team_GameServices][Missions]`
const inventory = (code: string): string =>
  `${TS}<RequestLocationInventory> Player[TEST_PILOT] requested inventory for Location[${code}] [Team_CoreGameplayFeatures][Inventory]`
const route = (name: string): string =>
  `${TS}<Calculate Route> [ItemNavigation][CL][100] | NOT AUTH | SHIP_1[1000001]|CSCItemNavigation::CalculateRoute|Projected Start Location is ${name} for route to destination rs_ext_test [Team_CGP4][QuantumTravel]`
const accepted =
  `${TS}<SHUDEvent_OnNotification> Added notification "Contract Accepted:  Gaslight > Ruin Station | Senior - L: " ` +
  `[0] to queue. New queue size: 1, MissionId: [${MID}], ObjectiveId: [] [Team_CoreGameplayFeatures][Missions][Comms]`
const marker =
  `${TS}<CLocalMissionPhaseMarker::CreateMarker> Creating objective marker: missionId [${MID}], generator name [RedWind_Hauling], ` +
  `contract [RedWind_Pyro_AToB], contractDefinitionId[${OBJ}], objectiveId [dropoff_${OBJ}_0], markerEntityId [1], zoneHostId [2], ` +
  'position [x: 1.0, y: 2.0, z: 3.0] [Team_MissionFeatures][Missions]'
const newObjective = (commodity: string, index: number): string =>
  `${TS}<SHUDEvent_OnNotification> Added notification "New Objective: Deliver 0/12 SCU of ${commodity} to Ruin Station: " ` +
  `[1] to queue. New queue size: 2, MissionId: [${MID}], ObjectiveId: [dropoff_${OBJ}_${index}] [Team_CoreGameplayFeatures][Missions][Comms]`

const parse = (line: string) => parseLine(line, new Map<string, MarkerEntry>())

describe('parseLine: objective completions', () => {
  it('turns a completed pickup or drop-off objective into objectiveCompleted', () => {
    expect(parse(upserted('pickup', 2))).toEqual({ kind: 'objectiveCompleted', event: { missionId: MID, side: 'pickup', index: 2, at: AT } })
    expect(parse(upserted('dropoff', 0))).toEqual({ kind: 'objectiveCompleted', event: { missionId: MID, side: 'dropoff', index: 0, at: AT } })
  })

  it('ignores the other objective states', () => {
    for (const state of ['INPROGRESS', 'FAILED', 'WITHDRAWN']) expect(parse(upserted('pickup', 0, state))).toBeNull()
  })

  it('reads the drop-off index a New Objective notification carries', () => {
    expect(parse(newObjective('Iron', 3))).toMatchObject({ kind: 'objective', event: { commodity: 'Iron', logIndex: 3 } })
  })
})

describe('parseLine: player locations', () => {
  it('reads the inventory location code', () => {
    expect(parse(inventory('RR_P6_LEO'))).toEqual({ kind: 'location', event: { source: 'inventory', code: 'RR_P6_LEO', at: AT } })
  })

  it('reads the projected start location name', () => {
    expect(parse(route('Ruin Station'))).toEqual({ kind: 'location', event: { source: 'route', name: 'Ruin Station', at: AT } })
    expect(parse(route("Rod's Fuel 'N Supplies"))).toMatchObject({ event: { name: "Rod's Fuel 'N Supplies" } })
  })

  it('never carries the player name', () => {
    expect(JSON.stringify(parse(inventory('RR_P6_LEO')))).not.toContain('TEST_PILOT')
  })
})

describe('linesToCommands: completions', () => {
  it('collapses the duplicate line into one log.objectiveCompleted', () => {
    const cmds = linesToCommands([marker, accepted, upserted('pickup', 0), upserted('pickup', 0), upserted('pickup', 1)], createLogContext())
    expect(cmds.filter((c) => c.type === 'log.objectiveCompleted')).toEqual([
      { type: 'log.objectiveCompleted', origin: 'log', missionId: MID, side: 'pickup', index: 0, at: AT },
      { type: 'log.objectiveCompleted', origin: 'log', missionId: MID, side: 'pickup', index: 1, at: AT }
    ])
  })

  it('ignores completions of contracts that are not hauling contracts BCA knows', () => {
    expect(linesToCommands([upserted('dropoff', 0)], createLogContext())).toEqual([])
  })

  it('passes the notification drop-off index on objective.added', () => {
    const cmds = linesToCommands([marker, accepted, newObjective('Iron', 1)], createLogContext())
    expect(cmds.find((c) => c.type === 'objective.added')).toMatchObject({ commodity: 'Iron', logIndex: 1 })
  })
})

describe('linesToCommands: locations', () => {
  it('turns location lines into location.fromLog, for any contract state', () => {
    expect(linesToCommands([inventory('RR_P6_LEO'), route('Stanton')], createLogContext())).toEqual([
      { type: 'location.fromLog', origin: 'log', at: AT, code: 'RR_P6_LEO' },
      { type: 'location.fromLog', origin: 'log', at: AT, name: 'Stanton' }
    ])
  })
})

describe('linesToCommands: the inventory code a completion carries (fix round 2)', () => {
  const at = (mm: string): string => `<2026-11-27T01:${mm}.000Z> [Notice] `
  const inv = (mm: string, code: string): string => inventory(code).replace(TS, at(mm))
  const qt = (mm: string): string => route('Gaslight').replace(TS, at(mm))
  const doneAt = (mm: string): string => upserted('dropoff', 0).replace(TS, at(mm))
  const completed = (lines: string[]) => linesToCommands([marker, accepted, ...lines], createLogContext()).find((c) => c.type === 'log.objectiveCompleted')

  it('carries the inventory code logged up to 5 minutes before it', () => {
    expect(completed([inv('40:00', 'RR_P6_LEO'), doneAt('44:30')])).toMatchObject({ inventoryCode: 'RR_P6_LEO' })
    expect(completed([inv('40:00', 'RR_P6_LEO'), doneAt('45:30')])).not.toHaveProperty('inventoryCode')
  })

  it('a QT route between the code and the completion drops it: the player flew from A to B', () => {
    expect(completed([inv('40:00', 'RR_P6_LEO'), qt('41:00'), doneAt('43:00')])).not.toHaveProperty('inventoryCode')
    expect(completed([inv('40:00', 'RR_P6_LEO'), qt('41:00'), inv('43:00', 'RR_P5_L2'), doneAt('43:10')])).toMatchObject({ inventoryCode: 'RR_P5_L2' })
  })
})
