import { describe, expect, it } from 'vitest'
import { FLEETYARDS_NOT_USED, fleetyardsBoxes, fleetyardsHolo, fleetyardsView, overlappingGrids, parseFleetyardsGrids, parseFleetyardsView, withFleetyardsFore, type FleetyardsGrid } from '@core/hold/fleetyardsGrids'
import { holdFor } from '@core/hold/grids'
import type { HoldData } from '@core/hold/types'

// Synthetic fixtures shaped like FleetYards' loadout-preview `cargoGrids` (no FleetYards answer is committed).

const Q0: [number, number, number, number] = [0, 0, 0, 1]
/** half a turn about y */
const Q180: [number, number, number, number] = [0, -1, 0, 0]
/** a quarter turn about y (-90°) */
const QM90: [number, number, number, number] = [0, -Math.SQRT1_2, 0, Math.SQRT1_2]

const grid = (name: string, position: [number, number, number], size: [number, number, number], rotation = Q0, capacity: number | null = null): FleetyardsGrid => ({
  name,
  port: name,
  position,
  rotation,
  size,
  capacity
})

interface RawGrid {
  id: string
  name?: string
  x: number
  y?: number
  z: number
  w: number
  l: number
  h: number
  autoLoad?: boolean
}
function data(ship: string, grids: RawGrid[], markup?: object): HoldData {
  return {
    grids: { ships: { [ship]: { layout: 'sccargo', grids: grids.map((g) => ({ name: g.id, y: 0, scu: g.w * g.l * g.h, group: 0, ...g })) } } },
    faces: { gridFaces: markup ? [{ ship, ...markup }] : [] }
  }
}

// a hauler with four main grids, two long ones forward and two short ones aft, as BCA's data lays them out, and
// FleetYards-shaped boxes for them (made-up positions and names: no FleetYards answer is committed)
const HAULER = 'Test Hauler'
const SLUG = 'test-hauler'
const haulerGrids: RawGrid[] = [
  { id: 'hold-center-1', x: 0, z: 0, w: 4, l: 16, h: 4 },
  { id: 'hold-center-2', x: 6, z: 0, w: 4, l: 16, h: 4 },
  { id: 'hold-1', x: 0, z: 17, w: 4, l: 8, h: 4 },
  { id: 'hold-2', x: 6, z: 17, w: 4, l: 8, h: 4 },
  { id: 'lift-1', x: -4, z: 0, w: 2, l: 2, h: 2, autoLoad: false }
]
const haulerBays = (frame?: object) => ({
  ...(frame ? { frame } : {}),
  anchored: true,
  bays: [
    { id: 'hold-center-1', x: -6, z: -11, faces: { 'z-': 'exit', 'x+': 'aisle', 'x-': 'wall', 'z+': 'aisle', 'y-': 'floor' } },
    { id: 'hold-center-2', x: 2, z: -11, faces: { 'z-': 'exit', 'x-': 'aisle', 'x+': 'wall', 'z+': 'aisle', 'y-': 'floor' } },
    { id: 'hold-1', x: -6, z: 6, faces: { 'z-': 'exit', 'x+': 'aisle', 'x-': 'wall', 'z+': 'wall', 'y-': 'floor' } },
    { id: 'hold-2', x: 2, z: 6, faces: { 'z-': 'exit', 'x-': 'aisle', 'x+': 'wall', 'z+': 'wall', 'y-': 'floor' } }
  ]
})
const haulerFy: FleetyardsGrid[] = [
  grid('cargo_rear_left', [-4.2, -1.1, 1.3], [5, 5, 10], Q0, 100),
  grid('cargo_rear_right', [4.2, -1.1, 1.3], [5, 5, 10], Q0, 100),
  grid('cargo_front_left', [-4.2, -1.1, -14.7], [5, 5, 20], Q0, 200),
  grid('cargo_front_right', [4.2, -1.1, -14.7], [5, 5, 20], Q0, 200),
  grid('cargo_secure_front', [-2.1, 0.4, -37.3], [2.5, 2.5, 2.5], Q0, 8)
]
const haulerPlaced = {
  'hold-center-1': { x: -4.2, y: -3.6, z: -14.7, rotY: 0 },
  'hold-center-2': { x: 4.2, y: -3.6, z: -14.7, rotY: 0 },
  'hold-1': { x: -4.2, y: -3.6, z: 1.3, rotY: 0 },
  'hold-2': { x: 4.2, y: -3.6, z: 1.3, rotY: 0 }
}

describe('parseFleetyardsGrids', () => {
  it('reads the top-level cargoGrids, vectors as arrays or {x, y, z(, w)}, and leaves out malformed grids and module hulls', () => {
    const raw = {
      cargoGrids: [
        { name: 'a', port: 'a', parentPort: null, position: [1, 2, 3], rotation: [0, 0, 0, 1], size: [2.5, 2.5, 2.5], capacity: 8, stripped: false },
        { name: 'b', position: { x: 1, y: 2, z: 3 }, rotation: { x: 0, y: 0, z: 0, w: 1 }, size: { x: 1.25, y: 1.25, z: 1.25 }, capacity: null },
        { name: 'no size', position: [0, 0, 0], rotation: [0, 0, 0, 1] },
        { name: 'flat', position: [0, 0, 0], rotation: [0, 0, 0, 1], size: [1, 0, 1] },
        { name: 'nan', position: [0, Number.NaN, 0], rotation: [0, 0, 0, 1], size: [1, 1, 1] },
        { name: '', position: [0, 0, 0], rotation: [0, 0, 0, 1], size: [1, 1, 1] },
        'junk'
      ],
      moduleHulls: [{ cargoGrids: [{ name: 'module', position: [0, 0, 0], rotation: [0, 0, 0, 1], size: [1, 1, 1] }] }]
    }
    expect(parseFleetyardsGrids(raw)).toEqual([
      { name: 'a', port: 'a', position: [1, 2, 3], rotation: [0, 0, 0, 1], size: [2.5, 2.5, 2.5], capacity: 8 },
      { name: 'b', port: null, position: [1, 2, 3], rotation: [0, 0, 0, 1], size: [1.25, 1.25, 1.25], capacity: null }
    ])
    expect(parseFleetyardsGrids(null)).toEqual([])
    expect(parseFleetyardsGrids([raw.cargoGrids[0]])).toHaveLength(1)
  })

  it('refuses a grid placed or sized past 500 m on any axis', () => {
    const ok = { name: 'ok', position: [-500, 0, 499.9], rotation: [0, 0, 0, 1], size: [500, 2.5, 2.5] }
    const far = { ...ok, name: 'far', position: [0, -500.1, 0] }
    const huge = { ...ok, name: 'huge', size: [1.25, 1.25, 1e6] }
    expect(parseFleetyardsGrids([ok, far, huge]).map((g) => g.name)).toEqual(['ok'])
  })
})

describe('fleetyardsBoxes', () => {
  it('turns each grid into its box in the model frame: centre, floor and extents', () => {
    const { boxes, tilted } = fleetyardsBoxes([
      grid('upright', [1, 2, 3], [2.5, 5, 7.5]),
      grid('quarter', [0, 0, 0], [5, 5, 7.5], QM90),
      grid('flipped', [0, 0, 0], [5, 2.5, 6.25], Q180),
      grid('upside down', [0, 0, 0], [1.25, 2.5, 3.75], [1, 0, 0, 0])
    ])
    expect(tilted).toEqual([])
    expect(boxes[0]).toMatchObject({ centre: [1, 2, 3], min: [-0.25, -0.5, -0.75], max: [2.25, 4.5, 6.75], extent: [2.5, 5, 7.5] })
    expect(boxes[1]!.extent.map((v) => +v.toFixed(6))).toEqual([7.5, 5, 5])
    expect(boxes[2]!.extent.map((v) => +v.toFixed(6))).toEqual([5, 2.5, 6.25])
    expect(boxes[3]!.extent.map((v) => +v.toFixed(6))).toEqual([1.25, 2.5, 3.75])
  })

  it('skips a grid whose up axis is not world y, or that is turned off the axes', () => {
    const s = Math.sin(Math.PI / 12)
    const c = Math.cos(Math.PI / 12)
    const { boxes, tilted } = fleetyardsBoxes([grid('rolled', [0, 0, 0], [1, 1, 1], [s, 0, 0, c]), grid('yawed', [0, 0, 0], [1, 1, 1], [0, s, 0, c]), grid('ok', [0, 0, 0], [1, 1, 1])])
    expect(tilted).toEqual(['rolled', 'yawed'])
    expect(boxes.map((b) => b.name)).toEqual(['ok'])
  })

  it('finds grids that overlap (a folded flight pose), tilted ones included, but not grids that only touch', () => {
    expect(overlappingGrids([grid('a', [0, 0, 0], [2, 2, 2]), grid('b', [2, 0, 0], [2, 2, 2])])).toBeNull()
    expect(overlappingGrids([grid('a', [0, 0, 0], [2, 2, 2]), grid('b', [1, 0.5, 0], [2, 2, 2])])).toEqual(['a', 'b'])
    // turned 45° about z: its corner reaches into its neighbour, though their faces would only touch upright
    const s = Math.sin(Math.PI / 8)
    const c = Math.cos(Math.PI / 8)
    expect(overlappingGrids([grid('a', [0, 0, 0], [2, 2, 2]), grid('tilted', [2, 0, 0], [2, 2, 2], [0, 0, s, c])])).toEqual(['a', 'tilted'])
    // the same turn well clear of it
    expect(overlappingGrids([grid('a', [0, 0, 0], [2, 2, 2]), grid('tilted', [2.5, 0, 0], [2, 2, 2], [0, 0, s, c])])).toBeNull()
  })
})

describe('fleetyardsHolo', () => {
  it("places a hauler's four main grids on FleetYards' boxes: footprint centre, floor, no turn", () => {
    const d = data(HAULER, haulerGrids, haulerBays({ fore: 'z-', starboard: 'x+' }))
    const got = fleetyardsHolo(SLUG, holdFor(HAULER, d, 0), d, haulerFy)
    expect(got.status).toBe('ok')
    if (got.status !== 'ok') return
    expect(got.entry).toEqual({ slug: SLUG, verified: false, model: { scale: 1, rotation: [0, 0, 0], offset: [0, 0, 0] }, grids: haulerPlaced, source: 'fleetyards' })
    expect(got.fore).toEqual({ face: 'z-', known: true })
    expect(got.conflict).toBe(false)
    expect(got.matched).toEqual([
      { grid: 'hold-center-1', fleetyards: 'cargo_front_left' },
      { grid: 'hold-center-2', fleetyards: 'cargo_front_right' },
      { grid: 'hold-1', fleetyards: 'cargo_rear_left' },
      { grid: 'hold-2', fleetyards: 'cargo_rear_right' }
    ])
    // the lift is not a main grid; the secure hold has no main grid of its size
    expect(got.unmatchedGrids).toEqual([])
    expect(got.unmatchedFleetyards).toEqual(['cargo_secure_front'])
  })

  it('knows the bow from the data alone when the markup authors none', () => {
    const d = data(HAULER, haulerGrids, haulerBays())
    const got = fleetyardsHolo(SLUG, holdFor(HAULER, d, 0), d, haulerFy)
    expect(got.status === 'ok' && got.fore).toEqual({ face: 'z-', known: true })
    expect(got.status === 'ok' && got.entry.grids).toEqual(haulerPlaced)
  })

  it("keeps the markup's bow when the data disagrees, and says so", () => {
    const d = data(HAULER, haulerGrids, haulerBays({ fore: 'z+' }))
    const got = fleetyardsHolo(SLUG, holdFor(HAULER, d, 0), d, haulerFy)
    expect(got.status).toBe('ok')
    if (got.status !== 'ok') return
    expect(got.fore).toEqual({ face: 'z+', known: true })
    expect(got.conflict).toBe(true)
    expect(got.entry.model.rotation).toEqual([0, 180, 0])
  })

  it('turns the model half round when the data has the stern at z- (a rear-ramp ship laid out the other way)', () => {
    const ship = 'Test Cutlass'
    const d = data(ship, [
      { id: 'rear', x: 1.5, z: 0, w: 1, l: 3, h: 2 },
      { id: 'main', x: 0, z: 4, w: 4, l: 5, h: 2 }
    ])
    const got = fleetyardsHolo('test-cutlass', holdFor(ship, d, 0), d, [
      grid('cargo_main', [0.2, -0.6, 3.9], [5, 2.5, 6.25], Q180, 40),
      grid('cargo_rear', [0.2, -0.6, 10.1], [1.25, 2.5, 3.75], Q180, 6)
    ])
    expect(got.status).toBe('ok')
    if (got.status !== 'ok') return
    expect(got.entry.model.rotation).toEqual([0, 180, 0])
    expect(got.entry.grids).toEqual({ main: { x: -0.2, y: -1.85, z: -3.9, rotY: 0 }, rear: { x: -0.2, y: -1.85, z: -10.1, rotY: 0 } })
    // one grid order is one vote: the bow is FleetYards' guess, not settled
    expect(got.fore).toEqual({ face: 'z+', known: false })
  })

  it('turns the model a quarter round when the data lays the grids across the hull', () => {
    const ship = 'Test Sideways'
    const d = data(ship, [
      { id: 'a', x: 0, z: 0, w: 8, l: 2, h: 2 },
      { id: 'b', x: 9, z: 0, w: 4, l: 2, h: 2 }
    ])
    const got = fleetyardsHolo('test-sideways', holdFor(ship, d, 0), d, [grid('big', [0, 1.25, 0], [2.5, 2.5, 10]), grid('small', [0, 1.25, -12], [2.5, 2.5, 5])])
    expect(got.status).toBe('ok')
    if (got.status !== 'ok') return
    // the data's x+ is the nose (-z): the model turned -90° about y, the grids keep their data orientation
    expect(got.entry.model.rotation).toEqual([0, -90, 0])
    expect(got.entry.grids).toEqual({ a: { x: 0, y: 0, z: 0, rotY: 0 }, b: { x: 12, y: 0, z: 0, rotY: 0 } })
    expect(got.fore).toEqual({ face: 'x+', known: false })
  })

  it('needs two votes for a known bow: one grid order alone keeps the bow unsettled, the unsettled FRONT pointing where FleetYards puts it', () => {
    const ship = 'Test Lifter'
    // a big grid forward and a small one aft: only their order along the hull tells the turns apart
    const d = data(ship, [
      { id: 'big', x: 0, z: 0, w: 8, l: 12, h: 4 },
      { id: 'small', x: 1, z: 13, w: 6, l: 8, h: 4 }
    ])
    const hold = holdFor(ship, d, 0)
    const fy = [grid('cargo_big', [0, -3, -6], [10, 5, 15]), grid('cargo_small', [0, -3, 8], [7.5, 5, 10])]
    const got = fleetyardsHolo('test-lifter', hold, d, fy)
    expect(got.status === 'ok' && got.fore).toEqual({ face: 'z-', known: false })
    expect(got.status === 'ok' && got.entry.model.rotation).toEqual([0, 0, 0])
    // the same grids mirrored along the hull turn the model round, and the bow is still only a guess
    const mirrored = fleetyardsHolo('test-lifter', hold, d, fy.map((g) => ({ ...g, position: [g.position[0], g.position[1], -g.position[2]] as typeof g.position })))
    expect(mirrored.status === 'ok' && mirrored.fore).toEqual({ face: 'z+', known: false })
    expect(mirrored.status === 'ok' && mirrored.entry.model.rotation).toEqual([0, 180, 0])
  })

  it('leaves the bow unknown (z-, the convention) when nothing tells the turns apart', () => {
    const ship = 'Test Cube'
    const d = data(ship, [{ id: 'only', x: 0, z: 0, w: 2, l: 2, h: 2 }])
    const got = fleetyardsHolo('test-cube', holdFor(ship, d, 0), d, [grid('hardpoint_cargo', [3, 0, 4], [2.5, 2.5, 2.5])])
    expect(got.status === 'ok' && got.fore).toEqual({ face: 'z-', known: false })
    expect(got.status === 'ok' && got.entry.grids).toEqual({ only: { x: 3, y: -1.25, z: 4, rotY: 0 } })
  })

  it("tells identical grids apart by the names' side words", () => {
    const ship = 'Test Words'
    const d = data(ship, [
      { id: 'rear-right', name: 'Rear Right', x: 0, z: 0, w: 2, l: 4, h: 4 },
      { id: 'rear-left', name: 'Rear Left', x: 0, z: 0, w: 2, l: 4, h: 4 }
    ])
    const got = fleetyardsHolo('test-words', holdFor(ship, d, 0), d, [grid('hardpoint_cargo_rear_left', [-7, 0, 30], [2.5, 5, 5]), grid('hardpoint_cargo_rear_right', [7, 0, 30], [2.5, 5, 5])])
    expect(got.status === 'ok' && got.matched).toEqual([
      { grid: 'rear-right', fleetyards: 'hardpoint_cargo_rear_right' },
      { grid: 'rear-left', fleetyards: 'hardpoint_cargo_rear_left' }
    ])
  })

  it("tells identical grids apart by the markup's walls, which face out of the hold", () => {
    const ship = 'Test Walls'
    const d = data(ship, [
      { id: 'one', x: 0, z: 0, w: 2, l: 4, h: 2 },
      { id: 'two', x: 0, z: 0, w: 2, l: 4, h: 2 }
    ], {
      bays: [
        { id: 'one', faces: { 'x+': 'wall', 'x-': 'aisle' } },
        { id: 'two', faces: { 'x-': 'wall', 'x+': 'aisle' } }
      ]
    })
    const got = fleetyardsHolo('test-walls', holdFor(ship, d, 0), d, [grid('p', [-5, 0, 0], [2.5, 2.5, 5]), grid('q', [5, 0, 0], [2.5, 2.5, 5])])
    expect(got.status === 'ok' && got.entry.grids).toEqual({ one: { x: 5, y: -1.25, z: 0, rotY: 0 }, two: { x: -5, y: -1.25, z: 0, rotY: 0 } })
  })

  it('places what matches and lists the rest on both sides: the unplaced grids are left to the estimate (a seed)', () => {
    const d = data(HAULER, [...haulerGrids, { id: 'extra', x: 20, z: 0, w: 3, l: 3, h: 3 }], haulerBays({ fore: 'z-' }))
    const got = fleetyardsHolo(SLUG, holdFor(HAULER, d, 0), d, haulerFy.slice(0, 3))
    expect(got.status).toBe('ok')
    if (got.status !== 'ok') return
    expect(Object.keys(got.entry.grids).sort()).toEqual(['hold-1', 'hold-2', 'hold-center-1'])
    expect(got.unmatchedGrids).toEqual(['hold-center-2', 'extra'])
    expect(got.unmatchedFleetyards).toEqual([])
    expect(got.entry.seed).toBe(true)
  })

  it('is unusable with no grids, only tilted grids, overlapping grids or nothing that matches', () => {
    const d = data(HAULER, haulerGrids, haulerBays())
    const hold = holdFor(HAULER, d, 0)
    expect(fleetyardsHolo('x', hold, d, [])).toEqual({ status: 'unusable', reason: 'none', skipped: [] })
    const tilted = grid('t', [0, 0, 0], [5, 5, 20], [Math.sin(Math.PI / 8), 0, 0, Math.cos(Math.PI / 8)])
    expect(fleetyardsHolo('x', hold, d, [tilted])).toEqual({ status: 'unusable', reason: 'tilted', skipped: ['t'] })
    // a partial intersection where the ship has a grid turned off the axes (a module swung): a folded flight pose
    const yaw2 = [0, Math.sin(Math.PI / 180), 0, Math.cos(Math.PI / 180)] as [number, number, number, number]
    const folded = [...haulerFy.slice(0, 2), grid('folded', [-4, -1, 0], [5, 5, 10], yaw2)]
    expect(fleetyardsHolo('x', hold, d, folded)).toMatchObject({ status: 'unusable', reason: 'folded' })
    expect(fleetyardsHolo('x', hold, d, [grid('odd', [20, 0, 0], [3, 3, 3]), tilted])).toEqual({ status: 'unusable', reason: 'no-match', skipped: ['t'] })
  })

  it('says OVERLAPPING GRIDS, not a folded pose, for a partial intersection between grids all square to the axes', () => {
    const d = data(HAULER, haulerGrids, haulerBays())
    const hold = holdFor(HAULER, d, 0)
    // a smaller room grid reaching a little way into a bigger one, every grid square (as a capital ship's cargo room)
    const overlap = [...haulerFy, grid('cargo_room_medium', [-4.2, -1.1, 7.5], [1.25, 5, 5])]
    expect(fleetyardsHolo('x', hold, d, overlap)).toEqual({ status: 'unusable', reason: 'overlap', skipped: [] })
    // the same with a module grid lying on its side elsewhere in the model: a folded flight pose
    const onSide = grid('module_on_side', [30, 0, 0], [2.5, 2.5, 5], [Math.SQRT1_2, 0, 0, Math.SQRT1_2])
    expect(fleetyardsHolo('x', hold, d, [...overlap, onSide])).toEqual({ status: 'unusable', reason: 'folded', skipped: ['module_on_side'] })
    expect(FLEETYARDS_NOT_USED.overlap).toBe('FLEETYARDS GRIDS NOT USED · OVERLAPPING GRIDS')
  })

  it('weighs only boxes a main grid fits, at most 64 of them, and lists the rest as unmatched', () => {
    const d = data(HAULER, haulerGrids, haulerBays({ fore: 'z-' }))
    // 100 boxes no main grid fits, listed first, well clear of the hold
    const decoys = Array.from({ length: 100 }, (_, i) => grid(`decoy_${i}`, [i * 4, 50, 0], [3, 3, 3]))
    const got = fleetyardsHolo(SLUG, holdFor(HAULER, d, 0), d, [...decoys, ...haulerFy])
    expect(got.status === 'ok' && got.entry.grids).toEqual(haulerPlaced)
    expect(got.status === 'ok' && got.unmatchedFleetyards).toHaveLength(101)
    // 80 boxes every grid fits: the first 64 are weighed, so the four placed are among them
    const fitting = Array.from({ length: 80 }, (_, i) => grid(`fits_${i}`, [i * 6, 50, 0], [5, 5, 10]))
    const many = fleetyardsHolo(SLUG, holdFor(HAULER, d, 0), d, fitting)
    expect(many.status === 'ok' && many.matched.every((m) => Number(m.fleetyards.slice(5)) < 64)).toBe(true)
  })

  it('reads no side word from a name that is an Object member (constructor, toString)', () => {
    const ship = 'Test Members'
    const d = data(ship, [{ id: 'one', name: 'Constructor', x: 0, z: 0, w: 2, l: 4, h: 2 }])
    const got = fleetyardsHolo('test-members', holdFor(ship, d, 0), d, [grid('cargo_tostring_constructor', [0, 0, 0], [2.5, 2.5, 5])])
    expect(got.status === 'ok' && got.matched).toEqual([{ grid: 'one', fleetyards: 'cargo_tostring_constructor' }])
  })

  it('leaves out a grid wholly inside another, and a duplicate at the same place, before the overlap test', () => {
    const d = data(HAULER, haulerGrids, haulerBays({ fore: 'z-' }))
    const hold = holdFor(HAULER, d, 0)
    const extra = [...haulerFy, grid('cargo_rear_left_inner', [-4.2, -2.35, 1.3], [2.5, 2.5, 2.5]), { ...haulerFy[1]!, name: 'cargo_rear_right_again' }]
    const got = fleetyardsHolo(SLUG, hold, d, extra)
    expect(got.status).toBe('ok')
    if (got.status !== 'ok') return
    expect(got.entry.grids).toEqual(haulerPlaced)
    expect(got.skipped).toEqual(['cargo_rear_left_inner', 'cargo_rear_right_again'])
    expect(got.unmatchedFleetyards).toEqual(['cargo_secure_front'])
  })
})

describe('the view the PC serves', () => {
  const d = data(HAULER, haulerGrids, haulerBays({ fore: 'z-' }))
  const result = fleetyardsHolo(SLUG, holdFor(HAULER, d, 0), d, haulerFy)

  it('carries the entry with its game version, and reads back the same on the client', () => {
    const view = fleetyardsView(result, { gameVersion: '4.10.3-live.1', fetchedAt: '2026-11-30T12:00:00.000Z' })
    expect(view).toMatchObject({ status: 'ok', reason: null, gameVersion: '4.10.3-live.1', fore: { face: 'z-', known: true } })
    expect(view.entry).toEqual({ ...(result.status === 'ok' ? result.entry : {}), gameVersion: '4.10.3-live.1' })
    expect(parseFleetyardsView(JSON.parse(JSON.stringify(view)))).toEqual(view)
  })

  it('keeps a partial entry a seed on the client', () => {
    const partial = fleetyardsHolo(SLUG, holdFor(HAULER, d, 0), d, haulerFy.slice(0, 3))
    const view = parseFleetyardsView(JSON.parse(JSON.stringify(fleetyardsView(partial, { gameVersion: null, fetchedAt: null }))))
    expect(view?.entry?.seed).toBe(true)
    expect(view?.entry?.gameVersion).toBeUndefined()
  })

  it('says why, for grids that cannot be had or used', () => {
    expect(fleetyardsView(null, { gameVersion: null, fetchedAt: null })).toMatchObject({ status: 'unavailable', reason: 'unavailable', entry: null, fore: null })
    const folded = fleetyardsView({ status: 'unusable', reason: 'folded', skipped: [] }, { gameVersion: 'v1', fetchedAt: null })
    expect(parseFleetyardsView(folded)).toEqual(folded)
    expect(FLEETYARDS_NOT_USED.folded).toBe('FLEETYARDS GRIDS NOT USED · MODEL IN FOLDED FLIGHT POSE')
  })

  it('refuses an answer that is not one', () => {
    expect(parseFleetyardsView(null)).toBeNull()
    expect(parseFleetyardsView({ status: 'great' })).toBeNull()
    const view = fleetyardsView(result, { gameVersion: null, fetchedAt: null })
    // an ok view needs a FleetYards entry and a bow
    expect(parseFleetyardsView({ ...view, entry: { ...view.entry, source: 'hand' } })).toBeNull()
    expect(parseFleetyardsView({ ...view, fore: { face: 'y+', known: true } })).toBeNull()
    expect(parseFleetyardsView({ ...view, gameVersion: '<'.repeat(100), matched: [{ grid: 1 }] })).toMatchObject({ gameVersion: null, matched: [] })
  })

  it('never matches the stand-in bay of a ship BCA has no grid data for', () => {
    const none: HoldData = { grids: { ships: {} }, faces: { gridFaces: [] } }
    expect(fleetyardsHolo('x', holdFor('Unknown', none, 64), none, [grid('g', [0, 0, 0], [10, 2.5, 5])])).toMatchObject({ status: 'unusable', reason: 'no-match' })
  })
})

describe('withFleetyardsFore', () => {
  const d = data(HAULER, haulerGrids, haulerBays())
  const hold = holdFor(HAULER, d, 0)
  const view = (fore: { face: 'z-' | 'z+' | 'x+'; known: boolean }) => {
    const v = fleetyardsView(fleetyardsHolo(SLUG, hold, d, haulerFy), { gameVersion: null, fetchedAt: null })
    return { ...v, fore }
  }

  it("marks the bow FleetYards' layout settles, with the hologram on or off", () => {
    expect(hold.fore).toEqual({ face: 'z-', known: false })
    const v = view({ face: 'z-', known: true })
    expect(withFleetyardsFore(hold, v, null).fore).toEqual({ face: 'z-', known: true })
    expect(withFleetyardsFore(hold, v, v.entry).fore).toEqual({ face: 'z-', known: true })
  })

  it("follows the drawn FleetYards hull's nose even when the data cannot tell; otherwise keeps the convention", () => {
    const v = view({ face: 'x+', known: false })
    expect(withFleetyardsFore(hold, v, v.entry).fore).toEqual({ face: 'x+', known: false })
    expect(withFleetyardsFore(hold, v, null)).toBe(hold)
  })

  it("never marks a green FRONT that contradicts a drawn hull calibrated by hand or by the user", () => {
    const v = view({ face: 'z-', known: true })
    const hull = (rotY: number, over: object = {}) => ({ slug: SLUG, verified: false, model: { scale: 1, rotation: [0, rotY, 0] as [number, number, number], offset: [0, 0, 0] as [number, number, number] }, grids: {}, source: 'user', ...over })
    // the user's hull, nose at the data's z-: FleetYards' bow agrees, green
    expect(withFleetyardsFore(hold, v, hull(0)).fore).toEqual({ face: 'z-', known: true })
    // turned round, its nose is at z+: the unsettled FRONT follows the hull, amber
    expect(withFleetyardsFore(hold, v, hull(180)).fore).toEqual({ face: 'z+', known: false })
    expect(withFleetyardsFore(hold, v, hull(-180)).fore).toEqual({ face: 'z+', known: false })
    // a verified hand calibration turned -90° (nose x+) agrees with a FleetYards bow at x+
    expect(withFleetyardsFore(hold, view({ face: 'x+', known: true }), hull(-90, { source: 'hand', verified: true })).fore).toEqual({ face: 'x+', known: true })
    // a hull turned off the quarter turns cannot confirm it: the unsettled FRONT where FleetYards puts the bow
    expect(withFleetyardsFore(hold, view({ face: 'z+', known: true }), hull(37)).fore).toEqual({ face: 'z+', known: false })
    // with no usable grids the arrow still follows the drawn hull's nose
    expect(withFleetyardsFore(hold, null, hull(90)).fore).toEqual({ face: 'x-', known: false })
    expect(withFleetyardsFore(hold, null, hull(0))).toBe(hold)
  })

  it("never overrides the markup's bow, and leaves the hold alone without usable grids", () => {
    const authored = { ...hold, fore: { face: 'z-' as const, known: true } }
    expect(withFleetyardsFore(authored, view({ face: 'z+', known: true }), null)).toBe(authored)
    expect(withFleetyardsFore(hold, null, null)).toBe(hold)
    expect(withFleetyardsFore(hold, fleetyardsView(null, { gameVersion: null, fetchedAt: null }), null)).toBe(hold)
  })
})
