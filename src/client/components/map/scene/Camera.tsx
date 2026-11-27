// The camera of the 3D route map: the controls (pan left, rotate right, zoom to the cursor, the target
// kept near the bounds) and the rig that frames each view.
import { OrbitControls } from '@react-three/drei'
import { useFrame, useThree } from '@react-three/fiber'
import { useEffect, useRef } from 'react'
import { MOUSE, TOUCH, Vector3, type PerspectiveCamera } from 'three'
import { clampToBox, flyPose, mapCameraFrame, type Pose, type V3 } from '../mapGeometry'
import type { MapView } from '../mapModel'
import { FOV, VIEW_DIR, scratch, type OrbitHandle, type WorldMarker } from './kit'

/**
 * OrbitControls as the map wants them: mouse left pans, right rotates, the wheel zooms to the cursor;
 * one finger pans, two rotate and pinch. The target stays within the bounds and a margin around them.
 */
export function MapControls({ mode, min, max, radius }: { mode: MapView['mode']; min: V3; max: V3; radius: number }): React.JSX.Element {
  const camera = useThree((s) => s.camera)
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
      // close-ups belong to the focus view: the system view stops well short of a planet's face
      minDistance={mode === 'focus' ? radius / 5000 : radius / 1000}
      maxDistance={radius * 8}
      onChange={clampTarget}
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
}

export type ViewCommand = { kind: 'route' } | { kind: 'reset' } | { kind: 'stop'; stop: number }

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
export function CameraRig({ viewKey, min, max, radius, markers, route, command, onCommandDone, unit = 1, flight = null, onFlightDone }: CameraRigProps): null {
  const camera = useThree((s) => s.camera) as PerspectiveCamera
  const controls = useThree((s) => s.controls) as OrbitHandle | null
  const size = useThree((s) => s.size)
  const invalidate = useThree((s) => s.invalidate)
  const latest = useRef({ min, max, aspect: 1 })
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
    const d = camera.position.distanceTo(controls?.target ?? lookAt.current)
    const near = Math.max(d / 2000, radius * 1e-7)
    const far = d + radius * 6
    if (camera.near !== near || camera.far !== far) {
      camera.near = near
      camera.far = far
      camera.updateProjectionMatrix()
    }
  })
  return null
}
