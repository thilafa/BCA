import { describe, expect, it } from 'vitest'
import { legAmounts, objectivePickup, soleLeg } from '@core/model/legs'
import type { Objective, PickupLeg } from '@core/model/types'
import { objective } from '../../builders'

const leg = (id: string, scu: number | null, location: string | null = null): PickupLeg => ({ id, location, rawLocation: null, scu, source: 'log' })
const withLegs = (scuTotal: number, scus: (number | null)[]): Objective =>
  objective({ id: 'o', scuTotal, pickups: scus.map((scu, i) => leg(`o~p${i}`, scu)) })

describe('legAmounts', () => {
  it('splits the total evenly over unknown legs as estimates', () => {
    expect(legAmounts(withLegs(300, [null, null, null]))).toEqual([
      { legId: 'o~p0', scu: 100, kind: 'estimated' },
      { legId: 'o~p1', scu: 100, kind: 'estimated' },
      { legId: 'o~p2', scu: 100, kind: 'estimated' }
    ])
  })

  it('keeps known legs and splits only the remainder', () => {
    expect(legAmounts(withLegs(300, [150, null, null]))).toEqual([
      { legId: 'o~p0', scu: 150, kind: 'known' },
      { legId: 'o~p1', scu: 75, kind: 'estimated' },
      { legId: 'o~p2', scu: 75, kind: 'estimated' }
    ])
  })

  it('deduces the last unknown leg', () => {
    expect(legAmounts(withLegs(300, [150, 120, null]))[2]).toEqual({ legId: 'o~p2', scu: 30, kind: 'deduced' })
  })

  it('deduces 0 when the known legs already reach past the total', () => {
    expect(legAmounts(withLegs(300, [200, 150, null]))[2]).toEqual({ legId: 'o~p2', scu: 0, kind: 'deduced' })
  })

  it('gives integer leftovers to the earliest legs in the hint order', () => {
    const o = withLegs(100, [null, null, null])
    expect(legAmounts(o).map((a) => a.scu)).toEqual([34, 33, 33])
    // route order visits p2 first, then p0
    expect(legAmounts(o, ['o~p2', 'o~p0', 'o~p1']).map((a) => a.scu)).toEqual([33, 33, 34])
    expect(legAmounts(withLegs(101, [null, null, null]), ['o~p1', 'o~p2', 'o~p0']).map((a) => a.scu)).toEqual([33, 34, 34])
  })

  it('a single leg is known', () => {
    expect(legAmounts(objective({ id: 'o', scuTotal: 64 }))).toEqual([{ legId: 'o~p0', scu: 64, kind: 'known' }])
  })
})

describe('soleLeg / objectivePickup', () => {
  it('reads the one pickup of a single-leg objective', () => {
    const o = objective({ id: 'o', scuTotal: 8, pickup: 'area18', rawPickup: 'Area 18' })
    expect(soleLeg(o)).toEqual({ id: 'o~p0', location: 'area18', rawLocation: 'Area 18', scu: 8, source: 'single' })
    expect(objectivePickup(o)).toBe('area18')
  })

  it('has no single pickup with several legs', () => {
    const o = objective({ id: 'o', scuTotal: 8, pickups: [leg('o~p0', null, 'a'), leg('o~p1', null, 'b')] })
    expect(soleLeg(o)).toBeNull()
    expect(objectivePickup(o)).toBeNull()
  })
})
