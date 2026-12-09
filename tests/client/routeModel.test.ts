import { describe, expect, it } from 'vitest'
import type { Location } from '@core/data/reference'
import { emptyState, type AppState } from '@core/model/types'
import type { PlanStop } from '@core/plan/buildPlan'
import { buildChartModel, defaultSystem, projectSystem, reorder, reorderedLocationIds, stopSides } from '../../src/client/components/route/routeModel'
import { allChecked, stopCompleteCommands, type StopContext } from '../../src/client/components/hold/holdModel'
import type { HoldStep } from '@core/hold/types'
/** STOP COMPLETE with every box checked (the old routeModel helper, kept here for these tests) */
const stopDoneCommands = (step: HoldStep, stop: PlanStop, context: StopContext) => stopCompleteCommands(step, stop, allChecked(step), stop.locationId, context)
import { holdViewOf, line, planView } from './bcaFixtures'

const place = (id: string, system: Location['system'], x: number, y: number, over: Partial<Location> = {}): Location => ({
  id,
  name: id,
  system,
  pos: { x, y, z: 0 },
  body: null,
  maxContainerSize: 32,
  hasElevator: true,
  isCity: false,
  isGateway: false,
  aliases: [],
  ...over
})

describe('reorder', () => {
  it('moves an entry and ignores out-of-range indices', () => {
    expect(reorder(['a', 'b', 'c'], 0, 2)).toEqual(['b', 'c', 'a'])
    expect(reorder(['a', 'b', 'c'], 2, 0)).toEqual(['c', 'a', 'b'])
    expect(reorder(['a', 'b'], 0, 5)).toEqual(['a', 'b'])
  })

  it('keeps a location that appears twice in the stop sequence', () => {
    const base = planView().stops
    const plan = planView({ stops: [base[0]!, base[1]!, { ...base[0]! }] })
    expect(reorderedLocationIds(plan, 2, 0)).toEqual(['tressler', 'tressler', 'seraphim'])
  })
})

describe('stopSides (Polish 1 §7: what a stop card shows under PICK and DROP)', () => {
  const [first] = planView().stops

  it('sums the SCU and counts the boxes of the plan box split on each side, not the legs', () => {
    const stop = { ...first!, picks: [line({ boxes: [16, 16], scu: 32 }), line({ contractId: 'C2', boxes: [8, 8, 8], scu: 24 })], drops: [line()] }
    expect(stopSides(stop)).toEqual({ pick: { scu: 56, boxes: 5, estimated: false }, drop: { scu: 64, boxes: 4, estimated: false } })
  })

  it('a side with no cargo lines is null (nothing moves there)', () => {
    expect(stopSides({ ...first!, picks: [], drops: [] })).toEqual({ pick: null, drop: null })
  })

  it('marks a side estimated when any of its lines is an estimate', () => {
    const stop = { ...first!, picks: [line(), line({ legId: 'C1:0~p1', boxes: [8], scu: 8, estimated: true })], drops: [line()] }
    expect(stopSides(stop).pick).toEqual({ scu: 72, boxes: 5, estimated: true })
    expect(stopSides(stop).drop?.estimated).toBe(false)
  })
})

describe('stopDoneCommands', () => {
  const done = (stop: PlanStop, state: Partial<AppState> = {}) =>
    stopDoneCommands(holdViewOf([stop]).steps[0]!, stop, { state: { ...emptyState(), ...state }, hold: holdViewOf([stop]) })

  it('drops first, as at the terminal, then picks, then setCurrent; each cargo command names its boxes', () => {
    const stop = {
      ...planView().stops[0]!,
      locationId: 'seraphim',
      picks: [line({ objectiveId: 'A', scu: 8, boxes: [8] })],
      drops: [line({ objectiveId: 'A', scu: 4, boxes: [4] }), line({ objectiveId: 'B', scu: 16, boxes: [16] })]
    }
    expect(done(stop, { aboard: { A: 4, B: 16 } })).toEqual([
      { type: 'cargo.delivered', origin: 'user', objectiveId: 'A', scu: 4, boxIds: ['A#0'] },
      { type: 'cargo.delivered', origin: 'user', objectiveId: 'B', scu: 16, boxIds: ['B#0'] },
      { type: 'cargo.pickedUp', origin: 'user', objectiveId: 'A', scu: 8, boxIds: ['A#1'], placements: [] },
    ])
  })
  it('in manual mode also drops the first visit of the stop from the manual order (stops with no events advance)', () => {
    const idle = { ...planView().stops[0]!, locationId: 'a', picks: [], drops: [] }
    expect(done(idle, { manualOrder: ['b', 'a', 'c', 'a'] })).toEqual([
      { type: 'route.setManualOrder', origin: 'user', order: ['b', 'c', 'a'] }
    ])
    expect(done(idle, { manualOrder: ['a'] })).toEqual([
      { type: 'route.setManualOrder', origin: 'user', order: null }
    ])
    expect(done(idle)).toEqual([])
  })
})

describe('projectSystem', () => {
  it('uses one uniform scale inside the padded box and skips locations without pos', () => {
    const locs = [place('a', 'pyro', 0, 0), place('b', 'pyro', 1000, 500), place('c', 'pyro', 0, 0, { pos: null }), place('d', 'stanton', 5e9, 5e9)]
    const size = { width: 300, height: 200, pad: 20 }
    const { points } = projectSystem(locs, 'pyro', size)
    expect([...points.keys()].sort()).toEqual(['a', 'b'])
    const a = points.get('a')!
    const b = points.get('b')!
    // x spans 260, y spans 130: the same factor (0.26) on both axes, y flipped
    expect(b.x - a.x).toBeCloseTo(260)
    expect(a.y - b.y).toBeCloseTo(130)
  })

  it('places a lone location at the centre', () => {
    const { points } = projectSystem([place('a', 'nyx', 7, 9)], 'nyx', { width: 100, height: 60, pad: 10 })
    expect(points.get('a')).toMatchObject({ x: 50, y: 30 })
  })
})

describe('defaultSystem', () => {
  it('follows the next stop, else the current location, else pyro', () => {
    const locs = [place('tressler', 'stanton', 0, 0), place('ruin', 'pyro', 0, 0)]
    expect(defaultSystem(planView(), locs, 'ruin')).toBe('stanton')
    expect(defaultSystem(planView({ stops: [], nextStop: null }), locs, 'tressler')).toBe('stanton')
    expect(defaultSystem(planView(), locs)).toBe('stanton')
    expect(defaultSystem(planView(), [])).toBe('pyro')
    expect(defaultSystem(null, locs)).toBe('pyro')
  })
})

describe('buildChartModel', () => {
  const locs = [
    place('s1', 'stanton', 0, 0),
    place('s2', 'stanton', 10, 10),
    place('p1', 'pyro', 0, 0),
    place('Pyro Gateway (Stanton)', 'stanton', 20, 0, { isGateway: true, name: 'Pyro Gateway (Stanton)' })
  ]
  const stops = ['s1', 's2', 'p1'].map((id) => ({ ...planView().stops[0]!, locationId: id }))

  it('numbers in-system stops by plan position, joins consecutive ones and marks the exit gate', () => {
    const m = buildChartModel(planView({ stops }), locs, 'stanton', 's1')
    expect(m.stops.map((s) => s.number)).toEqual([1, 2])
    expect(m.segments).toHaveLength(1)
    expect(m.gates.map((g) => g.label)).toEqual(['→ PYRO'])
    expect(m.current?.id).toBe('s1')
  })

  it('shows YOU at a current location that is not a stop of the plan', () => {
    const m = buildChartModel(planView({ stops: stops.slice(0, 1) }), locs, 'pyro', 'p1')
    expect(m.stops).toEqual([])
    expect(m.current?.id).toBe('p1')
  })

  it('draws no polyline across systems', () => {
    const m = buildChartModel(planView({ stops }), locs, 'pyro', null)
    expect(m.stops.map((s) => s.number)).toEqual([3])
    expect(m.segments).toEqual([])
    expect(m.current).toBeNull()
  })
})

describe('leftOutCargo (RRF-R6)', () => {
  it('splits a line into its oversized boxes (unfittable) and the rest (not in route), with the reason of the plan', async () => {
    const { leftOutCargo, unroutedObjectives } = await import('../../src/client/components/route/routeModel')
    const state = { ...emptyState(), contracts: {} } as AppState
    const plan = planView({ capacity: 24, method: 'heuristic', unfittable: [line({ objectiveId: 'O', legId: null, commodity: 'Gold', scu: 40, boxes: [32, 8] })] })
    expect(unroutedObjectives(plan, state)).toEqual([{ objectiveId: 'O', commodity: 'Gold', reasons: ['UNFITTABLE 32 SCU'] }])
    expect(leftOutCargo(plan, state, new Map())).toEqual([{ objectiveId: 'O', legId: null, text: 'NOT IN ROUTE · 8 SCU GOLD', reason: 'NO ROOM IN THE HOLD ON THIS ROUTE', autoOrder: false }])
  })
})
