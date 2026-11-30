import { describe, expect, it } from 'vitest'
import { CELL_METRES } from '@core/hold/holoCalibration'
import type { Bay, ShipHold } from '@core/hold/types'
import { estimateHoloEntry, FLOOR_SHARE } from '../../src/client/components/hold/holoEstimate'
import { holoLayout, schematicPlacement } from '../../src/client/components/hold/holoLayout'

const bay = (id: string, over: Partial<Bay> = {}): Bay => ({
  id, name: id, x: 0, y: 0, z: 0, w: 4, l: 8, h: 2, scu: 64, maxSize: null, group: 0,
  autoLoad: true, moduleId: null, exit: { axis: 'z', dir: -1 }, floor: 'y-', rot: [0, 0, 0], ...over
})
const ship = (bays: Bay[], over: Partial<ShipHold> = {}): ShipHold => ({
  ship: 'Test', totalScu: 0, loadableScu: 0, layout: 'sccargo', anchored: false, bays, fore: { face: 'z-', known: false }, ...over
})
/** a hull 10 m wide, 8 m tall and 40 m long around the origin, nose at -z (FleetYards) */
const hull = { min: [-5, -4, -20] as [number, number, number], max: [5, 4, 20] as [number, number, number] }

describe('estimateHoloEntry', () => {
  it('is an unverified estimate of the model it was made from, in metres (scale 1)', () => {
    const e = estimateHoloEntry('misc-hull-b', hull, ship([bay('a')]))
    expect(e).toMatchObject({ slug: 'misc-hull-b', verified: false, source: 'estimate', model: { scale: 1, offset: [0, 0, 0] } })
    expect(e.seed).toBeUndefined()
  })

  it('turns the nose (-z) toward the bow of the grid data', () => {
    const turn = (face: 'z-' | 'z+' | 'x+' | 'x-'): number => estimateHoloEntry('s', hull, ship([bay('a')], { fore: { face, known: true } })).model.rotation[1]
    expect(turn('z-')).toBe(0)
    expect(turn('z+')).toBe(180)
    expect(turn('x+')).toBe(-90)
    expect(turn('x-')).toBe(90)
  })

  it('centres the grid block along the hull and on its centreline, low in the hull', () => {
    const e = estimateHoloEntry('s', hull, ship([bay('a')]))
    expect(e.grids.a).toEqual({ x: 0, y: -4 + FLOOR_SHARE * 8, z: 0, rotY: 0 })
    // a hull reaching further aft: the block follows its middle
    const long = estimateHoloEntry('s', { min: [-5, -4, -30], max: [5, 4, 10] }, ship([bay('a')]))
    expect(long.grids.a!.z).toBe(-10)
  })

  it('keeps the grids where they stand to each other', () => {
    const bays = [bay('a'), bay('b', { x: 6, z: 2, h: 1 })]
    const h = ship(bays)
    const e = estimateHoloEntry('s', { min: [-20, -10, -40], max: [20, 10, 40] }, h)
    const before = [schematicPlacement(bays[0]!, h), schematicPlacement(bays[1]!, h)]
    for (const k of ['x', 'y', 'z'] as const) expect(e.grids.b![k] - e.grids.a![k]).toBeCloseTo(before[1]![k] - before[0]![k], 3)
    // the block (x -2..8 cells around its middle) sits centred on the centreline
    expect((e.grids.a!.x - 2 * CELL_METRES + e.grids.b!.x + 2 * CELL_METRES) / 2).toBeCloseTo(0, 3)
    expect(holoLayout(h, e).hullOnly).toBe(false)
  })

  it('never puts the block through the roof of a low hull', () => {
    // 4 m tall; the grid is 3 cells (3.75 m) high
    const e = estimateHoloEntry('s', { min: [-5, -2, -20], max: [5, 2, 20] }, ship([bay('a', { h: 3 })]))
    expect(e.grids.a!.y).toBeCloseTo(2 - 3 * CELL_METRES, 3)
  })

  it('a hull off its centreline keeps the block on the centreline (inside the hull)', () => {
    const e = estimateHoloEntry('s', { min: [-27.4, -10.5, -59.6], max: [21.4, 11.3, 59.1] }, ship([bay('a')]))
    expect(e.grids.a!.x).toBe(0)
    // a hull entirely to one side: inside it
    const aside = estimateHoloEntry('s', { min: [4, -4, -20], max: [14, 4, 20] }, ship([bay('a')]))
    expect(aside.grids.a!.x).toBeGreaterThanOrEqual(4 + 2 * CELL_METRES - 0.001)
  })

  it('a stern-first bow (z+): the turned hull decides where its middle is', () => {
    const e = estimateHoloEntry('s', { min: [-5, -2.1, -8.3], max: [5, 2.3, 7.1] }, ship([bay('a', { w: 2, l: 2, h: 1 })], { fore: { face: 'z+', known: true } }))
    // turned half a turn: z runs -7.1..8.3
    expect(e.grids.a!.z).toBeCloseTo(0.6, 3)
  })

  it('a bow along x turns the model a quarter: the hull runs along x', () => {
    const e = estimateHoloEntry('s', hull, ship([bay('a')], { fore: { face: 'x+', known: true } }))
    expect(e.grids.a!.z).toBeCloseTo(0, 3)
    expect(e.grids.a!.x).toBeCloseTo(0, 3)
  })

  it('reference-only grids get no placement; no main grid: the hull alone', () => {
    const e = estimateHoloEntry('s', hull, ship([bay('a'), bay('pad', { autoLoad: false, x: 9 })]))
    expect(Object.keys(e.grids)).toEqual(['a'])
    expect(estimateHoloEntry('s', hull, ship([bay('pad', { autoLoad: false })])).grids).toEqual({})
  })

  it('values are whole millimetres', () => {
    const e = estimateHoloEntry('s', { min: [-5.12345, -4.98765, -20.4444], max: [5.1, 4.3333, 21.7777] }, ship([bay('a')]))
    for (const v of Object.values(e.grids.a!)) expect(Math.round(v * 1000) / 1000).toBe(v)
  })
})

describe('estimateHoloEntry: a block wider than the hull', () => {
  it('stays on the centreline', () => {
    // 6 cells (7.5 m) wide in a hull 4 m wide
    const e = estimateHoloEntry('s', { min: [-2, -4, -20], max: [2, 4, 20] }, ship([bay('a', { w: 6 })]))
    expect(e.grids.a!.x).toBe(0)
  })
})
