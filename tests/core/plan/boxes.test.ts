import { describe, expect, it } from 'vitest'
import { allowedBoxSizes, objectiveBoxes, parseBoxId, splitIntoBoxes } from '@core/plan/boxes'
import { BOX_SIZES, type Contract, type Objective } from '@core/model/types'
import { objective } from '../../builders'

describe('splitIntoBoxes', () => {
  it('splits greedily, largest first', () => {
    expect(splitIntoBoxes(56, 16, BOX_SIZES)).toEqual([16, 16, 16, 8])
    expect(splitIntoBoxes(64, 32, [1, 2, 4, 8, 16, 32])).toEqual([32, 32])
    expect(splitIntoBoxes(5, 4, BOX_SIZES)).toEqual([4, 1])
  })

  it('returns nothing for zero, negative or non-finite scu', () => {
    expect(splitIntoBoxes(0, 32, BOX_SIZES)).toEqual([])
    expect(splitIntoBoxes(-3, 32, BOX_SIZES)).toEqual([])
    expect(splitIntoBoxes(Number.NaN, 32, BOX_SIZES)).toEqual([])
  })

  it('floors fractional scu', () => {
    expect(splitIntoBoxes(5.9, 4, BOX_SIZES)).toEqual([4, 1])
  })

  it('uses only allowed sizes', () => {
    expect(splitIntoBoxes(24, 32, [1, 2, 4, 8, 16, 32])).toEqual([16, 8])
  })

  it('rounds an inexpressible remainder up so no cargo is left behind', () => {
    expect(splitIntoBoxes(5, 8, [2, 4, 8])).toEqual([4, 2])
    expect(splitIntoBoxes(1, 8, [2, 4, 8])).toEqual([2])
  })

  it('returns nothing when no allowed size fits under the max', () => {
    expect(splitIntoBoxes(5, 1, [2, 4])).toEqual([])
  })
})

describe('allowedBoxSizes', () => {
  it('keeps only the sizes the hold planner knows the shape of', () => {
    // MISC Hull B lists 6 and 12 SCU containers, which have no known box dimensions
    expect(allowedBoxSizes({ name: 'Hull B', scu: 512, containerSizes: [1, 2, 4, 6, 8, 12, 16, 32] })).toEqual([1, 2, 4, 8, 16, 32])
    expect(allowedBoxSizes(null)).toEqual([...BOX_SIZES])
    // nothing known left: every known size, as for a ship that lists none
    expect(allowedBoxSizes({ name: 'Odd', scu: 10, containerSizes: [6, 12] })).toEqual([...BOX_SIZES])
  })
})

describe('objectiveBoxes', () => {
  const obj = (scuTotal: number): Objective => objective({ id: 'o', scuTotal })
  const contract = (maxBoxSize: number | null): Contract => ({
    id: 'c', title: 'c', status: 'active', origin: 'user', acceptedAt: '', reward: null, maxBoxSize, objectives: [], provenance: {}, conflicts: []
  })
  const of = (total: number, delivered: number, aboard: number, max: number | null = 32) => objectiveBoxes(obj(total), contract(max), null, delivered, aboard, {})
  const waiting = (sizes: number[]) => [{ legId: 'o~p0', sizes }]

  it('splits delivered, aboard and waiting SCU each on its own: every segment is on box boundaries', () => {
    expect(of(72, 0, 0)).toEqual({ sizes: [], delivered: [0, 0], aboard: [0, 0], waitingByLeg: waiting([32, 32, 8]) })
    // 40 = 32 + 8 with the 8 delivered first: the 32 stays a whole box aboard
    expect(of(40, 8, 32)).toEqual({ sizes: [8, 32], delivered: [0, 1], aboard: [1, 2], waitingByLeg: [] })
    // the 32 left waiting at the pickup, the 8 aboard
    expect(of(40, 0, 8)).toEqual({ sizes: [8], delivered: [0, 0], aboard: [0, 1], waitingByLeg: waiting([32]) })
    // ADJUST ABOARD 40 of 64 with 16-SCU boxes
    expect(of(64, 0, 40, 16)).toEqual({ sizes: [16, 16, 8], delivered: [0, 0], aboard: [0, 3], waitingByLeg: waiting([16, 8]) })
    expect(of(0, 0, 0)).toEqual({ sizes: [], delivered: [0, 0], aboard: [0, 0], waitingByLeg: [] })
  })

  it('a total below the cargo moved leaves nothing waiting', () => {
    expect(of(16, 0, 32).waitingByLeg).toEqual([])
  })

  it('splits each leg still to collect on its own, collected legs left out', () => {
    const leg = (id: string, scu: number | null) => ({ id, location: null, rawLocation: null, scu, source: 'log' as const })
    const three = objective({ id: 'o', scuTotal: 300, pickups: [leg('o~p0', 150), leg('o~p1', null), leg('o~p2', null)] })
    expect(objectiveBoxes(three, contract(32), null, 0, 150, { 'o~p0': 150 })).toEqual({
      sizes: [32, 32, 32, 32, 16, 4, 2], delivered: [0, 0], aboard: [0, 7],
      waitingByLeg: [{ legId: 'o~p1', sizes: [32, 32, 8, 2, 1] }, { legId: 'o~p2', sizes: [32, 32, 8, 2, 1] }]
    })
  })
})

describe('parseBoxId', () => {
  it('splits `${objectiveId}#${k}` and rejects anything else', () => {
    expect(parseBoxId('c1:0#12')).toEqual({ objectiveId: 'c1:0', legId: null, index: 12 })
    expect(parseBoxId('a#b#3')).toEqual({ objectiveId: 'a#b', legId: null, index: 3 })
    for (const bad of ['nohash', '#3', 'o#', 'o#-1', 'o#1.5', 'o# 2']) expect(parseBoxId(bad)).toBeNull()
  })

  it('reads a waiting box `${legId}#${k}` as its leg and objective', () => {
    expect(parseBoxId('c1:0~p2#3')).toEqual({ objectiveId: 'c1:0', legId: 'c1:0~p2', index: 3 })
    expect(parseBoxId('c1:0~u10#0')).toEqual({ objectiveId: 'c1:0', legId: 'c1:0~u10', index: 0 })
    // not a leg suffix: the whole prefix is the objective
    expect(parseBoxId('c1:0~q2#1')).toEqual({ objectiveId: 'c1:0~q2', legId: null, index: 1 })
    expect(parseBoxId('c1:0~p01#1')).toEqual({ objectiveId: 'c1:0~p01', legId: null, index: 1 })
  })
})
