// The camera of the 3D route map: the controls (pan left, rotate right, zoom to the cursor, the target
// kept near the bounds) and the rig that frames each view.
import { OrbitControls } from '@react-three/drei'
import { useFrame, useThree } from '@react-three/fiber'
import { useEffect, useRef } from 'react'
import { MOUSE, TOUCH, type PerspectiveCamera } from 'three'
import { clampToBox, mapCameraFrame, type V3 } from '../mapGeometry'
import type { MapView } from '../mapModel'
import { FOV, VIEW_DIR, scratch, type OrbitHandle } from './kit'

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

/**
 * Frames the view when it changes (system, focus body, ALL) or the canvas resizes; the controls take
 * over after. Every frame, near/far follow the camera distance so the depth buffer keeps its precision
 * from a whole system down to a single moon.
 */
export function CameraRig({ viewKey, min, max, radius }: { viewKey: string; min: V3; max: V3; radius: number }): null {
  const camera = useThree((s) => s.camera) as PerspectiveCamera
  const controls = useThree((s) => s.controls) as OrbitHandle | null
  const size = useThree((s) => s.size)
  const latest = useRef({ min, max, aspect: 1 })
  latest.current = { min, max, aspect: size.width / Math.max(1, size.height) }
  const ready = controls !== null
  useEffect(() => {
    const { min: lo, max: hi, aspect } = latest.current
    const frame = mapCameraFrame(VIEW_DIR, lo, hi, FOV, aspect)
    camera.position.set(...frame.position)
    if (controls) {
      controls.target.set(...frame.target)
      controls.update()
    } else camera.lookAt(...frame.target)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- deliberately only on view / size / controls arrival
  }, [camera, viewKey, ready, size.width, size.height])
  useFrame(() => {
    const d = camera.position.distanceTo(controls?.target ?? scratch.set(0, 0, 0))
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
