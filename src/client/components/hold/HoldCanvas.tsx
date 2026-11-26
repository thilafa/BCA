import { OrbitControls } from '@react-three/drei'
import { Canvas, useThree, type ThreeEvent } from '@react-three/fiber'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Vector3, type Group } from 'three'
import { bayCtx } from '@core/hold/frame'
import type { Bay, BoxPlacement, HoldBox, ShipHold } from '@core/hold/types'
import { destinationColor } from '../manifest/manifestModel'
import { BayShell } from './BayShell'
import { BoxMesh } from './BoxMesh'
import {
  bayTransform,
  boxFill,
  boxWorldPosition,
  cameraPosition,
  holdBounds,
  snapToSlot,
  type HoldCameraView,
  type SnapResult
} from './holdGeometry'

const FOV = 45
const CYAN = '#4fd1d9'
const RED = '#e5484d'
const AXIS_INDEX = { x: 0, y: 1, z: 2 }
const GHOST_GAP = 0.06

export interface HoldCanvasProps {
  hold: ShipHold
  placements: BoxPlacement[]
  boxes: HoldBox[]
  /** box id -> unload order (1 = first); highlighted boxes get a badge and an outline */
  highlight: Record<string, number>
  /** draw every non-highlighted box at 25 % opacity */
  dimOthers: boolean
  view: HoldCameraView
  /** enables dragging; called with the new placement on a legal drop */
  onMoveBox?: (placement: BoxPlacement) => void
}

interface Drag {
  boxId: string
  bay: Bay
  rotated: boolean
}

interface OrbitHandle {
  target: Vector3
  update: () => void
}

/** Camera preset: places the camera on every view/bounds change; the orbit controls take over after. */
function CameraRig({ view, bays, anchored }: { view: HoldCameraView; bays: Bay[]; anchored: boolean }): null {
  const camera = useThree((s) => s.camera)
  const aspect = useThree((s) => s.size.width / Math.max(1, s.size.height))
  const controls = useThree((s) => s.controls) as OrbitHandle | null
  const bounds = useMemo(() => holdBounds(bays, anchored), [bays, anchored])
  useEffect(() => {
    camera.position.set(...cameraPosition(view, bounds, FOV, aspect))
    camera.near = Math.max(0.1, bounds.radius / 100)
    camera.far = bounds.radius * 20
    camera.updateProjectionMatrix()
    if (controls) {
      controls.target.set(...bounds.center)
      controls.update()
    } else {
      camera.lookAt(...bounds.center)
    }
  }, [camera, controls, view, bounds, aspect])
  return null
}

export interface HoldSceneProps extends HoldCanvasProps {
  /** lets the controls be switched off the instant a drag starts */
  onDragChange?: (dragging: boolean) => void
}

/** Everything inside the canvas: bays, boxes, the drag plane and the ghost. */
export function HoldScene({ hold, placements, boxes, highlight, dimOthers, view, onMoveBox, onDragChange }: HoldSceneProps): React.JSX.Element {
  const [drag, setDrag] = useState<Drag | null>(null)
  const [ghost, setGhost] = useState<SnapResult | null>(null)
  const ghostRef = useRef<SnapResult | null>(null)
  const dragRef = useRef<Drag | null>(null)
  const lastPoint = useRef<{ x: number; y: number; z: number } | null>(null)
  const groups = useRef(new Map<string, Group>())
  const byBox = useMemo(() => new Map(boxes.map((b) => [b.id, b])), [boxes])
  const bayById = useMemo(() => new Map(hold.bays.map((b) => [b.id, b])), [hold.bays])

  const snap = useCallback(
    (point: { x: number; y: number; z: number }, d: Drag): void => {
      const size = byBox.get(d.boxId)?.size ?? 1
      const rest = placements.filter((p) => p.boxId !== d.boxId)
      const result = snapToSlot(d.bay, { id: d.boxId, size }, point, rest, d.rotated)
      ghostRef.current = result
      setGhost(result)
    },
    [byBox, placements]
  )

  const finish = useCallback((): void => {
    const g = ghostRef.current
    if (g && g.legal && dragRef.current) onMoveBox?.(g.placement)
    dragRef.current = null
    ghostRef.current = null
    lastPoint.current = null
    setDrag(null)
    setGhost(null)
    onDragChange?.(false)
  }, [onMoveBox, onDragChange])

  useEffect(() => {
    if (!drag) return
    const up = (): void => finish()
    // R turns the held box 90 degrees on the floor
    const key = (e: KeyboardEvent): void => {
      if (e.key !== 'r' && e.key !== 'R') return
      const next = { ...drag, rotated: !drag.rotated }
      dragRef.current = next
      setDrag(next)
      if (lastPoint.current) snap(lastPoint.current, next)
    }
    window.addEventListener('pointerup', up)
    window.addEventListener('keydown', key)
    return () => {
      window.removeEventListener('pointerup', up)
      window.removeEventListener('keydown', key)
    }
  }, [drag, finish, snap])

  const startDrag = (p: BoxPlacement, e: ThreeEvent<PointerEvent>): void => {
    const bay = bayById.get(p.bayId)
    if (!bay) return
    e.stopPropagation()
    const next = { boxId: p.boxId, bay, rotated: p.rotated }
    dragRef.current = next
    setDrag(next)
    onDragChange?.(true)
  }

  const onPlaneMove = (e: ThreeEvent<PointerEvent>, d: Drag): void => {
    const group = groups.current.get(d.bay.id)
    if (!group) return
    const local = group.worldToLocal(new Vector3().copy(e.point))
    const point = { x: local.x + d.bay.w / 2, y: local.y + d.bay.h / 2, z: local.z + d.bay.l / 2 }
    lastPoint.current = point
    snap(point, d)
  }

  return (
    <>
      <ambientLight intensity={1.1} />
      <directionalLight position={[6, 12, 8]} intensity={1.8} />
      <CameraRig view={view} bays={hold.bays} anchored={hold.anchored} />
      {hold.bays.map((bay) => (
        <BayShell key={bay.id} bay={bay} anchored={hold.anchored} allBays={hold.bays} />
      ))}
      {hold.bays.map((bay) => {
        const { position, rotation } = bayTransform(bay, hold.anchored, hold.bays)
        const up = bayCtx(bay, 0).up
        const dragged = drag && drag.bay.id === bay.id ? placements.find((p) => p.boxId === drag.boxId) : undefined
        return (
          <group
            key={bay.id}
            position={position}
            rotation={rotation}
            ref={(g) => {
              if (g) groups.current.set(bay.id, g)
              else groups.current.delete(bay.id)
            }}
          >
            {placements
              .filter((p) => p.bayId === bay.id)
              .map((p) => {
                const box = byBox.get(p.boxId)
                const known = box !== undefined && box.destId !== null
                const order = highlight[p.boxId]
                return (
                  <BoxMesh
                    key={p.boxId}
                    placement={p}
                    bay={bay}
                    color={boxFill(known ? destinationColor(box.destId!) : null)}
                    unknown={!known}
                    badge={order}
                    dimmed={dimOthers && order === undefined}
                    onPointerDown={onMoveBox ? (e) => startDrag(p, e) : undefined}
                  />
                )
              })}
            {drag && dragged && (
              // at the held box's mid-height, so the pointer ray and the box agree on screen
              <mesh
                position={boxWorldPosition(dragged, bay).map((c, i) => (i === AXIS_INDEX[up] ? c : 0)) as [number, number, number]}
                rotation={up === 'y' ? [-Math.PI / 2, 0, 0] : up === 'x' ? [0, Math.PI / 2, 0] : [0, 0, 0]}
                onPointerMove={(e) => onPlaneMove(e, drag)}
                name="drag-plane"
              >
                <planeGeometry args={[400, 400]} />
                <meshBasicMaterial visible={false} />
              </mesh>
            )}
            {ghost && drag && ghost.placement.bayId === bay.id && (
              <mesh position={boxWorldPosition(ghost.placement, bay)} name="ghost">
                <boxGeometry args={[ghost.placement.w - GHOST_GAP, ghost.placement.h - GHOST_GAP, ghost.placement.l - GHOST_GAP]} />
                <meshBasicMaterial color={ghost.legal ? CYAN : RED} transparent opacity={0.45} depthWrite={false} />
              </mesh>
            )}
          </group>
        )
      })}
    </>
  )
}

/** The 3D hold: bays, boxes by destination, camera presets, optional drag to re-place a box. */
export default function HoldCanvas(props: HoldCanvasProps): React.JSX.Element {
  const [dragging, setDragging] = useState(false)
  const controls = useRef<{ enabled: boolean } | null>(null)
  const onDragChange = (d: boolean): void => {
    // switch the controls off at once: the orbit handler already saw this pointer-down
    if (controls.current) controls.current.enabled = !d
    setDragging(d)
  }
  return (
    <div className="hold-canvas" data-view={props.view}>
      <Canvas dpr={[1, 2]} gl={{ antialias: true }} camera={{ fov: FOV, position: [20, 16, 20] }} frameloop="demand">
        <OrbitControls ref={controls as never} makeDefault enabled={!dragging} enableDamping={false} />
        <HoldScene {...props} onDragChange={onDragChange} />
      </Canvas>
    </div>
  )
}
