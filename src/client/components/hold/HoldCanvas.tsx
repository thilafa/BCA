import { Html, OrbitControls } from '@react-three/drei'
import { Canvas, useThree, type ThreeEvent } from '@react-three/fiber'
import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react'
import { BackSide, BoxGeometry, EdgesGeometry, Vector3, type Group } from 'three'
import { bayCtx } from '@core/hold/frame'
import type { Bay, BoxPlacement, HoldBox, ShipHold } from '@core/hold/types'
import { locationColor } from '../locationColors'
import { BayShell } from './BayShell'
import { BoxMesh } from './BoxMesh'
import { HtmlTarget, useHtmlTarget } from './htmlTarget'
import {
  bayTransform,
  boxFill,
  boxWorldPosition,
  cameraFrame,
  dimmedFill,
  holdBounds,
  noRaycast,
  offGridPad,
  pickTargetBay,
  type BayHit,
  snapToSlot,
  type Occupied,
  type HoldCameraView,
  type SnapResult
} from './holdGeometry'

const FOV = 45
const CYAN = '#4fd1d9'
const RED = '#e5484d'
const GHOST_GAP = 0.06
/** the pad's outline stands this far (cells) clear of its boxes */
const PAD_MARGIN = 0.6

export interface HoldCanvasProps {
  hold: ShipHold
  placements: BoxPlacement[]
  boxes: HoldBox[]
  /** box id -> unload order (1 = first); highlighted boxes get a badge and an outline */
  highlight: Record<string, number>
  /** draw every non-highlighted box 30 % dimmer (70 % opacity), its color mixed toward steel */
  dimOthers: boolean
  /** the box picked in a list: cyan outline, never dimmed */
  selected?: string | null
  view: HoldCameraView
  /** enables dragging; called with the new placement on a legal drop */
  onMoveBox?: (placement: BoxPlacement) => void
  /** boxes aboard off the grid (bay OFFGRID_BAY, x = pad slot): drawn on the OFF-GRID pad beside the bays */
  offGrid?: BoxPlacement[]
}

/** The OFF-GRID pad: a red outline beside the bays, its boxes drawn as on a bay (never dragged). */
function OffGridPadView({ pad, allBays, anchored, children }: { pad: Bay; allBays: Bay[]; anchored: boolean; children: React.ReactNode }): React.JSX.Element {
  const { position, rotation } = bayTransform(pad, anchored, allBays)
  const htmlTarget = useHtmlTarget()
  const edges = useMemo(() => {
    const box = new BoxGeometry(pad.w + PAD_MARGIN, pad.h, pad.l + PAD_MARGIN)
    const lines = new EdgesGeometry(box)
    box.dispose()
    return lines
  }, [pad.w, pad.h, pad.l])
  useEffect(() => () => edges.dispose(), [edges])
  return (
    <group position={position} rotation={rotation} name="offgrid-pad">
      <lineSegments geometry={edges} name="offgrid-outline" raycast={noRaycast}>
        <lineBasicMaterial color={RED} />
      </lineSegments>
      <Html portal={htmlTarget} position={[0, pad.h / 2 + 0.6, 0]} center pointerEvents="none" zIndexRange={[10, 0]}>
        <span className="hold-offgrid-label">OFF-GRID</span>
      </Html>
      {children}
    </group>
  )
}

interface Drag {
  boxId: string
  /** pointer that started the drag: a second finger (the TURN button) must not end it */
  pointerId: number | null
  /** orientation the box had when picked up */
  turned: boolean
}

interface OrbitHandle {
  target: Vector3
  update: () => void
}

/**
 * Camera preset: frames the whole hold when the preset, the hold itself or the canvas size changes
 * (not on a new array of the same bays); the orbit controls take over after.
 */
function CameraRig({ view, bays, anchored }: { view: HoldCameraView; bays: Bay[]; anchored: boolean }): null {
  const camera = useThree((s) => s.camera)
  const controls = useThree((s) => s.controls) as OrbitHandle | null
  const size = useThree((s) => s.size)
  const latest = useRef({ bays, anchored, aspect: 1 })
  latest.current = { bays, anchored, aspect: size.width / Math.max(1, size.height) }
  const holdKey = bays.map((b) => b.id).join('|')
  const ready = controls !== null
  useEffect(() => {
    const { bays: now, anchored: fixed, aspect } = latest.current
    const bounds = holdBounds(now, fixed)
    const frame = cameraFrame(view, bounds, FOV, aspect)
    camera.position.set(...frame.position)
    camera.near = Math.max(0.1, bounds.radius / 100)
    camera.far = bounds.radius * 20
    camera.updateProjectionMatrix()
    if (controls) {
      controls.target.set(...frame.target)
      controls.update()
    } else {
      camera.lookAt(...frame.target)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- deliberately only on preset / hold / size / controls arrival
  }, [camera, view, holdKey, ready, size.width, size.height])
  return null
}

export interface HoldSceneProps extends HoldCanvasProps {
  /** turns the held box 90 degrees from how it was picked up (TURN button / R key) */
  flip?: boolean
  /** lets the controls be switched off the instant a drag starts */
  onDragChange?: (dragging: boolean) => void
  /** the element every HTML label attaches to (see htmlTarget); the canvas wrapper */
  htmlTarget?: RefObject<HTMLElement | null>
}

/** Plane size [w, h] before it is turned to lie across the bay's up axis. */
const planeSize = (bay: Bay, up: 'x' | 'y' | 'z'): [number, number] =>
  up === 'y' ? [bay.w, bay.l] : up === 'x' ? [bay.l, bay.h] : [bay.w, bay.h]

/** Everything inside the canvas: bays, boxes, a drag plane per loadable bay and the ghost. */
export function HoldScene({ hold, placements, boxes, highlight, dimOthers, selected = null, view, onMoveBox, offGrid, flip = false, onDragChange, htmlTarget }: HoldSceneProps): React.JSX.Element {
  const [drag, setDrag] = useState<Drag | null>(null)
  const [ghost, setGhost] = useState<SnapResult | null>(null)
  const ghostRef = useRef<SnapResult | null>(null)
  const dragRef = useRef<Drag | null>(null)
  const lastHit = useRef<BayHit | null>(null)
  const groups = useRef(new Map<string, Group>())
  const canvas = useThree((s) => s.gl?.domElement)
  const byBox = useMemo(() => new Map(boxes.map((b) => [b.id, b])), [boxes])
  // one bay numbers its height ruler: the first loadable one
  const rulerBay = hold.bays.find((b) => b.autoLoad) ?? hold.bays[0]
  const pad = useMemo(() => offGridPad(hold.bays, offGrid ?? []), [hold.bays, offGrid])
  // the pad is framed and centred with the bays
  const sceneBays = useMemo(() => (pad ? [...hold.bays, pad.bay] : hold.bays), [hold.bays, pad])

  const boxMesh = (p: BoxPlacement, bay: Bay, draggable: boolean): React.JSX.Element => {
    const box = byBox.get(p.boxId)
    const known = box !== undefined && box.destId !== null
    const order = highlight[p.boxId]
    const picked = p.boxId === selected
    const dimmed = dimOthers && order === undefined && !picked
    const fill = boxFill(known ? locationColor(box.destId!) : null)
    return (
      <BoxMesh
        key={p.boxId}
        placement={p}
        bay={bay}
        // only the boxes in play keep a saturated destination color
        color={dimmed ? dimmedFill(fill) : fill}
        unknown={!known}
        badge={order}
        selected={picked}
        dimmed={dimmed}
        onPointerDown={draggable && onMoveBox ? (e) => startDrag(p, e) : undefined}
      />
    )
  }

  const snap = useCallback(
    (hit: BayHit | null, d: Drag): void => {
      lastHit.current = hit
      if (!hit) {
        ghostRef.current = null
        setGhost(null)
        return
      }
      const rest: Occupied[] = placements
        .filter((p) => p.boxId !== d.boxId)
        .map((p) => ({ ...p, size: byBox.get(p.boxId)?.size ?? p.w * p.l * p.h }))
      const size = byBox.get(d.boxId)?.size ?? 1
      const result = snapToSlot(hit.bay, { id: d.boxId, size }, hit.point, rest, d.turned !== flip)
      ghostRef.current = result
      setGhost(result)
    },
    [byBox, placements, flip]
  )

  // ends the drag; only a legal ghost under the pointer commits, a cancel or an off-bay release never
  const finish = useCallback((commit = true): void => {
    const g = ghostRef.current
    if (commit && g && g.legal && dragRef.current) onMoveBox?.(g.placement)
    dragRef.current = null
    ghostRef.current = null
    lastHit.current = null
    setDrag(null)
    setGhost(null)
    onDragChange?.(false)
  }, [onMoveBox, onDragChange])

  // a turn while the pointer rests re-snaps the ghost
  useEffect(() => {
    if (drag && lastHit.current) snap(lastHit.current, drag)
  }, [flip, drag, snap])

  useEffect(() => {
    if (!drag) return
    const up = (e: PointerEvent): void => {
      if (drag.pointerId === null || e.pointerId === drag.pointerId) finish()
    }
    const cancel = (): void => finish(false)
    const key = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') finish(false)
    }
    window.addEventListener('pointerup', up)
    window.addEventListener('pointercancel', cancel)
    window.addEventListener('keydown', key)
    // leaving the canvas drops the ghost: a release outside must not commit the last spot
    const el = canvas as HTMLElement | undefined
    const leave = (): void => snap(null, drag)
    el?.addEventListener?.('pointerleave', leave)
    return () => {
      window.removeEventListener('pointerup', up)
      window.removeEventListener('pointercancel', cancel)
      window.removeEventListener('keydown', key)
      el?.removeEventListener?.('pointerleave', leave)
    }
  }, [drag, finish, snap, canvas])

  const startDrag = (p: BoxPlacement, e: ThreeEvent<PointerEvent>): void => {
    e.stopPropagation()
    const next = { boxId: p.boxId, pointerId: e.nativeEvent?.pointerId ?? null, turned: p.rotated }
    dragRef.current = next
    setDrag(next)
    onDragChange?.(true)
  }

  // every loadable bay has a plane; the nearest bay whose footprint holds the pointer is the target
  const onPlaneMove = (e: ThreeEvent<PointerEvent>, d: Drag): void => {
    e.stopPropagation()
    const hits: BayHit[] = []
    for (const i of e.intersections) {
      const bay = hold.bays.find((b) => b.id === i.object.userData.bayId)
      const group = bay && groups.current.get(bay.id)
      if (!bay || !group) continue
      const local = group.worldToLocal(new Vector3().copy(i.point))
      hits.push({ bay, point: { x: local.x + bay.w / 2, y: local.y + bay.h / 2, z: local.z + bay.l / 2 } })
    }
    snap(pickTargetBay(hits), d)
  }

  return (
    <HtmlTarget.Provider value={htmlTarget}>
      <ambientLight intensity={1.1} />
      <directionalLight position={[6, 12, 8]} intensity={1.8} />
      {drag && (
        // behind every bay plane: a pointer over no loadable bay clears the ghost, so releasing there cancels
        <mesh name="drag-catchall" onPointerMove={(e) => { e.stopPropagation(); snap(null, drag) }}>
          <sphereGeometry args={[1000, 8, 6]} />
          <meshBasicMaterial visible={false} side={BackSide} />
        </mesh>
      )}
      <CameraRig view={view} bays={sceneBays} anchored={hold.anchored} />
      {hold.bays.map((bay) => (
        <BayShell key={bay.id} bay={bay} anchored={hold.anchored} allBays={sceneBays} rulerLabels={bay.id === rulerBay?.id} />
      ))}
      {pad && (
        <OffGridPadView pad={pad.bay} allBays={sceneBays} anchored={hold.anchored}>
          {pad.placements.map((p) => boxMesh(p, pad.bay, false))}
        </OffGridPadView>
      )}
      {hold.bays.map((bay) => {
        const { position, rotation } = bayTransform(bay, hold.anchored, sceneBays)
        const up = bayCtx(bay, 0).up
        // the held box is shown as the ghost only
        const shown = placements.filter((p) => p.bayId === bay.id && p.boxId !== drag?.boxId)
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
            {shown.map((p) => boxMesh(p, bay, true))}
            {drag && bay.autoLoad && (
              <mesh
                userData={{ bayId: bay.id }}
                rotation={up === 'y' ? [-Math.PI / 2, 0, 0] : up === 'x' ? [0, Math.PI / 2, 0] : [0, 0, 0]}
                onPointerMove={(e) => onPlaneMove(e, drag)}
                name={`drag-plane:${bay.id}`}
              >
                <planeGeometry args={planeSize(bay, up)} />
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
    </HtmlTarget.Provider>
  )
}

/** The 3D hold: bays, boxes by destination, camera presets, optional drag to re-place a box. */
export default function HoldCanvas(props: HoldCanvasProps): React.JSX.Element {
  const [dragging, setDragging] = useState(false)
  const [flip, setFlip] = useState(false)
  const controls = useRef<{ enabled: boolean } | null>(null)
  // the HTML labels' one element: set before the canvas renders its scene, never moved
  const wrapper = useRef<HTMLDivElement>(null)
  const onDragChange = (d: boolean): void => {
    // switch the controls off at once: the orbit handler already saw this pointer-down
    if (controls.current) controls.current.enabled = !d
    setDragging(d)
    if (!d) setFlip(false)
  }
  useEffect(() => {
    if (!props.onMoveBox) return
    const key = (e: KeyboardEvent): void => {
      const t = e.target as HTMLElement | null
      // typing in a field is not a turn
      if (t && (t.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName))) return
      if (e.key === 'r' || e.key === 'R') setFlip((f) => !f)
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [props.onMoveBox])
  return (
    <div className="hold-canvas" data-view={props.view} ref={wrapper}>
      <Canvas dpr={[1, 2]} gl={{ antialias: true }} camera={{ fov: FOV, position: [20, 16, 20] }} frameloop="demand">
        <OrbitControls ref={controls as never} makeDefault enabled={!dragging} enableDamping={false} />
        <HoldScene {...props} flip={flip} onDragChange={onDragChange} htmlTarget={wrapper} />
      </Canvas>
      {props.onMoveBox && (
        // pointer-down, not click: a second finger can turn the box while the first holds it
        <button type="button" className={`hold-turn${flip ? ' on' : ''}`} aria-pressed={flip} onPointerDown={() => setFlip((f) => !f)}>
          TURN
        </button>
      )}
    </div>
  )
}
