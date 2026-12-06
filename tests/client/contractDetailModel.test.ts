import { describe, expect, it } from 'vitest'
import type { Command } from '@core/model/commands'
import type { Contract } from '@core/model/types'
import { draftTotals, drawerCommands, emptyFields, fieldProblems, initialDrafts, overTotalMessage, sourceTag, type FieldDrafts } from '../../src/client/components/manifest/contractDetailModel'
import { contract } from './bcaFixtures'

const AT = '2026-12-06T12:00:00.000Z'
const TRESSLER = 'tressler'
const SERAPHIM = 'seraphim'

/** the fixture contract C1: Agricium 64 SCU, Port Tressler -> Seraphim, reward 210000, max box 16 */
const fixture = (): Contract => contract()
const OBJ = 'C1:0'
const none = { collected: {} }
const send = (c: Contract, fields: FieldDrafts): Command[] => drawerCommands(c, none, initialDrafts(c), fields)
const objFields = (o: FieldDrafts['objectives'][string]): FieldDrafts => ({ objectives: { [OBJ]: o } })

describe('drawerCommands: contract fields', () => {
  const c = fixture()

  it('sends nothing for untouched drafts', () => {
    expect(send(c, emptyFields())).toEqual([])
  })

  it.each([
    ['title', { objectives: {}, title: 'Other' }, 'Other'],
    ['reward', { objectives: {}, reward: 2000 }, 2000],
    ['maxBoxSize', { objectives: {}, maxBoxSize: 8 }, 8]
  ] as const)('%s alone is one field.edit', (field, fields, value) => {
    expect(send(c, fields)).toEqual([{ type: 'field.edit', origin: 'user', contractId: 'C1', objectiveId: null, field, value }])
  })

  it('a value typed back to the live one sends nothing; a cleared reward (null) sends nothing', () => {
    expect(send(c, { objectives: {}, title: c.title, reward: 210000 })).toEqual([])
    expect(send(c, { objectives: {}, reward: null })).toEqual([])
  })
})

describe('drawerCommands: objective fields', () => {
  const c = fixture()

  it('commodity, destination and scuTotal each yield one field.edit with the objective id', () => {
    expect(send(c, objFields({ commodity: 'Waste' }))).toEqual([{ type: 'field.edit', origin: 'user', contractId: 'C1', objectiveId: OBJ, field: 'commodity', value: 'Waste' }])
    expect(send(c, objFields({ destination: TRESSLER }))).toEqual([{ type: 'field.edit', origin: 'user', contractId: 'C1', objectiveId: OBJ, field: 'destination', value: TRESSLER }])
    expect(send(c, objFields({ scuTotal: 70 }))).toEqual([{ type: 'field.edit', origin: 'user', contractId: 'C1', objectiveId: OBJ, field: 'scuTotal', value: 70 }])
  })

  it('unchanged values and a cleared destination send nothing', () => {
    expect(send(c, objFields({ commodity: 'Agricium', scuTotal: 64, destination: SERAPHIM }))).toEqual([])
    expect(send(c, objFields({ destination: null }))).toEqual([])
  })

  it('never emits a value the reducer refuses: blank title or commodity, an SCU total under 1, NaN, a bad reward', () => {
    expect(send(c, { objectives: {}, title: '' })).toEqual([])
    expect(send(c, { objectives: {}, title: '   ' })).toEqual([])
    expect(send(c, { objectives: {}, reward: Number.NaN })).toEqual([])
    expect(send(c, objFields({ commodity: '' }))).toEqual([])
    expect(send(c, objFields({ commodity: '  ' }))).toEqual([])
    for (const scuTotal of [0, -4, 2.5, Number.NaN]) expect(send(c, objFields({ scuTotal }))).toEqual([])
  })

  it('names what blocks APPLY: blank title, blank commodity, SCU total under 1', () => {
    expect(fieldProblems(c, emptyFields())).toEqual({ title: null, objectives: {} })
    expect(fieldProblems(c, { title: ' ', objectives: { [OBJ]: { commodity: '', scuTotal: Number.NaN } } })).toEqual({
      title: 'TITLE CANNOT BE EMPTY',
      objectives: { [OBJ]: { commodity: 'COMMODITY CANNOT BE EMPTY', scuTotal: 'SCU TOTAL MUST BE MORE THAN 0' } }
    })
    expect(fieldProblems(c, objFields({ commodity: 'Gold', scuTotal: 0 }))).toEqual({ title: null, objectives: { [OBJ]: { commodity: null, scuTotal: 'SCU TOTAL MUST BE MORE THAN 0' } } })
  })

  it('orders contract fields, commodity/destination, scuTotal increases, legs, scuTotal decreases', () => {
    const fields: FieldDrafts = { objectives: { [OBJ]: { commodity: 'Waste', destination: TRESSLER, scuTotal: 70 } }, title: 'Other' }
    const drafts = initialDrafts(c)
    drafts[OBJ]!.legs[0] = { ...drafts[OBJ]!.legs[0]!, scu: 70, scuEdited: true }
    const types = drawerCommands(c, none, drafts, fields).map((x) => (x.type === 'field.edit' ? x.field : x.type))
    expect(types).toEqual(['title', 'commodity', 'destination', 'scuTotal', 'leg.setScu'])
  })
})

describe('drafted scuTotal in the totals', () => {
  const o = fixture().objectives[0]!
  const legs = initialDrafts(fixture())[OBJ]!.legs

  it('overTotalMessage judges the amounts against the drafted total', () => {
    const known = [{ scu: 64 }]
    expect(overTotalMessage(o, known)).toBeNull()
    expect(overTotalMessage(o, known, 20)).toBe('MORE THAN THE CONTRACT TOTAL (20 SCU)')
    expect(overTotalMessage(o, [{ scu: 70 }], 70)).toBeNull()
  })

  it('draftTotals estimates against the drafted total', () => {
    const unknown = [{ ...legs[0]!, scu: null, source: 'user' as const }]
    expect(draftTotals(o, unknown, { collected: {}, delivered: {} }).estimated).toBe(64)
    expect(draftTotals(o, unknown, { collected: {}, delivered: {} }, 70).estimated).toBe(70)
  })
})

describe('sourceTag', () => {
  const base = (provenance: Contract['provenance'], reads?: Contract['reads']): Contract => ({ ...fixture(), provenance, ...(reads && { reads }) })
  const LATER = '2026-12-06T13:00:00.000Z'

  it('log origin is LOG', () => {
    expect(sourceTag(base({ title: { origin: 'log', at: AT } }), 'title')).toBe('LOG')
  })
  it('reader origin is READ', () => {
    expect(sourceTag(base({ title: { origin: 'reader', at: AT } }), 'title')).toBe('READ')
  })
  it('a user stamp at a linked read appliedAt is READ', () => {
    expect(sourceTag(base({ title: { origin: 'user', at: AT } }, [{ id: 'R1', appliedAt: AT }]), 'title')).toBe('READ')
  })
  it('a user stamp at any other time is EDITED', () => {
    expect(sourceTag(base({ title: { origin: 'user', at: LATER } }, [{ id: 'R1', appliedAt: AT }]), 'title')).toBe('EDITED')
    expect(sourceTag(base({ title: { origin: 'user', at: AT } }), 'title')).toBe('EDITED')
  })
  it('no provenance is null', () => {
    expect(sourceTag(base({}), 'title')).toBeNull()
  })
})
