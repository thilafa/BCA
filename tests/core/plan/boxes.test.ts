import { describe, expect, it } from 'vitest'
import { allowedBoxSizes, boxSegments, splitIntoBoxes } from '@core/plan/boxes'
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

describe('allowedBoxSizes', () => {
  it('keeps only the sizes the hold planner knows the shape of', () => {
    // MISC Hull B lists 6 and 12 SCU containers, which have no known box dimensions
    expect(allowedBoxSizes({ name: 'Hull B', scu: 512, containerSizes: [1, 2, 4, 6, 8, 12, 16, 32] })).toEqual([1, 2, 4, 8, 16, 32])
    expect(allowedBoxSizes(null)).toEqual([...BOX_SIZES])
    // nothing known left: every known size, as for a ship that lists none
    expect(allowedBoxSizes({ name: 'Odd', scu: 10, containerSizes: [6, 12] })).toEqual([...BOX_SIZES])
  })
})

describe('boxSegments', () => {
  const seg = (d: number, a: number, n: number, offBoundary = false) => ({
    delivered: [0, d], aboard: [d, a], waiting: [a, n], offBoundary
  })

  it('splits box indices into delivered, aboard and waiting on box boundaries', () => {
    expect(boxSegments([32, 32, 8], 0, 0)).toEqual(seg(0, 0, 3))
    expect(boxSegments([32, 32, 8], 0, 64)).toEqual(seg(0, 2, 3))
    expect(boxSegments([32, 32, 8], 32, 32)).toEqual(seg(1, 2, 3))
    expect(boxSegments([32, 32, 8], 32, 40)).toEqual(seg(1, 3, 3))
    expect(boxSegments([32, 32, 8], 72, 0)).toEqual(seg(3, 3, 3))
    expect(boxSegments([], 0, 0)).toEqual(seg(0, 0, 0))
  })

  it('a partly covered box counts as aboard and flags the segment off a boundary', () => {
    expect(boxSegments([32, 8], 0, 8)).toEqual(seg(0, 1, 2, true))
    expect(boxSegments([32, 16, 4], 0, 20)).toEqual(seg(0, 1, 3, true))
    // half of box #0 delivered, the other half still aboard
    expect(boxSegments([32, 32], 16, 16)).toEqual(seg(0, 1, 2, true))
    // half delivered, nothing aboard: the box is not aboard
    expect(boxSegments([32, 32], 16, 0)).toEqual(seg(0, 0, 2, true))
  })
})
