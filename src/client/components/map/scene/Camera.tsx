// The camera of the 3D route map: the controls (pan left, rotate right, zoom to the cursor into a planet's
// neighbourhood, the target kept near the bounds) and the rig that frames each view and flies its
// shortcuts (FOCUS, a card row's zoom).
import { OrbitControls } from '@react-three/drei'
import { useFrame, useThree } from '@react-three/fiber'
import { useEffect, useRef } from 'react'
import { MOUSE, TOUCH, Vector3, type PerspectiveCamera } from 'three'
import { clampToBox, clipPlanes, flyPose, mapCameraFrame, worldPerPixel, type Pose, type V3 } from '../mapGeometry'
import type { Px } from '../mapPointer'
import { clearOf, leastZoomDistance, nextOrigin, pinchAnchor, steadyMinDistance, type ZoomScale, type ZoomSubject, type ZoomView } from '../mapZoom'
import { FOV, ORIGIN, VIEW_DIR, scratch, useScreenPx, type OrbitHandle, type WorldMarker } from './kit'

/**
 * OrbitControls as the map wants them: mouse left pans, right rotates, the wheel zooms to the cursor;
 * one finger pans, two rotate and pinch. The target stays within the bounds and a margin around them.
 *
 * §11: the zoom goes on into a planet's neighbourhood and on to its stations. The least distance follows
 * what is under or nearest the cursor, or a pinch's midpoint (mapZoom), and never lets the camera into a
 * planet or moon. It is worked out as a zoom starts, after every move and on every frame. A larger one
 * never pushes the camera back: the zoom just stops where it is.
 */
export function MapControls({ min, max, radius, subjects, scale }: { min: V3; max: V3; radius: number; subjects: ZoomSubject[]; scale: ZoomScale }): React.JSX.Element {
  const camera = useThree((s) => s.camera) as PerspectiveCamera
  const height = useThree((s) => s.size.height)
  const get = useThree((s) => s.get)
  const toScreen = useScreenPx()
  const controls = useRef<OrbitHandle | null>(null)
  const margin = Math.max(radius * 0.25, 1)
  const lo: V3 = [min[0] - margin, min[1] - margin, min[2] - margin]
  const hi: V3 = [max[0] + margin, max[1] + margin, max[2] + margin]
  const clampTarget = (): void => {
    const c = controls.current
    if (!c) return
    const t = c.target
    const [x, y, z] = clampToBox([t.x, t.y, t.z], lo, hi)
    if (x === t.x && y === t.y && z === t.z) return
    // move the camera with the target, so a clamped pan stops instead of turning the view
    camera.position.add(scratch.set(x - t.x, y - t.y, z - t.z))
    t.set(x, y, z)
  }
  // ---- the fingers down on the canvas (a pinch zooms toward their midpoint, as three's dolly does)
  const canvas = useThree((s) => s.gl.domElement) as HTMLElement | undefined
  const fingers = useRef(new Map<number, Px>())
  useEffect(() => {
    if (!canvas || typeof canvas.addEventListener !== 'function') return
    const at = (e: PointerEvent): Px => {
      const r = canvas.getBoundingClientRect()
      return [e.clientX - r.left, e.clientY - r.top]
    }
    const put = (e: PointerEvent): void => void (e.pointerType === 'touch' && fingers.current.set(e.pointerId, at(e)))
    const move = (e: PointerEvent): void => void (fingers.current.has(e.pointerId) && fingers.current.set(e.pointerId, at(e)))
    const lift = (e: PointerEvent): void => void fingers.current.delete(e.pointerId)
    const ends = ['pointerup', 'pointercancel', 'pointerleave'] as const
    // capture: before OrbitControls' own listeners, so a pinch's first step already knows both fingers
    canvas.addEventListener('pointerdown', put, true)
    canvas.addEventListener('pointermove', move, true)
    for (const type of ends) canvas.addEventListener(type, lift, true)
    return () => {
      canvas.removeEventListener('pointerdown', put, true)
      canvas.removeEventListener('pointermove', move, true)
      for (const type of ends) canvas.removeEventListener(type, lift, true)
    }
  }, [canvas])
  /** the least distance for a zoom at the cursor, or the pinch's midpoint (the middle of the view before any pointer) */
  const holdLeast = (): void => {
    const c = controls.current
    if (!c) return
    const t = c.target
    const view: ZoomView = {
      camera: [camera.position.x, camera.position.y, camera.position.z],
      target: [t.x, t.y, t.z],
      project: (p) => {
        const depth = camera.position.distanceTo(scratch.set(...p))
        const z = scratch.project(camera).z
        return { screen: toScreen(p, camera), depth, inFront: z >= -1 && z <= 1 }
      },
      perPx: (depth) => worldPerPixel(depth, camera.fov ?? FOV, height)
    }
    const at = pinchAnchor([...fingers.current.values()], toScreen.pointer(get().pointer))
    c.minDistance = leastZoomDistance(subjects, view, at, scale)
  }
  useFrame(holdLeast)
  return (
    <OrbitControls
      ref={controls as never}
      makeDefault
      enableDamping={false}
      mouseButtons={{ LEFT: MOUSE.PAN, MIDDLE: MOUSE.DOLLY, RIGHT: MOUSE.ROTATE }}
      touches={{ ONE: TOUCH.PAN, TWO: TOUCH.DOLLY_ROTATE }}
      zoomToCursor
      // pan slides over the ecliptic, like a map
      screenSpacePanning={false}
      maxDistance={radius * 8}
      // a wheel step or a pinch starts: its least distance from where the cursor is now
      onStart={holdLeast}
      // after every move: a pan, a rotation or a zoom's new target never leaves the least distance above the camera's
      onChange={() => {
        clampTarget()
        holdLeast()
      }}
    />
  )
}

/** The view commands the map takes from its screen (MapCanvas's ref handle). */
export interface MapCommands {
  /** frame every stop and the route of the view (the whole view when it has none) */
  fitRoute(): void
  /** the view's opening frame */
  resetView(): void
  /**
   * pan to a stop (1-based plan position), zoom unchanged; a stop the view does not show yet is framed
   * once the next view shows it (the screen changes view and frames in one go)
   */
  frameStop(stop: number): void
  /** §11: fly to a place of the view (by location id), into its neighbourhood; a surface place at its body */
  zoomToPlace(locationId: string): void
}

/** `zoom`: a short flight to look at `world` from `distance` (or nearer, if the camera already is), the view unchanged (§11) */
export type ViewCommand = { kind: 'route' } | { kind: 'reset' } | { kind: 'stop'; stop: number } | { kind: 'zoom'; world: V3; distance: number }

/** a command and the view it was given in */
export interface IssuedCommand {
  command: ViewCommand
  viewKey: string
}

export interface CameraRigProps {
  viewKey: string
  min: V3
  max: V3
  radius: number
  /** the places of the view: a stop is framed at its marker */
  markers: WorldMarker[]
  /** the route's points in the view */
  route: V3[]
  command: IssuedCommand | null
  /** the command is done with (applied, or the view changed without showing its stop) */
  onCommandDone: () => void
  /** metres per world unit of the view */
  unit?: number
  /** a FOCUS on its way: the next focus view on that body flies in from this pose */
  flight?: Flight | null
  /** the flight was taken (or the view went elsewhere) */
  onFlightDone?: () => void
  /** the planets and moons a card row's zoom must land clear of */
  bodies?: ZoomSubject[]
  /** the floating origin the drawn positions are relative to (mapZoom) */
  origin?: V3
  /** the camera's target went far from the origin: the scene redraws relative to this one */
  onRebase?: (origin: V3) => void
}

/**
 * where the camera was when FOCUS was pressed, in metres relative to the body's centre (world axes); null
 * from a schematic view (ALL): the flight then starts FLY_FROM_FAR times the frame's distance out
 */
export interface Flight {
  bodyId: string
  from: Pose | null
  /** when FOCUS was pressed (performance.now) */
  at: number
}

/**
 * a FOCUS flight is taken by the focus view that follows within this long (ms); the screen and the canvas
 * are two React roots, so the view arrives a render later, never seconds later
 */
export const FLIGHT_TTL_MS = 1000

/** a flight with no true starting point comes in from this many times the frame's distance */
export const FLY_FROM_FAR = 10

/** how long (ms) the FOCUS flight takes: a quick shortcut, not a show */
export const FLY_MS = 450

/** the box around some points */
function boxOf(points: V3[]): { lo: V3; hi: V3 } {
  const lo: V3 = [Infinity, Infinity, Infinity]
  const hi: V3 = [-Infinity, -Infinity, -Infinity]
  for (const p of points) {
    for (let k = 0; k < 3; k++) {
      lo[k] = Math.min(lo[k]!, p[k]!)
      hi[k] = Math.max(hi[k]!, p[k]!)
    }
  }
  return { lo, hi }
}

/**
 * Frames the view when it changes (system, focus body, ALL), on its first real size, and on a view
 * command; the controls take over after. A later resize (a banner, full screen, the browser bars)
 * keeps the camera where the owner left it: R3F only updates the aspect. Every frame, near/far follow
 * the camera distance so the depth buffer keeps its precision from a whole system down to a single moon.
 */
export function CameraRig({ viewKey, min, max, radius, markers, route, command, onCommandDone, unit = 1, flight = null, onFlightDone, bodies = [], origin = ORIGIN, onRebase }: CameraRigProps): null {
  const camera = useThree((s) => s.camera) as PerspectiveCamera
  const controls = useThree((s) => s.controls) as OrbitHandle | null
  const size = useThree((s) => s.size)
  const invalidate = useThree((s) => s.invalidate)
  const latest = useRef({ min, max, aspect: 1 })
  // the origin last asked for (the scene's arrives a render later); a new one from the scene (a new view) is taken
  const rebased = useRef(origin)
  const given = useRef(origin)
  if (given.current !== origin) {
    given.current = origin
    rebased.current = origin
  }
  latest.current = { min, max, aspect: size.width / Math.max(1, size.height) }
  // where the camera looks when there are no controls (yet)
  const lookAt = useRef(new Vector3())
  const ready = controls !== null
  // a FOCUS flight under way: the controls wait for it
  const flying = useRef<{ from: Pose; to: Pose; t0: number } | null>(null)
  const land = (): void => {
    flying.current = null
    if (controls) controls.enabled = true
  }
  const aim = (t: V3): void => {
    lookAt.current.set(...t)
    if (controls) {
      controls.target.set(...t)
      // a framing or a landing nearer than the last least distance stays where it is put (the update clamps)
      controls.minDistance = steadyMinDistance(controls.minDistance, camera.position.distanceTo(controls.target))
      controls.update()
    } else camera.lookAt(...t)
  }
  const pose = (p: Pose): void => {
    camera.position.set(...p.position)
    lookAt.current.set(...p.target)
    controls?.target.set(...p.target)
    camera.lookAt(...p.target)
  }
  const frameBox = (lo: V3, hi: V3): void => {
    land()
    const frame = mapCameraFrame(VIEW_DIR, lo, hi, FOV, latest.current.aspect)
    camera.position.set(...frame.position)
    aim(frame.target)
  }
  const sized = size.width > 0 && size.height > 0
  useEffect(() => {
    if (!sized) return
    const f = flight
    // M8: only a fresh FOCUS flies; one the screen did not follow at once is stale for a later focus view
    const fresh = f !== null && performance.now() - f.at <= FLIGHT_TTL_MS
    if (f && fresh && viewKey.startsWith('focus:') && viewKey.endsWith(`:${f.bodyId}`)) {
      // FOCUS: fly from where the camera was (relative to the body, in metres) into the body's frame
      const frame = mapCameraFrame(VIEW_DIR, latest.current.min, latest.current.max, FOV, latest.current.aspect)
      const from: Pose = f.from
        ? { position: f.from.position.map((v) => v / unit) as V3, target: f.from.target.map((v) => v / unit) as V3 }
        : { position: frame.position.map((v, k) => frame.target[k]! + (v - frame.target[k]!) * FLY_FROM_FAR) as V3, target: frame.target }
      flying.current = { from, to: { position: frame.position, target: frame.target }, t0: performance.now() }
      if (controls) controls.enabled = false
      pose(from)
      invalidate()
    } else frameBox(latest.current.min, latest.current.max)
    if (f) onFlightDone?.()
    // eslint-disable-next-line react-hooks/exhaustive-deps -- deliberately only on view / first real size / controls arrival
  }, [camera, viewKey, ready, sized])
  // after the view's own framing (same commit): a command given with a view change applies to the new view
  useEffect(() => {
    if (!command) return
    land()
    const c = command.command
    if (c.kind === 'reset') frameBox(min, max)
    else if (c.kind === 'route') {
      const points = [...markers.filter((m) => m.stop).map((m) => m.world), ...route]
      const { lo, hi } = points.length > 0 ? boxOf(points) : { lo: min, hi: max }
      frameBox(lo, hi)
    } else if (c.kind === 'zoom') {
      // a short flight that keeps the view's direction: the place in the middle, from its distance or nearer
      const look = controls?.target ?? lookAt.current
      const from: Pose = { position: [camera.position.x, camera.position.y, camera.position.z], target: [look.x, look.y, look.z] }
      const off = [0, 1, 2].map((k) => from.position[k]! - from.target[k]!) as V3
      const len = Math.hypot(...off)
      const dir: V3 = len > 0 ? (off.map((v) => v / len) as V3) : [0, 0, 1]
      // never landing inside a planet or moon on the way (a station close above its planet)
      const d = clearOf(c.world, dir, Math.min(len > 0 ? len : c.distance, c.distance), bodies)
      flying.current = { from, to: { position: [0, 1, 2].map((k) => c.world[k]! + dir[k]! * d) as V3, target: c.world }, t0: performance.now() }
      if (controls) controls.enabled = false
    } else {
      const m = markers.find((x) => x.stopNumbers.includes(c.stop))
      // not here yet: wait for the view the screen is switching to, then give up
      if (!m && command.viewKey === viewKey) return
      if (m) {
        const from = controls?.target ?? lookAt.current
        camera.position.add(scratch.set(m.world[0] - from.x, m.world[1] - from.y, m.world[2] - from.z))
        aim(m.world)
      }
    }
    invalidate()
    onCommandDone()
    // eslint-disable-next-line react-hooks/exhaustive-deps -- a command applies once, to the view's places
  }, [command, markers, viewKey])
  useFrame(() => {
    const f = flying.current
    if (f) {
      const t = (performance.now() - f.t0) / FLY_MS
      if (t >= 1) {
        land()
        camera.position.set(...f.to.position)
        aim(f.to.target)
      } else {
        pose(flyPose(f.from, f.to, t))
        invalidate()
      }
    }
    const look = controls?.target ?? lookAt.current
    const d = camera.position.distanceTo(look)
    // the farthest corner of the view's bounds: the far plane goes no further than the view needs
    let reach = 0
    for (const x of [min[0], max[0]]) for (const y of [min[1], max[1]]) for (const z of [min[2], max[2]]) reach = Math.max(reach, camera.position.distanceTo(scratch.set(x, y, z)))
    const { near, far } = clipPlanes(d, radius, reach)
    // the drawn positions stay relative to an origin near the target (mapZoom: no float32 jitter at any depth)
    const next = nextOrigin(rebased.current, [look.x, look.y, look.z], d)
    if (next !== rebased.current) {
      rebased.current = next
      onRebase?.(next)
    }
    if (camera.near !== near || camera.far !== far) {
      camera.near = near
      camera.far = far
      camera.updateProjectionMatrix()
    }
  })
  return null
}
