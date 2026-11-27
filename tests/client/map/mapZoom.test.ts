// Polish 1 §11: continuous zoom into a planet system (pure camera math). The wheel or pinch zooms to the
// cursor down to a least distance set by what is under or nearest the cursor, so the zoom levels split
// into moons and stations without FOCUS; the clipping planes and label culling hold over the range.
import { describe, expect, it } from 'vitest'
import type { Body } from '@core/data/bodies'
import { normalizeLocations } from '@core/data/reference'
import { UNIT_M, clipPlanes, labelOnScreen, toWorld, worldBounds, worldPerPixel, type V3 } from '../../../src/client/components/map/mapGeometry'
import { buildTargetTree, resolveSplits, type Splits } from '../../../src/client/components/map/mapLevels'
import { buildMapModel } from '../../../src/client/components/map/mapModel'
import {
  BODY_MIN_RADII,
  FLOAT_FLOOR,
  PLACE_MIN_M,
  ZOOM_TO_FACTOR,
  minZoomDistance,
  pickZoomSubject,
  steadyMinDistance,
  zoomScale,
  zoomToDistance,
  type ZoomCandidate,
  type ZoomSubject
} from '../../../src/client/components/map/mapZoom'
import bodiesJson from '../../../data/reference/bodies.json?raw'
import locationsJson from '../../../data/reference/locations.json?raw'

const GM = UNIT_M.system
/** the least distances of a true-scale view in Gm or Mm */
const SYS = zoomScale(GM, 70)
const MM = zoomScale(1e6, 300)
const planet: ZoomSubject = { id: 'arccorp', world: [28, 0, 0], r: 0.0008 }
const moon: ZoomSubject = { id: 'wala', world: [28.02, 0, 0], r: 0.000283 }
const station: ZoomSubject = { id: 'baijini', world: [28.0009, 0, 0], r: 0 }

describe('minZoomDistance: how close the wheel or pinch may go', () => {
  it('stops a few radii from a planet or moon, so the camera never enters it', () => {
    const near: ZoomSubject = { id: 'p', world: [0.1, 0, 0], r: 0.002 }
    expect(minZoomDistance(near, near.world, SYS)).toBeCloseTo(BODY_MIN_RADII * 0.002, 12)
    expect(BODY_MIN_RADII).toBeGreaterThan(1.5)
  })

  it('stops a short distance from a station', () => {
    const s: ZoomSubject = { id: 's', world: [0.01, 0, 0], r: 0 }
    expect(minZoomDistance(s, s.world, MM)).toBeCloseTo(PLACE_MIN_M / 1e6, 12)
  })

  it("never so close that the view's float precision shows: at least FLOAT_FLOOR of the distance from the view's centre", () => {
    // ArcCorp 28 Gm out: the floor (2.8 Mm) is above 2.5 radii (2 Mm)
    expect(minZoomDistance(planet, planet.world, SYS)).toBeCloseTo(28 * FLOAT_FLOOR, 12)
    expect(minZoomDistance(station, station.world, SYS)).toBeCloseTo(28.0009 * FLOAT_FLOOR, 12)
    // the floor keeps float32 rounding of the world positions under a pixel on an 800 px view
    const halfUlp = 28 * 2 ** -24
    expect(halfUlp / worldPerPixel(minZoomDistance(planet, planet.world, SYS), 45, 800)).toBeLessThan(1)
  })

  it('with nothing near, the floor alone, and never zero', () => {
    expect(minZoomDistance(null, [0, 0, 0], SYS)).toBeGreaterThan(0)
    expect(minZoomDistance(null, [40, 0, 0], SYS)).toBeCloseTo(40 * FLOAT_FLOOR, 12)
  })

  it('in ALL (schematic, no true distances) a place keeps the old least distance, a thousandth of the view', () => {
    const all = zoomScale(null, 30)
    expect(minZoomDistance(station, [0.5, 0, 0], all)).toBeCloseTo(0.03, 12)
    expect(minZoomDistance(null, [0, 0, 0], all)).toBeGreaterThan(0)
    expect(minZoomDistance(null, [0, 0, 0], all)).toBeLessThan(0.03)
  })

  it('a new least distance never pushes the camera back: the zoom stops where it is instead (no jump)', () => {
    expect(steadyMinDistance(0.5, 0.2)).toBe(0.2)
    expect(steadyMinDistance(0.1, 0.2)).toBe(0.1)
  })

  it('a card row zooms to a place from ZOOM_TO_FACTOR times its least distance', () => {
    expect(zoomToDistance(planet, SYS)).toBeCloseTo(ZOOM_TO_FACTOR * minZoomDistance(planet, planet.world, SYS), 12)
  })
})

describe('pickZoomSubject: what the cursor zooms toward', () => {
  const cand = (subject: ZoomSubject, screen: [number, number], screenR: number, depth: number): ZoomCandidate => ({ subject, screen, screenR, depth })

  it('the planet or moon under the cursor (the front one where they overlap)', () => {
    const cands = [cand(planet, [400, 300], 80, 10), cand(moon, [430, 300], 20, 9)]
    expect(pickZoomSubject(cands, [400, 300])?.id).toBe('arccorp')
    expect(pickZoomSubject(cands, [425, 300])?.id).toBe('wala')
  })

  it('a station within a finger of the cursor wins over the body it is in front of; one behind the body does not', () => {
    expect(pickZoomSubject([cand(planet, [400, 300], 80, 10), cand(station, [460, 300], 0, 9.9)], [450, 300])?.id).toBe('baijini')
    expect(pickZoomSubject([cand(planet, [400, 300], 80, 10), cand(station, [460, 300], 0, 10.1)], [450, 300])?.id).toBe('arccorp')
  })

  it('over empty space, the nearest on screen (a body by its edge)', () => {
    const cands = [cand(planet, [400, 300], 50, 10), cand(station, [600, 300], 0, 10)]
    expect(pickZoomSubject(cands, [500, 300])?.id).toBe('arccorp')
    expect(pickZoomSubject(cands, [560, 300])?.id).toBe('baijini')
    expect(pickZoomSubject([], [500, 300])).toBeNull()
  })
})

describe('zooming toward a planet reaches its moons and stations without FOCUS (Stanton, real data)', () => {
  const locations = normalizeLocations((JSON.parse(locationsJson) as { locations: unknown }).locations)
  const referenceBodies = (JSON.parse(bodiesJson) as { bodies: Body[] }).bodies
  const model = buildMapModel({ stops: [], stopCount: 0 } as never, locations, referenceBodies, { mode: 'system', system: 'stanton' })
  const bodies = model.bodies.map((b) => ({ id: b.id, kind: b.kind, parent: b.parent, world: toWorld(b.pos, GM), r: b.radius / GM }))
  const tree = buildTargetTree(bodies, model.markers.map((m) => ({ id: m.locationId, world: toWorld(m.pos, GM), body: m.body, stop: false })))
  const { min, max } = worldBounds(model.bounds, GM)
  const radius = Math.hypot(max[0] - min[0], max[1] - min[1], max[2] - min[2]) / 2
  const VIEW_PX = 800

  /** wheel ticks toward `body` from the whole system (each tick 0.95 of the distance), the least distance from the cursor's subject */
  function zoomToward(bodyId: string, least: (d: number) => number): { d: number[]; splits: Splits } {
    const b = bodies.find((x) => x.id === bodyId)!
    const subject: ZoomSubject = { id: b.id, world: b.world, r: b.r }
    const dir: V3 = [0, 0.85 / Math.hypot(0.85, 1), 1 / Math.hypot(0.85, 1)]
    let d = radius * 2
    const ds = [d]
    let splits: Splits = new Map()
    for (let tick = 0; tick < 400; tick++) {
      d = Math.max(d * 0.95, steadyMinDistance(least(minZoomDistance(subject, b.world, SYS)), d))
      ds.push(d)
      const camera: V3 = [b.world[0] + dir[0] * d, b.world[1] + dir[1] * d, b.world[2] + dir[2] * d]
      splits = resolveSplits(tree, (p) => worldPerPixel(Math.hypot(p[0] - camera[0], p[1] - camera[1], p[2] - camera[2]), 45, VIEW_PX), splits)
    }
    return { d: ds, splits }
  }

  for (const id of ['stanton-arccorp', 'stanton-microtech', 'stanton-crusader', 'stanton-yela']) {
    it(`${id}: the scroll alone splits its system into bodies, then the body into its stations`, () => {
      const { d, splits } = zoomToward(id, (m) => m)
      const root = tree.rootOf.get(id)!
      expect(splits.get(`s:${root}`)).toBe(true)
      expect(splits.get(`b:${id}`)).toBe(true)
      // smooth: every tick moves in by at most 5 %, never out
      for (let i = 1; i < d.length; i++) expect(d[i]! / d[i - 1]!).toBeGreaterThanOrEqual(0.95 - 1e-12)
      for (let i = 1; i < d.length; i++) expect(d[i]!).toBeLessThanOrEqual(d[i - 1]!)
    })
  }

  it("before §11 the system view's fixed least distance (radius / 1000) stopped short of ArcCorp's stations", () => {
    const { splits } = zoomToward('stanton-arccorp', () => radius / 1000)
    expect(splits.get('b:stanton-arccorp')).toBe(false)
  })

  it('the clipping planes hold over the whole range: near well inside the least distance, far past the whole system', () => {
    for (const d of [radius * 8, radius, 1, 0.01, minZoomDistance(null, [28, 0, 0], SYS)]) {
      const { near, far } = clipPlanes(d, radius)
      expect(near).toBeGreaterThan(0)
      expect(near).toBeLessThan(d / 100)
      expect(far).toBeGreaterThan(d + 2 * radius)
    }
  })
})

describe('labelOnScreen: label culling over the whole zoom range', () => {
  it('keeps a label within the view (and a margin), drops one behind the camera or nearer than the near plane', () => {
    expect(labelOnScreen({ x: 0.5, y: -0.5, z: 0.99 })).toBe(true)
    expect(labelOnScreen({ x: 1.1, y: 0, z: 0.5 })).toBe(true)
    expect(labelOnScreen({ x: 1.3, y: 0, z: 0.5 })).toBe(false)
    // behind the camera (projected past the far plane) or in front of the near plane
    expect(labelOnScreen({ x: 0, y: 0, z: 1.2 })).toBe(false)
    expect(labelOnScreen({ x: 0, y: 0, z: -1.01 })).toBe(false)
  })
})
