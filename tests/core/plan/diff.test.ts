import { describe, expect, it } from 'vitest'
import type { CargoLine, PlanStop, PlanView } from '@core/plan/buildPlan'
import { diffPlans } from '@core/plan/diff'

const line = (objectiveId: string, scu: number): CargoLine => ({
  contractId: 'c', objectiveId, legId: null, commodity: 'Iron', scu, boxes: [scu], estimated: false
})
const stop = (locationId: string, picks: CargoLine[] = [], drops: CargoLine[] = []): PlanStop => ({
  locationId, picks, drops, loadAfter: 0, loadRange: { min: 0, max: 0 }, mayNotFit: false, loadPct: 0, hasElevator: true, legGm: 0, flags: []
})
const plan = (stops: PlanStop[], travelGm: number): PlanView => ({
  stops, nextStop: stops[0] ?? null, stopCount: stops.length, travelGm, capacity: 100, offGridScu: 0, overflowForced: false,
  unfittable: [], unmatched: [], method: 'exact', hold: { hold: null, boxes: [], boxSizes: {}, current: [], initial: { placements: [], offGrid: [], moveBack: [], unplaced: [], concessions: [] }, steps: [], warnings: [] }
})

describe('diffPlans', () => {
  const before = plan(
    [stop('A', [line('o1', 4), line('o2', 4)]), stop('B', [], [line('o1', 4)]), stop('C', [], [line('o2', 4)])],
    30
  )

  it('is empty for identical plans', () => {
    expect(diffPlans(before, before)).toEqual({ stopCountDelta: 0, travelGmDelta: 0, reordered: false, changedLocations: [] })
  })

  it('swapping two stops reorders without changing the count', () => {
    const after = plan([before.stops[0], before.stops[2], before.stops[1]], 42)
    const d = diffPlans(before, after)
    expect(d.reordered).toBe(true)
    expect(d.stopCountDelta).toBe(0)
    expect(d.travelGmDelta).toBe(12)
    expect(d.changedLocations).toEqual([])
  })

  it('removing a contract lowers the stop count and lists the touched locations', () => {
    const after = plan([stop('A', [line('o1', 4)]), stop('B', [], [line('o1', 4)])], 10)
    const d = diffPlans(before, after)
    expect(d.stopCountDelta).toBe(-1)
    expect(d.travelGmDelta).toBe(-20)
    expect(d.reordered).toBe(false)
    expect(d.changedLocations).toEqual(['A', 'C'])
  })

  it('a changed quantity at the same location is a changed location', () => {
    const after = plan([stop('A', [line('o1', 8), line('o2', 4)]), before.stops[1], before.stops[2]], 30)
    expect(diffPlans(before, after).changedLocations).toEqual(['A'])
  })
})
