import { Euler, PerspectiveCamera, Vector3 } from 'three'
import { describe, expect, it } from 'vitest'
import { BOX_DIMS } from '@core/hold/boxGeometry'
import type { Bay, BoxPlacement } from '@core/hold/types'
import {
  badgeOffset,
  bayTransform,
  boxFill,
  boxSeamSegments,
  boxWorldPosition,
  cameraClip,
  cameraFrame,
  dimmedFill,
  faceLabelPlanes,
  frameBounds,
  rigBounds,
  insetView,
  floorGridSegments,
  heightRuler,
  holdBounds,
  rayHitInBay,
  rulerLabelStep,
  snapNear,
  snapToSlot,
  topFaceOffset,
  topLabelPlane,
  type HoldCameraView,
  type Occupied,
  type Vec3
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

describe('holdBounds and cameraFrame', () => {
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
    const top = cameraFrame('top', b, 45, 1.5).position
    expect(top[1]).toBeGreaterThan(b.radius)
    expect(Math.abs(top[0])).toBeLessThan(1e-6)
    const side = cameraFrame('side', b, 45, 1.5).position
    expect(side[0]).toBeGreaterThan(b.radius)
    const iso = cameraFrame('iso', b, 45, 1.5).position
    expect(iso.every((c) => c > 0)).toBe(true)
  })

  it('backs off further for a narrower canvas', () => {
    const b = holdBounds([bay()], false)
    expect(cameraFrame('iso', b, 45, 0.5).position[1]).toBeGreaterThan(cameraFrame('iso', b, 45, 2).position[1])
  })
})

describe('boxFill', () => {
  it('maps destination color indexes to the palette and null to steel grey', () => {
    expect(boxFill(1)).toBe('#c8b07f')
    expect(boxFill(5)).toBe('#a18bc4')
    expect(boxFill(null)).toBe('#6b7479')
  })
})

describe('rayHitInBay (Polish 3: the drag follows the ray, not a plane at half height)', () => {
  const down = { x: 0, y: -1, z: 0 }
  const from = (x: number, z: number) => ({ x, y: 50, z })

  it('meets the floor inside the footprint, wherever the ray comes from', () => {
    const slant = { x: -0.62, y: -0.55, z: -0.78 }
    const len = Math.hypot(slant.x, slant.y, slant.z)
    const dir = { x: slant.x / len, y: slant.y / len, z: slant.z / len }
    // a ray that reaches the floor at (1, 3) from far up the slant
    const origin = { x: 1 - dir.x * 40, y: -dir.y * 40, z: 3 - dir.z * 40 }
    const hit = rayHitInBay(bay(), origin, dir, [])!
    expect(hit.point.x).toBeCloseTo(1)
    expect(hit.point.y).toBeCloseTo(0)
    expect(hit.point.z).toBeCloseTo(3)
  })

  it('meets the top of a box standing in the way, before the floor', () => {
    const hit = rayHitInBay(bay(), from(1, 1), down, [placed({ h: 2 })])!
    expect(hit.point).toEqual({ x: 1, y: 2, z: 1 })
  })

  it('a side face stands for the spot half a cell in front of it', () => {
    // level ray from +x into the box's x = 2 face
    const hit = rayHitInBay(bay(), { x: 50, y: 0.5, z: 1 }, { x: -1, y: 0, z: 0 }, [placed({ h: 2 })])!
    expect(hit.point).toEqual({ x: 2.5, y: 0.5, z: 1 })
  })

  it('a side face on the bay wall stays inside the footprint (the step in front would leave the bay)', () => {
    // a ray from outside the x = 4 wall into the box standing against it (x 2..4)
    const hit = rayHitInBay(bay(), { x: 50, y: 0.5, z: 1 }, { x: -1, y: 0, z: 0 }, [placed({ x: 2, h: 2 })])!
    expect(hit.point.x).toBe(4)
  })

  it('misses a bay the ray passes beside, and boxes of other bays', () => {
    expect(rayHitInBay(bay(), from(9, 1), down, [])).toBeNull()
    expect(rayHitInBay(bay(), from(1, 1), down, [placed({ bayId: 'other', h: 3 })])!.point.y).toBe(0)
  })

  it('a ceiling-floored bay meets its floor on the plus face', () => {
    const hit = rayHitInBay(bay({ floor: 'y+' }), { x: 1, y: -50, z: 1 }, { x: 0, y: 1, z: 0 }, [])!
    expect(hit.point.y).toBe(4)
  })
})

describe('snapNear (Polish 3: tolerance, auto-orientation, hysteresis)', () => {
  // the owner's layout: a 6 x 20 bay, 24 SCU boxes (2 x 6 x 2) at x 0..2 and x 4..6, the gap at x 2..4
  const wide = bay({ w: 6, l: 20, h: 6 })
  const stacks = [placed({ boxId: 'p1', x: 0, w: 2, l: 6, h: 2 }), placed({ boxId: 'p3', x: 4, w: 2, l: 6, h: 2 })]
  const four = { id: 'n', size: 4 }

  it('a point over the gap but off its centre still lands in the gap (snapToSlot alone straddles a stack)', () => {
    expect(snapToSlot(wide, four, at(2.2, 3), stacks).legal).toBe(false)
    for (const x of [2.05, 2.2, 3, 3.8, 3.95]) expect(snapNear(wide, four, at(x, 3), stacks), String(x)).toMatchObject({ legal: true, placement: { x: 2, y: 0, z: 2 } })
  })

  it('with no legal spot near, the nearest cell, red', () => {
    const low = bay({ w: 6, l: 20, h: 2 })
    const r = snapNear(low, four, at(1, 3, 2), stacks)
    expect(r.legal).toBe(false)
    expect(r.placement).toMatchObject({ x: 0, z: 2 })
  })

  it('turns the box when only the other orientation fits, and keeps the asked one when both do', () => {
    const sixteen = { id: 's', size: 16 } // 2 across x 4 deep, or 4 across x 2 deep turned
    // asked turned (4 across): only the unturned box fits the 2-wide gap
    const auto = snapNear(wide, sixteen, at(3, 4), stacks, true)
    expect(auto).toMatchObject({ legal: true, placement: { x: 2, z: 2, w: 2, l: 4, rotated: false } })
    // on open floor both fit: the asked orientation wins
    const open = snapNear(wide, sixteen, at(3, 15), stacks, true)
    expect(open).toMatchObject({ legal: true, placement: { w: 4, l: 2, rotated: true } })
  })

  it('red only when neither orientation fits', () => {
    const narrow = [placed({ boxId: 'p1', x: 0, w: 2, l: 20, h: 6 }), placed({ boxId: 'p3', x: 3, w: 3, l: 20, h: 6 })]
    // a 1-wide trench: a 2 SCU box fits it lengthwise only
    expect(snapNear(wide, { id: 't', size: 2 }, at(2.5, 5), narrow, true)).toMatchObject({ legal: true, placement: { x: 2, w: 1, l: 2 } })
    expect(snapNear(wide, four, at(2.5, 5), narrow).legal).toBe(false)
  })

  it('keeps the shown cell a little past the half-cell boundary, then moves', () => {
    const first = snapNear(wide, four, at(3, 3), stacks).placement
    expect(first.z).toBe(2)
    // z 3.6 would snap to z 3 alone; within the hysteresis it stays
    expect(snapNear(wide, four, at(3, 3.6), stacks, false, first).placement.z).toBe(2)
    expect(snapNear(wide, four, at(3, 3.8), stacks, false, first).placement.z).toBe(3)
  })

  it('never keeps an illegal cell when a legal one is near', () => {
    const red = snapToSlot(wide, four, at(1.5, 3), stacks).placement
    expect(snapNear(wide, four, at(2.2, 3), stacks, false, red)).toMatchObject({ legal: true, placement: { x: 2 } })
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

const turn = (v: [number, number, number], rotation: [number, number, number]) =>
  new Vector3(...v).applyEuler(new Euler(...rotation)).toArray().map((c) => Math.round(c * 1e6) / 1e6 + 0)
const normalOf = (rotation: [number, number, number]) => turn([0, 0, 1], rotation)
/** the axis the label's text runs along */
const textAxisOf = (rotation: [number, number, number]) => turn([1, 0, 0], rotation).map(Math.abs)

describe('topLabelPlane', () => {
  const GAP = 0.06

  it('lies on the drawn top face, facing away from the floor, a 2:1 plane inside the footprint', () => {
    const plane = topLabelPlane(placed({ w: 2, l: 8, h: 2 }), bay(), GAP)
    expect(plane.position[1]).toBeGreaterThan(1 - GAP / 2)
    expect(plane.position[1]).toBeLessThan(1)
    expect(plane.position[0]).toBe(0)
    expect(plane.position[2]).toBe(0)
    expect(normalOf(plane.rotation)).toEqual([0, 1, 0])
    expect(plane.width).toBeCloseTo(2 * plane.height)
    // the text runs along the long (z) side, and its short side fits the 2-wide footprint with a margin
    expect(textAxisOf(plane.rotation)).toEqual([0, 0, 1])
    expect(plane.height).toBeLessThan(2 - GAP)
    expect(plane.height).toBeGreaterThan(1.4)
  })

  it('stays inside a square footprint', () => {
    const plane = topLabelPlane(placed({ w: 2, l: 2, h: 2 }), bay(), GAP)
    expect(plane.width).toBeLessThan(2 - GAP)
    expect(plane.width).toBeCloseTo(2 * plane.height)
    expect(textAxisOf(plane.rotation)).toEqual([1, 0, 0])
  })

  it('faces the real up of wall-floored and plus-floored bays, text along the long side', () => {
    const wall = topLabelPlane(placed({ w: 1, l: 4, h: 2 }), bay({ floor: 'x-' }), GAP)
    expect(normalOf(wall.rotation)).toEqual([1, 0, 0])
    expect(textAxisOf(wall.rotation)).toEqual([0, 0, 1])
    const tall = topLabelPlane(placed({ w: 1, l: 2, h: 4 }), bay({ floor: 'x+' }), GAP)
    expect(normalOf(tall.rotation)).toEqual([-1, 0, 0])
    expect(textAxisOf(tall.rotation)).toEqual([0, 1, 0])
    const ceil = topLabelPlane(placed({ w: 4, l: 2, h: 1 }), bay({ floor: 'y+' }), GAP)
    expect(normalOf(ceil.rotation)).toEqual([0, -1, 0])
    expect(textAxisOf(ceil.rotation)).toEqual([1, 0, 0])
    expect(ceil.position[1]).toBeLessThan(-0.5 + GAP / 2)
    // a z floor with an x exit: up runs along z
    const zed = topLabelPlane(placed({ w: 2, l: 1, h: 4 }), bay({ floor: 'z+', exit: { axis: 'x', dir: 1 } }), GAP)
    expect(normalOf(zed.rotation)).toEqual([0, 0, -1])
    expect(textAxisOf(zed.rotation)).toEqual([0, 1, 0])
  })
})

describe('topLabelPlane on the smallest tops', () => {
  const GAP = 0.06

  it('a 1 SCU top gives its mark nearly the whole face: wider than the usual margin leaves, still inside the drawn top', () => {
    const plane = topLabelPlane(placed({ w: 1, l: 1, h: 1 }), bay(), GAP)
    expect(plane.width).toBeGreaterThan(0.88)
    expect(plane.width).toBeLessThan(1 - GAP)
    expect(plane.width).toBeCloseTo(2 * plane.height)
  })

  it('a 2 SCU top (1 x 2) is bound by its short side, which the plane nearly fills, in either turn', () => {
    for (const p of [placed({ w: 1, l: 2, h: 1 }), placed({ w: 2, l: 1, h: 1, rotated: true })]) {
      const plane = topLabelPlane(p, bay(), GAP)
      expect(plane.height).toBeGreaterThan(0.88)
      expect(plane.height).toBeLessThan(1 - GAP)
      expect(plane.width).toBeLessThan(2 - GAP)
      expect(plane.width).toBeCloseTo(2 * plane.height)
    }
  })

  it('larger tops keep their margin', () => {
    const plane = topLabelPlane(placed({ w: 2, l: 2, h: 1 }), bay(), GAP)
    expect(plane.width).toBeCloseTo(0.85 * (2 - GAP))
  })
})

describe('faceLabelPlanes', () => {
  const GAP = 0.06
  const AXIS = { x: 0, y: 1, z: 2 } as const
  /** the unit vector a side label faces: 'x+' → [1, 0, 0] */
  const outward = (face: string): number[] => {
    const v = [0, 0, 0]
    v[AXIS[face[0] as 'x' | 'y' | 'z']] = face[1] === '+' ? 1 : -1
    return v
  }
  const sides = (labels: ReturnType<typeof faceLabelPlanes>) => labels.filter((l) => l.face !== 'top')

  it('five planes: the top and four sides, never the floor face', () => {
    const labels = faceLabelPlanes(placed({ w: 2, l: 4, h: 2 }), bay(), GAP)
    expect(labels).toHaveLength(5)
    expect(labels.map((l) => l.face).sort()).toEqual(['top', 'x+', 'x-', 'z+', 'z-'])
  })

  it("each side faces outward and stands upright: its +z is the outward normal, its +y the bay's up axis", () => {
    for (const l of sides(faceLabelPlanes(placed({ w: 2, l: 4, h: 2 }), bay(), GAP))) {
      expect(normalOf(l.rotation)).toEqual(outward(l.face))
      expect(turn([0, 1, 0], l.rotation)).toEqual([0, 1, 0])
    }
    // a ceiling-floored bay: up is -y
    for (const l of sides(faceLabelPlanes(placed({ w: 2, l: 4, h: 2 }), bay({ floor: 'y+' }), GAP))) {
      expect(normalOf(l.rotation)).toEqual(outward(l.face))
      expect(turn([0, 1, 0], l.rotation)).toEqual([0, -1, 0])
    }
  })

  it('each side lies just outside its drawn face, centred on it', () => {
    const p = placed({ w: 2, l: 4, h: 2 })
    const ext = { x: p.w, y: p.h, z: p.l }
    for (const l of sides(faceLabelPlanes(p, bay(), GAP))) {
      const a = l.face[0] as 'x' | 'y' | 'z'
      const s = l.face[1] === '+' ? 1 : -1
      const face = (ext[a] - GAP) / 2
      expect(s * l.position[AXIS[a]]).toBeGreaterThan(face)
      expect(s * l.position[AXIS[a]]).toBeLessThan(face + 0.01)
      for (const other of (['x', 'y', 'z'] as const).filter((o) => o !== a)) expect(l.position[AXIS[other]]).toBe(0)
    }
  })

  it("a side label is a 2:1 plane inside its face with a margin, its text along the face's horizontal side", () => {
    const labels = sides(faceLabelPlanes(placed({ w: 2, l: 4, h: 2 }), bay(), GAP))
    for (const l of labels) {
      expect(l.width).toBeCloseTo(2 * l.height)
      expect(l.height).toBeLessThan(2 - GAP)
    }
    // the long side (x faces, 4 wide along z): bound by its 2-high face, text along z
    const long = labels.find((l) => l.face === 'x+')!
    expect(textAxisOf(long.rotation)).toEqual([0, 0, 1])
    expect(long.width).toBeLessThan(4 - GAP)
    expect(long.width).toBeCloseTo(2 * 0.85 * (2 - GAP))
    // the end (z faces, 2 wide along x): bound by its width, text along x
    const end = labels.find((l) => l.face === 'z-')!
    expect(textAxisOf(end.rotation)).toEqual([1, 0, 0])
    expect(end.width).toBeCloseTo(0.85 * (2 - GAP))
  })

  it('a 1-SCU box (1×1×1) still gets a label on each side, nearly the whole width (the narrow fill)', () => {
    const labels = sides(faceLabelPlanes(placed({ w: 1, l: 1, h: 1 }), bay(), GAP))
    expect(labels).toHaveLength(4)
    for (const l of labels) {
      expect(l.width).toBeGreaterThan(0.88)
      expect(l.width).toBeLessThan(1 - GAP)
      expect(l.width).toBeCloseTo(2 * l.height)
    }
  })

  it("a wall-floored bay (floor 'x-'): the top faces +x, the sides stand upright along x, none on the -x face", () => {
    const labels = faceLabelPlanes(placed({ w: 2, l: 4, h: 2 }), bay({ floor: 'x-' }), GAP)
    expect(labels.map((l) => l.face).sort()).toEqual(['top', 'y+', 'y-', 'z+', 'z-'])
    expect(normalOf(labels.find((l) => l.face === 'top')!.rotation)).toEqual([1, 0, 0])
    for (const l of sides(labels)) {
      expect(normalOf(l.rotation)).toEqual(outward(l.face))
      expect(turn([0, 1, 0], l.rotation)).toEqual([1, 0, 0])
    }
  })

  it('the top entry equals topLabelPlane', () => {
    for (const [p, b] of [
      [placed({ w: 2, l: 4, h: 2 }), bay()],
      [placed({ w: 1, l: 4, h: 2 }), bay({ floor: 'x-' })]
    ] as const) {
      const top = faceLabelPlanes(p, b, GAP).find((l) => l.face === 'top')!
      expect({ position: top.position, rotation: top.rotation, width: top.width, height: top.height }).toEqual(topLabelPlane(p, b, GAP))
    }
  })
})

describe('badgeOffset', () => {
  it('anchors the order badge at the top-face corner on the exit side and the high across side, clear of the ruler', () => {
    expect(badgeOffset(placed({ w: 2, l: 4, h: 2 }), bay())).toEqual([1, 1, -2])
    expect(badgeOffset(placed({ w: 2, l: 4, h: 2 }), bay({ exit: { axis: 'z', dir: 1 } }))).toEqual([1, 1, 2])
    // x- floor: up x, across y, depth z
    expect(badgeOffset(placed({ w: 1, l: 2, h: 2 }), bay({ floor: 'x-' }))).toEqual([0.5, 1, -1])
  })
})

describe('dimmedFill', () => {
  it('mixes a fill 20 % toward steel grey', () => {
    expect(dimmedFill('#c8b07f')).toBe('#b5a47e')
    expect(dimmedFill('#6b7479')).toBe('#6b7479')
  })
})

describe('rulerLabelStep', () => {
  it('numbers every tick when they are far enough apart, else every 2nd or 4th', () => {
    expect(rulerLabelStep(30)).toBe(1)
    expect(rulerLabelStep(18)).toBe(1)
    expect(rulerLabelStep(12)).toBe(2)
    expect(rulerLabelStep(6)).toBe(4)
    expect(rulerLabelStep(1)).toBe(4)
  })

  it('heightRuler labels only the stepped levels but keeps every tick', () => {
    const r = heightRuler(bay({ h: 6 }), 2)
    expect(r.labels.map((t) => t.value)).toEqual([2, 4, 6])
    expect(r.segments.length / 6).toBe(1 + 7)
  })
})

describe('camera fit', () => {
  const MARGIN = 0.1
  const views: HoldCameraView[] = ['iso', 'top', 'side']
  const fit = (bays: Bay[], view: HoldCameraView, aspect: number) => {
    const bounds = holdBounds(bays, false)
    const cam = new PerspectiveCamera(45, aspect, 0.01, 10000)
    const frame = cameraFrame(view, bounds, 45, aspect)
    cam.position.set(...frame.position)
    cam.lookAt(...frame.target)
    cam.updateMatrixWorld()
    return bounds.corners.map((c) => new Vector3(...c).project(cam))
  }
  // a C2-like hold: two bays end to end
  const c2 = [bay({ id: 'a', w: 8, l: 15, h: 4, z: 0 }), bay({ id: 'b', x: 1, w: 6, l: 9, h: 4, z: 16 })]

  it('frames every bay corner inside the viewport with a margin, centred and tight, for each view and aspect', () => {
    for (const view of views) {
      for (const aspect of [0.6, 1.33, 2.2]) {
        const ndc = fit(c2, view, aspect)
        const span = (axis: 'x' | 'y') => [Math.min(...ndc.map((p) => p[axis])), Math.max(...ndc.map((p) => p[axis]))] as const
        const [x0, x1] = span('x')
        const [y0, y1] = span('y')
        const label = `${view} ${aspect}`
        for (const v of [x0, x1, y0, y1]) expect(Math.abs(v), label).toBeLessThanOrEqual(1 - MARGIN + 1e-6)
        // centred on the hold's projection, and filling the view up to the margin on the binding axis
        expect(Math.abs(x0 + x1), label).toBeLessThan(1e-6)
        expect(Math.abs(y0 + y1), label).toBeLessThan(1e-6)
        expect(Math.max(x1, y1), label).toBeGreaterThan(1 - MARGIN - 1e-6)
        expect(ndc.every((p) => p.z > -1 && p.z < 1), label).toBe(true)
      }
    }
  })

  it('counts a spun bay by its turned corners', () => {
    const spun = holdBounds([bay({ w: 2, l: 8, h: 2, rot: [0, 90, 0] })], false)
    const xs = spun.corners.map((c) => c[0])
    const zs = spun.corners.map((c) => c[2])
    // 90 degrees about y: the 8-long side now runs along x
    expect(Math.max(...xs) - Math.min(...xs)).toBeCloseTo(8)
    expect(Math.max(...zs) - Math.min(...zs)).toBeCloseTo(2)
    expect(spun.corners).toHaveLength(8)
  })
})

describe('framing with the ship hologram (Polish 2 §3, controller check)', () => {
  // grids inside a much larger hull, like the Ironclad's (cells): the hull runs 96 long, the grids 31
  const grids = [bay({ x: -8, z: -32, w: 16, l: 31, h: 6 })]
  const hull: Vec3[] = []
  for (const x of [-22, 17]) for (const y of [-8, 9]) for (const z of [-48, 47]) hull.push([x, y, z])
  const views: HoldCameraView[] = ['iso', 'top', 'side']

  /** the corner's position in the camera's view: [across, up, depth] (depth > 0 in front) */
  function inView(frame: { position: Vec3; target: Vec3 }, aspect: number, corner: Vec3): boolean {
    const cam = new PerspectiveCamera(45, aspect, 0.01, 1e6)
    cam.position.set(...frame.position)
    cam.lookAt(...frame.target)
    cam.updateMatrixWorld(true)
    const p = new Vector3(...corner).project(cam)
    return Math.abs(p.x) <= 1 + 1e-6 && Math.abs(p.y) <= 1 + 1e-6 && p.z < 1
  }

  it('frames the whole hull once it is shown, from every preset; the grids alone without it', () => {
    for (const view of views) {
      const withHull = frameBounds(grids, true, undefined, hull)
      const frame = cameraFrame(view, withHull, 45, 1.6)
      for (const c of hull) expect(inView(frame, 1.6, c), `${view} ${c}`).toBe(true)
      // without the hologram: today's framing
      expect(frameBounds(grids, true, undefined, undefined)).toEqual(holdBounds(grids, true))
    }
  })

  it('hold cockpit: the view frames the grids and marks, not the hull; the clip bounds still hold the hull', () => {
    const marks: Vec3[] = [
      [-2, 0, -36],
      [2, 1, -34]
    ]
    const { fit, clip } = rigBounds(grids, true, undefined, hull, marks)
    expect(fit).toEqual(frameBounds(grids, true, undefined, marks))
    for (const c of [...holdBounds(grids, true).corners, ...marks]) expect(clip.corners).toContainEqual(c)
    for (const c of hull) expect(clip.corners).toContainEqual(c)
    // without a hull both are the same bounds
    const bare = rigBounds(grids, true, undefined, undefined, marks)
    expect(bare.clip).toBe(bare.fit)
    for (const view of views) {
      const frame = cameraFrame(view, fit, 45, 1.6)
      // the cargo is framed; the hull bleeds out of the view
      for (const c of fit.corners) expect(inView(frame, 1.6, c), `${view} ${c}`).toBe(true)
      expect(hull.some((c) => !inView(frame, 1.6, c)), view).toBe(true)
      // the cargo fills more of the view than when the hull was framed
      const hullFramed = cameraFrame(view, frameBounds(grids, true, undefined, [...hull, ...marks]), 45, 1.6)
      const d = (f: { position: Vec3; target: Vec3 }) => Math.hypot(f.position[0] - f.target[0], f.position[1] - f.target[1], f.position[2] - f.target[2])
      expect(d(frame), view).toBeLessThan(d(hullFramed))
      // near and far, from the cargo frame, hold every hull corner
      const planes = cameraClip(frame, clip)
      const dist = (c: Vec3) => Math.hypot(c[0] - frame.position[0], c[1] - frame.position[1], c[2] - frame.position[2])
      for (const c of hull) {
        expect(dist(c), view).toBeGreaterThan(planes.near)
        expect(dist(c), view).toBeLessThan(planes.far)
      }
    }
  })

  it('near and far hold the hull and the grids from any view, also zoomed out as far as allowed', () => {
    const bounds = frameBounds(grids, true, undefined, hull)
    for (const view of views) {
      const frame = cameraFrame(view, bounds, 45, 1.6)
      const clip = cameraClip(frame, bounds)
      const dist = (from: Vec3, c: Vec3) => Math.hypot(c[0] - from[0], c[1] - from[1], c[2] - from[2])
      for (const c of bounds.corners) {
        expect(dist(frame.position, c), view).toBeGreaterThan(clip.near)
        expect(dist(frame.position, c), view).toBeLessThan(clip.far)
      }
      // orbiting at the zoom-out limit, from any direction, the farthest corner is still before the far plane
      const reach = Math.max(...bounds.corners.map((c) => dist(frame.target, c)))
      expect(clip.maxDistance + reach, view).toBeLessThan(clip.far)
      // the limit leaves room to step back from the framed view
      expect(clip.maxDistance, view).toBeGreaterThan(2 * dist(frame.position, frame.target))
    }
  })
})

describe('insetView (hold cockpit band)', () => {
  it('no band: the canvas itself; a band: the free part below it, its frame shifted down by half the band', () => {
    expect(insetView(45, 800, 600, 0)).toEqual({ fovDeg: 45, aspect: 800 / 600, offsetY: -0 })
    const v = insetView(45, 800, 600, 150)
    expect(Math.tan((v.fovDeg * Math.PI) / 360)).toBeCloseTo(Math.tan((45 * Math.PI) / 360) * 0.75)
    expect(v.aspect).toBeCloseTo(800 / 450)
    expect(v.offsetY).toBe(-75)
    // a band taller than the canvas never leaves less than a fifth of it
    expect(insetView(45, 800, 600, 900).offsetY).toBeCloseTo(-240)
  })
})
