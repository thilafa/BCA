import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { loadReferenceData } from '@core/data/load'
import { holdFor } from '@core/hold/grids'
import type { HoldData } from '@core/hold/types'

const ref = loadReferenceData(resolve(__dirname, '../../../data/reference'))
const data = ref.holdData
const hold = (name: string) => holdFor(name, data, 0)

const PRIORITY = ['Drake Ironclad', 'Gatac Railen', 'Crusader C2 Hercules Starlifter', 'MISC Hull B', 'MISC Hull C']

describe('holdFor', () => {
  it('Drake Ironclad: secure holds and lift pads are excluded from loadable SCU', () => {
    const h = hold('Drake Ironclad')
    expect(h.layout).toBe('sccargo')
    expect(h.loadableScu).toBe(2160)
    expect(h.bays.filter((b) => b.autoLoad)).toHaveLength(4)
    expect(h.bays.filter((b) => !b.autoLoad).length).toBeGreaterThan(0)
    expect(h.totalScu).toBeGreaterThan(h.loadableScu)
  })

  it('Drake Ironclad: hidden secure holds are dropped, lift pads are kept as reference-only', () => {
    const h = hold('Drake Ironclad')
    expect(h.bays.some((b) => b.id.startsWith('secure-hold'))).toBe(false)
    const pads = h.bays.filter((b) => b.id.startsWith('lift-'))
    expect(pads).toHaveLength(2)
    expect(pads.every((b) => !b.autoLoad)).toBe(true)
    expect(h.anchored).toBe(true)
  })

  it('Gatac Railen: 640 SCU in 6 bays', () => {
    const h = hold('Gatac Railen')
    expect(h.bays).toHaveLength(6)
    expect(h.loadableScu).toBe(640)
  })

  it('Crusader C2 Hercules Starlifter: 696 SCU in 2 bays', () => {
    const h = hold('Crusader C2 Hercules Starlifter')
    expect(h.bays).toHaveLength(2)
    expect(h.loadableScu).toBe(696)
  })

  it('MISC Hull B: 512 SCU in 16 bays', () => {
    const h = hold('MISC Hull B')
    expect(h.bays).toHaveLength(16)
    expect(h.loadableScu).toBe(512)
  })

  it('MISC Hull C: 4608 SCU in 8 bays', () => {
    const h = hold('MISC Hull C')
    expect(h.bays).toHaveLength(8)
    expect(h.loadableScu).toBe(4608)
  })

  it('every loadable bay of the priority ships has an exit and a floor', () => {
    for (const name of PRIORITY) {
      for (const b of hold(name).bays.filter((x) => x.autoLoad)) {
        expect(['x', 'z']).toContain(b.exit.axis)
        expect([-1, 1]).toContain(b.exit.dir)
        expect(b.floor).toMatch(/^[xyz][+-]$/)
      }
    }
  })

  it('exit prefers a horizontal exit not on the floor axis, else an aisle', () => {
    const grid = (id: string, x: number) => ({ id, name: id, x, y: 0, z: 0, w: 2, l: 2, h: 2, scu: 8 })
    const grids = { ships: { Test: { layout: 'sccargo', grids: [grid('a', 0), grid('b', 3), grid('c', 6)] } } }
    const faces = {
      gridFaces: [
        {
          ship: 'Test',
          bays: [
            { id: 'a', faces: { 'x+': 'exit', 'z+': 'exit', 'y-': 'floor' } },
            { id: 'b', faces: { 'x-': 'aisle', 'z-': 'wall', 'x+': 'exit', 'y+': 'exit' } },
            { id: 'c', faces: { 'x-': 'exit', 'z+': 'exit', 'x+': 'floor' } }
          ]
        }
      ]
    }
    const h = holdFor('Test', { grids, faces }, 0)
    expect(h.bays[0].exit).toEqual({ axis: 'x', dir: 1 })
    expect(h.bays[1].exit).toEqual({ axis: 'x', dir: 1 })
    // floor on the x axis: the x- exit loses to the z+ exit
    expect(h.bays[2].exit).toEqual({ axis: 'z', dir: 1 })
    expect(h.bays[2].floor).toBe('x+')
  })

  it('a bay with no markup exits z- with the floor on y-', () => {
    const [b] = hold('C.O. Mustang Alpha').bays
    expect(b.exit).toEqual({ axis: 'z', dir: -1 })
    expect(b.floor).toBe('y-')
  })

  it('a datamine-only ship reports layout datamine', () => {
    expect(hold('Drake Corsair').layout).toBe('datamine')
    expect(hold('C.O. Mustang Alpha').layout).toBe('datamine')
  })

  it('unknown ship gets fallback bay', () => {
    const h = holdFor('Nonexistent Ship', data, 100)
    expect(h.layout).toBe('fallback')
    expect(h.bays).toHaveLength(1)
    const [b] = h.bays
    expect([b.w, b.h, b.l]).toEqual([8, 2, 7])
    expect(b.exit).toEqual({ axis: 'z', dir: -1 })
    expect(b.autoLoad).toBe(true)
    expect(h.loadableScu).toBeGreaterThanOrEqual(100)
  })

  it('is pure: equal input gives equal output and the data is not mutated', () => {
    const before = JSON.stringify(data)
    expect(hold('MISC Hull B')).toEqual(hold('MISC Hull B'))
    expect(JSON.stringify(data)).toBe(before)
    const other: HoldData = { grids: { ships: {} }, faces: { gridFaces: [] } }
    expect(holdFor('MISC Hull B', other, 10).layout).toBe('fallback')
  })

  it('the priority ships use the same name in the ships list and the grid data (no alias needed)', () => {
    for (const n of PRIORITY) {
      expect(ref.ships.some((s) => s.name === n)).toBe(true)
      expect(hold(n).layout).not.toBe('fallback')
    }
  })
})
