import { describe, expect, it } from 'vitest'
import { aboardBoxCount, splitIntoBoxes } from '@core/plan/boxes'
import { BOX_SIZES } from '@core/model/types'

describe('splitIntoBoxes', () => {
  it('splits greedily, largest first', () => {
    expect(splitIntoBoxes(56, 16, BOX_SIZES)).toEqual([16, 16, 16, 8])
    expect(splitIntoBoxes(64, 32, [1, 2, 4, 8, 16, 32])).toEqual([32, 32])
    expect(splitIntoBoxes(5, 4, BOX_SIZES)).toEqual([4, 1])
  })

  it('returns nothing for zero, negative or non-finite scu', () => {
    expect(splitIntoBoxes(0, 32, BOX_SIZES)).toEqual([])
    expect(splitIntoBoxes(-3, 32, BOX_SIZES)).toEqual([])
    expect(splitIntoBoxes(Number.NaN, 32, BOX_SIZES)).toEqual([])
  })

  it('floors fractional scu', () => {
    expect(splitIntoBoxes(5.9, 4, BOX_SIZES)).toEqual([4, 1])
  })

  it('uses only allowed sizes', () => {
    expect(splitIntoBoxes(24, 32, [1, 2, 4, 8, 16, 32])).toEqual([16, 8])
  })

  it('rounds an inexpressible remainder up so no cargo is left behind', () => {
    expect(splitIntoBoxes(5, 8, [2, 4, 8])).toEqual([4, 2])
    expect(splitIntoBoxes(1, 8, [2, 4, 8])).toEqual([2])
  })

  it('returns nothing when no allowed size fits under the max', () => {
    expect(splitIntoBoxes(5, 1, [2, 4])).toEqual([])
  })
})

describe('aboardBoxCount', () => {
  it('counts the leading boxes the aboard SCU covers', () => {
    expect(aboardBoxCount([32, 32, 8], 0)).toEqual({ count: 0, exact: true })
    expect(aboardBoxCount([32, 32, 8], 64)).toEqual({ count: 2, exact: true })
    expect(aboardBoxCount([32, 32, 8], 72)).toEqual({ count: 3, exact: true })
  })

  it('rounds up to the partly covered box when aboard is off a box boundary', () => {
    expect(aboardBoxCount([32, 8], 8)).toEqual({ count: 1, exact: false })
    expect(aboardBoxCount([32, 32, 8], 40)).toEqual({ count: 2, exact: false })
  })
})
