import { describe, expect, it } from 'vitest'
import type { Bay, HorizontalFace } from '@core/hold/types'
import { FRONT_GAP, holdCompass, RAMP_DEPTH, RAMP_GAP } from '../../src/client/components/hold/holdCompass'
import type { PlacedBays } from '../../src/client/components/hold/holdGeometry'

const bay = (id: string, over: Partial<Bay> = {}): Bay => ({
  id, name: id, x: 0, y: 0, z: 0, w: 4, l: 8, h: 2, scu: 64, maxSize: null, group: 0,
  autoLoad: true, moduleId: null, exit: { axis: 'z', dir: -1 }, floor: 'y-', rot: [0, 0, 0], ...over
})
const zMinus = { face: 'z-' as HorizontalFace, known: true }

describe('holdCompass: FRONT', () => {
  it('points toward the bow from past the bow end of the grids, on their floor', () => {
    const bays = [bay('a', { z: 0, l: 8, y: 1 }), bay('b', { z: 8, l: 4 })]
    // centred on the bays' box: z runs -6..6, x -2..2, y -1.5..1.5 (b's floor is the lowest)
    const { front } = holdCompass(bays, false, bays, undefined, zMinus)
    expect(front.face).toBe('z-')
    expect(front.known).toBe(true)
    expect(front.yaw).toBe(0)
    expect(front.position[1]).toBeCloseTo(-1.5)
    expect(front.position[0]).toBeCloseTo(0)
    // the tail stands FRONT_GAP past the bow end (no ramp there), the arrow points further out
    expect(front.position[2] + front.length / 2).toBeCloseTo(-6 - FRONT_GAP)
    expect(front.tip[2]).toBeCloseTo(-6 - FRONT_GAP - front.length)
  })

  it('turns with the bow: x+ points along +x, z+ along +z', () => {
    const bays = [bay('a')]
    const east = holdCompass(bays, false, bays, undefined, { face: 'x+', known: true }).front
    expect(east.yaw).toBeCloseTo(-Math.PI / 2)
    expect(east.tip[0]).toBeGreaterThan(east.position[0])
    expect(east.position[0] - east.length / 2).toBeCloseTo(2 + FRONT_GAP)
    const aft = holdCompass(bays, false, bays, undefined, { face: 'z+', known: false }).front
    expect(aft.yaw).toBeCloseTo(Math.PI)
    expect(aft.known).toBe(false)
    expect(aft.tip[2]).toBeGreaterThan(4)
  })

  it('stands clear of a ramp on the bow side', () => {
    const bays = [bay('a', { exits: ['z-'] })]
    const { front } = holdCompass(bays, false, bays, undefined, zMinus)
    expect(front.position[2] + front.length / 2).toBeCloseTo(-4 - RAMP_GAP - RAMP_DEPTH - FRONT_GAP)
  })

  it('grows with the hold, within bounds', () => {
    const small = holdCompass([bay('a', { w: 2, l: 2 })], false, [bay('a', { w: 2, l: 2 })], undefined, zMinus).front
    const big = [bay('a', { w: 40, l: 60 })]
    const large = holdCompass(big, false, big, undefined, zMinus).front
    expect(small.length).toBeGreaterThanOrEqual(2)
    expect(large.length).toBeGreaterThan(small.length)
    expect(large.length).toBeLessThanOrEqual(8)
  })

  it('an absent bow (an older plan) is the convention, not known', () => {
    const bays = [bay('a')]
    expect(holdCompass(bays, false, bays, undefined, undefined).front).toMatchObject({ face: 'z-', known: false })
  })
})

describe('holdCompass: RAMP', () => {
  it('marks an exit that opens out of the hold, not one that opens onto another grid', () => {
    // a (front) z 0..8, b behind it z 9..13: b's z- exit opens onto a
    const bays = [bay('a', { exits: ['z-'] }), bay('b', { z: 9, l: 4, exits: ['z-'] })]
    const { ramps } = holdCompass(bays, false, bays, undefined, zMinus)
    expect(ramps).toHaveLength(1)
    const [r] = ramps
    expect(r!.face).toBe('z-')
    expect(r!.span).toBeCloseTo(4)
    // centred: z runs -6.5..6.5, so a's front face is at -6.5
    expect(r!.position[2]).toBeCloseTo(-6.5 - RAMP_GAP - RAMP_DEPTH / 2)
    expect(r!.position[0]).toBeCloseTo(0)
    expect(r!.position[1]).toBeCloseTo(-1)
  })

  it('no exit data: no ramp (never a guess)', () => {
    const bays = [bay('a'), bay('b', { x: 5 })]
    expect(holdCompass(bays, false, bays, undefined, zMinus).ramps).toEqual([])
  })

  it('marks each entrance: one per side', () => {
    const bays = [bay('a', { exits: ['x-', 'x+', 'z+'] })]
    const faces = holdCompass(bays, false, bays, undefined, zMinus).ramps.map((r) => r.face).sort()
    expect(faces).toEqual(['x+', 'x-', 'z+'])
  })

  it('side-by-side exits on one line are one ramp across both', () => {
    const bays = [bay('a', { exits: ['z-'] }), bay('b', { x: 5, exits: ['z-'] })]
    const { ramps } = holdCompass(bays, false, bays, undefined, zMinus)
    expect(ramps).toHaveLength(1)
    expect(ramps[0]!.span).toBeCloseTo(9)
    expect(ramps[0]!.position[0]).toBeCloseTo(0)
  })

  it('a spun bay opens on its turned side', () => {
    // turned a quarter about y: its local z- side faces world x-
    const bays = [bay('a', { rot: [0, 90, 0], exits: ['z-'] })]
    const { ramps } = holdCompass(bays, false, bays, undefined, zMinus)
    expect(ramps.map((r) => r.face)).toEqual(['x-'])
    expect(ramps[0]!.yaw).toBeCloseTo(Math.PI / 2)
  })

  it('a reference-only bay is no entrance', () => {
    const bays = [bay('a', { autoLoad: false, exits: ['z-'] })]
    expect(holdCompass(bays, false, bays, undefined, zMinus).ramps).toEqual([])
  })

  it('follows calibrated placements', () => {
    const bays = [bay('a', { exits: ['z-'] })]
    const placed: PlacedBays = { a: { position: [10, 3, -20], rotation: [0, 0, 0] } }
    const { ramps, front } = holdCompass(bays, false, bays, placed, zMinus)
    expect(ramps[0]!.position[0]).toBeCloseTo(10)
    expect(ramps[0]!.position[2]).toBeCloseTo(-24 - RAMP_GAP - RAMP_DEPTH / 2)
    expect(front.position[1]).toBeCloseTo(2)
  })
})

describe('holdCompass: framing', () => {
  it('its corners hold the arrow tip and every ramp', () => {
    const bays = [bay('a', { exits: ['z+'] })]
    const c = holdCompass(bays, false, bays, undefined, zMinus)
    const zs = c.corners.map((p) => p[2])
    expect(Math.min(...zs)).toBeCloseTo(c.front.tip[2])
    expect(Math.max(...zs)).toBeCloseTo(4 + RAMP_GAP + RAMP_DEPTH)
  })
})
