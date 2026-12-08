import { describe, expect, it } from 'vitest'
import { blockedUnload } from '@core/hold/blocked'
import type { BoxPlacement, ShipHold } from '@core/hold/types'

// One bay, 2 wide, 8 deep from the exit (z-), 4 high: an 8-SCU box is 2×2×2.
const hold: ShipHold = {
  ship: 'Test', totalScu: 64, loadableScu: 64, layout: 'sccargo', anchored: false,
  bays: [{ id: 'bay', name: 'Bay', x: 0, y: 0, z: 0, w: 2, l: 8, h: 4, scu: 64, maxSize: null, group: 0, autoLoad: true, moduleId: null, exit: { axis: 'z', dir: -1 }, floor: 'y-', rot: [0, 0, 0] }]
}
const box = (boxId: string, z: number, y = 0, bayId = 'bay'): BoxPlacement => ({ boxId, bayId, x: 0, y, z, w: 2, l: 2, h: 2, rotated: false })

describe('blockedUnload (HWC: warn only when an unload is really blocked)', () => {
  it('a box nearer the exit that stays is lifted over, not a block', () => {
    // the old seat-time concession (peel) flagged this; the box still comes out
    expect(blockedUnload(hold, [box('stay', 0), box('go', 2)], ['go'])).toBeNull()
  })

  it('a box resting on the delivery that stays aboard blocks it: lift it out first', () => {
    expect(blockedUnload(hold, [box('go', 2), box('stay', 2, 2)], ['go'])).toEqual({ stuck: ['go'], liftOut: ['stay'] })
  })

  it('a delivery under another delivery of the same stop comes out top first', () => {
    expect(blockedUnload(hold, [box('a', 2), box('b', 2, 2)], ['a', 'b'])).toBeNull()
  })

  it('a box flanked on both sides by boxes staying aboard is stuck (the game bug)', () => {
    const wide: ShipHold = { ...hold, bays: [{ ...hold.bays[0]!, w: 6 }] }
    const got = blockedUnload(wide, [{ ...box('l', 4), x: 0 }, { ...box('go', 4), x: 2 }, { ...box('r', 4), x: 4 }], ['go'])
    expect(got?.stuck).toEqual(['go'])
    expect(new Set(got?.liftOut)).toEqual(new Set(['l', 'r']))
  })

  it('off-grid boxes and nothing to unload take no part', () => {
    expect(blockedUnload(hold, [box('go', 2), box('stay', 2, 2, 'offgrid')], ['go'])).toBeNull()
    expect(blockedUnload(hold, [box('go', 2), box('stay', 2, 2)], [])).toBeNull()
  })
})
