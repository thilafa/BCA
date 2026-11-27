// Combining the tiles with the terminal's totals (Polish 2 §4.4), on the owner's five shots as ground truth.
import { describe, expect, it } from 'vitest'
import { combineFreight } from '@core/reader/freight/combine'
import { freightRead } from './freightFixtures'

const byGroup = (ids: (string | null)[]) => (g: number) => ids[g] ?? null

describe('combineFreight', () => {
  it('25: one contract in the warehouse, X1 × 24 + X8 × 32 = 280 SCU', () => {
    const read = freightRead([{ title: 'GASLIGHT', tiles: [[1, 24], [8, 32]] }])
    const { shares, mismatches } = combineFreight(read, byGroup(['C1']))
    expect(shares).toEqual([{ key: 'C1', contractId: 'C1', groups: [0], elevatorScu: 0, warehouseScu: 280, scu: 280, uncertain: false }])
    expect(mismatches).toEqual([])
  })

  it('27: one contract on the elevator; 263/896 confirms 8 × 32 + 2 + 1 + 4', () => {
    const read = freightRead([{ panel: 'elevator', title: 'GASLIGHT', tiles: [[8, 32], [1, 2, false], [1, 1], [1, 4]] }], { elevator: { used: 263 } })
    const { shares, elevatorItems } = combineFreight(read, byGroup(['C1']))
    expect(elevatorItems).toBe(263)
    // the elevator's number confirms the unsure 2 SCU guess
    expect(shares[0]).toMatchObject({ elevatorScu: 263, warehouseScu: 0, scu: 263, uncertain: false })
  })

  it('a single contract whose tiles disagree with the elevator: the elevator wins, amber', () => {
    const read = freightRead([{ panel: 'elevator', title: 'GASLIGHT', tiles: [[8, 32], [1, 16]] }], { elevator: { used: 263 } })
    const { shares, mismatches } = combineFreight(read, byGroup(['C1']))
    expect(shares[0]).toMatchObject({ elevatorScu: 263, scu: 263, uncertain: true })
    expect(mismatches).toEqual(['THE ELEVATOR SHOWS 263 SCU, THE TILES ADD UP TO 272'])
  })

  it('a single contract with sizes not told: the elevator total is used', () => {
    const read = freightRead([{ panel: 'elevator', title: 'GASLIGHT', tiles: [[8, 32], [1, null], [2, null]] }], { elevator: { used: 263 } })
    expect(combineFreight(read, byGroup(['C1'])).shares[0]).toMatchObject({ scu: 263, uncertain: false })
  })

  it('works out the one unknown tile on the elevator', () => {
    const read = freightRead([{ panel: 'elevator', title: 'GASLIGHT', tiles: [[null, 32, true, true], [1, 2], [1, 1], [1, 4]] }], { elevator: { used: 263 } })
    const totals = combineFreight(read, byGroup(['C1']))
    expect(totals.solved).toEqual({ 0: { count: 8, size: 32 } })
    expect(totals.shares[0]).toMatchObject({ scu: 263, uncertain: false })
  })

  it('the elevator holding cargo whose tiles were not read goes to the one contract on screen, amber', () => {
    const read = freightRead([{ title: 'GASLIGHT', tiles: [[1, 24]] }], { elevator: { used: 256 } })
    const { shares, mismatches } = combineFreight(read, byGroup(['C1']))
    expect(shares[0]).toMatchObject({ elevatorScu: 256, warehouseScu: 24, scu: 280, uncertain: true })
    expect(mismatches).toEqual(['THE ELEVATOR HOLDS 256 SCU NOT READ'])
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

  it('29: all selected (440); the Dudley tile with no digit is worked out as 1 but stays amber while the selection count is unread', () => {
    const read = freightRead(
      [
        { title: 'DUDLEY', tiles: [[5, 32], [null, 16, true, true]] },
        { title: 'PATCH CITY', tiles: [[1, 8], [8, 32]] }
      ],
      { warehouse: { used: 440 }, elevator: { used: 440 } }
    )
    const totals = combineFreight(read, byGroup(['D', 'P']))
    expect(totals.elevatorItems).toBe(0)
    expect(totals.solved).toEqual({ 1: { count: 1, size: 16 } })
    expect(totals.shares.map((s) => [s.scu, s.uncertain])).toEqual([
      [176, true],
      [264, false]
    ])
    expect(totals.mismatches).toEqual([])
  })

  it('with SELECTED read as every tile, the worked-out tile is sure', () => {
    const read = freightRead(
      [
        { title: 'DUDLEY', tiles: [[5, 32], [null, 16, true, true]] },
        { title: 'PATCH CITY', tiles: [[1, 8], [8, 32]] }
      ],
      { warehouse: { selected: 4, used: 440 } }
    )
    expect(combineFreight(read, byGroup(['D', 'P'])).shares.map((s) => [s.scu, s.uncertain])).toEqual([
      [176, false],
      [264, false]
    ])
  })

  it('the selection confirms one contract whose sizes were unsure', () => {
    const read = freightRead(
      [
        { title: 'DUDLEY', tiles: [[5, 32], [1, 16, false]] },
        { title: 'PATCH CITY', tiles: [[1, 8], [8, 32]] }
      ],
      { warehouse: { used: 176 } }
    )
    expect(combineFreight(read, byGroup(['D', 'P'])).shares[0]).toMatchObject({ scu: 176, uncertain: false })
  })

  it('every tile selected and a different total is a mismatch for the warehouse contracts', () => {
    const read = freightRead(
      [
        { title: 'DUDLEY', tiles: [[5, 32], [1, 8]] },
        { title: 'PATCH CITY', tiles: [[1, 8], [8, 32]] }
      ],
      { warehouse: { selected: 4, used: 440 } }
    )
    const totals = combineFreight(read, byGroup(['D', 'P']))
    expect(totals.mismatches).toEqual(['THE WAREHOUSE SELECTION SHOWS 440 SCU, THE TILES ADD UP TO 432'])
    expect(totals.shares.every((s) => s.uncertain)).toBe(true)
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
    const read = freightRead([
      { panel: 'elevator', title: 'GASLIGHT', tiles: [[2, 32]] },
      { title: 'GASLIGHT', tiles: [[6, 32]] },
      { title: '???', tiles: [[1, 1]] }
    ], { elevator: { used: 64 } })
    const { shares } = combineFreight(read, byGroup(['C1', 'C1', null]))
    expect(shares.map((s) => [s.key, s.groups, s.elevatorScu, s.warehouseScu])).toEqual([
      ['C1', [0, 1], 64, 192],
      ['group:2', [2], 0, 1]
    ])
  })
})
