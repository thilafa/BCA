import { describe, expect, it } from 'vitest'
import type { Body } from '@core/data/bodies'
import { normalizeLocations } from '@core/data/reference'
import bodiesJson from '../../../data/reference/bodies.json?raw'
import locationsJson from '../../../data/reference/locations.json?raw'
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
      { locationId: 'bloom-port', name: 'Bloom Port', stopNumbers: [1], hasElevator: true, color: LOCATION_PALETTE[2] },
      { locationId: 'bloom-camp', name: 'Bloom Camp', stopNumbers: [3], hasElevator: true, color: null }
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

describe('the body card: surface outposts (I4)', () => {
  it('lists every surface outpost, stops first in plan order, with its elevator (override applied) and color', () => {
    const extra = [...LOCATIONS, loc('bloom-aaa', 'pyro', 10_000_000 * KM - 1000 * KM, 0, { name: 'Aaa Camp', body: 'Bloom', hasElevator: false })]
    const plan = planOf([stop('bloom-camp'), stop('free-station'), stop('bloom-port')])
    const m = buildMapModel(plan, extra, BODIES, { mode: 'system', system: 'pyro' }, COLORS, { 'bloom-aaa': true, 'bloom-port': false })
    expect(m.bodies.find((b) => b.id === 'pyro-bloom')!.outposts).toEqual([
      { locationId: 'bloom-camp', name: 'Bloom Camp', stopNumbers: [1], hasElevator: true, color: null },
      { locationId: 'bloom-port', name: 'Bloom Port', stopNumbers: [3], hasElevator: false, color: LOCATION_PALETTE[2] },
      { locationId: 'bloom-aaa', name: 'Aaa Camp', stopNumbers: [], hasElevator: true, color: null }
    ])
  })
})

describe('MC-R14: a place without a body belongs to the nearest planet or moon', () => {
  const INFERRED: Location[] = [
    ...LOCATIONS,
    // 1.02 r of Bloom: surface
    loc('bloom-city', 'pyro', 10_000_000 * KM + 1020 * KM, 0, { name: 'Bloom City' }),
    // 2.5 r of Bloom (within 3 r): an orbital station of Bloom, though beyond the 2 r + 100 km data-error band
    loc('bloom-high', 'pyro', 10_000_000 * KM - 2500 * KM, 0, { name: 'Bloom High' }),
    // Moon A (r 100 km): radius + 2,000 km beats 3 r; 1,500 km off is an orbital station of the moon
    loc('moon-dock', 'pyro', 10_000_000 * KM + 5_000 * KM, 1500 * KM, { name: 'Moon Dock' }),
    // beyond max(3 r, r + 2,000 km) of everything: a free station
    loc('bloom-far', 'pyro', 10_000_000 * KM, 3200 * KM, { name: 'Bloom Far' })
  ]
  const focus = { mode: 'focus', system: 'pyro', bodyId: 'pyro-bloom' } as const

  it('within 1.05 r it is a surface place: collapsed onto the body, labeled <BODY> · <NAME>, listed in the body card', () => {
    const m = buildMapModel(planOf([stop('bloom-city')]), INFERRED, BODIES, { mode: 'system', system: 'pyro' }, COLORS)
    const marker = m.markers.find((x) => x.locationId === 'body:pyro-bloom')!
    expect(marker.name).toBe('Bloom · Bloom City')
    expect(marker.pos).toEqual([10_000_000 * KM, 0, 0])
    expect(m.markers.map((x) => x.locationId)).not.toContain('bloom-city')
    expect(m.bodies.find((b) => b.id === 'pyro-bloom')!.outposts.map((o) => o.locationId)).toContain('bloom-city')
  })

  it('farther, within max(3 r, r + 2,000 km), it is an orbital station of the body: own position, shown in its focus', () => {
    const m = buildMapModel(planOf([stop('bloom-high'), stop('moon-dock')]), INFERRED, BODIES, focus, COLORS)
    const high = m.markers.find((x) => x.locationId === 'bloom-high')!
    expect(high.kind).toBe('station')
    expect(high.pos).toEqual([-2500 * KM, 0, 0])
    expect(m.markers.find((x) => x.locationId === 'moon-dock')!.pos).toEqual([5_000 * KM, 1500 * KM, 0])
    expect(m.markers.map((x) => x.locationId)).not.toContain('bloom-far')
    expect(m.routeSegments.map((s) => [s.stopFrom, s.stopTo])).toEqual([[1, 2]])
  })

  it('beyond that it stays a free station, in the system view only', () => {
    const sys = buildMapModel(planOf([stop('bloom-far')]), INFERRED, BODIES, { mode: 'system', system: 'pyro' }, COLORS)
    expect(sys.markers.find((x) => x.locationId === 'bloom-far')!.pos).toEqual([10_000_000 * KM, 3200 * KM, 0])
    const f = buildMapModel(planOf([stop('bloom-far')]), INFERRED, BODIES, focus, COLORS)
    expect(f.markers.map((x) => x.locationId)).not.toContain('bloom-far')
  })

  it('a gateway is never assigned to a body', () => {
    const gw = [...LOCATIONS, loc('bloom-gw', 'pyro', 10_000_000 * KM + 1010 * KM, 0, { name: 'Nyx Gateway (Pyro)', isGateway: true })]
    const m = buildMapModel(planOf([]), gw, BODIES, { mode: 'system', system: 'pyro' }, COLORS)
    expect(m.markers.find((x) => x.locationId === 'bloom-gw')!.kind).toBe('gateway')
  })
})

describe('MC-R14 on the real reference data (data/reference)', () => {
  // what the server loads (core/data/load), from the committed files
  const ref = { locations: normalizeLocations((JSON.parse(locationsJson) as { locations: unknown }).locations), bodies: (JSON.parse(bodiesJson) as { bodies: Body[] }).bodies }
  const build = (stops: string[], view: Parameters<typeof buildMapModel>[3]) => buildMapModel(planOf(stops.map((id) => stop(id))), ref.locations, ref.bodies, view, {})
  const id = (name: string): string => ref.locations.find((l) => l.name === name)!.id
  const focusOn = (bodyId: string) => ({ mode: 'focus', system: 'stanton', bodyId }) as const

  it('Lorville collapses onto Hurston as HURSTON · LORVILLE', () => {
    const m = build([id('Lorville')], { mode: 'system', system: 'stanton' })
    const marker = m.markers.find((x) => x.locationId === 'body:stanton-hurston')!
    expect(marker.name.toUpperCase()).toBe('HURSTON · LORVILLE')
    expect(m.markers.map((x) => x.locationId)).not.toContain(id('Lorville'))
  })

  it('Everus Harbor is an orbital station of Hurston: its own marker in the Hurston focus', () => {
    const m = build([], focusOn('stanton-hurston'))
    expect(m.markers.map((x) => x.name)).toContain('Everus Harbor')
    expect(m.bodies.find((b) => b.id === 'stanton-hurston')!.outposts.map((o) => o.name)).toEqual(expect.arrayContaining(['Lorville', 'Teasa Spaceport']))
  })

  it('the focus on Hurston, ArcCorp, microTech and Crusader shows their stations and cities', () => {
    const cases: [string, string[], string[]][] = [
      ['stanton-hurston', ['Everus Harbor'], ['Lorville']],
      ['stanton-arccorp', ['Baijini Point'], ['Area18', 'Riker Memorial Spaceport']],
      ['stanton-microtech', ['Port Tressler'], ['New Babbage', 'NB Int. Spaceport']],
      ['stanton-crusader', ['Seraphim Station'], ['Orison', 'August Dunlow Spaceport']]
    ]
    for (const [bodyId, stations, cities] of cases) {
      const m = build([], focusOn(bodyId))
      expect(m.markers.map((x) => x.name)).toEqual(expect.arrayContaining(stations))
      expect(m.bodies.find((b) => b.id === bodyId)!.outposts.map((o) => o.name)).toEqual(expect.arrayContaining(cities))
    }
  })

  it('every marker names its body (MC-R15): an orbital station, a collapsed place; a free station has none', () => {
    const m = build([id('Lorville')], { mode: 'system', system: 'stanton' })
    expect(m.markers.find((x) => x.name === 'Baijini Point')!.body).toBe('stanton-arccorp')
    expect(m.markers.find((x) => x.locationId === 'body:stanton-hurston')!.body).toBe('stanton-hurston')
    expect(m.markers.find((x) => x.name.startsWith('ARC-L1'))!.body).toBeNull()
  })

  it('a stop at Lorville is drawn in the Hurston focus (the list pick keeps the focus)', () => {
    const m = build([id('Lorville')], focusOn('stanton-hurston'))
    expect(m.markers.find((x) => x.stopNumbers.includes(1))?.locationId).toBe('body:stanton-hurston')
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

describe('Polish 3: the START on the map', () => {
  const PYRO = { mode: 'system', system: 'pyro' } as const
  const at = (id: string): [number, number, number] => {
    const l = LOCATIONS.find((x) => x.id === id)!
    return [l.pos!.x, l.pos!.y, l.pos!.z]
  }

  it('no START set: nothing is drawn for it', () => {
    const m = buildMapModel(planOf([stop('free-station'), stop('bloom-orbit')]), LOCATIONS, BODIES, PYRO, COLORS, {}, null)
    expect(m.start ?? null).toBeNull()
    expect(m.startSegments ?? []).toEqual([])
  })

  it('draws the START at its place, apart from the stops, and a dashed leg to stop 1; the route itself is unchanged', () => {
    const plan = planOf([stop('free-station'), stop('bloom-orbit')])
    const without = buildMapModel(plan, LOCATIONS, BODIES, PYRO, COLORS)
    const m = buildMapModel(plan, LOCATIONS, BODIES, PYRO, COLORS, {}, 'ruin-mirror')
    expect(m.start).toEqual({ locationId: 'ruin-mirror', name: 'Ruin Mirror', pos: [-20_000_000 * KM, 0, 0] })
    expect(m.startSegments).toEqual([{ from: [-20_000_000 * KM, 0, 0], to: at('free-station') }])
    expect(m.routeSegments).toEqual(without.routeSegments)
    // the start is not a stop: the places and their stop numbers are those of the map without it
    expect(m.markers).toEqual(without.markers)
  })

  it('the bounds (RESET VIEW) take the START in', () => {
    const m = buildMapModel(planOf([stop('free-station')]), LOCATIONS, BODIES, { mode: 'focus', system: 'pyro', bodyId: 'pyro-bloom' }, COLORS, {}, 'bloom-orbit')
    expect(m.start?.pos).toEqual([1500 * KM, 0, 0])
    expect(m.bounds.max[0]).toBeGreaterThanOrEqual(1500 * KM)
  })

  it('a START on a surface is drawn at its planet or moon', () => {
    const m = buildMapModel(planOf([stop('free-station')]), LOCATIONS, BODIES, PYRO, COLORS, {}, 'bloom-port')
    expect(m.start).toMatchObject({ locationId: 'bloom-port', pos: [10_000_000 * KM, 0, 0] })
  })

  it('a START at stop 1 draws the badge but no leg', () => {
    const m = buildMapModel(planOf([stop('free-station'), stop('bloom-orbit')]), LOCATIONS, BODIES, PYRO, COLORS, {}, 'free-station')
    expect(m.start?.locationId).toBe('free-station')
    expect(m.startSegments).toEqual([])
  })

  it('an unplaced stop 1 is skipped: the leg goes to the first stop on the map', () => {
    const m = buildMapModel(planOf([stop('no-coords'), stop('bloom-orbit')]), LOCATIONS, BODIES, PYRO, COLORS, {}, 'free-station')
    expect(m.startSegments).toEqual([{ from: at('free-station'), to: at('bloom-orbit') }])
  })

  it('a START with no map position draws nothing', () => {
    const m = buildMapModel(planOf([stop('free-station')]), LOCATIONS, BODIES, PYRO, COLORS, {}, 'no-coords')
    expect(m.start ?? null).toBeNull()
    expect(m.startSegments).toEqual([])
  })

  it('a START in another system: each system view draws its part of the leg through the gateways, the badge only in its own', () => {
    const plan = planOf([stop('free-station')])
    const pyro = buildMapModel(plan, LOCATIONS, BODIES, PYRO, COLORS, {}, 'hurston-port')
    expect(pyro.start ?? null).toBeNull()
    expect(pyro.startSegments).toEqual([{ from: at('stanton-gw-pyro'), to: at('free-station') }])
    const stanton = buildMapModel(plan, LOCATIONS, BODIES, { mode: 'system', system: 'stanton' }, COLORS, {}, 'hurston-port')
    // Hurston Port is a surface place: drawn at Hurston
    const hurston: [number, number, number] = [12_000_000 * KM, 0, 0]
    expect(stanton.start).toMatchObject({ locationId: 'hurston-port', pos: hurston })
    expect(stanton.startSegments).toEqual([{ from: hurston, to: at('pyro-gw-stanton') }])
    // the START leg adds no exit arrow: the exits belong to the route
    expect(stanton.exits).toEqual([])
  })

  it('in ALL the START is drawn and its leg crosses the lane', () => {
    const plan = planOf([stop('free-station')])
    const m = buildMapModel(plan, LOCATIONS, BODIES, { mode: 'all' }, COLORS, {}, 'hurston-port')
    const stanton = m.clusters!.find((c) => c.system === 'stanton')!
    expect(m.start?.locationId).toBe('hurston-port')
    // in the Stanton cluster, left of Pyro
    expect(m.start!.pos[0]).toBeLessThan(stanton.offset[0] + 1500)
    expect(m.startSegments).toHaveLength(3)
    expect(m.startSegments![0]!.from).toEqual(m.start!.pos)
    const lane = m.lanes![0]!
    expect([m.startSegments![1]!.from[0], m.startSegments![1]!.to[0]].sort()).toEqual([lane.from[0], lane.to[0]].sort())
  })
})

describe('Polish 4: the flown trail and the done stops', () => {
  const PYRO = { mode: 'system', system: 'pyro' } as const
  const at = (id: string): [number, number, number] => {
    const l = LOCATIONS.find((x) => x.id === id)!
    return [l.pos!.x, l.pos!.y, l.pos!.z]
  }

  it('nothing flown: no trail and no checks', () => {
    const m = buildMapModel(planOf([stop('free-station')]), LOCATIONS, BODIES, PYRO, COLORS)
    expect(m.trail).toEqual([])
    expect(m.done).toEqual([])
  })

  it('joins the done stops in completion order and checks each place once; the route is unchanged', () => {
    const plan = planOf([stop('bloom-orbit')])
    const without = buildMapModel(plan, LOCATIONS, BODIES, PYRO, COLORS, {}, 'free-station')
    const m = buildMapModel(plan, LOCATIONS, BODIES, PYRO, COLORS, {}, 'free-station', ['ruin-mirror', 'free-station', 'ruin-mirror', 'no-coords'])
    expect(m.trail).toEqual([
      { from: [-20_000_000 * KM, 0, 0], to: at('free-station') },
      { from: at('free-station'), to: [-20_000_000 * KM, 0, 0] }
    ])
    expect(m.done).toEqual([
      { locationId: 'ruin-mirror', name: 'Ruin Mirror', pos: [-20_000_000 * KM, 0, 0] },
      { locationId: 'free-station', name: 'Free Station', pos: at('free-station') }
    ])
    expect(m.routeSegments).toEqual(without.routeSegments)
    expect(m.markers).toEqual(without.markers)
  })

  it('a done stop with an unknown place is left out: its neighbours join', () => {
    const m = buildMapModel(planOf([stop('bloom-orbit')]), LOCATIONS, BODIES, PYRO, COLORS, {}, null, ['ruin-mirror', null, 'free-station'])
    expect(m.trail).toEqual([{ from: [-20_000_000 * KM, 0, 0], to: at('free-station') }])
    expect(m.done!.map((d) => d.locationId)).toEqual(['ruin-mirror', 'free-station'])
  })

  it('a trail between systems runs through the gateways; each view checks only its own places', () => {
    const plan = planOf([stop('free-station')])
    const pyro = buildMapModel(plan, LOCATIONS, BODIES, PYRO, COLORS, {}, null, ['hurston-port', 'free-station'])
    expect(pyro.trail).toEqual([{ from: at('stanton-gw-pyro'), to: at('free-station') }])
    expect(pyro.done!.map((d) => d.locationId)).toEqual(['free-station'])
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
