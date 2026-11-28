// The mouse rotate drag of the 3D route map orbits about the point under the cursor where it started
// (pure camera math): where that point is, and how far to shift the camera and target after each of
// OrbitControls' turns about its target.
import { PerspectiveCamera, Quaternion, Vector3 } from 'three'
import { describe, expect, it } from 'vitest'
import type { V3 } from '../../../src/client/components/map/mapGeometry'
import { orbitPivot, pivotShift, rotate, type Quat } from '../../../src/client/components/map/mapOrbit'
import type { ZoomSubject } from '../../../src/client/components/map/mapZoom'

const unit = (v: V3): V3 => {
  const l = Math.hypot(...v)
  return [v[0] / l, v[1] / l, v[2] / l]
}
const close = (a: V3, b: V3, digits = 9): void => a.forEach((x, k) => expect(x, `axis ${k}`).toBeCloseTo(b[k]!, digits))

describe('orbitPivot: what a rotate drag turns about', () => {
  const camera: V3 = [0, 10, 0]
  const target: V3 = [0, 0, 0]
  const down: V3 = [0, -1, 0]

  it('a planet or moon under the cursor: the nearest point where the ray meets its true sphere', () => {
    const planet: ZoomSubject = { id: 'p', world: [0, 2, 0], r: 1 }
    close(orbitPivot(camera, down, target, planet), [0, 3, 0])
    // an off-centre ray meets it nearer its edge
    const dir = unit([0.1, -1, 0])
    const hit = orbitPivot(camera, dir, target, planet)
    expect(Math.hypot(hit[0], hit[1] - 2, hit[2])).toBeCloseTo(1, 9)
    expect(hit[1]).toBeGreaterThan(2)
  })

  it('a ray that misses the true sphere (the drawn one is inflated): the point on the ray at the depth of its centre', () => {
    const moon: ZoomSubject = { id: 'm', world: [3, 2, 0], r: 0.1 }
    // straight down: 8 units to the moon's depth, 3 units beside it
    close(orbitPivot(camera, down, target, moon), [0, 2, 0])
  })

  it('a place under the cursor: the point on the ray at its depth', () => {
    const station: ZoomSubject = { id: 's', world: [0.5, 4, 0], r: 0 }
    close(orbitPivot(camera, down, target, station), [0, 4, 0])
  })

  it('nothing under the cursor: where the ray meets the plane the map pans on', () => {
    const dir = unit([1, -1, 0])
    close(orbitPivot(camera, dir, [5, 1, 5], null), [9, 1, 0])
  })

  it('the plane behind the camera, edge-on or too far: the target itself', () => {
    expect(orbitPivot(camera, [0, 1, 0], target, null)).toEqual([0, 0, 0])
    expect(orbitPivot(camera, [1, 0, 0], target, null)).toEqual([0, 0, 0])
    // the plane 10 units out along a ray nearly parallel to it: past 4 × the camera's 10 from its target
    const grazing = unit([1, -0.01, 0])
    expect(orbitPivot(camera, grazing, target, null)).toEqual([0, 0, 0])
    expect(orbitPivot(camera, grazing, target, null, 200)[0]).toBeGreaterThan(900)
  })

  it('a subject behind the camera falls back to the plane', () => {
    const behind: ZoomSubject = { id: 's', world: [0, 20, 0], r: 0 }
    close(orbitPivot(camera, down, target, behind), [0, 0, 0])
  })
})

describe('pivotShift: OrbitControls’ turn about its target made a turn about the pivot', () => {
  const q = (axis: V3, angle: number): Quat => {
    const t = new Quaternion().setFromAxisAngle(new Vector3(...axis).normalize(), angle)
    return [t.x, t.y, t.z, t.w]
  }
  const turnAbout = (p: V3, about: V3, r: Quat): V3 => {
    const v = rotate(r, [p[0] - about[0], p[1] - about[1], p[2] - about[2]])
    return [about[0] + v[0], about[1] + v[1], about[2] + v[2]]
  }

  it('rotate matches three', () => {
    const r = q([1, 2, 3], 0.7)
    const v = new Vector3(4, -5, 6).applyQuaternion(new Quaternion(...r))
    close(rotate(r, [4, -5, 6]), [v.x, v.y, v.z])
  })

  it('no turn, no shift', () => {
    close(pivotShift([3, 4, 5], [1, 1, 1], [0, 0, 0, 1]), [0, 0, 0])
  })

  it('a turn about the target followed by the shift is the same turn about the pivot, for the camera and the target', () => {
    const camera: V3 = [4, 9, 12]
    const target: V3 = [1, 0, -2]
    const pivot: V3 = [-3, 0.5, 2]
    for (const r of [q([0, 1, 0], 0.4), q([1, 0, 0.3], -0.25), q([0.2, 1, -0.5], 1.3)]) {
      const shift = pivotShift(pivot, target, r)
      const cam = turnAbout(camera, target, r)
      close([cam[0] + shift[0], cam[1] + shift[1], cam[2] + shift[2]], turnAbout(camera, pivot, r))
      close([target[0] + shift[0], target[1] + shift[1], target[2] + shift[2]], turnAbout(target, pivot, r))
    }
  })

  it('the pivot keeps its place in the camera’s frame (so on screen) through a yaw and a pitch', () => {
    const cam = new PerspectiveCamera(45, 1.5, 0.01, 1000)
    let target: V3 = [0, 0, 0]
    cam.position.set(0, 30, 40)
    cam.lookAt(...target)
    const pivot: V3 = [12, 0, -7]
    const local = (): Vector3 => new Vector3(...pivot).sub(cam.position).applyQuaternion(cam.quaternion.clone().invert())
    const before = local()
    for (const [yaw, pitch] of [[0.3, 0], [0, 0.2], [-0.5, -0.1]] as const) {
      const was = cam.quaternion.clone()
      // OrbitControls' turn: the offset from the target turned by a yaw about world y and a pitch about the camera's right
      const right = new Vector3(1, 0, 0).applyQuaternion(cam.quaternion)
      const turn = new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), yaw).multiply(new Quaternion().setFromAxisAngle(right, pitch))
      const offset = cam.position.clone().sub(new Vector3(...target)).applyQuaternion(turn)
      cam.position.copy(new Vector3(...target).add(offset))
      cam.lookAt(...target)
      // the turn as the controls show it: the camera's change of orientation
      const r = cam.quaternion.clone().multiply(was.invert())
      const shift = pivotShift(pivot, target, [r.x, r.y, r.z, r.w])
      cam.position.add(new Vector3(...shift))
      target = [target[0] + shift[0], target[1] + shift[1], target[2] + shift[2]]
      cam.lookAt(...target)
      const now = local()
      expect(now.distanceTo(before)).toBeLessThan(1e-9)
    }
  })
})
