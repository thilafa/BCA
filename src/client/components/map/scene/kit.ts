// Shared pieces of the 3D route map scene: constants, constant-pixel scaling, screen projection,
// and line geometries.
import { useThree, useFrame } from '@react-three/fiber'
import { useEffect, useLayoutEffect, useMemo, useRef } from 'react'
import { BufferGeometry, Float32BufferAttribute, Vector3, type Camera, type PerspectiveCamera } from 'three'
import { worldPerPixel, type V3 } from '../mapGeometry'
import type { MapBody, MapMarker } from '../mapModel'
import type { Px } from '../mapPointer'

export const FOV = 45
/** the default look: from above the ecliptic, about 40 degrees up, north (game +y) away from the viewer */
export const VIEW_DIR: V3 = [0, 0.85, 1]
export const ROUTE = '#d946ef'
export { STEEL } from '../mapModel'
export const BONE = '#dce0d8'
export const GRID = '#2a3236'
export const ORBIT = '#3d474c'
export const STAR = '#f0bf6a'
/** the invisible pick area around each place on screen (CSS px): a touch target (each kind's drawn size: mapKinds.MODEL_PX) */
export const HIT_PX = 56
export const EXIT_PX = 16
/** a planet or moon is picked within this screen radius (px): a 56 px touch target */
export const BODY_PICK_PX = 28
/** when pick areas overlap, a planet wins over a moon closer than this (px) to the pointer */
export const PLANET_BONUS_PX = 12
/** labels closer than this (px) to a higher-priority one are hidden */
export const LABEL_MIN_PX = 56
/** drawn after the bodies, without depth test: places, the route and the exits are never hidden by an inflated planet */
export const ABOVE_BODIES = 2

export const fmt = (n: number): string => String(Number(n.toPrecision(3)))

/** the scene's own origin: a view's floating origin starts here (mapZoom) */
export const ORIGIN: V3 = [0, 0, 0]

export const scratch = new Vector3()

/** a body placed in the scene's world units */
export interface WorldBody extends MapBody {
  world: V3
  r: number
  /** the most its drawn radius may grow to (inflateCap) */
  cap: number
}

/** a place placed in the scene's world units */
export interface WorldMarker {
  id: string
  name: string
  world: V3
  /** what the place is: its model and kind colour (mapKinds) */
  kind: MapMarker['kind']
  /** its location colour, or its kind colour outside the run (mapKinds.markerLook) */
  color: string
  stop: boolean
  stopNumbers: number[]
  approx: boolean
  /** the planet or moon the place belongs to (MC-R14), for its zoom-level groups */
  body?: string | null
}

/** the bits of drei's OrbitControls the scene drives */
export interface OrbitHandle {
  target: Vector3
  update: () => void
  enabled: boolean
  /** the least camera distance a zoom keeps (§11: follows what is under the cursor) */
  minDistance: number
}

/**
 * Calls `apply` with a world-units-per-pixel function for a point, before the first paint and on every
 * frame: whatever it scales keeps a constant size on screen.
 */
export function useScreenScale(apply: (perPx: (p: V3) => number) => void): void {
  const camera = useThree((s) => s.camera)
  const height = useThree((s) => s.size.height)
  // one function per component, not one per frame
  const view = useRef({ fov: FOV, height: 1 })
  const perPx = useMemo(() => (p: V3): number => worldPerPixel(camera.position.distanceTo(scratch.set(...p)), view.current.fov, view.current.height), [camera])
  const run = (): void => {
    view.current.fov = (camera as PerspectiveCamera).fov ?? FOV
    view.current.height = height
    apply(perPx)
  }
  useLayoutEffect(run)
  useFrame(run)
}

export interface ScreenPx {
  /** a world point's screen position (CSS px) through `camera` */
  (p: V3, camera: Camera): Px
  /** r3f's pointer (NDC) in CSS px */
  pointer: (ndc: { x: number; y: number }) => Px
}

/** world and pointer positions in the canvas's CSS pixels, to compare them on screen */
export function useScreenPx(): ScreenPx {
  const size = useThree((s) => s.size)
  return useMemo(() => {
    const fromNdc = (x: number, y: number): Px => [((x + 1) / 2) * size.width, ((1 - y) / 2) * size.height]
    const f = ((p: V3, camera: Camera): Px => {
      const v = scratch.set(...p).project(camera)
      return fromNdc(v.x, v.y)
    }) as ScreenPx
    f.pointer = (ndc) => fromNdc(ndc.x, ndc.y)
    return f
  }, [size.width, size.height])
}

export const lineGeometry = (positions: Float32Array | number[]): BufferGeometry =>
  new BufferGeometry().setAttribute('position', new Float32BufferAttribute(positions, 3))

const shared = new Map<string, BufferGeometry>()

/**
 * A unit-sized geometry every map scene shares (a sphere, the lat/long lines, a ring), built once for
 * the app's life and scaled where it is used: a remount or another view builds nothing. It is never
 * disposed; a new WebGL context uploads it again. It survives a mesh's unmount because R3F disposes
 * only the unmounted object and its child instances (its materials), never a geometry given as a prop
 * (Object3D.dispose only dispatches an event). So the meshes need no `dispose={null}`, which would also
 * keep their materials from being disposed.
 */
export function sharedGeometry(key: string, make: () => BufferGeometry): BufferGeometry {
  let g = shared.get(key)
  if (!g) shared.set(key, (g = make()))
  return g
}

/** a geometry made from `make`, disposed when it is replaced or the component leaves */
export function useGeometry(make: () => BufferGeometry, deps: unknown[]): BufferGeometry {
  // eslint-disable-next-line react-hooks/exhaustive-deps -- the caller names what the geometry depends on
  const geometry = useMemo(make, deps)
  useEffect(() => () => geometry.dispose(), [geometry])
  return geometry
}
