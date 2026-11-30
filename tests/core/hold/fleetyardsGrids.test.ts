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

// an Ironclad-like ship: its four main grids as BCA's data lays them out, and FleetYards' boxes for them
const IRONCLAD = 'Test Ironclad'
const ironcladGrids: RawGrid[] = [
  { id: 'hold-center-1', x: 0, z: 0, w: 6, l: 20, h: 6 },
  { id: 'hold-center-2', x: 8, z: 0, w: 6, l: 20, h: 6 },
  { id: 'hold-1', x: 0, z: 21, w: 6, l: 10, h: 6 },
  { id: 'hold-2', x: 8, z: 21, w: 6, l: 10, h: 6 },
  { id: 'lift-1', x: -4, z: 0, w: 2, l: 2, h: 2, autoLoad: false }
]
const ironcladBays = (frame?: object) => ({
  ...(frame ? { frame } : {}),
  anchored: true,
  bays: [
    { id: 'hold-center-1', x: -8, z: -14, faces: { 'z-': 'exit', 'x+': 'aisle', 'x-': 'wall', 'z+': 'aisle', 'y-': 'floor' } },
    { id: 'hold-center-2', x: 2, z: -14, faces: { 'z-': 'exit', 'x-': 'aisle', 'x+': 'wall', 'z+': 'aisle', 'y-': 'floor' } },
    { id: 'hold-1', x: -8, z: 7, faces: { 'z-': 'exit', 'x+': 'aisle', 'x-': 'wall', 'z+': 'wall', 'y-': 'floor' } },
    { id: 'hold-2', x: 2, z: 7, faces: { 'z-': 'exit', 'x-': 'aisle', 'x+': 'wall', 'z+': 'wall', 'y-': 'floor' } }
  ]
})
const ironcladFy: FleetyardsGrid[] = [
  grid('hardpoint_cargogrid_rear_left', [-6.5, -2.325, 0.875], [7.5, 7.5, 12.5], Q0, 360),
  grid('hardpoint_cargogrid_rear_right', [6.5, -2.325, 0.875], [7.5, 7.5, 12.5], Q0, 360),
  grid('hardpoint_cargogrid_front_left', [-6.5, -2.325, -19.625], [7.5, 7.5, 25], Q0, 720),
  grid('hardpoint_cargogrid_front_right', [6.5, -2.325, -19.625], [7.5, 7.5, 25], Q0, 720),
  grid('hardpoint_cargogrid_secure_front_left', [-3.125, -0.625, -49.5], [2.5, 2.5, 2.5], Q0, 8)
]
const ironcladPlaced = {
  'hold-center-1': { x: -6.5, y: -6.075, z: -19.625, rotY: 0 },
  'hold-center-2': { x: 6.5, y: -6.075, z: -19.625, rotY: 0 },
  'hold-1': { x: -6.5, y: -6.075, z: 0.875, rotY: 0 },
  'hold-2': { x: 6.5, y: -6.075, z: 0.875, rotY: 0 }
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
  it("places the Ironclad's four main grids on FleetYards' boxes: footprint centre, floor, no turn", () => {
    const d = data(IRONCLAD, ironcladGrids, ironcladBays({ fore: 'z-', starboard: 'x+' }))
    const got = fleetyardsHolo('drak-ironclad', holdFor(IRONCLAD, d, 0), d, ironcladFy)
    expect(got.status).toBe('ok')
    if (got.status !== 'ok') return
    expect(got.entry).toEqual({ slug: 'drak-ironclad', verified: false, model: { scale: 1, rotation: [0, 0, 0], offset: [0, 0, 0] }, grids: ironcladPlaced, source: 'fleetyards' })
    expect(got.fore).toEqual({ face: 'z-', known: true })
    expect(got.conflict).toBe(false)
    expect(got.matched).toEqual([
      { grid: 'hold-center-1', fleetyards: 'hardpoint_cargogrid_front_left' },
      { grid: 'hold-center-2', fleetyards: 'hardpoint_cargogrid_front_right' },
      { grid: 'hold-1', fleetyards: 'hardpoint_cargogrid_rear_left' },
      { grid: 'hold-2', fleetyards: 'hardpoint_cargogrid_rear_right' }
    ])
    // the lift is not a main grid; the secure hold has no main grid of its size
    expect(got.unmatchedGrids).toEqual([])
    expect(got.unmatchedFleetyards).toEqual(['hardpoint_cargogrid_secure_front_left'])
  })

  it('knows the bow from the data alone when the markup authors none', () => {
    const d = data(IRONCLAD, ironcladGrids, ironcladBays())
    const got = fleetyardsHolo('drak-ironclad', holdFor(IRONCLAD, d, 0), d, ironcladFy)
    expect(got.status === 'ok' && got.fore).toEqual({ face: 'z-', known: true })
    expect(got.status === 'ok' && got.entry.grids).toEqual(ironcladPlaced)
  })

  it("keeps the markup's bow when the data disagrees, and says so", () => {
    const d = data(IRONCLAD, ironcladGrids, ironcladBays({ fore: 'z+' }))
    const got = fleetyardsHolo('drak-ironclad', holdFor(IRONCLAD, d, 0), d, ironcladFy)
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
    const got = fleetyardsHolo('drak-cutlass-black', holdFor(ship, d, 0), d, [
      grid('hardpoint_cargogrid_main', [0, -0.75, 4.5], [5, 2.5, 6.25], Q180, 40),
      grid('hardpoint_cargogrid_rear', [0, -0.75, 10.9], [1.25, 2.5, 3.75], Q180, 6)
    ])
    expect(got.status).toBe('ok')
    if (got.status !== 'ok') return
    expect(got.entry.model.rotation).toEqual([0, 180, 0])
    expect(got.entry.grids).toEqual({ main: { x: 0, y: -2, z: -4.5, rotY: 0 }, rear: { x: 0, y: -2, z: -10.9, rotY: 0 } })
    expect(got.fore).toEqual({ face: 'z+', known: true })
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
    expect(got.fore).toEqual({ face: 'x+', known: true })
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
    const d = data(IRONCLAD, [...ironcladGrids, { id: 'extra', x: 20, z: 0, w: 3, l: 3, h: 3 }], ironcladBays({ fore: 'z-' }))
    const got = fleetyardsHolo('drak-ironclad', holdFor(IRONCLAD, d, 0), d, ironcladFy.slice(0, 3))
    expect(got.status).toBe('ok')
    if (got.status !== 'ok') return
    expect(Object.keys(got.entry.grids).sort()).toEqual(['hold-1', 'hold-2', 'hold-center-1'])
    expect(got.unmatchedGrids).toEqual(['hold-center-2', 'extra'])
    expect(got.unmatchedFleetyards).toEqual([])
    expect(got.entry.seed).toBe(true)
  })

  it('is unusable with no grids, only tilted grids, overlapping grids or nothing that matches', () => {
    const d = data(IRONCLAD, ironcladGrids, ironcladBays())
    const hold = holdFor(IRONCLAD, d, 0)
    expect(fleetyardsHolo('x', hold, d, [])).toEqual({ status: 'unusable', reason: 'none', skipped: [] })
    const tilted = grid('t', [0, 0, 0], [7.5, 7.5, 25], [Math.sin(Math.PI / 8), 0, 0, Math.cos(Math.PI / 8)])
    expect(fleetyardsHolo('x', hold, d, [tilted])).toEqual({ status: 'unusable', reason: 'tilted', skipped: ['t'] })
    const folded = [...ironcladFy.slice(0, 2), grid('folded', [-6, -2, 0], [7.5, 7.5, 12.5])]
    expect(fleetyardsHolo('x', hold, d, folded)).toMatchObject({ status: 'unusable', reason: 'folded' })
    expect(fleetyardsHolo('x', hold, d, [grid('odd', [20, 0, 0], [3, 3, 3]), tilted])).toEqual({ status: 'unusable', reason: 'no-match', skipped: ['t'] })
  })
})

describe('the view the PC serves', () => {
  const d = data(IRONCLAD, ironcladGrids, ironcladBays({ fore: 'z-' }))
  const result = fleetyardsHolo('drak-ironclad', holdFor(IRONCLAD, d, 0), d, ironcladFy)

  it('carries the entry with its game version, and reads back the same on the client', () => {
    const view = fleetyardsView(result, { gameVersion: '4.10.3-live.1', fetchedAt: '2026-11-30T12:00:00.000Z' })
    expect(view).toMatchObject({ status: 'ok', reason: null, gameVersion: '4.10.3-live.1', fore: { face: 'z-', known: true } })
    expect(view.entry).toEqual({ ...(result.status === 'ok' ? result.entry : {}), gameVersion: '4.10.3-live.1' })
    expect(parseFleetyardsView(JSON.parse(JSON.stringify(view)))).toEqual(view)
  })

  it('keeps a partial entry a seed on the client', () => {
    const partial = fleetyardsHolo('drak-ironclad', holdFor(IRONCLAD, d, 0), d, ironcladFy.slice(0, 3))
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
  const d = data(IRONCLAD, ironcladGrids, ironcladBays())
  const hold = holdFor(IRONCLAD, d, 0)
  const view = (fore: { face: 'z-' | 'z+' | 'x+'; known: boolean }) => {
    const v = fleetyardsView(fleetyardsHolo('drak-ironclad', hold, d, ironcladFy), { gameVersion: null, fetchedAt: null })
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

  it("never overrides the markup's bow, and leaves the hold alone without usable grids", () => {
    const authored = { ...hold, fore: { face: 'z-' as const, known: true } }
    expect(withFleetyardsFore(authored, view({ face: 'z+', known: true }), null)).toBe(authored)
    expect(withFleetyardsFore(hold, null, null)).toBe(hold)
    expect(withFleetyardsFore(hold, fleetyardsView(null, { gameVersion: null, fetchedAt: null }), null)).toBe(hold)
  })
})
