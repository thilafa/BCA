import { describe, expect, it } from 'vitest'
import type { HoloEntry } from '@core/hold/holoCalibration'
import type { Bay, ShipHold } from '@core/hold/types'
import { bayTransform, holdBounds } from '../../src/client/components/hold/holdGeometry'
import { holoLayout, hullCorners, padTransform, placementOf, schematicPlacement } from '../../src/client/components/hold/holoLayout'

const bay = (id: string, over: Partial<Bay> = {}): Bay => ({
  id, name: id, x: 0, y: 0, z: 0, w: 4, l: 8, h: 4, scu: 128, maxSize: null, group: 0,
  autoLoad: true, moduleId: null, exit: { axis: 'z', dir: -1 }, floor: 'y-', rot: [0, 0, 0], ...over
})
const hold = (bays: Bay[]): ShipHold => ({ ship: 'Test', totalScu: 0, loadableScu: 0, layout: 'sccargo', anchored: false, bays })
const entry = (grids: HoloEntry['grids']): HoloEntry => ({ slug: 'test-ship', verified: false, model: { scale: 1, rotation: [0, 0, 0], offset: [0, 0, 0] }, grids })

describe('holoLayout', () => {
  it('shows only the main grids, each at its calibrated placement (metres to cells, y = the grid floor)', () => {
    const h = hold([bay('main'), bay('lift', { autoLoad: false, w: 2, l: 2, h: 2 })])
    const layout = holoLayout(h, entry({ main: { x: 2.5, y: -5, z: 10, rotY: 90 } }))
    expect(layout.bays.map((b) => b.id)).toEqual(['main'])
    expect(layout.hullOnly).toBe(false)
    // centre at (2, -4 + 2, 8) cells, spun a quarter turn
    expect(layout.placed.main!.position).toEqual([2, -2, 8])
    expect(layout.placed.main!.rotation[1]).toBeCloseTo(Math.PI / 2)
  })

  it("adds a grid's own visual spin to its calibrated one", () => {
    const layout = holoLayout(hold([bay('a', { rot: [0, 90, 0] })]), entry({ a: { x: 0, y: 0, z: 0, rotY: 90 } }))
    expect(layout.placed.a!.rotation[1]).toBeCloseTo(Math.PI)
  })

  it('a main grid without a placement starts where the schematic view puts it', () => {
    const h = hold([bay('a'), bay('b', { x: 6 })])
    const layout = holoLayout(h, entry({ a: { x: 0, y: 0, z: 0, rotY: 0 } }))
    expect(layout.placed.b).toEqual(bayTransform(h.bays[1]!, false, h.bays))
    // the two bays centred on the origin: b's centre 3 cells right of it, its floor 2 cells below
    expect(schematicPlacement(h.bays[1]!, h)).toEqual({ x: 3.75, y: -2.5, z: 0, rotY: 0 })
  })

  it('with no placement for any main grid, the hull is shown alone', () => {
    const layout = holoLayout(hold([bay('hold')]), entry({}))
    expect(layout.hullOnly).toBe(true)
    expect(layout.bays).toEqual([])
  })

  it('placementOf reads a transform back into a placement (the tool edits placements)', () => {
    const b = bay('a', { rot: [0, 90, 0] })
    const p = { x: 2.5, y: -5, z: 10, rotY: 180 }
    expect(placementOf(b, holoLayout(hold([b]), entry({ a: p })).placed.a!)).toEqual(p)
  })
})

describe('padTransform', () => {
  it('puts the OFF-GRID pad beside the calibrated grids: past their largest x, on their lowest floor', () => {
    const h = hold([bay('a')])
    const layout = holoLayout(h, entry({ a: { x: 10, y: -5, z: 20, rotY: 0 } }))
    const pad = bay('offgrid', { w: 3, l: 2, h: 2, autoLoad: false })
    const t = padTransform(pad, layout.bays, false, layout.placed)
    const b = holdBounds(layout.bays, false, layout.placed)
    const hiX = Math.max(...b.corners.map((c) => c[0]))
    const loY = Math.min(...b.corners.map((c) => c[1]))
    expect(t.position[0]).toBeCloseTo(hiX + 2 + 1.5)
    expect(t.position[1]).toBeCloseTo(loY + 1)
  })
})

describe('hullCorners', () => {
  it('turns the model box into scene cells through the model transform', () => {
    const corners = hullCorners({ min: [-1.25, 0, 0], max: [1.25, 2.5, 5] }, { scale: 2, rotation: [0, 0, 0], offset: [0, 2.5, 0] })
    const xs = corners.map((c) => c[0])
    const ys = corners.map((c) => c[1])
    expect(Math.min(...xs)).toBeCloseTo(-2)
    expect(Math.max(...xs)).toBeCloseTo(2)
    expect(Math.min(...ys)).toBeCloseTo(2)
    expect(Math.max(...ys)).toBeCloseTo(6)
  })
})
