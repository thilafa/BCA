// Polish 1 §11: continuous zoom into a planet system (pure camera math). The wheel or pinch zooms to the
// cursor down to a least distance set by what is under or nearest the cursor, so the zoom levels split
// into moons and stations without FOCUS; a floating origin keeps the drawn positions precise at any depth;
// the clipping planes and label culling hold over the range.
import { PerspectiveCamera, Vector3 } from 'three'
import { describe, expect, it } from 'vitest'
import type { Body } from '@core/data/bodies'
import { normalizeLocations } from '@core/data/reference'
import type { PlanStop, PlanView } from '@core/plan/buildPlan'
import { UNIT_M, clipPlanes, labelOnScreen, lineFlightPose, systemLineVisible, toWorld, worldBounds, worldPerPixel, type V3 } from '../../../src/client/components/map/mapGeometry'
import { buildTargetTree, resolveSplits, type Splits } from '../../../src/client/components/map/mapLevels'
import { buildMapModel } from '../../../src/client/components/map/mapModel'
import {
  BODY_MIN_RADII,
  CLEAR_RADII,
  PLACE_MIN_M,
  REBASE_RATIO,
  ZOOM_TO_FACTOR,
  clearOf,
  refuseMove,
  wheelZoom,
  zoomLanding,
  leastZoomDistance,
  localOf,
  minZoomDistance,
  nextOrigin,
  pickSubjectUnder,
  pickZoomSubject,
  pinchAnchor,
  rayTravel,
  retargetOnPlane,
  steadyMinDistance,
  zoomScale,
  zoomSubjectsOf,
  zoomToDistance,
  type ZoomCandidate,
  type ZoomSubject,
  type ZoomView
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
  it('stops a few radii from a planet or moon, wherever it is in the system (no float floor)', () => {
    expect(minZoomDistance(planet, SYS)).toBeCloseTo(BODY_MIN_RADII * 0.0008, 12)
    expect(BODY_MIN_RADII).toBeGreaterThanOrEqual(2)
    expect(BODY_MIN_RADII).toBeLessThanOrEqual(3)
  })

  it('stops a short distance from a station, in Gm or Mm alike', () => {
    expect(minZoomDistance(station, SYS)).toBeCloseTo(PLACE_MIN_M / GM, 15)
    expect(minZoomDistance(station, MM)).toBeCloseTo(PLACE_MIN_M / 1e6, 12)
  })

  it('with nothing near, a small least distance, never zero', () => {
    expect(minZoomDistance(null, SYS)).toBeGreaterThan(0)
    expect(minZoomDistance(null, SYS)).toBeLessThan(PLACE_MIN_M / GM)
  })

  it('in ALL (schematic, no true distances) a place keeps a thousandth of the view; a planet its few radii', () => {
    const all = zoomScale(null, 30)
    expect(minZoomDistance(station, all)).toBeCloseTo(0.03, 12)
    expect(minZoomDistance({ ...planet, r: 0.05 }, all)).toBeCloseTo(BODY_MIN_RADII * 0.05, 12)
    expect(minZoomDistance(null, all)).toBeLessThan(0.03)
  })

  it('a new least distance never pushes the camera back: the zoom stops where it is instead (no jump)', () => {
    expect(steadyMinDistance(0.5, 0.2)).toBe(0.2)
    expect(steadyMinDistance(0.1, 0.2)).toBe(0.1)
  })

  it('a card row zooms to a place from ZOOM_TO_FACTOR times its least distance', () => {
    expect(zoomToDistance(planet, SYS)).toBeCloseTo(ZOOM_TO_FACTOR * minZoomDistance(planet, SYS), 12)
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

  it('I1: a place at or inside the planet under the cursor (a surface stop) never wins over the planet', () => {
    const atCentre: ZoomSubject = { id: 'body:arccorp', world: [28, 0, 0], r: 0 }
    const onSurface: ZoomSubject = { id: 'area18', world: [28.0008, 0, 0], r: 0 }
    for (const s of [atCentre, onSurface]) expect(pickZoomSubject([cand(planet, [400, 300], 80, 10), cand(s, [400, 300], 0, 9.5)], [400, 300])?.id).toBe('arccorp')
  })

  it('over empty space, the nearest on screen (a body by its edge)', () => {
    const cands = [cand(planet, [400, 300], 50, 10), cand(station, [600, 300], 0, 10)]
    expect(pickZoomSubject(cands, [500, 300])?.id).toBe('arccorp')
    expect(pickZoomSubject(cands, [560, 300])?.id).toBe('baijini')
    expect(pickZoomSubject([], [500, 300])).toBeNull()
  })

  it('pickSubjectUnder is what is under the cursor only: null over empty space, where the zoom still finds the nearest', () => {
    const cands = [cand(planet, [400, 300], 50, 10), cand(station, [600, 300], 0, 10)]
    expect(pickSubjectUnder(cands, [500, 300])).toBeNull()
    expect(pickSubjectUnder(cands, [420, 300])?.id).toBe('arccorp')
    expect(pickSubjectUnder(cands, [590, 300])?.id).toBe('baijini')
    expect(pickSubjectUnder([cand(planet, [400, 300], 80, 10), cand(station, [460, 300], 0, 10.1)], [450, 300])?.id).toBe('arccorp')
  })

  it("I1: a surface stop's marker (at its body's centre) is no subject of its own: the body is", () => {
    const subjects = zoomSubjectsOf(
      [{ id: 'arccorp', kind: 'planet', world: [28, 0, 0], r: 0.0008 }],
      [
        { id: 'body:arccorp', kind: 'outpost', world: [28, 0, 0] },
        { id: 'baijini', kind: 'station', world: [28.0009, 0, 0] }
      ]
    )
    expect(subjects.map((s) => [s.id, s.r])).toEqual([
      ['arccorp', 0.0008],
      ['baijini', 0]
    ])
  })
})

describe('fix round 4: wheelZoom scales the view about the point under the cursor', () => {
  const planetAt: ZoomSubject = { id: 'p', world: [0, 0, 0], r: 1 }
  const camera: V3 = [10, 6, 30]
  const target: V3 = [-20, 0, -10]
  /** where `p` is seen from a camera at `c` looking at `t` (NDC x, y) */
  const seen = (c: V3, t: V3, p: V3): [number, number] => {
    const cam = new PerspectiveCamera(45, 1.25, 0.001, 1e4)
    cam.position.set(...c)
    cam.lookAt(...t)
    cam.updateMatrixWorld()
    const v = new Vector3(...p).project(cam)
    return [v.x, v.y]
  }
  const dir = (): V3 => {
    const d = [0, 1, 2].map((k) => planetAt.world[k]! - camera[k]!)
    const len = Math.hypot(...d)
    return d.map((v) => v / len) as V3
  }

  it('keeps what is under the cursor under it, and never turns the view', () => {
    const before = seen(camera, target, planetAt.world)
    const next = wheelZoom(camera, target, dir(), 0.95, planetAt, [planetAt], SYS, 1e9)
    const after = seen(next.camera, next.target, planetAt.world)
    expect(after[0]).toBeCloseTo(before[0], 12)
    expect(after[1]).toBeCloseTo(before[1], 12)
    const look = (c: V3, t: V3) => new Vector3(...t).sub(new Vector3(...c)).normalize()
    expect(look(next.camera, next.target).distanceTo(look(camera, target))).toBeLessThan(1e-12)
  })

  it('zooming in stops at the subject’s own least distance; zooming out at the farthest distance; never back', () => {
    let c = camera
    let t = target
    for (let i = 0; i < 400; i++) ({ camera: c, target: t } = wheelZoom(c, t, dir(), 0.9, planetAt, [planetAt], SYS, 1e9))
    expect(Math.hypot(...c)).toBeCloseTo(BODY_MIN_RADII, 9)
    // already at it: a further step changes nothing
    expect(wheelZoom(c, t, dir(), 0.9, planetAt, [planetAt], SYS, 1e9).camera).toEqual(c)
    // 50.4 apart now: one step out would make it 56, the farthest is 53
    const out = wheelZoom(camera, target, dir(), 1 / 0.9, planetAt, [planetAt], SYS, 53)
    expect(Math.hypot(...out.camera.map((v, k) => v - out.target[k]!))).toBeCloseTo(53, 9)
  })
})

describe('fix round 5: zooming out and the target slide', () => {
  const behind: ZoomSubject = { id: 'b', world: [0, 0, 20], r: 1 }
  it('a wheel step out never carries the camera into or through a planet behind it', () => {
    // the camera at z 10 looking at the origin (-z), the cursor on the view's centre, a planet 10 behind the camera
    const out = wheelZoom([0, 0, 10], [0, 0, 0], [0, 0, -1], 1 / 0.5, null, [behind], SYS, 1e9)
    // a free step would put the camera at z 20, in the planet: it stops at its clearance
    expect(out.camera[2]).toBeCloseTo(20 - CLEAR_RADII, 9)
    // with nothing behind, the full step
    expect(wheelZoom([0, 0, 10], [0, 0, 0], [0, 0, -1], 1 / 0.5, null, [], SYS, 1e9).camera[2]).toBeCloseTo(20, 9)
  })

  it('the target slide never takes the target farther than the farthest zoom distance', () => {
    expect(retargetOnPlane([0, 10, 10], [0, 3.6, 3.6], 0, 20, 100)).toEqual([0, 0, 0])
    // the plane far down a shallow look: past the farthest distance, no slide
    expect(retargetOnPlane([0, 1, 0], [10, 0.9, 0], 0, 20, 50)).toBeNull()
  })
})

describe('fix round 3: moves and card-row flights never cross a planet', () => {
  const body: ZoomSubject = { id: 'b', world: [0, 0, 0], r: 1 }
  it('refuseMove takes back a small move into or through a clearance, never a large one (a framing) or one already inside', () => {
    expect(refuseMove([3, 0, 0], [30, 0, 0], [1.05, 0, 0], [body])).toBe(true)
    // straight through, landing outside on the far side
    expect(refuseMove([3, 0, 0], [30, 0, 0], [-3, 0, 0], [body])).toBe(true)
    expect(refuseMove([3, 0, 0], [30, 0, 0], [3, 2, 0], [body])).toBe(false)
    expect(refuseMove([3, 0, 0], [4, 0, 0], [-3, 0, 0], [body])).toBe(false)
    expect(refuseMove([1.05, 0, 0], [30, 0, 0], [1.0, 0, 0], [body])).toBe(false)
  })

  it('zoomLanding lands on the camera’s side of a planet between the camera and the place, and keeps a clear landing as it is', () => {
    // the place 1.2 behind the body from the camera at +10
    const behind = zoomLanding([10, 0, 0], [-1.2, 0, 0], 0.2, [body])
    expect(behind.dir).toEqual([1, 0, 0])
    expect(behind.d).toBeCloseTo(1.2 + CLEAR_RADII, 12)
    const clear = zoomLanding([10, 0, 0], [5, 0, 0], 0.2, [body])
    expect(clear.d).toBeCloseTo(0.2, 12)
    // already nearer than the distance: it does not back away
    expect(zoomLanding([5.1, 0, 0], [5, 0, 0], 0.2, [body]).d).toBeCloseTo(0.1, 12)
  })

  it('lineFlightPose keeps every frame on the straight line from the camera to the landing', () => {
    const from = { position: [10, 0, 0] as V3, target: [0, 5, 0] as V3 }
    const to = { position: [2.3, 0, 0] as V3, target: [-1.2, 0, 0] as V3 }
    for (const t of [0, 0.1, 0.3, 0.5, 0.8, 1]) {
      const p = lineFlightPose(from, to, t)
      expect(p.position[1]).toBeCloseTo(0, 12)
      expect(p.position[2]).toBeCloseTo(0, 12)
      expect(p.position[0]).toBeGreaterThanOrEqual(2.3 - 1e-9)
      expect(p.position[0]).toBeLessThanOrEqual(10 + 1e-9)
    }
    expect(lineFlightPose(from, to, 1)).toEqual({ position: [2.3, 0, 0], target: [-1.2, 0, 0] })
  })
})

describe('the camera never enters a planet or moon', () => {
  const body: ZoomSubject = { id: 'b', world: [0, 0, 0], r: 1 }
  it('rayTravel: along the zoom ray (the cursor’s), the camera may go only as far as the first clearance sphere', () => {
    // the camera 10 out on +x, zooming toward −x: the body's clearance 10 − 1.1 away
    expect(rayTravel([10, 0, 0], [-1, 0, 0], [body])).toBeCloseTo(10 - CLEAR_RADII, 12)
    // a ray that misses the body, or leads away from it, is free
    expect(rayTravel([10, 0, 0], [0, 1, 0], [body])).toBe(Infinity)
    expect(rayTravel([10, 0, 0], [1, 0, 0], [body])).toBe(Infinity)
    // off the line to the body's centre but still through its clearance (the old guard missed this)
    const off: V3 = [-1, 0.05, 0].map((v) => v / Math.hypot(1, 0.05)) as V3
    expect(rayTravel([10, 0, 0], off, [body])).toBeLessThan(10)
    // a camera already inside the clearance (a pan put it there) goes no deeper, but may back out
    expect(rayTravel([1.05, 0, 0], [-1, 0, 0], [body])).toBe(0)
    expect(rayTravel([1.05, 0, 0], [1, 0, 0], [body])).toBe(Infinity)
  })

  it("clearOf: a flight's landing inside a body moves out to its clearance", () => {
    expect(clearOf([0.5, 0, 0], [1, 0, 0], 0.2, [body])).toBeCloseTo(CLEAR_RADII - 0.5, 12)
    expect(clearOf([0.5, 0, 0], [1, 0, 0], 3, [body])).toBe(3)
  })
})

// ---- the real Stanton system, zoomed with the wheel (each tick 0.95 of the distance) toward one point
const locations = normalizeLocations((JSON.parse(locationsJson) as { locations: unknown }).locations)
const referenceBodies = (JSON.parse(bodiesJson) as { bodies: Body[] }).bodies
const idOf = (name: string): string => locations.find((l) => l.name === name)!.id
const stopAt = (locationId: string): PlanStop => ({
  locationId,
  picks: [],
  drops: [],
  loadAfter: 0,
  loadRange: { min: 0, max: 0 },
  mayNotFit: false,
  loadPct: 0,
  hasElevator: true,
  legGm: 1,
  flags: []
})
const VIEW_W = 1000
const VIEW_H = 800
const UP: V3 = [0, 0.85 / Math.hypot(0.85, 1), 1 / Math.hypot(0.85, 1)]

function stanton(stopNames: string[]) {
  const plan = { stops: stopNames.map((n) => stopAt(idOf(n))), stopCount: stopNames.length } as unknown as PlanView
  const model = buildMapModel(plan, locations, referenceBodies, { mode: 'system', system: 'stanton' })
  const bodies = model.bodies.map((b) => ({ id: b.id, kind: b.kind, parent: b.parent, world: toWorld(b.pos, GM), r: b.radius / GM }))
  const markers = model.markers.map((m) => ({ id: m.locationId, kind: m.kind, name: m.name, world: toWorld(m.pos, GM), body: m.body, stop: m.stopNumbers.length > 0 }))
  const tree = buildTargetTree(bodies, markers)
  const { min, max } = worldBounds(model.bounds, GM)
  const radius = Math.hypot(max[0] - min[0], max[1] - min[1], max[2] - min[2]) / 2
  return { bodies, markers, tree, radius, subjects: zoomSubjectsOf(bodies, markers) }
}

/** the view of a camera at `camera` looking at `target`, as MapControls builds it */
function viewOf(camera: V3, target: V3): ZoomView {
  const d = Math.hypot(camera[0] - target[0], camera[1] - target[1], camera[2] - target[2])
  const cam = new PerspectiveCamera(45, VIEW_W / VIEW_H, d / 2000, 1e4)
  cam.position.set(...camera)
  cam.lookAt(...target)
  cam.updateMatrixWorld()
  return {
    camera,
    target,
    project: (p) => {
      const v = new Vector3(...p).project(cam)
      return { screen: [((v.x + 1) / 2) * VIEW_W, ((1 - v.y) / 2) * VIEW_H], depth: cam.position.distanceTo(new Vector3(...p)), inFront: v.z >= -1 && v.z <= 1 }
    },
    perPx: (depth) => worldPerPixel(depth, 45, VIEW_H),
    rayAt: ([x, y]) => {
      const d = new Vector3((x / VIEW_W) * 2 - 1, -(y / VIEW_H) * 2 + 1, 1).unproject(cam).sub(cam.position).normalize()
      return [d.x, d.y, d.z]
    }
  }
}

/** wheel ticks with the cursor on `at` (the target too), from the whole system; the camera's least distance to each body on the way */
function zoomToward(world: ReturnType<typeof stanton>, at: V3, ticks = 400) {
  let d = world.radius * 2
  const ds = [d]
  let splits: Splits = new Map()
  let closest = Infinity
  let closestBody = ''
  for (let tick = 0; tick < ticks; tick++) {
    const view = viewOf([at[0] + UP[0] * d, at[1] + UP[1] * d, at[2] + UP[2] * d], at)
    const least = leastZoomDistance(world.subjects, view, view.project(at).screen, SYS)
    d = Math.max(d * 0.95, least)
    ds.push(d)
    const camera: V3 = [at[0] + UP[0] * d, at[1] + UP[1] * d, at[2] + UP[2] * d]
    for (const b of world.bodies) {
      if (b.r <= 0) continue
      const gap = Math.hypot(camera[0] - b.world[0], camera[1] - b.world[1], camera[2] - b.world[2]) / b.r
      if (gap < closest) [closest, closestBody] = [gap, b.id]
    }
    splits = resolveSplits(world.tree, (p) => worldPerPixel(Math.hypot(p[0] - camera[0], p[1] - camera[1], p[2] - camera[2]), 45, VIEW_H), splits)
  }
  return { d: ds, final: d, splits, closest, closestBody }
}

const centreOf = (world: ReturnType<typeof stanton>, id: string): { world: V3; r: number } => world.bodies.find((b) => b.id === id)!

describe('zooming toward a planet reaches its neighbourhood and its stations without FOCUS (Stanton, real data)', () => {
  it('ArcCorp (an Area18 stop on it): the scroll alone comes to 2–3 radii and splits it into its stations', () => {
    const world = stanton(['Area18', 'Baijini Point'])
    const arc = centreOf(world, 'stanton-arccorp')
    const z = zoomToward(world, arc.world)
    expect(z.final / arc.r).toBeGreaterThanOrEqual(2)
    expect(z.final / arc.r).toBeLessThanOrEqual(3)
    expect(z.splits.get('s:stanton-arccorp')).toBe(true)
    expect(z.splits.get('b:stanton-arccorp')).toBe(true)
    // smooth: every tick moves in by at most 5 %, never out
    for (let i = 1; i < z.d.length; i++) {
      expect(z.d[i]! / z.d[i - 1]!).toBeGreaterThanOrEqual(0.95 - 1e-12)
      expect(z.d[i]!).toBeLessThanOrEqual(z.d[i - 1]!)
    }
  })

  for (const [id, stop] of [
    ['stanton-crusader', 'Orison'],
    ['stanton-hurston', 'Lorville'],
    ['stanton-microtech', 'New Babbage']
  ] as const) {
    it(`I1: ${id} with a ${stop} stop: the zoom stops a few radii out and never enters the planet`, () => {
      const world = stanton([stop])
      const b = centreOf(world, id)
      const z = zoomToward(world, b.world)
      expect(z.final / b.r).toBeCloseTo(BODY_MIN_RADII, 6)
      expect(z.closest).toBeGreaterThanOrEqual(CLEAR_RADII)
      expect(z.splits.get(`b:${id}`)).toBe(true)
    })
  }

  it('on to a station: toward Baijini Point the zoom goes on past the planet level and stays out of ArcCorp', () => {
    const world = stanton(['Baijini Point'])
    const arc = centreOf(world, 'stanton-arccorp')
    const baijini = world.markers.find((m) => m.name === 'Baijini Point')!
    const z = zoomToward(world, baijini.world)
    expect(z.final).toBeLessThan(BODY_MIN_RADII * arc.r)
    expect(z.closest).toBeGreaterThanOrEqual(CLEAR_RADII - 1e-9)
    expect(z.splits.get('b:stanton-arccorp')).toBe(true)
  })
})

describe('the floating origin: precise positions at any depth, and no jump at a rebase', () => {
  const px = (d: number): number => worldPerPixel(d, 45, VIEW_H)
  /** where the GPU draws a world point (float32 position relative to the origin, put back by the float64 origin) */
  const drawn = (p: V3, origin: V3): V3 => localOf(p, origin).map((v, k) => Math.fround(v) + origin[k]!) as V3
  const gap = (a: V3, b: V3): number => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])
  const baijini: V3 = [28.31, 0.0004, -9.07]

  it('stays where it is until the target is REBASE_RATIO camera distances off, then moves to the target', () => {
    const o: V3 = [0, 0, 0]
    expect(nextOrigin(o, [28, 0, 0], 1)).toBe(o)
    expect(nextOrigin(o, [28, 0, 0], 28 / REBASE_RATIO + 1e-9)).toBe(o)
    expect(nextOrigin(o, [28, 0, 0], 28 / REBASE_RATIO - 1e-9)).toEqual([28, 0, 0])
  })

  it('without it a station 50 km away would be drawn many pixels off; with it, well under a pixel', () => {
    const d = PLACE_MIN_M / GM
    expect(gap(drawn(baijini, [0, 0, 0]), baijini) / px(d)).toBeGreaterThan(5)
    const origin = nextOrigin([0, 0, 0], baijini, d)
    expect(gap(drawn(baijini, origin), baijini) / px(d)).toBeLessThan(0.01)
  })

  it('a rebase moves no drawn position by a visible amount: the worst case, just before the move', () => {
    for (const d of [2 * 0.0008, PLACE_MIN_M / GM, 0.05]) {
      // the old origin as far off as the rule allows, then the target
      const old: V3 = [baijini[0] - REBASE_RATIO * d * 0.999, baijini[1], baijini[2]]
      expect(nextOrigin(old, baijini, d)).toBe(old)
      const fresh = nextOrigin(old, baijini, d * 0.99)
      expect(fresh).toEqual(baijini)
      for (const p of [baijini, [baijini[0] + d, baijini[1], baijini[2] + d] as V3]) expect(gap(drawn(p, old), drawn(p, fresh)) / px(d)).toBeLessThan(0.1)
    }
  })

  it('local positions put back by the origin are the world positions (float64), with no -0', () => {
    expect(localOf([28, 0, -9], [28, 0, -9])).toEqual([0, 0, 0])
    expect(Object.is(localOf([0, -0, 0], [0, 0, 0])[1], -0)).toBe(false)
  })
})

describe('fix round 2: retargetOnPlane (the zoom to the cursor closes in on the subject’s height)', () => {
  it('moves the target along the line of sight onto the plane: the view direction is unchanged', () => {
    const camera: V3 = [0, 10, 10]
    const t = retargetOnPlane(camera, [0, 3.6, 3.6], 0)!
    expect(t).toEqual([0, 0, 0])
    const before = [0, 3.6 - 10, 3.6 - 10].map((v) => v / Math.hypot(0, 6.4, 6.4))
    const after = [0, -10, -10].map((v) => v / Math.hypot(0, 10, 10))
    for (let k = 0; k < 3; k++) expect(after[k]).toBeCloseTo(before[k]!, 12)
  })

  it('leaves it alone for a plane behind the camera, edge-on, or absurdly far', () => {
    expect(retargetOnPlane([0, 10, 10], [0, 5, 5], 20)).toBeNull()
    expect(retargetOnPlane([0, 1, 10], [0, 1, 0], 0)).toBeNull()
    expect(retargetOnPlane([0, 1, 0], [100, 0.999, 0], 0)).toBeNull()
  })
})

describe('pinch: the zoom goes toward the midpoint between the fingers', () => {
  it('is the two fingers’ midpoint while two are down, else the last pointer', () => {
    expect(pinchAnchor([[100, 200], [300, 400]], [0, 0])).toEqual([200, 300])
    expect(pinchAnchor([[100, 200]], [5, 6])).toEqual([5, 6])
    expect(pinchAnchor([], [5, 6])).toEqual([5, 6])
  })
})

describe('clipping planes, system lines and labels over the whole zoom range', () => {
  const R = 70
  it('near stays well inside the closest zoom; far reaches the farthest corner of the view and no further than before', () => {
    for (const d of [R * 8, R, 1, 0.002, PLACE_MIN_M / GM]) {
      const reach = d + 2 * R
      const { near, far } = clipPlanes(d, R, reach)
      expect(near).toBeGreaterThan(0)
      expect(near).toBeLessThan(d / 5)
      expect(far).toBeGreaterThanOrEqual(reach)
      expect(far).toBeLessThanOrEqual(d + R * 6)
    }
    // the fitted far plane is tighter than the old d + 6R when the view's bounds are nearer
    expect(clipPlanes(0.002, R, 60).far).toBeLessThan(0.002 + R * 6)
  })

  it('an orbit ring or the grid shows while the camera is at least a tenth of its radius from it (its 128 segments look round)', () => {
    expect(systemLineVisible(3, 28)).toBe(true)
    expect(systemLineVisible(2, 28)).toBe(false)
  })

  it('labelOnScreen keeps a label within the view (and a margin), drops one behind the camera or nearer than the near plane', () => {
    expect(labelOnScreen({ x: 0.5, y: -0.5, z: 0.99 })).toBe(true)
    expect(labelOnScreen({ x: 1.1, y: 0, z: 0.5 })).toBe(true)
    expect(labelOnScreen({ x: 1.3, y: 0, z: 0.5 })).toBe(false)
    expect(labelOnScreen({ x: 0, y: 0, z: 1.2 })).toBe(false)
    expect(labelOnScreen({ x: 0, y: 0, z: -1.01 })).toBe(false)
  })
})
