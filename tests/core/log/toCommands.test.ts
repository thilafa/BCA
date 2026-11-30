import { readdirSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { loadReferenceData } from '@core/data/load'
import { applyCommand } from '@core/model/commands'
import { emptyState, type AppState } from '@core/model/types'
import { looksLikeContractEvent, parseLine, type MarkerEntry, type ParsedLine } from '@core/log/parser'
import { createLogContext, linesToCommands, toCommands } from '@core/log/toCommands'

const ref = loadReferenceData(resolve(__dirname, '../../../data/reference'))
const NOW = '2026-11-26T10:00:00.000Z'
const MID = '6283199e-ac2b-4947-87c4-af147ec83542'
const TS = '<2026-05-14T14:13:37.114Z> [Notice] '

const acceptedEvent = {
  missionId: MID,
  title: 'A > B | Senior - L',
  generator: 'RedWind_Hauling',
  contractName: 'X',
  rank: 'Senior',
  haulType: '',
  pickup: 'Area 18',
  acceptedAt: '2026-05-14T14:13:37.114Z',
  blueprint: false
}
const haulingAccepted: ParsedLine = { kind: 'accepted', isHauling: true, event: acceptedEvent }
const ended = (completion: 'Complete' | 'Abandon' | 'Fail' | 'Disconnect'): ParsedLine => ({
  kind: 'ended',
  event: { missionId: MID, completion }
})

function ctxWithHauling() {
  const ctx = createLogContext()
  toCommands(haulingAccepted, ctx)
  return ctx
}

describe('toCommands', () => {
  it('emits contract.accepted for hauling contracts and remembers the id', () => {
    const ctx = createLogContext()
    expect(toCommands(haulingAccepted, ctx)).toEqual([
      {
        type: 'contract.accepted',
        origin: 'log',
        id: MID,
        title: 'A > B | Senior - L',
        acceptedAt: '2026-05-14T14:13:37.114Z',
        rawPickup: 'Area 18'
      }
    ])
    expect(ctx.haulingIds.has(MID)).toBe(true)
  })

  it('uses a null rawPickup when the title names none', () => {
    const parsed: ParsedLine = { kind: 'accepted', isHauling: true, event: { ...acceptedEvent, pickup: '' } }
    expect(toCommands(parsed, createLogContext())).toMatchObject([{ rawPickup: null }])
  })

  it('ignores non-hauling contracts and everything that belongs to them', () => {
    const ctx = createLogContext()
    expect(toCommands({ kind: 'accepted', isHauling: false, event: acceptedEvent }, ctx)).toEqual([])
    const obj: ParsedLine = { kind: 'objective', event: { missionId: MID, scuAmount: 8, commodity: 'Iron', destination: 'X' } }
    expect(toCommands(obj, ctx)).toEqual([])
    expect(toCommands(ended('Complete'), ctx)).toEqual([])
    expect(toCommands({ kind: 'completeNotice', missionId: MID }, ctx)).toEqual([])
    expect(toCommands({ kind: 'awarded', amount: 5 }, ctx)).toEqual([])
  })

  it('maps an objective to objective.added', () => {
    const obj: ParsedLine = {
      kind: 'objective',
      event: { missionId: MID, scuAmount: 564, commodity: 'Potassium', destination: 'Stanton Gateway' }
    }
    expect(toCommands(obj, ctxWithHauling())).toEqual([
      { type: 'objective.added', origin: 'log', contractId: MID, commodity: 'Potassium', scuTotal: 564, rawDestination: 'Stanton Gateway' }
    ])
  })

  it('adds the marker position of a single pickup and dropoff to objective.added', () => {
    const lines = readFileSync(resolve(__dirname, '../../fixtures/logs/run-08.log'), 'utf8').split(/\r?\n/).filter(Boolean)
    const added = linesToCommands(lines, createLogContext()).filter((c) => c.type === 'objective.added')
    expect(added).toEqual([
      {
        type: 'objective.added', origin: 'log', contractId: expect.stringMatching(/^ad41986f/), commodity: 'Potassium', scuTotal: 420,
        rawDestination: 'Ruin Station above Pyro VI',
        logIndex: 0,
        destPos: { x: expect.any(Number), y: expect.any(Number), z: expect.closeTo(-100477.9, 0) },
        pickupLegs: [{ index: 0, pos: { x: expect.any(Number), y: expect.any(Number), z: expect.closeTo(17665446.1, 0) } }]
      }
    ])
  })

  it('adds one pickup leg per marker of a many-to-one contract', () => {
    const lines = readFileSync(resolve(__dirname, '../../fixtures/logs/run-09.log'), 'utf8').split(/\r?\n/).filter(Boolean)
    const first = linesToCommands(lines, createLogContext()).find((c) => c.type === 'objective.added' && c.contractId === MID)
    expect(first).toMatchObject({ destPos: { z: expect.closeTo(6727.8, 0) } })
    expect(first).toMatchObject({ pickupLegs: [{ index: 0, pos: expect.any(Object) }, { index: 1, pos: expect.any(Object) }] })
  })

  it.each([
    ['Complete', 'completed'],
    ['Abandon', 'abandoned'],
    ['Fail', 'failed'],
    ['Disconnect', 'failed']
  ] as const)('maps CompletionType %s to %s', (completion, status) => {
    expect(toCommands(ended(completion), ctxWithHauling())).toEqual([{ type: 'contract.ended', origin: 'log', id: MID, status }])
  })

  it('pays the award to the contract of the preceding completion notice, once', () => {
    const ctx = ctxWithHauling()
    expect(toCommands({ kind: 'completeNotice', missionId: MID }, ctx)).toEqual([])
    expect(ctx.lastCompletedId).toBe(MID)
    expect(toCommands({ kind: 'awarded', amount: 12500 }, ctx)).toEqual([{ type: 'contract.reward', origin: 'log', id: MID, amount: 12500 }])
    expect(ctx.lastCompletedId).toBeNull()
    expect(toCommands({ kind: 'awarded', amount: 12500 }, ctx)).toEqual([])
  })

  it('the end and the award carry the log time of their line (Polish 4: when it was paid)', () => {
    const ctx = ctxWithHauling()
    ctx.lastTimestamp = '2026-11-27T01:02:03.000Z'
    expect(toCommands(ended('Complete'), ctx)).toEqual([{ type: 'contract.ended', origin: 'log', id: MID, status: 'completed', at: '2026-11-27T01:02:03.000Z' }])
    toCommands({ kind: 'completeNotice', missionId: MID }, ctx)
    expect(toCommands({ kind: 'awarded', amount: 9 }, ctx)).toEqual([{ type: 'contract.reward', origin: 'log', id: MID, amount: 9, at: '2026-11-27T01:02:03.000Z' }])
  })

  it('credits an award only when it directly follows a hauling completion notice', () => {
    const other = '11111111-2222-3333-4444-555555555555'
    const notice = (id: string): ParsedLine => ({ kind: 'completeNotice', missionId: id })
    const award: ParsedLine = { kind: 'awarded', amount: 7 }

    let ctx = ctxWithHauling()
    toCommands(notice(MID), ctx)
    toCommands(notice(other), ctx)
    expect(toCommands(award, ctx)).toEqual([])

    ctx = ctxWithHauling()
    toCommands(notice(MID), ctx)
    toCommands({ kind: 'accepted', isHauling: false, event: { ...acceptedEvent, missionId: other } }, ctx)
    expect(toCommands(award, ctx)).toEqual([])

    ctx = ctxWithHauling()
    toCommands(notice(MID), ctx)
    expect(toCommands(award, ctx)).toEqual([{ type: 'contract.reward', origin: 'log', id: MID, amount: 7 }])
  })

  it('produces nothing for identity, marker and share lines', () => {
    const ctx = ctxWithHauling()
    const lines: ParsedLine[] = [
      { kind: 'identity', geid: '1', handle: 'PILOT_1' },
      { kind: 'marker', missionId: MID, generator: 'g', contractName: 'c' },
      { kind: 'share', event: { missionId: MID, kind: 'shared', actorId: '2' } }
    ]
    for (const p of lines) expect(toCommands(p, ctx)).toEqual([])
  })
})

describe('parse warning', () => {
  it('turns an unparseable contract event into a parse.warning with the line timestamp', () => {
    const line = `${TS}<EndMission> Ending mission for player but the shape changed`
    expect(parseLine(line, new Map<string, MarkerEntry>())).toBeNull()
    expect(looksLikeContractEvent(line)).toBe(true)
    expect(linesToCommands([line], createLogContext())).toEqual([
      { type: 'parse.warning', origin: 'log', line, at: '2026-05-14T14:13:37.114Z' }
    ])
  })

  it('stays silent for lines that are not contract events', () => {
    expect(linesToCommands([`${TS}<Whatever> hello`], createLogContext())).toEqual([])
  })

  const OTHER = '46eb1f4d-60a0-4dd4-b5a5-240ded093dd1'
  const objectiveLine = (text: string, missionId: string): string =>
    `${TS}<SHUDEvent_OnNotification> Added notification "New Objective: ${text}: " [71] to queue. New queue size: 2, ` +
    `MissionId: [${missionId}], ObjectiveId: [dropoff_bf000000-a47f-434d-ad6f-abd0a83c6d45_0] [Team_CoreGameplayFeatures][Missions][Comms]`

  it('ignores a Deliver objective it cannot parse when its mission is not a tracked hauling contract', () => {
    const line = objectiveLine('Deliver Data Drive', OTHER)
    expect(parseLine(line, new Map<string, MarkerEntry>())).toBeNull()
    expect(looksLikeContractEvent(line)).toBe(true)
    expect(linesToCommands([line], createLogContext())).toEqual([])
  })

  it('warns about a Deliver objective it cannot parse when its mission is a tracked hauling contract', () => {
    const line = objectiveLine('Deliver Data Drive', MID)
    expect(linesToCommands([line], ctxWithHauling())).toEqual([{ type: 'parse.warning', origin: 'log', line, at: '2026-05-14T14:13:37.114Z' }])
  })

  it('warns about a Deliver objective with no mission id at all', () => {
    const line = `${TS}<SHUDEvent_OnNotification> Added notification "New Objective: Deliver Data Drive: " [71] to queue. New queue size: 2`
    expect(linesToCommands([line], createLogContext())).toMatchObject([{ type: 'parse.warning', line }])
  })

  it('still parses a normal SCU objective of a tracked contract', () => {
    const line = objectiveLine('Deliver 0/64 SCU of Iron to Ruin Station', MID)
    expect(linesToCommands([line], ctxWithHauling())).toMatchObject([{ type: 'objective.added', contractId: MID, scuTotal: 64 }])
  })

  it('still warns about an unparseable Contract Accepted line whatever its mission', () => {
    const line = `${TS}<SHUDEvent_OnNotification> Added notification "Contract Accepted: the shape changed`
    expect(parseLine(line, new Map<string, MarkerEntry>())).toBeNull()
    expect(linesToCommands([line], createLogContext())).toMatchObject([{ type: 'parse.warning', line }])
  })
})

describe('log context', () => {
  const accept =
    `${TS}<SHUDEvent_OnNotification> Added notification "Contract Accepted:  Haul Cargo: " [3] to queue. ` +
    `New queue size: 1, MissionId: [${MID}], ObjectiveId: []`
  const bare = accept.replace(TS, '')

  it('keeps markers across calls so line-by-line tailing sees the generator', () => {
    const ctx = createLogContext()
    const marker =
      `${TS}<CLocalMissionPhaseMarker::CreateMarker> Creating objective marker: missionId [${MID}], ` +
      'generator name [Some_Hauling], contract [X], contractDefinitionId[d]'
    linesToCommands([marker], ctx)
    expect(ctx.markers.get(MID)?.generator).toBe('Some_Hauling')
    expect(linesToCommands([accept], ctx)).toMatchObject([{ type: 'contract.accepted', id: MID }])
  })

  it('is deterministic for lines without a timestamp', () => {
    const first = linesToCommands([bare], createLogContext())
    expect(first).toMatchObject([{ acceptedAt: '1970-01-01T00:00:00.000Z' }])
    expect(linesToCommands([bare], createLogContext())).toEqual(first)
    const ctx = createLogContext()
    expect(linesToCommands([accept, bare.replace('Haul Cargo', 'Haul More')], ctx)[1]).toMatchObject({ acceptedAt: '2026-05-14T14:13:37.114Z' })
  })
})

describe('resync is idempotent', () => {
  const dir = resolve(__dirname, '../../fixtures/logs')
  const files = readdirSync(dir).filter((f) => f.endsWith('.log'))

  function pass(state: AppState, lines: string[]): AppState {
    let s = state
    for (const cmd of linesToCommands(lines, createLogContext())) {
      const r = applyCommand(s, cmd, ref, NOW)
      if (!r.ok) throw new Error(`${cmd.type}: ${r.error}`)
      s = r.state
    }
    return s
  }

  it.each(files)('%s: a second pass leaves the state unchanged', (file) => {
    const lines = readFileSync(resolve(dir, file), 'utf8').split(/\r?\n/).filter(Boolean)
    const once = pass(emptyState(), lines)
    expect(Object.keys(once.contracts).length).toBeGreaterThan(0)
    expect(pass(once, lines)).toEqual(once)
  })
})
