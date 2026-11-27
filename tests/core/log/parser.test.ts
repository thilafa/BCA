import { readdirSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { looksLikeContractEvent, parseLine, type MarkerEntry } from '@core/log/parser'
import { cleanTitle, hasBlueprintMarker, isHaulingContract, parseContractTitle } from '@core/log/title'

const TS = '<2026-05-14T14:13:37.114Z> [Notice] '
const MID = '6283199e-ac2b-4947-87c4-af147ec83542'
const marker =
  `${TS}<CLocalMissionPhaseMarker::CreateMarker> Creating objective marker: missionId [${MID}], generator name [RedWind_Hauling], ` +
  'contract [RedWind_Pyro_Multi2ToSingle], contractDefinitionId[f1cd853d-e7ba-4b92-a90e-ab54693d9d56], ' +
  'objectiveId [pickup_80e0563c-21d0-4a64-917f-1a6546226b55_1], markerEntityId [6789], zoneHostId [6312005931385], ' +
  'position [x: -2078603.5, y: 4413445.25, z: -1900839.75] [Team_MissionFeatures][Missions]'
const accepted =
  `${TS}<SHUDEvent_OnNotification> Added notification "Contract Accepted:  Rod's Fuel 'N Supplies, Endgame > Stanton Gateway | Senior - L <EM4>[200-4,000 Rep]</EM4>: " ` +
  `[0] to queue. New queue size: 1, MissionId: [${MID}], ObjectiveId: [] [Team_CoreGameplayFeatures][Missions][Comms]`
const objective =
  `${TS}<SHUDEvent_OnNotification> Added notification "New Objective: Deliver 0/564 SCU of Potassium to Stanton Gateway: " ` +
  `[1] to queue. New queue size: 2, MissionId: [${MID}], ObjectiveId: [dropoff_ba08f4ac-144c-4c20-8441-c41644f5bea2_0] [Team_CoreGameplayFeatures][Missions][Comms]`

const parse = (line: string, markers = new Map<string, MarkerEntry>()) => parseLine(line, markers)

describe('parseLine', () => {
  it('parses the identity line', () => {
    const line = `${TS}<AccountLoginCharacterStatus_Character> Character: createdAt 0 - updatedAt 0 - geid 1000001 - accountId 1000002 - name PILOT_1 - state STATE_CURRENT [Team_GameServices][Login]`
    expect(parse(line)).toEqual({ kind: 'identity', geid: '1000001', handle: 'PILOT_1' })
  })

  it('parses a marker and accumulates pickup slots', () => {
    const markers = new Map<string, MarkerEntry>()
    expect(parse(marker, markers)).toEqual({
      kind: 'marker',
      missionId: MID,
      generator: 'RedWind_Hauling',
      contractName: 'RedWind_Pyro_Multi2ToSingle',
      defId: 'f1cd853d-e7ba-4b92-a90e-ab54693d9d56'
    })
    expect(markers.get(MID)?.pickups).toEqual([{ index: 1, x: -2078603.5, y: 4413445.25, z: -1900839.75 }])
  })

  it('parses an accepted hauling contract using the marker generator', () => {
    const markers = new Map<string, MarkerEntry>()
    parse(marker, markers)
    expect(parse(accepted, markers)).toMatchObject({
      kind: 'accepted',
      isHauling: true,
      event: {
        missionId: MID,
        generator: 'RedWind_Hauling',
        contractName: 'RedWind_Pyro_Multi2ToSingle',
        rank: 'Senior',
        acceptedAt: '2026-05-14T14:13:37.114Z'
      }
    })
  })

  it('flags a non-hauling contract', () => {
    const markers = new Map<string, MarkerEntry>()
    markers.set(MID, { generator: 'FoxwellEnforcement_Bounty', contractName: 'Bounty_1', dropoffs: [], pickups: [] })
    expect(parse(accepted, markers)).toMatchObject({ kind: 'accepted', isHauling: false })
  })

  it('parses an objective', () => {
    expect(parse(objective)).toEqual({
      kind: 'objective',
      event: { missionId: MID, scuAmount: 564, commodity: 'Potassium', destination: 'Stanton Gateway', logIndex: 0 }
    })
  })

  it('parses EndMission with completion type and reason', () => {
    const line = `${TS}<EndMission> Ending mission for player. MissionId[${MID}] Player[PILOT_1] PlayerId[1000001] CompletionType[Abandon] Reason[Player left] [Team_MissionFeatures][Missions]`
    expect(parse(line)).toEqual({ kind: 'ended', event: { missionId: MID, completion: 'Abandon', reason: 'Player left' } })
  })

  it('parses the completion notice and the award that follows it', () => {
    const complete = `${TS}<SHUDEvent_OnNotification> Added notification "Contract Complete: Some Title: " [21] to queue. New queue size: 1, MissionId: [${MID}], ObjectiveId: [] [Team_CoreGameplayFeatures][Missions][Comms]`
    const awarded = `${TS}<SHUDEvent_OnNotification> Added notification "Awarded 12,500 aUEC: " [16] to queue. New queue size: 1, MissionId: [00000000-0000-0000-0000-000000000000], ObjectiveId: [] [Team_CoreGameplayFeatures][Missions][Comms]`
    expect(parse(complete)).toEqual({ kind: 'completeNotice', missionId: MID })
    expect(parse(awarded)).toEqual({ kind: 'awarded', amount: 12500 })
  })

  it('parses share, join and leave lines', () => {
    expect(
      parse(`${TS}<MissionShared> Received share push message: ownerId[1000003] - missionId[${MID}] [Team_GameServices][Missions]`)
    ).toEqual({ kind: 'share', event: { missionId: MID, kind: 'shared', actorId: '1000003' } })
    expect(
      parse(`${TS}<PlayerJoined> Received PlayerJoined push message for: mission_id ${MID} - player_id 1000004 [Team_GameServices][Missions]`)
    ).toEqual({ kind: 'share', event: { missionId: MID, kind: 'joined', actorId: '1000004' } })
    expect(
      parse(`${TS}<PlayerLeft> Received PlayerLeft push message for: mission_id ${MID} - player_id 1000004 [Team_GameServices][Missions]`)
    ).toEqual({ kind: 'share', event: { missionId: MID, kind: 'left', actorId: '1000004' } })
  })

  it('returns null for unrelated lines', () => {
    expect(parse(`${TS}<Something> nothing to see here`)).toBeNull()
  })
})

describe('looksLikeContractEvent', () => {
  it('is true for the contract notifications and EndMission', () => {
    expect(looksLikeContractEvent(accepted)).toBe(true)
    expect(looksLikeContractEvent(objective)).toBe(true)
    expect(looksLikeContractEvent(`${TS}<EndMission> garbled`)).toBe(true)
    expect(looksLikeContractEvent(`${TS}<SHUDEvent_OnNotification> Added notification "Contract Complete: X: " broken`)).toBe(true)
  })

  it('ignores UI echoes and non-delivery objectives', () => {
    expect(looksLikeContractEvent(`${TS}<UpdateNotificationItem> Notification "Contract Accepted:  X: " [3], Action: Next`)).toBe(false)
    expect(looksLikeContractEvent(`${TS}<SHUDEvent_OnNotification> Added notification "New Objective: Defeat Hostile Ships: " [54]`)).toBe(false)
  })
})

describe('title helpers', () => {
  it('cleans markup, blueprint markers and the trailing colon', () => {
    expect(cleanTitle('A > B | Senior - L <EM4>[200-4,000 Rep]</EM4>: ')).toBe('A > B | Senior - L')
    expect(cleanTitle('A | Senior <EM4>[200–4,000 Rep]</EM4>: ')).toBe('A | Senior')
    expect(cleanTitle('Haul [BP]* Cargo: ')).toBe('Haul Cargo')
    expect(cleanTitle('Haul [50 rep]: ')).toBe('Haul')
    expect(hasBlueprintMarker('Haul [BP]')).toBe(true)
  })

  it('parses rank, haul type and pickup from the title', () => {
    expect(parseContractTitle('Rookie | Direct Bulk | from Port Tressler: ')).toEqual({
      rank: 'Rookie',
      haulType: 'Direct Bulk',
      pickup: 'Port Tressler'
    })
    expect(parseContractTitle('Port Tressler > Ruin Station | Rookie - Direct Bulk')).toMatchObject({
      rank: 'Rookie',
      pickup: 'Port Tressler'
    })
    // several pickups cannot be told apart, so none is claimed
    expect(parseContractTitle("Rod's Fuel 'N Supplies, Endgame > Stanton Gateway | Senior - L")).toMatchObject({ pickup: '' })
  })

  it('decides hauling from generator, template or title', () => {
    expect(isHaulingContract('Covalex_Hauling', '', 'x')).toBe(true)
    expect(isHaulingContract('Foxwell_Bounty', '', 'Haul things')).toBe(false)
    expect(isHaulingContract('', '', 'Cargo Haul')).toBe(true)
  })
})

describe('fixtures parse', () => {
  const dir = resolve(__dirname, '../../fixtures/logs')
  const files = readdirSync(dir).filter((f) => f.endsWith('.log'))

  it('has between 1 and 10 fixtures', () => {
    expect(files.length).toBeGreaterThan(0)
    expect(files.length).toBeLessThanOrEqual(10)
  })

  it.each(files)('%s: accepted count equals the Contract Accepted lines', (file) => {
    const lines = readFileSync(resolve(dir, file), 'utf8').split(/\r?\n/).filter(Boolean)
    const markers = new Map<string, MarkerEntry>()
    const accepted = lines.filter((l) => parseLine(l, markers)?.kind === 'accepted').length
    expect(accepted).toBe(lines.filter((l) => l.includes('Contract Accepted')).length)
    expect(accepted).toBeGreaterThan(0)
  })
})
