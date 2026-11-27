import { describe, expect, it } from 'vitest'
import type { HoloEntry } from '@core/hold/holoCalibration'
import type { Bay, ShipHold } from '@core/hold/types'
import { exportEntry, nudgeGrid, nudgeModelOffset, nudgeModelScale, rotateGrid, withAllGrids } from '../../src/client/components/hold/holoEdit'

const bay = (id: string, over: Partial<Bay> = {}): Bay => ({
  id, name: id, x: 0, y: 0, z: 0, w: 4, l: 8, h: 4, scu: 128, maxSize: null, group: 0,
  autoLoad: true, moduleId: null, exit: { axis: 'z', dir: -1 }, floor: 'y-', rot: [0, 0, 0], ...over
})
const hold: ShipHold = { ship: 'Test', totalScu: 0, loadableScu: 0, layout: 'sccargo', anchored: false, bays: [bay('a'), bay('b', { x: 6 }), bay('lift', { autoLoad: false })] }
const entry: HoloEntry = { slug: 'test-ship', verified: false, model: { scale: 1, rotation: [0, 0, 0], offset: [0, 0, 0] }, grids: { a: { x: 0, y: 0, z: 0, rotY: 0 } } }

describe('the calibration tool edits', () => {
  it('gives every main grid a placement to move, starting where today’s view puts it; never a reference bay', () => {
    const all = withAllGrids(entry, hold)
    expect(Object.keys(all.grids).sort()).toEqual(['a', 'b'])
    expect(all.grids.b).toEqual({ x: 3.75, y: -2.5, z: 0, rotY: 0 })
    // a ship without grid data keeps none: its hull is shown alone
    expect(withAllGrids({ ...entry, grids: {} }, hold).grids).toEqual({})
  })

  it('nudges a grid along an axis in metres, without float noise', () => {
    let e = nudgeGrid(entry, 'a', 'x', 1.25)
    e = nudgeGrid(e, 'a', 'x', 0.1)
    e = nudgeGrid(e, 'a', 'y', -0.25)
    expect(e.grids.a).toEqual({ x: 1.35, y: -0.25, z: 0, rotY: 0 })
    // the entry it came from is untouched
    expect(entry.grids.a!.x).toBe(0)
  })

  it('turns a grid by 90 degrees, wrapping at a full turn', () => {
    let e = entry
    for (let i = 0; i < 3; i++) e = rotateGrid(e, 'a')
    expect(e.grids.a!.rotY).toBe(270)
    expect(rotateGrid(e, 'a').grids.a!.rotY).toBe(0)
  })

  it('nudges the model offset and scale; the scale never reaches zero', () => {
    const e = nudgeModelScale(nudgeModelOffset(entry, 'z', -0.25), 0.01)
    expect(e.model).toEqual({ scale: 1.01, rotation: [0, 0, 0], offset: [0, 0, -0.25] })
    expect(nudgeModelScale({ ...entry, model: { ...entry.model, scale: 0.01 } }, -0.01).model.scale).toBe(0.01)
  })

  it('EXPORT is the JSON entry for the repo file, keyed by ship name', () => {
    expect(JSON.parse(exportEntry('Drake Ironclad', entry))).toEqual({ 'Drake Ironclad': entry })
  })
})
