import { describe, expect, it } from 'vitest'
import { BOX_DIMS } from '@core/hold/boxGeometry'
import type { Bay, BoxPlacement } from '@core/hold/types'
import {
  bayTransform,
  boxFill,
  boxSeamSegments,
  boxWorldPosition,
  cameraPosition,
  coveredTops,
  floorGridSegments,
  heightRuler,
  holdBounds,
  pickTargetBay,
  snapToSlot,
  topFaceOffset,
  type Occupied
} from '../../src/client/components/hold/holdGeometry'

const bay = (over: Partial<Bay> = {}): Bay => ({
  id: 'b1', name: 'Bay', x: 0, y: 0, z: 0, w: 4, l: 8, h: 4, scu: 128, maxSize: null, group: 0,
  autoLoad: true, moduleId: null, exit: { axis: 'z', dir: -1 }, floor: 'y-', rot: [0, 0, 0], ...over
})
const placed = (over: Partial<BoxPlacement>): Occupied => {
  const p: BoxPlacement = { boxId: 'o', bayId: 'b1', x: 0, y: 0, z: 0, w: 2, l: 2, h: 1, rotated: false, ...over }
  return { ...p, size: p.w * p.l * p.h }
}
const at = (x: number, z: number, y = 0) => ({ x, y, z })

describe('bayTransform', () => {
  it('centres an unanchored hold on the bounding box of all bays', () => {
    const a = bay({ id: 'a', x: 0, z: 0 })
    const b = bay({ id: 'b', x: 6, z: 0, w: 2 })
    // bbox x 0..8 -> origin 4, bay a centre x = 2 -> -2
    expect(bayTransform(a, false, [a, b]).position).toEqual([-2, 0, 0])
    expect(bayTransform(b, false, [a, b]).position).toEqual([3, 0, 0])
  })

  it('keeps real coordinates for an anchored hold', () => {
    const a = bay({ x: 10, y: 2, z: -4 })
    expect(bayTransform(a, true, [a]).position).toEqual([12, 4, 0])
  })

  it('converts the visual spin from degrees to radians', () => {
    const a = bay({ rot: [0, 90, 45] })
    const { rotation } = bayTransform(a, true, [a])
    expect(rotation[1]).toBeCloseTo(Math.PI / 2)
    expect(rotation[2]).toBeCloseTo(Math.PI / 4)
  })
})

describe('boxWorldPosition', () => {
  it('is the box centre relative to the bay centre', () => {
    expect(boxWorldPosition(placed({ x: 0, y: 0, z: 0, w: 2, l: 2, h: 1 }), bay())).toEqual([-1, -1.5, -3])
    expect(boxWorldPosition(placed({ x: 2, y: 3, z: 6, w: 2, l: 2, h: 1 }), bay())).toEqual([1, 1.5, 3])
  })
})

describe('snapToSlot', () => {
  const box = { id: 'n', size: 4 } // 2x2x1

  it('lands a box on the floor, centred on the point and snapped to cells', () => {
    const r = snapToSlot(bay(), box, at(1.2, 3.1), [])
    expect(r.legal).toBe(true)
    expect(r.placement).toMatchObject({ boxId: 'n', bayId: 'b1', x: 0, y: 0, z: 2, w: 2, l: 2, h: 1, rotated: false })
  })

  it('clamps the footprint inside the bay at the edge', () => {
    const r = snapToSlot(bay(), box, at(3.9, 7.9), [])
    expect(r.legal).toBe(true)
    expect(r.placement).toMatchObject({ x: 2, z: 6 })
  })

  it('is illegal for a box size without known dimensions (12 SCU)', () => {
    expect(snapToSlot(bay(), { id: 'n', size: 12 }, at(2, 4), []).legal).toBe(false)
  })

  it('is illegal when the point is outside the bay', () => {
    expect(snapToSlot(bay(), box, at(5, 3), []).legal).toBe(false)
    expect(snapToSlot(bay(), box, at(2, -1), []).legal).toBe(false)
  })

  it('swaps the footprint when rotated', () => {
    const r = snapToSlot(bay(), { id: 'n', size: 2 }, at(2, 4), [], true)
    expect(r.placement).toMatchObject({ w: 2, l: 1, h: 1, rotated: true })
    expect(snapToSlot(bay(), { id: 'n', size: 2 }, at(2, 4), []).placement).toMatchObject({ w: 1, l: 2 })
  })

  it('never overlaps: it climbs onto a fully carrying box instead', () => {
    const under = placed({ x: 0, z: 0, w: 2, l: 2, h: 1 })
    const r = snapToSlot(bay(), box, at(1, 1), [under])
    expect(r.legal).toBe(true)
    expect(r.placement.y).toBe(1)
  })

  it('rejects a spot with a box over a smaller one: overhang would float', () => {
    const under = placed({ x: 0, z: 0, w: 1, l: 1, h: 1 })
    const r = snapToSlot(bay(), box, at(1, 1), [under])
    expect(r.legal).toBe(false)
  })

  it('rejects a stack that would exceed the bay height', () => {
    const low = bay({ h: 1 })
    const under = placed({ x: 0, z: 0, w: 2, l: 2, h: 1 })
    expect(snapToSlot(low, box, at(1, 1), [under]).legal).toBe(false)
  })

  it('ignores boxes in other bays', () => {
    const other = placed({ bayId: 'b2', x: 0, z: 0 })
    const r = snapToSlot(bay(), box, at(1, 1), [other])
    expect(r.legal).toBe(true)
    expect(r.placement.y).toBe(0)
  })

  it('rejects a box bigger than the bay accepts', () => {
    expect(snapToSlot(bay({ maxSize: 2 }), box, at(2, 2), []).legal).toBe(false)
  })

  it('works on a bay whose floor is the plus-y face (stacks hang down from the top)', () => {
    const ceil = bay({ floor: 'y+' })
    const first = snapToSlot(ceil, box, at(1, 1), [])
    expect(first.legal).toBe(true)
    expect(first.placement.y).toBe(3) // 4 high bay, 1 high box against the y+ face
    const second = snapToSlot(ceil, box, at(1, 1), [{ ...first.placement, size: 4 }])
    expect(second.legal).toBe(true)
    expect(second.placement.y).toBe(2)
  })

  it('treats a bay with an x floor: the box height runs along x', () => {
    const wall = bay({ floor: 'x-', exit: { axis: 'z', dir: -1 } })
    const r = snapToSlot(wall, box, at(0, 2), [])
    // up axis is x, so the 1-high extent is along x; the 2x2 footprint spans y and z
    expect(r.placement).toMatchObject({ w: 1, h: 2, l: 2, x: 0 })
    // the across axis points skyward: turning would stand the box on end, so it never turns
    expect(snapToSlot(wall, { id: 'n', size: 2 }, at(0, 2), [], true).placement.rotated).toBe(false)
  })

  it('never turns a square box', () => {
    for (const size of [1, 4, 8]) expect(snapToSlot(bay(), { id: 'n', size }, at(2, 4), [], true).placement.rotated).toBe(false)
  })

  it('only rests on a box of at least its own size', () => {
    const small = placed({ x: 0, z: 0, w: 1, l: 2, h: 1 }) // size 2
    expect(snapToSlot(bay(), { id: 'n', size: 2 }, at(0.5, 1), [small]).legal).toBe(true)
    expect(snapToSlot(bay(), { id: 'n', size: 4 }, at(1, 1), [{ ...placed({ x: 0, z: 0, w: 2, l: 2, h: 1 }), size: 2 }]).legal).toBe(false)
  })

  it('is illegal in a bay that is not loadable', () => {
    expect(snapToSlot(bay({ autoLoad: false }), box, at(2, 2), []).legal).toBe(false)
  })
})

describe('holdBounds and cameraPosition', () => {
  it('bounds an unanchored hold around its centre', () => {
    const b = holdBounds([bay()], false)
    expect(b.center).toEqual([0, 0, 0])
    expect(b.radius).toBeCloseTo(Math.hypot(4, 4, 8) / 2)
  })

  it('bounds an anchored hold at its real place', () => {
    expect(holdBounds([bay({ x: 10 })], true).center).toEqual([12, 2, 4])
  })

  it('frames the hold: each preset looks along its own axis from outside the bounds', () => {
    const b = holdBounds([bay()], false)
    const top = cameraPosition('top', b, 45, 1.5)
    expect(top[1]).toBeGreaterThan(b.radius)
    expect(Math.abs(top[0])).toBeLessThan(1e-6)
    const side = cameraPosition('side', b, 45, 1.5)
    expect(side[0]).toBeGreaterThan(b.radius)
    const iso = cameraPosition('iso', b, 45, 1.5)
    expect(iso.every((c) => c > 0)).toBe(true)
  })

  it('backs off further for a narrower canvas', () => {
    const b = holdBounds([bay()], false)
    expect(cameraPosition('iso', b, 45, 0.5)[1]).toBeGreaterThan(cameraPosition('iso', b, 45, 2)[1])
  })
})

describe('boxFill', () => {
  it('maps destination color indexes to the palette and null to steel grey', () => {
    expect(boxFill(1)).toBe('#c8b07f')
    expect(boxFill(5)).toBe('#a18bc4')
    expect(boxFill(null)).toBe('#6b7479')
  })
})

describe('pickTargetBay', () => {
  const a = bay({ id: 'a' })
  const b = bay({ id: 'b', x: 6 })
  const ref = bay({ id: 'ref', autoLoad: false })

  it('takes the nearest hit that is inside a loadable bay footprint', () => {
    const hit = pickTargetBay([
      { bay: a, point: { x: 9, y: 0, z: 1 } }, // outside a's footprint
      { bay: ref, point: { x: 1, y: 0, z: 1 } }, // not loadable
      { bay: b, point: { x: 1, y: 0, z: 1 } }
    ])
    expect(hit?.bay.id).toBe('b')
  })

  it('is null over no loadable bay', () => {
    expect(pickTargetBay([])).toBeNull()
    expect(pickTargetBay([{ bay: a, point: { x: -1, y: 0, z: 1 } }])).toBeNull()
  })

  it('ignores the up-axis component of the point', () => {
    expect(pickTargetBay([{ bay: a, point: { x: 1, y: 99, z: 1 } }])?.bay.id).toBe('a')
  })
})

/** segment endpoints as [x, y, z] pairs */
const segmentsOf = (a: Float32Array): [number[], number[]][] => {
  const out: [number[], number[]][] = []
  for (let i = 0; i < a.length; i += 6) out.push([[a[i]!, a[i + 1]!, a[i + 2]!], [a[i + 3]!, a[i + 4]!, a[i + 5]!]])
  return out
}

describe('floorGridSegments', () => {
  it('draws (across + 1) + (depth + 1) lines on a y-down floor, spanning the whole floor', () => {
    const segs = segmentsOf(floorGridSegments(bay())) // 4 wide (x), 8 long (z), 4 high
    expect(segs).toHaveLength(5 + 9)
    // every point lies just above the floor face (centred bay: floor at y = -2)
    for (const [p, q] of segs) {
      expect(p[1]).toBeCloseTo(-1.99, 4)
      expect(q[1]).toBeCloseTo(-1.99, 4)
    }
    // lines along z at x = -2..2, lines along x at z = -4..4
    const alongZ = segs.filter(([p, q]) => p[0] === q[0])
    expect(alongZ.map(([p]) => p[0])).toEqual([-2, -1, 0, 1, 2])
    expect(alongZ.every(([p, q]) => p[2] === -4 && q[2] === 4)).toBe(true)
    const alongX = segs.filter(([p, q]) => p[2] === q[2])
    expect(alongX.map(([p]) => p[2])).toEqual([-4, -3, -2, -1, 0, 1, 2, 3, 4])
  })

  it('puts the grid on the real floor of a wall-floored bay (x- floor: the lattice spans y and z)', () => {
    const wall = bay({ w: 2, h: 4, l: 8, floor: 'x-' })
    const segs = segmentsOf(floorGridSegments(wall))
    // across = y (4), depth = z (8)
    expect(segs).toHaveLength(5 + 9)
    for (const [p, q] of segs) {
      expect(p[0]).toBeCloseTo(-0.99, 4)
      expect(q[0]).toBeCloseTo(-0.99, 4)
    }
    expect(segs.filter(([p, q]) => p[1] === q[1]).map(([p]) => p[1])).toEqual([-2, -1, 0, 1, 2])
  })

  it('lifts off the plus face when the floor is on the plus side', () => {
    const segs = segmentsOf(floorGridSegments(bay({ w: 2, h: 4, l: 8, floor: 'x+' })))
    for (const [p] of segs) expect(p[0]).toBeCloseTo(0.99, 4)
  })
})

describe('heightRuler', () => {
  it('numbers each SCU of height up the exit-side edge, off the low across side', () => {
    const r = heightRuler(bay()) // exit z- : exit face at z = -4, floor y = -2
    expect(r.labels.map((t) => t.value)).toEqual([1, 2, 3, 4])
    expect(r.labels.map((t) => t.position[1])).toEqual([-1, 0, 1, 2])
    for (const t of r.labels) {
      expect(t.position[2]).toBe(-4)
      expect(t.position[0]).toBeLessThan(-2)
    }
    // a spine plus a tick at every level 0..h
    const segs = segmentsOf(r.segments)
    expect(segs).toHaveLength(1 + 5)
    expect(segs[0]![0][1]).toBe(-2)
    expect(segs[0]![1][1]).toBe(2)
  })

  it('sits on the plus face when the exit is there', () => {
    const r = heightRuler(bay({ exit: { axis: 'z', dir: 1 } }))
    expect(r.labels.every((t) => t.position[2] === 4)).toBe(true)
  })

  it('runs along the up axis of a wall-floored bay', () => {
    const r = heightRuler(bay({ w: 2, h: 4, l: 8, floor: 'x-' }))
    expect(r.labels.map((t) => t.value)).toEqual([1, 2])
    expect(r.labels.map((t) => t.position[0])).toEqual([0, 1])
    const flipped = heightRuler(bay({ w: 2, h: 4, l: 8, floor: 'x+' }))
    expect(flipped.labels.map((t) => t.position[0])).toEqual([0, -1])
  })
})

describe('boxSeamSegments', () => {
  const GAP = 0.06

  it('draws a seam at every interior SCU boundary on every face, for each box size', () => {
    for (const [size, d] of Object.entries(BOX_DIMS)) {
      const segs = segmentsOf(boxSeamSegments(d, GAP))
      // per face pair along an axis: the interior boundaries of the other two axes, both faces
      expect(segs, `size ${size}`).toHaveLength(4 * (d.w - 1 + (d.l - 1) + (d.h - 1)))
      const ext = [d.w, d.h, d.l]
      for (const [p, q] of segs) {
        // the seam lies on a face (one axis at its drawn half-extent) and runs along one axis
        const face = [0, 1, 2].find((a) => p[a] === q[a] && Math.abs(Math.abs(p[a]!) - (ext[a]! - GAP) / 2) < 0.01)
        expect(face, `size ${size}`).toBeDefined()
        // the other fixed axis sits on a whole cell boundary
        const cut = [0, 1, 2].find((a) => a !== face && p[a] === q[a])!
        expect(Number.isInteger(p[cut]! + ext[cut]! / 2), `size ${size}`).toBe(true)
      }
    }
  })

  it('has no seams on a 1 SCU box and splits a 32 into 2 x 8 x 2 cells', () => {
    expect(boxSeamSegments(BOX_DIMS[1]!, GAP)).toHaveLength(0)
    const segs = segmentsOf(boxSeamSegments(BOX_DIMS[32]!, GAP))
    // seams across the long (z) side on the top face: z = -3..3
    const top = segs.filter(([p, q]) => p[1]! > 0.9 && q[1]! > 0.9 && p[2] === q[2])
    expect(top.map(([p]) => p[2])).toEqual([-3, -2, -1, 0, 1, 2, 3])
  })
})

describe('topFaceOffset', () => {
  it('points from the box centre to its top face along the bay up axis', () => {
    expect(topFaceOffset(placed({ w: 2, l: 4, h: 2 }), bay())).toEqual([0, 1, 0])
    // wall floor x-: up is x, the box height runs along x
    expect(topFaceOffset(placed({ w: 2, l: 2, h: 1 }), bay({ floor: 'x-' }))).toEqual([1, 0, 0])
    // floor on the plus face: stacks grow down, so the top faces minus
    expect(topFaceOffset(placed({ w: 2, l: 2, h: 1 }), bay({ floor: 'y+' }))).toEqual([0, -0.5, 0])
  })
})

describe('coveredTops', () => {
  it('lists boxes with another box resting over the middle of their top face', () => {
    const under = placed({ boxId: 'under', x: 0, z: 0, w: 2, l: 4, h: 2 })
    const on = placed({ boxId: 'on', x: 0, y: 2, z: 0, w: 2, l: 2, h: 2 }) // covers z 0..2: the middle (z 2) is on its edge
    const free = placed({ boxId: 'free', x: 2, z: 0, w: 2, l: 2, h: 1 })
    const covered = coveredTops([under, on, free], bay())
    expect([...covered]).toEqual(['under'])
  })

  it('ignores a box that rests off the middle, or in another bay', () => {
    const under = placed({ boxId: 'under', x: 0, z: 0, w: 2, l: 8, h: 1 })
    const corner = placed({ boxId: 'corner', x: 0, y: 1, z: 0, w: 2, l: 2, h: 1 })
    const elsewhere = placed({ boxId: 'x', bayId: 'b2', x: 0, y: 1, z: 2, w: 2, l: 4, h: 1 })
    expect(coveredTops([under, corner, elsewhere], bay()).size).toBe(0)
  })

  it('measures up off the real floor of a plus-floored bay', () => {
    const ceil = bay({ floor: 'y+' })
    const first = placed({ boxId: 'first', x: 0, y: 3, z: 0, w: 2, l: 2, h: 1 })
    const second = placed({ boxId: 'second', x: 0, y: 2, z: 0, w: 2, l: 2, h: 1 })
    expect([...coveredTops([first, second], ceil)]).toEqual(['first'])
  })
})
