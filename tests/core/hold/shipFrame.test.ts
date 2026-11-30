import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { loadReferenceData } from '@core/data/load'
import { holdFor } from '@core/hold/grids'
import type { HoldData } from '@core/hold/types'

const ref = loadReferenceData(resolve(__dirname, '../../../data/reference'))
const hold = (name: string) => holdFor(name, ref.holdData, 0)

const markup = (frame: unknown, faces?: Record<string, string>): HoldData => ({
  grids: { ships: { S: { layout: 'sccargo', grids: [{ id: 'g', name: 'G', x: 0, y: 0, z: 0, w: 2, l: 4, h: 2, scu: 16 }] } } },
  faces: { gridFaces: [{ ship: 'S', ...(frame === undefined ? {} : { frame }), bays: [{ id: 'g', ...(faces ? { faces } : {}) }] }] }
})

describe('holdFor: the bow', () => {
  it('an authored frame names the bow, and it is known', () => {
    expect(hold('Drake Ironclad').fore).toEqual({ face: 'z-', known: true })
    expect(hold('Argo RAFT').fore).toEqual({ face: 'z-', known: true })
    expect(hold('Drake Golem Ox').fore).toEqual({ face: 'z+', known: true })
  })

  it('without a frame the bow is z- by the grid data convention, not known', () => {
    expect(hold('MISC Hull B').fore).toEqual({ face: 'z-', known: false })
    expect(hold('Drake Caterpillar').fore).toEqual({ face: 'z-', known: false })
    expect(holdFor('Nonexistent Ship', ref.holdData, 10).fore).toEqual({ face: 'z-', known: false })
  })

  it('a frame whose bow is not a horizontal face is ignored', () => {
    expect(holdFor('S', markup({ fore: 'y+', starboard: 'x+' }), 0).fore).toEqual({ face: 'z-', known: false })
    expect(holdFor('S', markup({ fore: 'nose' }), 0).fore).toEqual({ face: 'z-', known: false })
    expect(holdFor('S', markup({ fore: 'x+', starboard: 'z+' }), 0).fore).toEqual({ face: 'x+', known: true })
  })
})

describe('holdFor: entrance faces', () => {
  it('lists every horizontal face marked exit, never the roof or the floor', () => {
    const h = holdFor('S', markup(undefined, { 'x-': 'exit', 'y+': 'exit', 'z+': 'exit', 'x+': 'aisle', 'y-': 'floor' }), 0)
    expect(h.bays[0]!.exits).toEqual(['x-', 'z+'])
  })

  it('a bay without authored faces has no entrance data (not a guess)', () => {
    expect(holdFor('S', markup(undefined), 0).bays[0]!.exits).toBeUndefined()
    expect(hold('Drake Caterpillar').bays.every((b) => b.exits === undefined)).toBe(true)
    expect(holdFor('Nonexistent Ship', ref.holdData, 10).bays[0]!.exits).toBeUndefined()
  })

  it('the Ironclad main grids open toward the bow', () => {
    const main = hold('Drake Ironclad').bays.filter((b) => b.autoLoad)
    expect(main.map((b) => b.exits)).toEqual([['z-'], ['z-'], ['z-'], ['z-']])
  })
})
