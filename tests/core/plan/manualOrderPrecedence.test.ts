import { describe, expect, it } from 'vitest'
import type { Location, ReferenceData, Ship } from '@core/data/reference'
import { emptyState, type AppState, type Contract, type PickupLeg } from '@core/model/types'
import { buildPlan } from '@core/plan/buildPlan'
import { DEFAULT_COSTS } from '@core/plan/travel'
import { objective } from '../../builders'

// Bug 5 (2026-12-08): a stale manual order (none of its places in the run) still forced manual mode, and completing
// it put a pickup after its destination's only visit: the 222 SCU leg landed in `unfittable` and the owner almost
// skipped a real pickup. Made-up contracts in the same shape.

const GM = 1e9
const loc = (id: string, x: number): Location => ({
  id, name: id, system: 'pyro', pos: { x: x * GM, y: 0, z: 0 }, body: null, maxContainerSize: 32,
  hasElevator: true, isCity: false, isGateway: false, aliases: []
})
const locations = [loc('Start', 0), loc('Checkmate', 5), loc('D', 8), loc('Gaslight', 20), loc('Ruin', 30), loc('A', 40), loc('Everus', 90), loc('HUR-L1', 95)]
const ships: Ship[] = [{ name: 'Hauler', scu: 1000, containerSizes: [1, 2, 4, 8, 16, 24, 32] }]
const ref: ReferenceData = { locations, ships, commodities: [], bodies: [], locationById: new Map(locations.map((l) => [l.id, l])), holdData: { grids: { ships: {} }, faces: { gridFaces: [] } }, shipSpeeds: new Map() }

const leg = (id: string, location: string, scu: number): PickupLeg => ({ id, location, rawLocation: location, scu, source: 'log' })
const contract = (id: string, acceptedAt: string, objectives: Contract['objectives']): Contract => ({
  id, title: id, status: 'active', origin: 'log', acceptedAt, reward: null, maxBoxSize: null, objectives, rawPickup: null, provenance: {}, conflicts: []
})
/** contract Y, accepted first: Checkmate and Gaslight to Ruin */
const Y = contract('Y', '2026-12-08T10:00:00Z', [
  objective({ id: 'y0', commodity: 'Iron', scuTotal: 200, pickups: [leg('y0~p0', 'Checkmate', 100), leg('y0~p1', 'Gaslight', 100)], destination: 'Ruin', rawDestination: 'Ruin' })
])
/** contract X: one objective, A (collected, aboard) and Gaslight (222 SCU waiting) to D */
const X = contract('X', '2026-12-08T11:00:00Z', [
  objective({ id: 'x0', commodity: 'Potassium', scuTotal: 322, pickups: [leg('x0~p0', 'A', 100), leg('x0~p1', 'Gaslight', 222)], destination: 'D', rawDestination: 'D' })
])
const stateOf = (opts: Partial<AppState> = {}): AppState => ({
  ...emptyState(),
  contracts: { X, Y },
  shipName: 'Hauler',
  currentLocation: 'Start',
  collected: { 'x0~p0': 100 },
  aboard: { x0: 100 },
  ...opts
})
const order = (plan: ReturnType<typeof buildPlan>): string[] => plan.stops.map((s) => s.locationId)
/** each job's pickup is loaded and delivered */
const picked = (plan: ReturnType<typeof buildPlan>): string[] => plan.stops.flatMap((s) => s.picks.map((l) => `${l.legId}@${s.locationId}`))

describe('a manual order and pickup precedence', () => {
  it('a stale manual order (none of its places in the run) does not force manual mode: every pickup is routed', () => {
    const plan = buildPlan(stateOf({ manualOrder: ['Everus', 'HUR-L1'] }), ref, DEFAULT_COSTS)
    expect(plan.method).not.toBe('manual')
    expect(plan.unfittable).toEqual([])
    expect(picked(plan)).toEqual(expect.arrayContaining(['x0~p1@Gaslight', 'y0~p0@Checkmate', 'y0~p1@Gaslight']))
  })

  it("an order with a pickup after its destination's last visit gets a later visit of the destination", () => {
    // the owner's order puts D before Gaslight, where X's 222 SCU wait to go to D
    const plan = buildPlan(stateOf({ manualOrder: ['Checkmate', 'D', 'Gaslight', 'Ruin'] }), ref, DEFAULT_COSTS)
    expect(plan.method).toBe('manual')
    expect(plan.unfittable).toEqual([])
    expect(picked(plan)).toContain('x0~p1@Gaslight')
    const o = order(plan)
    // the owner's entries keep their order; D comes again after Gaslight
    expect(o.lastIndexOf('D')).toBeGreaterThan(o.indexOf('Gaslight'))
    const relative = o.filter((id, i) => ['Checkmate', 'Gaslight', 'Ruin'].includes(id) || (id === 'D' && i === o.indexOf('D')))
    expect(relative).toEqual(['Checkmate', 'D', 'Gaslight', 'Ruin'])
  })

  it('completing an order whose pickup was placed for another job keeps the precedence of every job', () => {
    // only Ruin is the owner's: completion inserts Checkmate, Gaslight (Y) and D (X's aboard cargo) around it
    const plan = buildPlan(stateOf({ manualOrder: ['Ruin'] }), ref, DEFAULT_COSTS)
    expect(plan.method).toBe('manual')
    expect(plan.unfittable).toEqual([])
    expect(picked(plan)).toEqual(expect.arrayContaining(['x0~p1@Gaslight', 'y0~p0@Checkmate', 'y0~p1@Gaslight']))
  })
})
