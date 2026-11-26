import { describe, expect, it } from 'vitest'
import type { Body } from '@core/data/bodies'
import type { Location } from '@core/data/reference'
import { emptyState } from '@core/model/types'
import type { PlanStop } from '@core/plan/buildPlan'
import { objective } from '../../builders'
import { buildMapModel, cullLabels, stopCard, systemSummary } from '../../../src/client/components/map/mapModel'
import { LOCATION_PALETTE } from '../../../src/client/components/locationColors'
import { contract, line, planView } from '../bcaFixtures'

const KM = 1000
const loc = (id: string, system: Location['system'], x: number, y: number, over: Partial<Location> = {}): Location => ({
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
const body = (id: string, system: Body['system'], x: number, y: number, radius: number, over: Partial<Body> = {}): Body => ({
  id,
  name: id,
  system,
  kind: 'planet',
  parent: null,
  x,
  y,
  z: 0,
  radius,
  approx: false,
  ...over
})
const stop = (locationId: string, over: Partial<PlanStop> = {}): PlanStop => ({
  locationId,
  picks: [],
  drops: [],
  loadAfter: 0,
  loadRange: { min: 0, max: 0 },
  mayNotFit: false,
  loadPct: 0,
  hasElevator: true,
  legGm: 1,
  flags: [],
  ...over
})
const drop = (scu: number) => line({ scu, boxes: [scu] })

const BODIES: Body[] = [
  body('pyro-star', 'pyro', 0, 0, 700_000 * KM, { kind: 'star', name: 'Pyro Star' }),
  body('pyro-bloom', 'pyro', 10_000_000 * KM, 0, 1000 * KM, { name: 'Bloom' }),
  body('pyro-moon-a', 'pyro', 10_000_000 * KM + 5_000 * KM, 0, 100 * KM, { kind: 'moon', parent: 'pyro-bloom', name: 'Moon A' }),
  body('pyro-ruin', 'pyro', -20_000_000 * KM, 0, 500 * KM, { name: 'Ruin' }),
  body('stanton-star', 'stanton', 0, 0, 700_000 * KM, { kind: 'star', name: 'Stanton Star' }),
  body('stanton-hurston', 'stanton', 12_000_000 * KM, 0, 1000 * KM, { name: 'Hurston' })
]

const LOCATIONS: Location[] = [
  // surface outposts of Bloom (within 1.05 x radius) and a moon outpost
  loc('bloom-port', 'pyro', 10_000_000 * KM + 1000 * KM, 0, { name: 'Bloom Port', body: 'Bloom' }),
  loc('bloom-camp', 'pyro', 10_000_000 * KM, 1000 * KM, { name: 'Bloom Camp', body: 'Bloom' }),
  loc('moon-camp', 'pyro', 10_000_000 * KM + 5_000 * KM + 100 * KM, 0, { name: 'Moon Camp', body: 'Moon A' }),
  // orbital station: above 1.05 r, within 2 r + 100 km
  loc('bloom-orbit', 'pyro', 10_000_000 * KM + 1500 * KM, 0, { name: 'Bloom Orbit', body: 'Bloom' }),
  // UEX mislabel: far from Ruin
  loc('ruin-mirror', 'pyro', -20_000_000 * KM + 100_000 * KM, 0, { name: 'Ruin Mirror', body: 'Ruin' }),
  loc('free-station', 'pyro', 1_000_000 * KM, 5_000_000 * KM, { name: 'Free Station' }),
  loc('no-coords', 'pyro', 0, 0, { name: 'No Coords', pos: null }),
  loc('stanton-gw-pyro', 'pyro', -30_000_000 * KM, 0, { name: 'Stanton Gateway (Pyro)', isGateway: true }),
  loc('pyro-gw-stanton', 'stanton', 20_000_000 * KM, 0, { name: 'Pyro Gateway (Stanton)', isGateway: true }),
  loc('hurston-port', 'stanton', 12_000_000 * KM + 1000 * KM, 0, { name: 'Hurston Port', body: 'Hurston' })
]

const COLORS = { 'bloom-port': 3, 'hurston-port': 5, 'free-station': 1 }

const planOf = (stops: PlanStop[]) => planView({ stops, stopCount: stops.length })

describe('buildMapModel placement', () => {
  it('collapses surface outposts onto their body marker, labeled BODY · OUTPOST, stacking the stops', () => {
    const plan = planOf([stop('bloom-port', { drops: [drop(10)] }), stop('free-station'), stop('bloom-camp', { picks: [line()] })])
    const m = buildMapModel(plan, LOCATIONS, BODIES, { mode: 'system', system: 'pyro' }, COLORS)
    const marker = m.markers.find((x) => x.kind === 'outpost')!
    expect(marker.name).toBe('Bloom · 2 OUTPOSTS')
    expect(marker.stopNumbers).toEqual([1, 3])
    expect(marker.pos).toEqual([10_000_000 * KM, 0, 0])
    // no marker of its own for either outpost
    expect(m.markers.map((x) => x.locationId)).not.toContain('bloom-port')
    expect(m.markers.map((x) => x.locationId)).not.toContain('bloom-camp')
    // the body card lists the outposts and their stops
    const card = m.bodies.find((b) => b.id === 'pyro-bloom')!
    expect(card.outposts).toEqual([
      { locationId: 'bloom-port', name: 'Bloom Port', stopNumbers: [1] },
      { locationId: 'bloom-camp', name: 'Bloom Camp', stopNumbers: [3] }
    ])
  })

  it('labels a single outpost <BODY> · <OUTPOST>', () => {
    const m = buildMapModel(planOf([stop('bloom-camp')]), LOCATIONS, BODIES, { mode: 'system', system: 'pyro' }, COLORS)
    expect(m.markers.find((x) => x.kind === 'outpost')!.name).toBe('Bloom · Bloom Camp')
  })

  it('draws a location far off its body (data error) at the body, but an orbital station at its own position', () => {
    const m = buildMapModel(planOf([stop('ruin-mirror'), stop('bloom-orbit')]), LOCATIONS, BODIES, { mode: 'system', system: 'pyro' }, COLORS)
    expect(m.markers.find((x) => x.locationId === 'body:pyro-ruin')!.pos).toEqual([-20_000_000 * KM, 0, 0])
    const orbit = m.markers.find((x) => x.locationId === 'bloom-orbit')!
    expect(orbit.kind).toBe('station')
    expect(orbit.pos).toEqual([10_000_000 * KM + 1500 * KM, 0, 0])
  })

  it('a stop without coordinates goes to unplaced and the segments join its neighbours', () => {
    const plan = planOf([stop('free-station'), stop('no-coords'), stop('bloom-orbit')])
    const m = buildMapModel(plan, LOCATIONS, BODIES, { mode: 'system', system: 'pyro' }, COLORS)
    expect(m.unplaced).toEqual([2])
    expect(m.routeSegments).toHaveLength(1)
    expect(m.routeSegments[0]).toMatchObject({ stopFrom: 1, stopTo: 3 })
  })

  it('colors: every run location, pickup-only included, uses its server-assigned color; others are steel', () => {
    const plan = planOf([stop('bloom-port', { drops: [drop(4)] }), stop('free-station', { picks: [line()] })])
    const m = buildMapModel(plan, LOCATIONS, BODIES, { mode: 'system', system: 'pyro' }, COLORS)
    expect(m.markers.find((x) => x.kind === 'outpost')!.color).toBe(LOCATION_PALETTE[2])
    expect(m.markers.find((x) => x.locationId === 'free-station')!.color).toBe(LOCATION_PALETTE[0])
    expect(m.markers.find((x) => x.locationId === 'bloom-orbit')!.color).toBeNull()
  })

  it('draws estimated bodies as approx', () => {
    const approx = BODIES.map((b) => (b.id === 'pyro-bloom' ? { ...b, approx: true } : b))
    const m = buildMapModel(planOf([stop('bloom-camp')]), LOCATIONS, approx, { mode: 'system', system: 'pyro' }, COLORS)
    expect(m.bodies.find((b) => b.id === 'pyro-bloom')!.approx).toBe(true)
    expect(m.markers.find((x) => x.kind === 'outpost')!.approx).toBe(true)
  })
})

describe('MC-R7 and jump points', () => {
  it('a location with no coordinates but a known body is drawn at the body; with neither it is unplaced', () => {
    const extra = [
      ...LOCATIONS,
      loc('bloom-nocoord', 'pyro', 0, 0, { name: 'Bloom Nowhere', body: 'Bloom', pos: null }),
      loc('ghost', 'pyro', 0, 0, { name: 'Ghost', body: 'Nonexistent', pos: null })
    ]
    const m = buildMapModel(planOf([stop('bloom-nocoord'), stop('ghost')]), extra, BODIES, { mode: 'system', system: 'pyro' }, COLORS)
    expect(m.unplaced).toEqual([2])
    const marker = m.markers.find((x) => x.kind === 'outpost')!
    expect(marker.name).toBe('Bloom · Bloom Nowhere')
    expect(marker.pos).toEqual([10_000_000 * KM, 0, 0])
  })

  it('drops a jump-point body when a gateway marker covers that pair, keeps one without', () => {
    const jps = [
      body('pyro-jp-stanton', 'pyro', -30_000_000 * KM, 0, 0, { kind: 'jumppoint', name: 'Pyro Jump Point → Stanton' }),
      body('pyro-jp-nyx', 'pyro', 5, 0, 0, { kind: 'jumppoint', name: 'Pyro Jump Point → Nyx' })
    ]
    const m = buildMapModel(planOf([]), LOCATIONS, [...BODIES, ...jps], { mode: 'system', system: 'pyro' }, COLORS)
    expect(m.bodies.map((b) => b.id)).not.toContain('pyro-jp-stanton')
    expect(m.bodies.map((b) => b.id)).toContain('pyro-jp-nyx')
  })
})

describe('buildMapModel views', () => {
  it('a Pyro to Stanton route gives Pyro segments plus an exit at Stanton Gateway (Pyro)', () => {
    const plan = planOf([stop('free-station'), stop('bloom-orbit'), stop('hurston-port', { drops: [drop(8)] })])
    const m = buildMapModel(plan, LOCATIONS, BODIES, { mode: 'system', system: 'pyro' }, COLORS)
    expect(m.exits).toEqual([{ gatewayId: 'stanton-gw-pyro', toSystem: 'stanton', pos: [-30_000_000 * KM, 0, 0] }])
    // free -> orbit, then orbit -> the gateway
    expect(m.routeSegments.map((s) => [s.stopFrom, s.stopTo])).toEqual([
      [1, 2],
      [2, 3]
    ])
    expect(m.routeSegments[1]!.to).toEqual([-30_000_000 * KM, 0, 0])
    // the Stanton stop is not drawn in the Pyro view
    expect(m.markers.map((x) => x.locationId)).not.toContain('hurston-port')
  })

  it('in ALL the same route crosses on a lane between the clusters, Stanton left, Pyro center, Nyx right', () => {
    const plan = planOf([stop('free-station'), stop('hurston-port', { drops: [drop(8)] })])
    const m = buildMapModel(plan, LOCATIONS, BODIES, { mode: 'all' }, COLORS)
    expect(m.clusters!.map((c) => c.system)).toEqual(['stanton', 'pyro', 'nyx'])
    const [stanton, pyro, nyx] = m.clusters!
    expect(stanton!.offset[0]).toBeLessThan(pyro!.offset[0])
    expect(pyro!.offset[0]).toBeLessThan(nyx!.offset[0])
    expect(m.lanes).toHaveLength(1)
    const lane = m.lanes![0]!
    const crossing = m.routeSegments.find((r) => [r.from[0], r.to[0]].sort().join() === [lane.from[0], lane.to[0]].sort().join())
    expect(crossing).toMatchObject({ stopFrom: 1, stopTo: 2 })
    expect(m.exits).toEqual([])
  })

  it('in ALL every cluster is scaled to the same scene size', () => {
    const m = buildMapModel(planOf([stop('free-station')]), LOCATIONS, BODIES, { mode: 'all' }, COLORS)
    const reach = (system: string): number => {
      const c = m.clusters!.find((x) => x.system === system)!
      const points = [...m.bodies.filter((b) => b.id.startsWith(system) && b.kind !== 'star').map((b) => b.pos), ...m.markers.filter((k) => k.kind === 'gateway' && Math.abs(k.pos[0] - c.offset[0]) < 1500).map((k) => k.pos)]
      return Math.max(...points.map((p) => Math.hypot(p[0] - c.offset[0], p[1], p[2])))
    }
    // the farthest thing of each system sits at the same distance from its cluster center
    expect(reach('pyro')).toBeCloseTo(1000, 0)
    expect(reach('stanton')).toBeCloseTo(1000, 0)
  })

  it('focus on a body includes only its locations and moons, relative to the body center', () => {
    const plan = planOf([stop('bloom-port'), stop('moon-camp'), stop('free-station'), stop('ruin-mirror')])
    const m = buildMapModel(plan, LOCATIONS, BODIES, { mode: 'focus', system: 'pyro', bodyId: 'pyro-bloom' }, COLORS)
    expect(m.bodies.map((b) => b.id).sort()).toEqual(['pyro-bloom', 'pyro-moon-a'])
    expect(m.bodies.find((b) => b.id === 'pyro-bloom')!.pos).toEqual([0, 0, 0])
    expect(m.markers.map((x) => x.locationId).sort()).toEqual(['bloom-orbit', 'body:pyro-bloom', 'body:pyro-moon-a'])
    expect(m.routeSegments.map((s) => [s.stopFrom, s.stopTo])).toEqual([[1, 2]])
    expect(m.unplaced).toEqual([])
  })

  it('an empty plan has zero bounds', () => {
    const m = buildMapModel(planOf([]), [], [], { mode: 'system', system: 'pyro' }, COLORS)
    expect(m.bounds).toEqual({ min: [0, 0, 0], max: [0, 0, 0] })
  })
})

describe('systemSummary', () => {
  it('counts the stops and the SCU delivered in the system', () => {
    const plan = planOf([
      stop('free-station', { picks: [line()] }),
      stop('bloom-port', { drops: [drop(100)] }),
      stop('bloom-camp', { drops: [drop(130)] }),
      stop('bloom-orbit'),
      stop('ruin-mirror'),
      stop('hurston-port', { drops: [drop(7)] })
    ])
    expect(systemSummary(plan, 'pyro', LOCATIONS)).toBe('PYRO · 5 STOPS · 230 SCU DROP')
    expect(systemSummary(plan, 'nyx', LOCATIONS)).toBe('NYX · —')
  })
})

describe('stopCard', () => {
  it('lists drops and picks with commodity, SCU and destination color, the elevator and the leg', () => {
    const c = contract()
    const state = { ...emptyState(), contracts: { [c.id]: c }, locationColors: { seraphim: 4, tressler: 2 } }
    const plan = planView()
    const card = stopCard(plan, 0, state, [{ ...LOCATIONS[0]!, id: 'tressler', name: 'Port Tressler' }])
    expect(card).toMatchObject({ number: 1, title: 'Port Tressler', hasElevator: true, legGm: 1 })
    expect(card.picks).toEqual([{ commodity: 'Agricium', scu: 64, color: LOCATION_PALETTE[3], estimated: false }])
    const second = stopCard(plan, 1, state)
    expect(second.title).toBe('seraphim')
    expect(second.drops).toEqual([{ commodity: 'Agricium', scu: 64, color: LOCATION_PALETTE[3], estimated: false }])
  })

  it('lists an unknown (estimated) pickup leg with its EST', () => {
    const c = contract({
      objectives: [
        objective({
          id: 'C1:0',
          scuTotal: 40,
          commodity: 'Iron',
          pickups: [
            { id: 'C1:0~p0', location: 'tressler', rawLocation: 'T', scu: null, source: 'log' },
            { id: 'C1:0~p1', location: 'seraphim', rawLocation: 'S', scu: 10, source: 'log' }
          ],
          destination: 'everus'
        })
      ]
    })
    const state = { ...emptyState(), contracts: { [c.id]: c } }
    const plan = planOf([
      stop('tressler', { picks: [line({ legId: 'C1:0~p0', commodity: 'Iron', scu: 30, estimated: true })], loadRange: { min: 30, max: 40 }, mayNotFit: true })
    ])
    const card = stopCard(plan, 0, state)
    expect(card.unknownLegs).toEqual([{ legId: 'C1:0~p0', commodity: 'Iron', est: 30 }])
    expect(card.mayNotFit).toBe(true)
    expect(card.loadRange).toEqual({ min: 30, max: 40 })
    // a known leg is not unknown
    const known = planOf([stop('seraphim', { picks: [line({ legId: 'C1:0~p1', commodity: 'Iron', scu: 10 })] })])
    expect(stopCard(known, 0, state).unknownLegs).toEqual([])
  })
})

describe('cullLabels', () => {
  it('keeps the higher priority of two overlapping labels, stops over other locations', () => {
    const kept = cullLabels(
      [
        { id: 'other', priority: 1, screen: [100, 100] },
        { id: 'stop', priority: 5, screen: [110, 100] },
        { id: 'far', priority: 1, screen: [400, 300] }
      ],
      40
    )
    expect([...kept].sort()).toEqual(['far', 'stop'])
  })
})
