// Pure camera math of the 3D route map's mouse rotate drag: it orbits about the point under the cursor
// where the drag started, not about the controls' target. No React, no three.
//
// OrbitControls turns the camera about its target by a rotation q (the change of the camera's own
// orientation: its +Z is the offset from the target, and lookAt keeps no roll). Moving the camera and the
// target both by `pivotShift` after each step turns that into the same rotation about the pivot, so the
// point under the cursor stays where it is on screen.
import type { V3 } from './mapGeometry'
import type { ZoomSubject } from './mapZoom'

/** a unit quaternion [x, y, z, w] */
export type Quat = [number, number, number, number]

const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
const dot = (a: V3, b: V3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
const along = (p: V3, dir: V3, t: number): V3 => [p[0] + dir[0] * t, p[1] + dir[1] * t, p[2] + dir[2] * t]

/** `v` turned by the unit quaternion `q` */
export function rotate(q: Quat, v: V3): V3 {
  const u: V3 = [q[0], q[1], q[2]]
  const t = cross(u, v).map((x) => 2 * x) as V3
  const ut = cross(u, t)
  return [v[0] + q[3] * t[0] + ut[0], v[1] + q[3] * t[1] + ut[1], v[2] + q[3] * t[2] + ut[2]]
}

/**
 * The point a rotate drag started at `dir` (the unit ray from `camera` through the cursor) orbits about:
 * - a planet or moon under the cursor: where the ray first meets its true sphere, or (the drawn sphere can
 *   be inflated past the true one) the point on the ray at the depth of its centre;
 * - a place under the cursor: the point on the ray at its depth;
 * - nothing under it: where the ray meets the plane the map pans on (y = the target's), if that is in front
 *   of the camera and no farther than `maxFactor` times the camera's distance to its target;
 * - else the target itself.
 */
export function orbitPivot(camera: V3, dir: V3, target: V3, under: ZoomSubject | null, maxFactor = 4): V3 {
  if (under) {
    const o = sub(camera, under.world)
    if (under.r > 0) {
      const b = dot(o, dir)
      const disc = b * b - (dot(o, o) - under.r * under.r)
      if (disc >= 0) {
        const s = Math.sqrt(disc)
        const t = -b - s > 0 ? -b - s : -b + s
        if (t > 0) return along(camera, dir, t)
      }
    }
    const depth = -dot(o, dir)
    if (depth > 0) return along(camera, dir, depth)
  }
  if (Math.abs(dir[1]) > 1e-12) {
    const t = (target[1] - camera[1]) / dir[1]
    const reach = maxFactor * Math.hypot(...sub(camera, target))
    if (t > 0 && t <= reach) {
      const p = along(camera, dir, t)
      // exactly on the plane, whatever the rounding
      return [p[0], target[1], p[2]]
    }
  }
  return [target[0], target[1], target[2]]
}

/**
 * How far to move both the camera and the target after OrbitControls turned the camera about `target` by
 * `q`, so the turn is about `pivot` instead: (pivot − target) − q·(pivot − target).
 */
export function pivotShift(pivot: V3, target: V3, q: Quat): V3 {
  const d = sub(pivot, target)
  return sub(d, rotate(q, d))
}
