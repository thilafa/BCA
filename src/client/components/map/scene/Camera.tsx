// The camera of the 3D route map: the controls (pan left, rotate right, zoom to the cursor into a planet's
// neighbourhood, the target kept near the bounds) and the rig that frames each view and flies its
// shortcuts (FOCUS, a card row's zoom).
import { OrbitControls } from '@react-three/drei'
import { useFrame, useThree } from '@react-three/fiber'
import { useEffect, useMemo, useRef } from 'react'
import { MOUSE, Quaternion, TOUCH, Vector3, type PerspectiveCamera } from 'three'
import { clampToBox, clipPlanes, flyPose, lineFlightPose, mapCameraFrame, worldPerPixel, type Pose, type V3 } from '../mapGeometry'
import { orbitPivot, pivotShift } from '../mapOrbit'
import type { Px } from '../mapPointer'
import { leastZoomDistance, nextOrigin, pinchAnchor, refuseMove, retargetOnPlane, steadyMinDistance, wheelZoom, zoomLanding, zoomSubjectAt, zoomSubjectUnder, type ZoomScale, type ZoomSubject, type ZoomView } from '../mapZoom'
import { FOV, ORIGIN, VIEW_DIR, scratch, useScreenPx, type OrbitHandle, type WorldMarker } from './kit'

/**
 * OrbitControls as the map wants them: mouse left pans, right drag orbits about the point under the cursor
 * where it started (mapOrbit), the wheel zooms to the cursor; one finger pans, two rotate (about the target)
 * and pinch. The target stays within the bounds and a margin around them.
 *
 * §11: the zoom goes on into a planet's neighbourhood and on to its stations. The least distance follows
 * what is under or nearest the cursor, or a pinch's midpoint (mapZoom), and never lets the camera into a
 * planet or moon. It is worked out as a zoom starts, after every move and on every frame. A larger one
 * never pushes the camera back: the zoom just stops where it is.
 */
/**
 * the wheel's zoom speed (on three's scale, where 1 is 0.95 per tick): 0.95 ^ 1.25 ≈ 6 % per tick, since a
 * system spans five orders of magnitude and 200 ticks should fly from the whole system to a planet. The pinch
 * keeps three's own speed (it follows the fingers).
 */
export const ZOOM_SPEED = 1.25

/** the controls' turn of the camera since the last step (scratch) */
const turn = new Quaternion()

export function MapControls({ min, max, radius, subjects, scale }: { min: V3; max: V3; radius: number; subjects: ZoomSubject[]; scale: ZoomScale }): React.JSX.Element {
  const camera = useThree((s) => s.camera) as PerspectiveCamera
  const height = useThree((s) => s.size.height)
  const width = useThree((s) => s.size.width)
  const get = useThree((s) => s.get)
  const invalidate = useThree((s) => s.invalidate)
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
  // ---- the last pose of the controls outside every clearance: a move into a planet is taken back (a pinch's
  // rotation, a pan or a rotation close to a planet; a zoom step is already held off by the least distance)
  const guards = useMemo(() => subjects.filter((s) => s.r > 0), [subjects])
  const safe = useRef<{ position: V3; target: V3 } | null>(null)
  // only the owner's own moves (between the controls' start and end) are checked; a framing or a flight's
  // landing is the rig's, and lands clear by itself
  const interacting = useRef(false)
  const keepSafe = (): void => {
    const c = controls.current
    if (c) safe.current = { position: [camera.position.x, camera.position.y, camera.position.z], target: [c.target.x, c.target.y, c.target.z] }
  }
  const keepOut = (): void => {
    const c = controls.current
    if (!c) return
    const p: V3 = [camera.position.x, camera.position.y, camera.position.z]
    const last = safe.current
    if (interacting.current && last && refuseMove(last.position, last.target, p, guards)) {
      camera.position.set(...last.position)
      c.target.set(...last.target)
      camera.lookAt(c.target)
      return
    }
    safe.current = { position: p, target: [c.target.x, c.target.y, c.target.z] }
  }
  // ---- where a zoom points: the cursor as the wheel event itself gives it (r3f's pointer only follows
  // pointer moves, and a wheel needs none), and the fingers down (a pinch zooms toward their midpoint, as
  // three's dolly does)
  const canvas = useThree((s) => s.gl.domElement) as HTMLElement | undefined
  const fingers = useRef(new Map<number, Px>())
  const zoomWheelNow = useRef<(e: WheelEvent, at: Px) => void>(() => {})
  const cursor = useRef<Px | null>(null)
  // ---- a mouse rotate drag orbits about the point under the cursor where it starts (mapOrbit): the pivot,
  // and the camera's orientation at the last step (the controls' turn since is the change from it)
  const orbit = useRef<{ pivot: V3; before: Quaternion } | null>(null)
  const startOrbitNow = useRef<(at: Px) => void>(() => {})
  useEffect(() => {
    if (!canvas || typeof canvas.addEventListener !== 'function') return
    const at = (e: MouseEvent): Px => {
      const r = canvas.getBoundingClientRect()
      return [e.clientX - r.left, e.clientY - r.top]
    }
    // OrbitControls rotates on a right press, or a left press with ctrl, meta or shift (a right one with them pans)
    const rotates = (e: PointerEvent): boolean => {
      const mod = e.ctrlKey || e.metaKey || e.shiftKey
      return (e.button === 2 && !mod) || (e.button === 0 && mod)
    }
    const put = (e: PointerEvent): void => {
      if (e.pointerType === 'touch') fingers.current.set(e.pointerId, at(e))
      else if (e.pointerType === 'mouse' && rotates(e)) startOrbitNow.current(at(e))
      else orbit.current = null
    }
    const move = (e: PointerEvent): void => {
      if (fingers.current.has(e.pointerId)) fingers.current.set(e.pointerId, at(e))
      else cursor.current = at(e)
    }
    const lift = (e: PointerEvent): void => void fingers.current.delete(e.pointerId)
    const ends = ['pointerup', 'pointercancel', 'pointerleave'] as const
    // a drag ends wherever the pointer is let go (the controls capture it on their own element)
    const endOrbit = (): void => void (orbit.current = null)
    // capture: before OrbitControls' own listeners, so a wheel step, a pinch or a rotate already knows where it points
    canvas.addEventListener('pointerdown', put, true)
    canvas.addEventListener('pointermove', move, true)
    for (const type of ends) canvas.addEventListener(type, lift, true)
    window.addEventListener('pointerup', endOrbit, true)
    window.addEventListener('pointercancel', endOrbit, true)
    return () => {
      canvas.removeEventListener('pointerdown', put, true)
      canvas.removeEventListener('pointermove', move, true)
      for (const type of ends) canvas.removeEventListener(type, lift, true)
      window.removeEventListener('pointerup', endOrbit, true)
      window.removeEventListener('pointercancel', endOrbit, true)
    }
  }, [canvas])
  // ---- the wheel is the map's alone (fix round 5): taken on the window in the capture phase, before any
  // element sees it, and stopped there, so three's own wheel handler (on r3f's wrapper div) never runs it too.
  // No toggle of three's enableZoom, which a native event's microtask checkpoint between listeners undoes.
  useEffect(() => {
    if (!canvas || typeof window === 'undefined') return
    const wheel = (e: WheelEvent): void => {
      const c = controls.current as unknown as { domElement?: HTMLElement } | null
      const area = c?.domElement ?? canvas
      if (!(e.target instanceof Node) || !(area === e.target || area.contains(e.target))) return
      // not passive: the page must not scroll under the map
      e.preventDefault()
      e.stopPropagation()
      const r = canvas.getBoundingClientRect()
      cursor.current = [e.clientX - r.left, e.clientY - r.top]
      zoomWheelNow.current(e, cursor.current)
    }
    window.addEventListener('wheel', wheel, { capture: true, passive: false })
    return () => window.removeEventListener('wheel', wheel, true)
  }, [canvas])
  /**
   * the least distance for a zoom at the cursor, or the pinch's midpoint (the middle of the view before any
   * pointer). As a zoom starts (`aim`), the orbit target also moves along the line of sight onto the height
   * of what the zoom closes in on, so three's zoom to the cursor flies to it, not to a plane above it.
   */
  /** the camera's ray through a screen point (px), as three aims its zoom to the cursor */
  const rayAt = ([x, y]: Px): V3 => {
    camera.updateMatrixWorld()
    const d = scratch.set((x / width) * 2 - 1, -(y / height) * 2 + 1, 1).unproject(camera).sub(camera.position).normalize()
    return [d.x, d.y, d.z]
  }
  /** the camera and its target `t` as the zoom and orbit rules see them now */
  const viewNow = (t: Vector3): ZoomView => ({
    camera: [camera.position.x, camera.position.y, camera.position.z],
    target: [t.x, t.y, t.z],
    project: (p) => {
      const depth = camera.position.distanceTo(scratch.set(...p))
      const z = scratch.project(camera).z
      return { screen: toScreen(p, camera), depth, inFront: z >= -1 && z <= 1 }
    },
    perPx: (depth) => worldPerPixel(depth, camera.fov ?? FOV, height),
    rayAt
  })
  const holdLeast = (aim = false): ZoomSubject | null => {
    const c = controls.current
    if (!c) return null
    const t = c.target
    const view = viewNow(t)
    const at = pinchAnchor([...fingers.current.values()], cursor.current ?? toScreen.pointer(get().pointer))
    const subject = zoomSubjectAt(subjects, view, at)
    const onPlane = aim && subject ? retargetOnPlane(view.camera, view.target, subject.world[1], 20, (c as unknown as { maxDistance: number }).maxDistance) : null
    // only within the target's allowed box: a clamp after it would pan the view
    if (onPlane && clampToBox(onPlane, lo, hi).every((v, k) => v === onPlane[k])) {
      t.set(...onPlane)
      view.target = onPlane
    }
    c.minDistance = leastZoomDistance(subjects, view, at, scale, subject)
    return subject
  }
  useFrame(() => void holdLeast())
  /**
   * fix round 4: the wheel zooms by a scaling of the camera and its target about the world point under the
   * cursor (at the depth of what the zoom closes in on): the view never turns, so everything under the
   * cursor stays under it (mapZoom.wheelZoom). three's own wheel zoom keeps it only while it does not turn
   * the view (it does in a low look, past its tilt limit), so it is switched off for the wheel; pinch and
   * drags stay three's.
   */
  const zoomWheel = (e: WheelEvent, at: Px): void => {
    // (the canvas listener reads the latest one through zoomWheelNow)
    const c = controls.current as (OrbitHandle & { maxDistance: number }) | null
    // during a FOCUS or card-row flight the controls are off: the wheel does nothing
    if (!c || !c.enabled) return
    // three's step: 0.95 per 100 px of wheel (a line 16 px, a page 100 lines; a trackpad pinch, ctrl, ×10),
    // at the map's own wheel speed
    const delta = e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 100 : 1) * (e.ctrlKey ? 10 : 1)
    if (delta === 0) return
    const step = 0.95 ** (ZOOM_SPEED * Math.abs(delta) * 0.01)
    const t = c.target
    const view = viewNow(t)
    const next = wheelZoom(view.camera, view.target, rayAt(at), delta < 0 ? step : 1 / step, zoomSubjectAt(subjects, view, at), subjects, scale, c.maxDistance)
    camera.position.set(...next.camera)
    t.set(...next.target)
    // the controls take the new pose as it is (the least distance is the step's own business)
    c.minDistance = Math.min(c.minDistance, camera.position.distanceTo(t))
    c.update()
    // fix round 5: three announces a change only past 1e-3 units (1000 km in Gm), so a deep step may announce
    // none: the step runs the after-move rules itself and asks for its frame (the loop renders on demand)
    clampTarget()
    keepOut()
    holdLeast()
    invalidate()
  }
  zoomWheelNow.current = zoomWheel
  /** a rotate press at `at`: its pivot is what is under the cursor, else the map's plane, else the target */
  startOrbitNow.current = (at) => {
    const c = controls.current
    // during a FOCUS or card-row flight the controls are off: no drag
    if (!c || !c.enabled) return void (orbit.current = null)
    const view = viewNow(c.target)
    orbit.current = { pivot: orbitPivot(view.camera, rayAt(at), view.target, zoomSubjectUnder(subjects, view, at)), before: camera.quaternion.clone() }
  }
  /** the controls turned the camera about the target: camera and target move so the turn is about the pivot */
  const turnAboutPivot = (): void => {
    const o = orbit.current
    const c = controls.current
    if (!o || !c) return
    const q = turn.copy(o.before).invert().premultiply(camera.quaternion)
    const shift = pivotShift(o.pivot, [c.target.x, c.target.y, c.target.z], [q.x, q.y, q.z, q.w])
    camera.position.add(scratch.set(...shift))
    c.target.add(scratch.set(...shift))
  }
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
      onStart={() => {
        holdLeast(true)
        interacting.current = true
        keepSafe()
      }}
      onEnd={() => {
        interacting.current = false
        orbit.current = null
      }}
      // after every move: a rotation is turned about its pivot first; a pan, a rotation or a zoom's new target
      // never leaves the least distance above the camera's
      onChange={() => {
        turnAboutPivot()
        clampTarget()
        keepOut()
        holdLeast()
        // the next step's turn is from the pose kept (keepOut may have put an older one back)
        orbit.current?.before.copy(camera.quaternion)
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
  /** the route's points in the view, with the START and its leg to stop 1 (FIT ROUTE frames them too) */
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
  // `line`: a card row's zoom (along a straight, clear line); else FOCUS's flight
  const flying = useRef<{ from: Pose; to: Pose; t0: number; line?: boolean } | null>(null)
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
      // a short flight straight toward the place, from its distance or nearer; it lands on the camera's side of
      // any planet or moon on the way, so it never passes through one (a station behind its planet)
      const look = controls?.target ?? lookAt.current
      const from: Pose = { position: [camera.position.x, camera.position.y, camera.position.z], target: [look.x, look.y, look.z] }
      const { dir, d } = zoomLanding(from.position, c.world, c.distance, bodies)
      flying.current = { from, to: { position: [0, 1, 2].map((k) => c.world[k]! + dir[k]! * d) as V3, target: c.world }, t0: performance.now(), line: true }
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
        pose((f.line ? lineFlightPose : flyPose)(f.from, f.to, t))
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
