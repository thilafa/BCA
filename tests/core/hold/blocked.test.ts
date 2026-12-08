import { describe, expect, it } from 'vitest'
import { blockedUnload } from '@core/hold/blocked'
import type { BoxPlacement, ShipHold } from '@core/hold/types'

// One bay, 6 wide, 8 deep from the exit (z-), 6 high: an 8-SCU box is 2×2×2.
const hold: ShipHold = {
  ship: 'Test', totalScu: 288, loadableScu: 288, layout: 'sccargo', anchored: false,
  bays: [{ id: 'bay', name: 'Bay', x: 0, y: 0, z: 0, w: 6, l: 8, h: 6, scu: 288, maxSize: null, group: 0, autoLoad: true, moduleId: null, exit: { axis: 'z', dir: -1 }, floor: 'y-', rot: [0, 0, 0] }]
}
const box = (boxId: string, z: number, y = 0, x = 0, bayId = 'bay'): BoxPlacement => ({ boxId, bayId, x, y, z, w: 2, l: 2, h: 2, rotated: false })

// HWC-R12 (owner, 2026-12-08): ships usually leave an aisle to pull cargo, so only cargo resting on a leaving box blocks it
describe('blockedUnload: only cargo resting on a delivery blocks it (HWC-R12)', () => {
  it('a box staying aboard that rests on the delivery blocks it: lift it off first', () => {
    expect(blockedUnload(hold, [box('go', 2), box('stay', 2, 2)], ['go'])).toEqual({ stuck: ['go'], liftOut: ['stay'] })
  })

  it('counts the whole stack resting on it, not boxes beside or in front of it', () => {
    const got = blockedUnload(hold, [box('go', 4), box('mid', 4, 2), box('top', 4, 4), box('front', 2), box('frontTop', 2, 2), box('side', 4, 0, 2)], ['go'])
    expect(got?.stuck).toEqual(['go'])
    expect(new Set(got?.liftOut)).toEqual(new Set(['mid', 'top']))
  })

  it('a box in front in its lane is no block (the aisle): the old peel case', () => {
    expect(blockedUnload(hold, [box('stay', 0), box('go', 2)], ['go'])).toBeNull()
  })

  it('a box flanked on both sides or front and back is no block', () => {
    expect(blockedUnload(hold, [box('l', 4, 0, 0), box('go', 4, 0, 2), box('r', 4, 0, 4)], ['go'])).toBeNull()
    expect(blockedUnload(hold, [box('ahead', 0), box('go', 2), box('behind', 4)], ['go'])).toBeNull()
  })

  it('a delivery under another delivery of the same stop comes out top first', () => {
    expect(blockedUnload(hold, [box('a', 2), box('b', 2, 2)], ['a', 'b'])).toBeNull()
  })

  it('a staying box on a delivery that rests on another delivery blocks both, counted once', () => {
    const got = blockedUnload(hold, [box('a', 2), box('b', 2, 2), box('stay', 2, 4)], ['a', 'b'])
    expect(got).toEqual({ stuck: ['a', 'b'], liftOut: ['stay'] })
  })

  it('a staying box only partly over the delivery still rests on it', () => {
    const big: BoxPlacement = { boxId: 'big', bayId: 'bay', x: 0, y: 2, z: 2, w: 4, l: 2, h: 2, rotated: false }
    expect(blockedUnload(hold, [box('go', 2), box('other', 2, 0, 2), big], ['go'])).toEqual({ stuck: ['go'], liftOut: ['big'] })
  })

  it('off-grid boxes and nothing to unload take no part', () => {
    expect(blockedUnload(hold, [box('go', 2), box('stay', 2, 2, 0, 'offgrid')], ['go'])).toBeNull()
    expect(blockedUnload(hold, [box('go', 2), box('stay', 2, 2)], [])).toBeNull()
  })
})
