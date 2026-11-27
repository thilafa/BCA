import { PerspectiveCamera, Vector3 } from 'three'
import { describe, expect, it } from 'vitest'
import {
  clampToBox,
  flyPose,
  inflateCap,
  inflatedRadius,
  gridRings,
  latLongSegments,
  mapCameraFrame,
  orbitRing,
  polarGridSegments,
  toWorld,
  worldBounds,
  worldPerPixel,
  type V3
} from '../../../src/client/components/map/mapGeometry'

const points = (a: Float32Array): V3[] => Array.from({ length: a.length / 3 }, (_, i) => [a[3 * i]!, a[3 * i + 1]!, a[3 * i + 2]!])
const dist = (a: V3, b: V3): number => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])

describe('mapGeometry', () => {
  it('turns the game frame (ecliptic x-y, z up) into the world (y up) at the view unit', () => {
    // 1 unit = 1 Gm: x stays x, game z becomes height, game y runs toward -z
    expect(toWorld([2e9, 3e9, 4e9], 1e9)).toEqual([2, 4, -3])
  })

  it('converts model bounds to world bounds with min below max on every axis', () => {
    const b = worldBounds({ min: [-1e9, -2e9, -3e9], max: [4e9, 5e9, 6e9] }, 1e9)
    expect(b.min).toEqual([-1, -3, -5])
    expect(b.max).toEqual([4, 6, 2])
  })

  it('draws an orbit ring of the asked point count at its radius, flat on the ring centre height', () => {
    const ring = points(orbitRing([1, 2, 3], 5, 64))
    expect(ring).toHaveLength(64)
    for (const p of ring) {
      expect(dist(p, [1, 2, 3])).toBeCloseTo(5, 5)
      expect(p[1]).toBe(2)
    }
  })

  it('lays latitude and longitude lines on the unit sphere as segment pairs', () => {
    const lines = points(latLongSegments(4, 6, 24))
    // 4 parallels and 6 meridians (half circles), 24 steps each, two points per step
    expect(lines).toHaveLength((4 * 24 + 6 * 24) * 2)
    for (const p of lines) expect(Math.hypot(...p)).toBeCloseTo(1, 5)
  })

  it('doubles the constant-pixel scale when the camera distance doubles', () => {
    const near = worldPerPixel(10, 45, 800)
    expect(worldPerPixel(20, 45, 800)).toBeCloseTo(2 * near, 12)
    // the whole viewport height at that distance spans 800 pixels
    expect(near * 800).toBeCloseTo(2 * 10 * Math.tan((22.5 * Math.PI) / 180), 9)
  })

  it('picks round grid rings that reach past the extent', () => {
    const { step, radii } = gridRings(68)
    expect([10, 20, 50]).toContain(step)
    expect(radii[radii.length - 1]!).toBeGreaterThanOrEqual(68)
    expect(radii.length).toBeGreaterThanOrEqual(3)
    expect(radii.length).toBeLessThanOrEqual(8)
    expect(radii.every((r, i) => r === step * (i + 1))).toBe(true)
  })

  it('builds the polar grid from its rings and spokes on the ecliptic (y = 0)', () => {
    const grid = points(polarGridSegments([10, 20], 12, 32))
    // two rings of 32 steps and 12 spokes, two points each
    expect(grid).toHaveLength((2 * 32 + 12) * 2)
    expect(grid.every((p) => p[1] === 0)).toBe(true)
    expect(Math.max(...grid.map((p) => Math.hypot(p[0], p[2])))).toBeCloseTo(20, 4)
  })

  it('inflates a body to its minimum on-screen size, never past the cap, never below its true size', () => {
    expect(inflatedRadius(0.008, 0.5, Infinity)).toBe(0.5)
    expect(inflatedRadius(0.008, 0.5, 0.08)).toBe(0.08)
    expect(inflatedRadius(0.008, 0.5, 0.001)).toBe(0.008)
    expect(inflatedRadius(0.008, 0.001, 0.08)).toBe(0.008)
  })

  it('caps the inflation at 40 % of the distance to the nearest place, ignoring places drawn at the body itself', () => {
    // a station 0.2 units off the planet, an outpost collapsed onto its centre, another far away
    expect(inflateCap([10, 0, 0], 0.008, [[10.2, 0, 0], [10, 0, 0], [30, 0, 0]])).toBeCloseTo(0.08, 12)
    expect(inflateCap([10, 0, 0], 0.008, [[10, 0, 0]])).toBe(Infinity)
  })

  it('clamps a point into a box', () => {
    expect(clampToBox([5, -5, 0.5], [0, 0, 0], [1, 1, 1])).toEqual([1, 0, 0.5])
  })

  it('frames every bounds corner inside the frustum for three view directions', () => {
    const min: V3 = [-70, -2, -40]
    const max: V3 = [30, 5, 60]
    const corners: V3[] = []
    for (const x of [min[0], max[0]]) for (const y of [min[1], max[1]]) for (const z of [min[2], max[2]]) corners.push([x, y, z])
    for (const dir of [[0, 0.75, 1], [0, 1, 0.001], [1, 0.2, -0.4]] as V3[]) {
      for (const aspect of [16 / 9, 0.8]) {
        const frame = mapCameraFrame(dir, min, max, 45, aspect)
        const camera = new PerspectiveCamera(45, aspect, 0.01, 10_000)
        camera.position.set(...frame.position)
        camera.lookAt(...frame.target)
        camera.updateMatrixWorld(true)
        for (const c of corners) {
          const ndc = new Vector3(...c).project(camera)
          expect(Math.abs(ndc.x), `${dir} ${aspect}`).toBeLessThanOrEqual(1)
          expect(Math.abs(ndc.y), `${dir} ${aspect}`).toBeLessThanOrEqual(1)
          expect(ndc.z).toBeLessThan(1)
        }
      }
    }
  })

  it('still frames a degenerate (single point) bounds from a finite distance', () => {
    const frame = mapCameraFrame([0, 0.75, 1], [0, 0, 0], [0, 0, 0], 45, 1.5)
    expect(dist(frame.position, frame.target)).toBeGreaterThan(0)
    expect(frame.position.every(Number.isFinite)).toBe(true)
  })
})

describe('flyPose (the FOCUS flight)', () => {
  const from = { position: [0, 3000, 4000] as V3, target: [0, 0, 0] as V3 }
  const to = { position: [10, 6, 8] as V3, target: [10, 0, 0] as V3 }
  const distance = (p: { position: V3; target: V3 }): number => dist(p.position, p.target)

  it('starts where the camera is and ends at the frame', () => {
    expect(flyPose(from, to, 0)).toEqual(from)
    const end = flyPose(from, to, 1)
    end.position.forEach((v, k) => expect(v).toBeCloseTo(to.position[k]!, 9))
    end.target.forEach((v, k) => expect(v).toBeCloseTo(to.target[k]!, 9))
    expect(flyPose(from, to, 2)).toEqual(flyPose(from, to, 1))
  })

  it('closes the distance evenly in scale (5000 → 10 passes 224 halfway), easing in and out', () => {
    expect(distance(flyPose(from, to, 0.5))).toBeCloseTo(Math.sqrt(5000 * 10), 6)
    const early = distance(flyPose(from, to, 0.1))
    expect(early).toBeGreaterThan(5000 * (10 / 5000) ** 0.1)
    const steps = [0, 0.25, 0.5, 0.75, 1].map((t) => distance(flyPose(from, to, t)))
    for (let i = 1; i < steps.length; i++) expect(steps[i]!).toBeLessThan(steps[i - 1]!)
  })
})
