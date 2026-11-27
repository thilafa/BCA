// Timing test for the 3D route map's pure work on the main thread when the Route screen mounts it:
// the scene model of each view and the line geometry the scene builds. Runs in the sequential
// `perf` vitest project, on the committed reference data.
import { resolve } from 'node:path'
import { InstancedMesh, Object3D, PerspectiveCamera, Quaternion, Vector3 } from 'three'
import { describe, expect, it } from 'vitest'
import { loadReferenceData } from '@core/data/load'
import type { PlanStop, PlanView } from '@core/plan/buildPlan'
import { UNIT_M, latLongSegments, orbitRing, polarGridSegments, gridRings, toWorld } from '../../src/client/components/map/mapGeometry'
import { buildTargetTree, resolveSplits } from '../../src/client/components/map/mapLevels'
import { buildMapModel, type MapModel, type MapView } from '../../src/client/components/map/mapModel'
import { gatewayGlowGeometry, gatewayRingGeometry, stationGeometry } from '../../src/client/components/map/scene/models'
import { leastZoomDistance, zoomScale, zoomSubjectsOf, type ZoomView } from '../../src/client/components/map/mapZoom'

const BUDGET_MS = 25
const data = loadReferenceData(resolve(__dirname, '../../data/reference'))
const bodies = data.bodies

/** median of `runs` timed calls after one untimed warm-up call */
function medianMs(fn: () => unknown, runs = 7): number {
  fn()
  const times: number[] = []
  for (let i = 0; i < runs; i++) {
    const t0 = performance.now()
    fn()
    times.push(performance.now() - t0)
  }
  times.sort((a, b) => a - b)
  return times[Math.floor(runs / 2)]!
}

const stop = (locationId: string): PlanStop => ({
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
// a 12-stop Stanton run over stations, cities and Lagrange points
const NAMES = ['Everus Harbor', 'Lorville', 'Baijini Point', 'Area18', 'Port Tressler', 'New Babbage', 'Seraphim Station', 'Orison', 'HDMS-Edmond', 'ArcCorp Mining Area 045', 'Everus Harbor', 'Port Tressler']
const idOf = (name: string): string => data.locations.find((l) => l.name === name)!.id
const plan = { stops: NAMES.map((n) => stop(idOf(n))), stopCount: NAMES.length } as unknown as PlanView
const VIEWS: MapView[] = [{ mode: 'system', system: 'stanton' }, { mode: 'focus', system: 'stanton', bodyId: 'stanton-crusader' }, { mode: 'all' }]

/** the line data the scene builds on mount: lat/long lines, the polar grid, one orbit ring per body */
function sceneLines(model: MapModel, view: MapView): number {
  const unit = UNIT_M[view.mode]
  let floats = latLongSegments().length + orbitRing([0, 0, 0], 1.2, 64).length
  const world = model.bodies.map((b) => toWorld(b.pos, unit))
  const extent = Math.max(1, ...world.map((w) => Math.hypot(w[0], w[2])))
  floats += polarGridSegments(gridRings(extent).radii).length
  for (const w of world) floats += orbitRing([0, w[1], 0], Math.hypot(w[0], w[2])).length
  return floats
}

describe('3D route map mount work', () => {
  it(`builds the model and scene lines of system, focus and ALL views in < ${BUDGET_MS} ms (median of 7)`, () => {
    const work = (): MapModel[] => VIEWS.map((v) => {
      const model = buildMapModel(plan, data.locations, bodies, v)
      sceneLines(model, v)
      return model
    })
    // the first call is what a first mount pays (cold code)
    const t0 = performance.now()
    const models = work()
    const cold = performance.now() - t0
    expect(models[0]!.markers.some((m) => m.stopNumbers.length > 0)).toBe(true)
    const ms = medianMs(work)
    console.log(`map mount work: first call ${cold.toFixed(2)} ms, median ${ms.toFixed(2)} ms for three views`)
    expect(ms).toBeLessThan(BUDGET_MS)
  })

  it(`Polish 1 mount: model, polar grid and zoom-level groups of the three views in < ${BUDGET_MS} ms; unit geometry once per app`, () => {
    // the unit lat/long lines, estimate ring and orbit ring are built once for the app's life (kit.sharedGeometry)
    const t0 = performance.now()
    const shared = latLongSegments().length + orbitRing([0, 0, 0], 1.2, 64).length + orbitRing([0, 0, 0], 1).length
    const once = performance.now() - t0
    expect(shared).toBeGreaterThan(0)
    const work = (): number =>
      VIEWS.reduce((n, v) => {
        const unit = UNIT_M[v.mode]
        const model = buildMapModel(plan, data.locations, bodies, v)
        const world = model.bodies.map((b) => ({ id: b.id, kind: b.kind, parent: b.parent, world: toWorld(b.pos, unit), r: b.radius / unit }))
        const extent = Math.max(1, ...world.map((b) => Math.hypot(b.world[0], b.world[2])))
        const grid = polarGridSegments(gridRings(extent).radii).length
        const tree = buildTargetTree(world, model.markers.map((m) => ({ id: m.locationId, world: toWorld(m.pos, unit), body: m.body, stop: m.stopNumbers.length > 0 })))
        const splits = resolveSplits(tree, () => extent / 800, new Map())
        return n + grid + splits.size
      }, 0)
    const t1 = performance.now()
    expect(work()).toBeGreaterThan(0)
    const cold = performance.now() - t1
    const ms = medianMs(work)
    console.log(`Polish 1 map mount work: unit geometry ${once.toFixed(2)} ms once, first mount ${cold.toFixed(2)} ms, median ${ms.toFixed(2)} ms for three views`)
    expect(ms).toBeLessThan(BUDGET_MS)
  })

  it(`§11 kind models: the unit geometries build once in < ${BUDGET_MS} ms; every place's instance matrix updates per frame in < 1 ms`, () => {
    const t0 = performance.now()
    const triangles = [stationGeometry(), gatewayRingGeometry(), gatewayGlowGeometry()].reduce((n, g) => n + (g.index ?? g.getAttribute('position')).count / 3, 0)
    const once = performance.now() - t0
    expect(triangles).toBeLessThan(700)
    expect(once).toBeLessThan(BUDGET_MS)
    // every Stanton place in the system view: the model's matrix and the pick square's, as the scene does per frame
    const unit = UNIT_M.system
    const model = buildMapModel(plan, data.locations, bodies, VIEWS[0]!)
    const worlds = model.markers.map((m) => toWorld(m.pos, unit))
    const visual = new InstancedMesh(stationGeometry(), undefined, worlds.length)
    const hits = new InstancedMesh(stationGeometry(), undefined, worlds.length)
    const dummy = new Object3D()
    const tilt = new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), -0.95)
    const camera = new Quaternion()
    const frame = (): void => {
      worlds.forEach((w, i) => {
        dummy.position.set(...w)
        dummy.quaternion.copy(camera).multiply(tilt)
        dummy.scale.setScalar(14 * 0.01)
        dummy.updateMatrix()
        visual.setMatrixAt(i, dummy.matrix)
        dummy.quaternion.copy(camera)
        dummy.scale.setScalar(56 * 0.01)
        dummy.updateMatrix()
        hits.setMatrixAt(i, dummy.matrix)
      })
      hits.computeBoundingSphere()
    }
    const ms = medianMs(() => {
      for (let i = 0; i < 100; i++) frame()
    })
    console.log(`§11 kind models: ${triangles} triangles built in ${once.toFixed(2)} ms once; ${(ms / 100).toFixed(4)} ms per frame for ${worlds.length} places`)
    expect(worlds.length).toBeGreaterThan(30)
    expect(ms / 100).toBeLessThan(1)
  })

  it("§11 the zoom's least distance (every subject projected, picked, guarded along the cursor ray) costs well under a millisecond per frame", () => {
    const unit = UNIT_M.system
    const model = buildMapModel(plan, data.locations, bodies, VIEWS[0]!)
    const subjects = zoomSubjectsOf(
      model.bodies.map((b) => ({ id: b.id, kind: b.kind, world: toWorld(b.pos, unit), r: b.radius / unit })),
      model.markers.map((m) => ({ id: m.locationId, kind: m.kind, world: toWorld(m.pos, unit) }))
    )
    const arc = subjects.find((s) => s.id === 'stanton-arccorp')!
    const cam = new PerspectiveCamera(45, 1.5, 1e-6, 1e3)
    cam.position.set(arc.world[0], arc.world[1] + 0.003, arc.world[2] + 0.003)
    cam.lookAt(...arc.world)
    cam.updateMatrixWorld()
    const v = new Vector3()
    const view: ZoomView = {
      camera: [cam.position.x, cam.position.y, cam.position.z],
      target: arc.world,
      project: (p) => {
        const depth = cam.position.distanceTo(v.set(...p))
        const n = v.project(cam)
        return { screen: [((n.x + 1) / 2) * 1200, ((1 - n.y) / 2) * 800], depth, inFront: n.z >= -1 && n.z <= 1 }
      },
      perPx: (depth) => (depth * 0.83) / 800,
      rayAt: ([x, y]) => {
        const d = v.set((x / 1200) * 2 - 1, -(y / 800) * 2 + 1, 1).unproject(cam).sub(cam.position).normalize()
        return [d.x, d.y, d.z]
      }
    }
    let least = 0
    const ms = medianMs(() => {
      for (let i = 0; i < 100; i++) least = leastZoomDistance(subjects, view, [600, 400], zoomScale(unit, 70))
    })
    console.log(`§11 least zoom distance: ${(ms / 100).toFixed(4)} ms per frame for ${subjects.length} subjects`)
    expect(least).toBeGreaterThan(0)
    expect(ms / 100).toBeLessThan(1)
  })

  it('the zoom levels of a whole system resolve per frame in well under a millisecond', () => {
    const unit = UNIT_M.system
    const model = buildMapModel(plan, data.locations, bodies, VIEWS[0]!)
    const tree = buildTargetTree(
      model.bodies.map((b) => ({ id: b.id, kind: b.kind, parent: b.parent, world: toWorld(b.pos, unit), r: b.radius / unit })),
      model.markers.map((m) => ({ id: m.locationId, world: toWorld(m.pos, unit), body: m.body, stop: m.stopNumbers.length > 0 }))
    )
    let splits = resolveSplits(tree, () => 0.05, new Map())
    const ms = medianMs(() => {
      for (let i = 0; i < 100; i++) splits = resolveSplits(tree, () => 0.05 + i * 1e-4, splits)
    })
    console.log(`zoom levels: ${(ms / 100).toFixed(4)} ms per frame (${tree.systems.length} systems, ${tree.bodies.length} bodies)`)
    expect(ms / 100).toBeLessThan(1)
  })
})
