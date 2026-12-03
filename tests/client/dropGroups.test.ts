import { describe, expect, it } from 'vitest'
import {
  dropLetters,
  groupByContract,
  groupByDestination,
  groupCheck,
  holdLetters,
  letterAt,
  letterOf,
  sizeSummary,
  toggleGroup,
  UNKNOWN_LETTER
} from '../../src/client/components/hold/dropGroups'
import type { BoxInfo } from '../../src/client/components/hold/stopView'

const row = (id: string, size: number, destId: string | null, contractId = 'C1', contract = 'CX-1'): BoxInfo => ({
  id, objectiveId: `${contractId}:0`, contractId, size, commodity: 'Agricium', contract, destination: destId === null ? null : destId.toUpperCase(), destId
})
const stop = (locationId: string, drops: number) => ({ locationId, drops: Array.from({ length: drops }, () => ({})) as never[] })

describe('letters', () => {
  it('A, B, C… then AA, AB after Z', () => {
    expect([0, 1, 2, 25, 26, 27, 51, 52].map(letterAt)).toEqual(['A', 'B', 'C', 'Z', 'AA', 'AB', 'AZ', 'BA'])
  })

  it('letters destinations in the order the route drops at them; a stop with only pickups gets none; a revisit keeps its first letter', () => {
    const letters = dropLetters([stop('tressler', 0), stop('seraphim', 1), stop('baijini', 2), stop('seraphim', 1)])
    expect([...letters]).toEqual([['seraphim', 'A'], ['baijini', 'B']])
  })

  it('holdLetters: the route\'s drops, then the other destinations of boxes in the hold by name (a box without one adds none)', () => {
    const names: Record<string, string> = { zeta: 'Zeta', alpha: 'Alpha', seraphim: 'Seraphim' }
    const letters = holdLetters([stop('seraphim', 1)], [{ destId: 'zeta' }, { destId: null }, { destId: 'alpha' }, { destId: 'seraphim' }], (id) => names[id]!)
    expect([...letters]).toEqual([['seraphim', 'A'], ['alpha', 'B'], ['zeta', 'C']])
  })

  it('destinations on view the route never drops at follow, by name; an unknown destination is ?', () => {
    const letters = dropLetters([stop('seraphim', 1)], [{ id: 'zeta', name: 'Zeta' }, { id: 'alpha', name: 'Alpha' }, { id: 'seraphim', name: 'Seraphim' }])
    expect([...letters]).toEqual([['seraphim', 'A'], ['alpha', 'B'], ['zeta', 'C']])
    expect(letterOf(letters, null)).toBe(UNKNOWN_LETTER)
    expect(letterOf(letters, 'nowhere')).toBe(UNKNOWN_LETTER)
    expect(letterOf(letters, 'zeta')).toBe('C')
  })
})

describe('sizeSummary', () => {
  it('counts per size, largest first, SCU on the first only, then the total and the box count', () => {
    expect(sizeSummary([4, 24, 8, 24, 24, 4, 24])).toBe('4× 24 SCU · 1× 8 · 2× 4 = 112 SCU · 7 BOXES')
    expect(sizeSummary([8])).toBe('1× 8 SCU = 8 SCU · 1 BOX')
  })
})

describe('grouping', () => {
  const letters = dropLetters([stop('seraphim', 1), stop('baijini', 1)])

  it('one group per destination, in letter order, boxes in list order; unknown destinations last', () => {
    const rows = [row('a', 16, 'baijini'), row('b', 8, 'seraphim'), row('c', 16, null), row('d', 4, 'baijini'), row('e', 8, 'seraphim')]
    const groups = groupByDestination(rows, letters)
    expect(groups.map((g) => [g.letter, g.destId, g.rows.map((r) => r.id)])).toEqual([
      ['A', 'seraphim', ['b', 'e']],
      ['B', 'baijini', ['a', 'd']],
      [UNKNOWN_LETTER, null, ['c']]
    ])
    expect(groups[1]).toMatchObject({ destination: 'BAIJINI', contract: null, summary: '1× 16 SCU · 1× 4 = 20 SCU · 2 BOXES', scu: 20 })
  })

  it('UNLOAD: one group per contract, in the order their first box is pulled, lettered by destination', () => {
    const rows = [row('x1', 16, 'seraphim', 'C2', 'CX-2'), row('y1', 8, 'seraphim'), row('x2', 16, 'seraphim', 'C2', 'CX-2')]
    const groups = groupByContract(rows, letters)
    expect(groups.map((g) => [g.letter, g.contract, g.rows.map((r) => r.id)])).toEqual([
      ['A', 'CX-2', ['x1', 'x2']],
      ['A', 'CX-1', ['y1']]
    ])
  })
})

describe('group checks', () => {
  it('all, some or none of the group ticked', () => {
    const checked = new Set(['a', 'b'])
    expect(groupCheck(['a', 'b'], checked)).toBe('all')
    expect(groupCheck(['a', 'c'], checked)).toBe('some')
    expect(groupCheck(['c', 'd'], checked)).toBe('none')
  })

  it('a group check ticks the whole group unless it is all ticked, then unticks it; other boxes stay', () => {
    expect(toggleGroup(['x', 'a'], ['a', 'b'])).toEqual(['x', 'a', 'b'])
    expect(toggleGroup(['x', 'a', 'b'], ['a', 'b'])).toEqual(['x'])
    expect(toggleGroup([], ['a', 'b'])).toEqual(['a', 'b'])
  })
})
