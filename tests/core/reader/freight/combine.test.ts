// Combining the tiles with the terminal's totals (Polish 2 §4.4), on the owner's five shots as ground truth. The
// totals only check the tiles: they never fill in a size or a count, and a passing check never makes an unsure
// tile sure (fix round 1, C1/I1/I2).
import { describe, expect, it } from 'vitest'
import { combineFreight } from '@core/reader/freight/combine'
import { freightRead } from './freightFixtures'

const byGroup = (ids: (string | null)[]) => (g: number) => ids[g] ?? null

describe('combineFreight', () => {
  it('25: one contract in the warehouse, X1 × 24 + X8 × 32 = 280 SCU', () => {
    const read = freightRead([{ title: 'GASLIGHT', tiles: [[1, 24], [8, 32]] }])
    const { shares, mismatches } = combineFreight(read, byGroup(['C1']))
    expect(shares).toEqual([{ key: 'C1', contractId: 'C1', groups: [0], elevatorScu: 0, warehouseScu: 280, scu: 280, uncertain: false, alternatives: [] }])
    expect(mismatches).toEqual([])
  })

  it('27: 263/896 agrees with 8 × 32 + 2 + 1 + 4, but an unsure size stays unsure', () => {
    const read = freightRead([{ panel: 'elevator', title: 'GASLIGHT', tiles: [[8, 32], [1, 2, false], [1, 1], [1, 4]] }], { elevator: { used: 263 } })
    const { shares, elevatorItems, mismatches } = combineFreight(read, byGroup(['C1']))
    expect(elevatorItems).toBe(263)
    expect(mismatches).toEqual([])
    expect(shares[0]).toMatchObject({ elevatorScu: 263, warehouseScu: 0, scu: 263, uncertain: true })
  })

  it('27 with every size sure: clean', () => {
    const read = freightRead([{ panel: 'elevator', title: 'GASLIGHT', tiles: [[8, 32], [1, 2], [1, 1], [1, 4]] }], { elevator: { used: 263 } })
    expect(combineFreight(read, byGroup(['C1'])).shares[0]).toMatchObject({ scu: 263, uncertain: false })
  })

  it('a single contract whose tiles disagree with the elevator: the tile sum is prefilled, the elevator offered, amber', () => {
    const read = freightRead([{ panel: 'elevator', title: 'GASLIGHT', tiles: [[8, 32], [1, 16]] }], { elevator: { used: 263 } })
    const { shares, mismatches } = combineFreight(read, byGroup(['C1']))
    expect(shares[0]).toMatchObject({ elevatorScu: 272, scu: 272, uncertain: true, alternatives: [{ label: 'ELEVATOR', scu: 263 }] })
    expect(mismatches).toEqual(['THE ELEVATOR SHOWS 263 SCU, THE TILES ADD UP TO 272'])
  })

  it('sizes not told are never filled in from the elevator', () => {
    const read = freightRead([{ panel: 'elevator', title: 'GASLIGHT', tiles: [[8, 32], [1, null], [2, null]] }], { elevator: { used: 263 } })
    const { shares, mismatches } = combineFreight(read, byGroup(['C1']))
    expect(shares[0]).toMatchObject({ elevatorScu: null, scu: null, uncertain: true, alternatives: [] })
    expect(mismatches).toEqual([])
  })

  it('a missing count is never worked out from a total', () => {
    const read = freightRead([{ panel: 'elevator', title: 'GASLIGHT', tiles: [[null, 32, true, true], [1, 2], [1, 1], [1, 4]] }], { elevator: { used: 263 } })
    expect(combineFreight(read, byGroup(['C1'])).shares[0]).toMatchObject({ scu: null, uncertain: true })
  })

  it('the elevator holding cargo whose tiles were not read is a mismatch; its total is offered, not used', () => {
    const read = freightRead([{ title: 'GASLIGHT', tiles: [[1, 24]] }], { elevator: { used: 256 } })
    const { shares, mismatches } = combineFreight(read, byGroup(['C1']))
    expect(shares[0]).toMatchObject({ elevatorScu: 0, warehouseScu: 24, scu: 24, uncertain: true, alternatives: [{ label: 'ELEVATOR', scu: 280 }] })
    expect(mismatches).toEqual(['THE ELEVATOR HOLDS 256 SCU NOT READ'])
  })

  it('an unread CAPACITY is unknown, never 0: no elevator check', () => {
    const unread = freightRead([{ panel: 'elevator', title: 'GASLIGHT', tiles: [[1, 24]] }], { elevator: { used: null } })
    expect(combineFreight(unread, byGroup(['C1'])).elevatorItems).toBeNull()
    // the warehouse selection's SCU unread while something may be selected: the elevator's items are unknown
    const selection = freightRead([{ panel: 'elevator', title: 'GASLIGHT', tiles: [[1, 24]] }], { elevator: { used: 300 }, warehouse: { used: null, selected: null } })
    const totals = combineFreight(selection, byGroup(['C1']))
    expect(totals.elevatorItems).toBeNull()
    expect(totals.mismatches).toEqual([])
  })

  it('an elevator showing less than the warehouse selection is a mismatch, not 0', () => {
    const read = freightRead([{ title: 'GASLIGHT', tiles: [[1, 24]] }], { elevator: { used: 100 }, warehouse: { used: 440 } })
    const totals = combineFreight(read, byGroup(['C1']))
    expect(totals.elevatorItems).toBeNull()
    expect(totals.mismatches).toEqual(['THE ELEVATOR RULE DOES NOT HOLD (100 SCU ON THE ELEVATOR, 440 SELECTED)'])
    expect(totals.shares[0]!.uncertain).toBe(true)
  })

  it('28: two contracts in the warehouse, each its own tiles: 5 × 32 + 16 and 8 + 8 × 32', () => {
    const read = freightRead([
      { title: 'DUDLEY', tiles: [[5, 32], [1, 16]] },
      { title: 'PATCH CITY', tiles: [[1, 8], [8, 32]] }
    ])
    const { shares } = combineFreight(read, byGroup(['D', 'P']))
    expect(shares.map((s) => [s.contractId, s.scu, s.uncertain])).toEqual([
      ['D', 176, false],
      ['P', 264, false]
    ])
  })

  it('29: the Dudley tile with no digit stays unknown; Patch City is unaffected', () => {
    const read = freightRead(
      [
        { title: 'DUDLEY', tiles: [[5, 32], [null, 16, true, true]] },
        { title: 'PATCH CITY', tiles: [[1, 8], [8, 32]] }
      ],
      { warehouse: { used: 440 }, elevator: { used: 440 } }
    )
    const totals = combineFreight(read, byGroup(['D', 'P']))
    expect(totals.elevatorItems).toBe(0)
    expect(totals.shares.map((s) => [s.scu, s.uncertain])).toEqual([
      [null, true],
      [264, false]
    ])
    expect(totals.mismatches).toEqual([])
  })

  it('a matching selection total never makes unsure tiles sure (two errors can cancel out across contracts)', () => {
    // A's 1 SCU read as 8 and B's 8 SCU read as 1: the total still matches
    const read = freightRead(
      [
        { title: 'A', tiles: [[1, 8, false]] },
        { title: 'B', tiles: [[1, 1, false]] }
      ],
      { warehouse: { selected: 2, used: 9 }, elevator: { used: 9 } }
    )
    const totals = combineFreight(read, byGroup(['A', 'B']))
    expect(totals.mismatches).toEqual([])
    expect(totals.shares.map((s) => s.uncertain)).toEqual([true, true])
  })

  it('every tile selected and a different total is a mismatch for the warehouse contracts', () => {
    const read = freightRead(
      [
        { title: 'DUDLEY', tiles: [[5, 32], [1, 8]] },
        { title: 'PATCH CITY', tiles: [[1, 8], [8, 32]] }
      ],
      { warehouse: { selected: 4, used: 440 }, elevator: { used: 440 } }
    )
    const totals = combineFreight(read, byGroup(['D', 'P']))
    expect(totals.mismatches).toEqual(['THE WAREHOUSE SELECTION SHOWS 440 SCU, THE TILES ADD UP TO 432'])
    expect(totals.shares.every((s) => s.uncertain)).toBe(true)
    // several contracts: no single total to offer
    expect(totals.shares.every((s) => s.alternatives.length === 0)).toBe(true)
  })

  it('one contract, every tile selected, a different total: the selection is offered', () => {
    const read = freightRead([{ title: 'GASLIGHT', tiles: [[1, 24], [8, 32]] }], { warehouse: { selected: 2, used: 272 }, elevator: { used: 272 } })
    expect(combineFreight(read, byGroup(['G'])).shares[0]).toMatchObject({ scu: 280, uncertain: true, alternatives: [{ label: 'WAREHOUSE SELECTION', scu: 272 }] })
  })

  it('several contracts on the elevator: its total only checks', () => {
    const read = freightRead(
      [
        { panel: 'elevator', title: 'DUDLEY', tiles: [[5, 32]] },
        { panel: 'elevator', title: 'PATCH CITY', tiles: [[1, 8]] }
      ],
      { elevator: { used: 200 } }
    )
    const totals = combineFreight(read, byGroup(['D', 'P']))
    expect(totals.shares.map((s) => [s.scu, s.uncertain])).toEqual([
      [160, true],
      [8, true]
    ])
    expect(totals.mismatches).toHaveLength(1)
  })

  it('takes the owner corrections of sizes and counts, which are sure', () => {
    const read = freightRead([{ title: 'GASLIGHT', tiles: [[1, 16, false], [null, 32, true, true]] }])
    const totals = combineFreight(read, byGroup(['C1']), { sizes: { 0: 24 }, counts: { 1: 8 } })
    expect(totals.shares[0]).toMatchObject({ scu: 280, uncertain: false })
  })

  it('keeps a header that matched no contract apart, and joins one contract met in both panels', () => {
    const read = freightRead(
      [
        { panel: 'elevator', title: 'GASLIGHT', tiles: [[2, 32]] },
        { title: 'GASLIGHT', tiles: [[6, 32]] },
        { title: '???', tiles: [[1, 1]] }
      ],
      { elevator: { used: 64 } }
    )
    const { shares } = combineFreight(read, byGroup(['C1', 'C1', null]))
    expect(shares.map((s) => [s.key, s.groups, s.elevatorScu, s.warehouseScu])).toEqual([
      ['C1', [0, 1], 64, 192],
      ['group:2', [2], 0, 1]
    ])
  })
})
