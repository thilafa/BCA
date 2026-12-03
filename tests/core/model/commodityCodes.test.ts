import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { codeOf, commodityCodes, commodityKey, UNKNOWN_MARK } from '../../../src/core/model/commodityCodes'
import type { Contract, ContractStatus } from '../../../src/core/model/types'
import { objective } from '../../builders'

// Cargo marks: every commodity of the run gets a 2-character mark, handed out in contract order so a mark on screen
// never changes while the run lasts.

interface Spec {
  id: string
  commodities: string[]
  acceptedAt?: string
  status?: ContractStatus
}

const contract = ({ id, commodities, acceptedAt = '2026-12-03T10:00:00.000Z', status = 'active' }: Spec): Contract => ({
  id,
  title: id,
  status,
  origin: 'log',
  acceptedAt,
  reward: null,
  maxBoxSize: null,
  objectives: commodities.map((commodity, i) => objective({ id: `${id}:${i}`, scuTotal: 8, commodity })),
  provenance: {},
  conflicts: []
})

const stateOf = (...specs: Spec[]): { contracts: Record<string, Contract> } => ({ contracts: Object.fromEntries(specs.map((s) => [s.id, contract(s)])) })
const marks = (...commodities: string[]): string[] => {
  const codes = commodityCodes(stateOf({ id: 'C1', commodities }))
  return commodities.map((c) => codeOf(codes, c))
}

describe('commodityCodes', () => {
  it('two or more words: the initials of the first two', () => {
    expect(marks('Pressurized Ice', 'Agricium (Ore)', 'Revenant Tree Pollen')).toEqual(['PI', 'AO', 'RT'])
  })

  it('one word: its first two letters, upper case', () => {
    expect(marks('Scrap', 'gold')).toEqual(['SC', 'GO'])
  })

  it('only A–Z letters count, and words split on anything that is not a letter or digit', () => {
    expect(marks("E'tam", 'Year-Of-The-Pig', '(Raw) Ice')).toEqual(['ET', 'YO', 'RI'])
  })

  it('a taken mark: the first letter with each later letter of the name, in order', () => {
    expect(marks('Processed Food', 'Pressurized Fuel')).toEqual(['PF', 'PR'])
    // PF, PR and PE are taken: P with the next free later letter
    expect(marks('Processed Food', 'Pressurized Fuel', 'Pe Fa', 'Pf')).toEqual(['PF', 'PR', 'PE', 'P2'])
    expect(marks('Scrap', 'Scrap Metal', 'Scm')).toEqual(['SC', 'SM', 'S2'])
  })

  it('no later letter free: the first letter with a digit 2…9', () => {
    expect(marks('Aa', 'Aaa', 'Aaaa')).toEqual(['AA', 'A2', 'A3'])
  })

  it('nothing of its own left: any free pair, so every name still gets a unique mark', () => {
    const names = ['Aa', ...Array.from({ length: 9 }, (_, i) => 'A'.repeat(i + 3))]
    const got = marks(...names)
    expect(got.slice(0, 9)).toEqual(['AA', 'A2', 'A3', 'A4', 'A5', 'A6', 'A7', 'A8', 'A9'])
    expect(got[9]).toBe('AB')
    // a name with no letter at all has no first letter to build on
    expect(marks('2049')).toEqual(['AA'])
  })

  it('the name is trimmed and compared case-insensitively: one commodity, one mark', () => {
    const codes = commodityCodes(stateOf({ id: 'C1', commodities: ['Pressurized Ice', ' pressurized ice ', 'PRESSURIZED ICE'] }))
    expect(codes.size).toBe(1)
    expect(codeOf(codes, 'pressurized ICE')).toBe('PI')
    expect(codeOf(codes, '  Pressurized Ice')).toBe('PI')
    expect(commodityKey(' Pressurized Ice ')).toBe(commodityKey('pressurized ice'))
  })

  it('an empty name, or one the map does not have, gets ??', () => {
    const codes = commodityCodes(stateOf({ id: 'C1', commodities: ['', '   ', 'Gold'] }))
    expect(codes.size).toBe(1)
    expect(codeOf(codes, '')).toBe(UNKNOWN_MARK)
    expect(codeOf(codes, '  ')).toBe('??')
    expect(codeOf(codes, 'Iron')).toBe('??')
    expect(codeOf(new Map(), 'Gold')).toBe('??')
  })

  it('contracts in accepted order (then id), objectives in their own: first come, first served', () => {
    const codes = commodityCodes(
      stateOf(
        { id: 'C9', commodities: ['Pressurized Fuel'], acceptedAt: '2026-12-03T12:00:00.000Z' },
        { id: 'C2', commodities: ['Processed Food', 'Pf'], acceptedAt: '2026-12-03T11:00:00.000Z' },
        { id: 'C1', commodities: ['Pa Fb'], acceptedAt: '2026-12-03T11:00:00.000Z' }
      )
    )
    expect([...codes.values()]).toEqual(['PF', 'PR', 'P2', 'PE'])
    expect(codeOf(codes, 'Pa Fb')).toBe('PF')
    expect(codeOf(codes, 'Processed Food')).toBe('PR')
    expect(codeOf(codes, 'Pf')).toBe('P2')
    expect(codeOf(codes, 'Pressurized Fuel')).toBe('PE')
  })

  it('a contract accepted later leaves the marks already handed out unchanged', () => {
    const first: Spec = { id: 'C1', commodities: ['Pressurized Fuel', 'Scrap'], acceptedAt: '2026-12-03T10:00:00.000Z' }
    const before = commodityCodes(stateOf(first))
    const after = commodityCodes(stateOf(first, { id: 'C0', commodities: ['Processed Food', 'Scrap Metal', 'Pressurized Fuel'], acceptedAt: '2026-12-03T10:05:00.000Z' }))
    for (const [key, code] of before) expect(after.get(key)).toBe(code)
    expect([...after.values()].slice(0, before.size)).toEqual([...before.values()])
    expect(codeOf(after, 'Processed Food')).toBe('PR')
  })

  it('a contract that ended keeps its marks, whatever its status', () => {
    const second: Spec = { id: 'C2', commodities: ['Pressurized Fuel'], acceptedAt: '2026-12-03T11:00:00.000Z' }
    const active = commodityCodes(stateOf({ id: 'C1', commodities: ['Processed Food'] }, second))
    for (const status of ['completed', 'abandoned', 'failed'] as const) {
      const ended = commodityCodes(stateOf({ id: 'C1', commodities: ['Processed Food'], status }, second))
      expect([...ended]).toEqual([...active])
    }
  })

  it('the same contracts give the same map', () => {
    const state = stateOf({ id: 'C1', commodities: ['Processed Food', 'Pressurized Fuel', 'Scrap'] }, { id: 'C2', commodities: ['Gold', 'Golden Medmon'] })
    expect([...commodityCodes(state)]).toEqual([...commodityCodes(structuredClone(state))])
  })

  it('every commodity of the reference data in one map: as many unique 2-character marks as names', () => {
    const file = JSON.parse(readFileSync(resolve(import.meta.dirname, '../../../data/reference/commodities.json'), 'utf8')) as { commodities: { name: string }[] }
    const names = file.commodities.map((c) => c.name)
    expect(names).toHaveLength(205)
    const sweep = (order: string[]): void => {
      const codes = commodityCodes(stateOf({ id: 'C1', commodities: order }))
      expect(codes.size).toBe(names.length)
      const all = order.map((n) => codeOf(codes, n))
      expect(new Set(all).size).toBe(names.length)
      for (const code of all) expect(code).toMatch(/^[A-Z][A-Z2-9]$/)
    }
    sweep(names)
    sweep([...names].reverse())
    // one commodity per contract, as a long run would have them
    const codes = commodityCodes(stateOf(...names.map((n, i) => ({ id: `C${i}`, commodities: [n], acceptedAt: new Date(Date.UTC(2026, 11, 3, 0, i)).toISOString() }))))
    expect(new Set(codes.values()).size).toBe(names.length)
  })
})
