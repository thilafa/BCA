import { describe, expect, it } from 'vitest'
import { holdAfterAuto, movedWork, releasesHold, stopWork, type StopWork } from '@core/hold/stopWork'
import type { BoxPlacement, HoldBox, HoldStep, PlannerStep } from '@core/hold/types'
import type { PlanStop, PlanView } from '@core/plan/buildPlan'

const spot = (boxId: string, bayId: string, x: number): BoxPlacement => ({ boxId, bayId, x, y: 0, z: 0, w: 1, l: 1, h: 1, rotated: false })
const box = (id: string, objectiveId: string, destId: string | null): HoldBox => ({ id, size: 1, objectiveId, contractId: 'C1', destId, commodity: 'Gold' })
const empty: PlannerStep = { placements: [], offGrid: [], moveBack: [], unplaced: [], concessions: [] }
const step = (stopIndex: number, s: Partial<HoldStep>): HoldStep => ({ ...empty, stopIndex, load: [], unload: [], ...s })

// two boxes of leg L1 and one of L2 load at EVERUS; one box of objective O9 unloads there; RUIN unloads L2#0
const plan: Pick<PlanView, 'stops' | 'hold'> = {
  stops: [{ locationId: 'everus' }, { locationId: 'ruin' }] as PlanStop[],
  hold: {
    hold: null,
    boxes: [box('O9#0', 'O9', 'everus'), box('L1#0', 'O1', 'ruin'), box('L1#1', 'O1', 'ruin'), box('L2#0', 'O2', 'ruin')],
    boxSizes: {},
    current: [],
    initial: { ...empty, placements: [spot('O9#0', 'bay1', 0)] },
    steps: [
      step(0, {
        placements: [spot('L1#0', 'bay1', 0), spot('L1#1', 'bay1', 1)],
        offGrid: [spot('L2#0', 'offgrid', 0)],
        load: ['L1#0', 'L1#1', 'L2#0'],
        unload: [{ boxId: 'O9#0', order: 1 }]
      }),
      step(1, { placements: [spot('L1#0', 'bay1', 0), spot('L1#1', 'bay1', 1)], unload: [{ boxId: 'L2#0', order: 1 }] })
    ],
    warnings: []
  }
}

const w = stopWork(plan)!
const afterL1: StopWork = { ...w, load: w.load.filter((b) => b.id === 'L2#0') } // L1 collected
const ruinWork = stopWork(plan, 1)!

describe('stopWork', () => {
  it('lists a stop work with spots', () => {
    expect(w.locationId).toBe('everus')
    expect(w.unload.map((b) => [b.id, b.order, b.placement?.bayId])).toEqual([['O9#0', 1, 'bay1']]) // spot from the arrival
    expect(w.load.map((b) => b.id)).toEqual(['L1#0', 'L1#1', 'L2#0'])
    expect(w.load[0]!.placement).toEqual(plan.hold.steps[0]!.placements.find((p) => p.boxId === 'L1#0'))
    expect(w.load[0]).toMatchObject({ size: 1, objectiveId: 'O1', contractId: 'C1', destId: 'ruin', commodity: 'Gold', offGrid: false })
    expect(w.load[2]).toMatchObject({ offGrid: true, placement: { bayId: 'offgrid' } }) // off the grid after the stop
    expect(ruinWork.unload[0]).toMatchObject({ id: 'L2#0', offGrid: true }) // arrives off the grid
  })

  it('returns null without a stop', () => {
    expect(stopWork({ ...plan, stops: [] })).toBeNull()
    expect(stopWork(plan, 2)).toBeNull()
    expect(stopWork({ ...plan, hold: { ...plan.hold, steps: [] } })).toBeNull()
  })

  it('keeps a box the view does not list, with no spot', () => {
    const stray = stopWork({ ...plan, hold: { ...plan.hold, steps: [step(0, { load: ['X#3'] })] } })!
    expect(stray.load).toEqual([{ id: 'X#3', size: 0, objectiveId: '', contractId: '', destId: null, commodity: '', placement: null, offGrid: false }])
  })
})

describe('movedWork', () => {
  it('moved work is what left the list, per prefix', () => {
    expect(movedWork(w, afterL1).load.map((b) => b.id)).toEqual(['L1#0', 'L1#1'])
    expect(movedWork(w, afterL1).unload).toEqual([])
    expect(movedWork(w, afterL1).locationId).toBe('everus')
    expect(movedWork(w, null).load).toHaveLength(3) // stop gone: all of it
    expect(movedWork(w, { ...w, locationId: 'ruin' }).load).toHaveLength(3) // next stop elsewhere counts as gone
  })

  it('a partly collected leg moves its first boxes', () => {
    // one of L1's two boxes is collected; the one left is renumbered L1#0
    const after: StopWork = { ...w, load: [{ ...w.load[1]!, id: 'L1#0' }, w.load[2]!] }
    expect(movedWork(w, after).load.map((b) => b.id)).toEqual(['L1#0'])
  })
})

describe('holdAfterAuto', () => {
  it('holds accumulate at one place and restart at another', () => {
    expect(holdAfterAuto(null, null, afterL1, 't0')).toBeNull() // no stop before: nothing held
    const h1 = holdAfterAuto(null, w, afterL1, 't1')!
    expect(h1).toMatchObject({ locationId: 'everus', at: 't1' })
    expect(h1.work.load.map((b) => b.id)).toEqual(['L1#0', 'L1#1'])
    const h2 = holdAfterAuto(h1, afterL1, null, 't2')!
    expect(h2.at).toBe('t1')
    expect(h2.work.load.map((b) => b.id)).toEqual(['L1#0', 'L1#1', 'L2#0'])
    expect(h2.work.unload.map((b) => b.id)).toEqual(['O9#0'])
    expect(holdAfterAuto(h1, afterL1, afterL1, 't3')).toBe(h1) // nothing moved
    const h3 = holdAfterAuto(h2, ruinWork, null, 't4')!
    expect(h3).toMatchObject({ locationId: 'ruin', at: 't4' })
    expect(h3.work.unload.map((b) => b.id)).toEqual(['L2#0'])
  })
})

describe('releasesHold', () => {
  it('only cargo commands release', () => {
    expect(releasesHold([{ type: 'cargo.pickedUp' }])).toBe(true)
    expect(releasesHold([{ type: 'cargo.delivered' }])).toBe(true)
    expect(releasesHold([{ type: 'cargo.setAboard' }])).toBe(true)
    expect(releasesHold([{ type: 'cargo.setDelivered' }])).toBe(true)
    expect(releasesHold([{ type: 'field.edit' }, { type: 'box.move' }, { type: 'location.setCurrent' }])).toBe(false)
    expect(releasesHold([])).toBe(false)
  })
})
