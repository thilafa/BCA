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
