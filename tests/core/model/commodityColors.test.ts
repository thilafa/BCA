import { describe, expect, it } from 'vitest'
import { colorOf, commodityColors } from '../../../src/core/model/commodityColors'
import { commodityCodes } from '../../../src/core/model/commodityCodes'
import type { Contract, ContractStatus } from '../../../src/core/model/types'
import { objective } from '../../builders'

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

const colorsOf = (...specs: Spec[]) => commodityColors(commodityCodes({ contracts: Object.fromEntries(specs.map((s) => [s.id, contract(s)])) }))

describe('commodityColors', () => {
  it('hands out 1, 2, 3 in mark order: the contract accepted first gets colour 1', () => {
    const colors = colorsOf({ id: 'B', commodities: ['Gold'], acceptedAt: '2026-12-03T11:00:00.000Z' }, { id: 'A', commodities: ['Iron', 'Copper'] })
    expect(colorOf(colors, 'Iron')).toBe(1)
    expect(colorOf(colors, 'Copper')).toBe(2)
    expect(colorOf(colors, 'Gold')).toBe(3)
  })

  it('a contract accepted later never changes a colour already handed out', () => {
    const before = colorsOf({ id: 'A', commodities: ['Iron', 'Copper'] })
    const after = colorsOf({ id: 'A', commodities: ['Iron', 'Copper'] }, { id: 'B', commodities: ['Gold'], acceptedAt: '2026-12-03T11:00:00.000Z' })
    for (const name of ['Iron', 'Copper']) expect(colorOf(after, name)).toBe(colorOf(before, name))
    expect(colorOf(after, 'Gold')).toBe(3)
  })

  it('a finished contract keeps its commodity colour until ARCHIVE RUN (it stays in state.contracts)', () => {
    const colors = colorsOf({ id: 'A', commodities: ['Iron'], status: 'completed' as ContractStatus }, { id: 'B', commodities: ['Gold'], acceptedAt: '2026-12-03T11:00:00.000Z' })
    expect(colorOf(colors, 'Iron')).toBe(1)
    expect(colorOf(colors, 'Gold')).toBe(2)
  })

  it('the 13th commodity wraps to colour 1', () => {
    const names = Array.from({ length: 13 }, (_, i) => `Commodity${String.fromCharCode(65 + i)}`)
    const colors = colorsOf({ id: 'A', commodities: names })
    expect(colorOf(colors, names[11]!)).toBe(12)
    expect(colorOf(colors, names[12]!)).toBe(1)
  })

  it('colorOf folds case and spaces like codeOf; an unknown or empty name is null', () => {
    const colors = colorsOf({ id: 'A', commodities: ['Pressurized Ice'] })
    expect(colorOf(colors, '  PRESSURIZED ice ')).toBe(1)
    expect(colorOf(colors, 'Gold')).toBeNull()
    expect(colorOf(colors, '')).toBeNull()
  })
})
