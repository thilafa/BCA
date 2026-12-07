import { describe, expect, it } from 'vitest'
import type { PastAfter, PastLine } from '@core/model/pastStops'
import { afterText, lineText } from '../../src/client/components/route/pastStopText'
import { LOCATIONS } from './bcaFixtures'

const byId = new Map(LOCATIONS.map((l) => [l.id, l]))
const local = (h: number, m: number): string => new Date(2026, 11, 7, h, m).toISOString()

const line = (over: Partial<PastLine> = {}): PastLine => ({
  side: 'pick',
  contractId: 'C1',
  objectiveId: 'C1:0',
  commodity: 'Agricium',
  scu: 32,
  boxes: 2,
  other: 'tressler',
  ...over
})

const after = (over: Partial<PastAfter> = {}): PastAfter => ({
  objectiveId: 'C1:0',
  commodity: 'Agricium',
  pickedHereScu: 32,
  pickedTotalScu: 32,
  delivered: [],
  aboardScu: 0,
  ...over
})

describe('lineText', () => {
  it('a pick names where it goes', () => {
    expect(lineText(line(), byId)).toBe('32 SCU · 2 BOXES → PORT TRESSLER')
  })

  it('a drop names where it came from', () => {
    expect(lineText(line({ side: 'drop', other: 'everus' }), byId)).toBe('32 SCU · 2 BOXES · FROM EVERUS HARBOR')
  })

  it('an unknown other place reads UNKNOWN PLACE', () => {
    expect(lineText(line({ other: null }), byId)).toBe('32 SCU · 2 BOXES → UNKNOWN PLACE')
    expect(lineText(line({ side: 'drop', other: null }), byId)).toBe('32 SCU · 2 BOXES · FROM UNKNOWN PLACE')
  })

  it('one box is 1 BOX', () => {
    expect(lineText(line({ scu: 16, boxes: 1 }), byId)).toBe('16 SCU · 1 BOX → PORT TRESSLER')
  })
})

describe('afterText', () => {
  it('a whole delivery names the place and clock', () => {
    const a = after({ delivered: [{ place: 'tressler', at: local(13, 44), scu: 32, boxes: 2 }] })
    expect(afterText(a, 'AG', byId)).toBe('AG DELIVERED AT PORT TRESSLER 13:44')
  })

  it('a partial objective says how much of it', () => {
    const a = after({ pickedTotalScu: 64, delivered: [{ place: 'tressler', at: local(13, 44), scu: 32, boxes: 2 }] })
    expect(afterText(a, 'AG', byId)).toBe('AG: 32 OF 64 SCU DELIVERED AT PORT TRESSLER 13:44')
  })

  it('nothing delivered with cargo aboard is STILL ABOARD', () => {
    expect(afterText(after({ commodity: 'Stims', aboardScu: 32 }), 'ST', byId)).toBe('ST STILL ABOARD')
  })

  it('nothing delivered and nothing aboard is NO LONGER ABOARD', () => {
    expect(afterText(after(), 'AG', byId)).toBe('AG NO LONGER ABOARD')
  })

  it('a partial delivery with SCU still aboard says how much is still aboard', () => {
    const a = after({ pickedTotalScu: 64, pickedHereScu: 64, aboardScu: 32, delivered: [{ place: 'tressler', at: local(13, 44), scu: 32, boxes: 2 }] })
    expect(afterText(a, 'AG', byId)).toBe('AG: 32 OF 64 SCU DELIVERED AT PORT TRESSLER 13:44 · 32 SCU STILL ABOARD')
  })

  it('several deliveries are joined', () => {
    const a = after({
      pickedTotalScu: 64,
      pickedHereScu: 64,
      delivered: [
        { place: 'tressler', at: local(13, 44), scu: 32, boxes: 2 },
        { place: null, at: local(14, 5), scu: 32, boxes: 2 }
      ]
    })
    expect(afterText(a, 'AG', byId)).toBe('AG: 32 OF 64 SCU DELIVERED AT PORT TRESSLER 13:44 · AG: 32 OF 64 SCU DELIVERED AT UNKNOWN PLACE 14:05')
  })
})
