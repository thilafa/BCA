// The places of the 3D route map: instanced chamfered squares at a constant pixel size, their drop
// lines to the ecliptic, the invisible finger-sized pick squares, and each stop's numbered badge.
import { useThree, type ThreeEvent } from '@react-three/fiber'
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Color, Object3D, Shape, ShapeGeometry, type InstancedMesh } from 'three'
import { noRaycast } from '../../hold/holdGeometry'
import { isClick, nearestOnScreen, overlayPlacement } from '../mapPointer'
import {
  ABOVE_BODIES,
  CHIP_LINGER_MS,
  HIT_PX,
  PLACE_PX,
  STEEL,
  STOP_PX,
  lineGeometry,
  useGeometry,
  useScreenPx,
  useScreenScale,
  type WorldMarker
} from './kit'
import { MapHtml } from './MapHtml'

/** a square with its corners cut, centred, 1 unit across, facing +z */
function chamferedSquare(): ShapeGeometry {
  const c = 0.22
  const h = 0.5
  const s = new Shape()
  s.moveTo(-h + c, -h)
  for (const [x, y] of [[h - c, -h], [h, -h + c], [h, h - c], [h - c, h], [-h + c, h], [-h, h - c], [-h, -h + c]] as [number, number][]) s.lineTo(x, y)
  s.closePath()
  return new ShapeGeometry(s)
}

export interface MarkersProps {
  markers: WorldMarker[]
  /** the view (a new one closes the tooltip; a new snapshot of the same view does not) */
  viewKey: string
  selectedStop: number | null
  onSelectStop?: (n: number) => void
  /** the selected stop's card, anchored at its marker */
  card?: ReactNode
  /** the tooltip of a place without a stop (by marker index): on mouse hover, or tapped */
  tooltip?: (index: number) => ReactNode
}

/** the gap (px) between a marker and its card or tooltip, beside it */
const CARD_GAP = 28
const TIP_GAP = 18

/**
 * Every place as one instanced chamfered square facing the camera at a constant pixel size, a drop
 * line to the ecliptic, and the numbered badge of each stop. An invisible, larger instanced square
 * under each takes the clicks (a finger-sized target). The selected stop's card and a place's tooltip
 * are DOM, anchored at the marker and kept inside the canvas (flipped to the left, shifted vertically).
 */
export function Markers({ markers, viewKey, selectedStop, onSelectStop, card, tooltip }: MarkersProps): React.JSX.Element {
  const camera = useThree((s) => s.camera)
  const size = useThree((s) => s.size)
  const invalidate = useThree((s) => s.invalidate)
  // ---- the place tooltip, by location id: a mouse hover lingers like the FOCUS chip; a tap keeps it
  // until a click elsewhere
  // (it belongs to the view it opened in: another view closes it, a new snapshot of the same view does not)
  const [tipOf, setTipOf] = useState<{ id: string; viewKey: string } | null>(null)
  const tip = tipOf?.viewKey === viewKey ? tipOf.id : null
  const setTip = (id: string | null): void => setTipOf(id === null ? null : { id, viewKey })
  const tipTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const holdTip = (held: boolean): void => {
    if (tipTimer.current) clearTimeout(tipTimer.current)
    tipTimer.current = held ? null : setTimeout(() => setTipOf(null), CHIP_LINGER_MS)
  }
  useEffect(() => () => void (tipTimer.current && clearTimeout(tipTimer.current)), [])
  // an overlay that just mounted is positioned on the next frame
  useEffect(() => invalidate(), [tip, card, selectedStop, invalidate])
  const hitData = useMemo(() => ({ stopInstances: markers.map((m) => m.stop), markerIds: markers.map((m) => m.id) }), [markers])
  const visual = useRef<InstancedMesh>(null)
  const hits = useRef<InstancedMesh>(null)
  const square = useGeometry(chamferedSquare, [])
  const drops = useGeometry(() => lineGeometry(markers.flatMap((m) => [...m.world, m.world[0], 0, m.world[2]])), [markers])
  const dummy = useMemo(() => new Object3D(), [])
  useLayoutEffect(() => {
    const mesh = visual.current
    if (!mesh) return
    const color = new Color()
    markers.forEach((m, i) => mesh.setColorAt(i, color.set(m.color)))
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true
  }, [markers])
  const toScreen = useScreenPx()
  const cardAt = card && selectedStop !== null ? markers.find((m) => m.stopNumbers.includes(selectedStop)) : undefined
  const tipIndex = tip !== null && tooltip ? markers.findIndex((m) => m.id === tip && !m.stop) : -1
  const tipAt = tipIndex >= 0 ? markers[tipIndex] : undefined
  const cardEl = useRef<HTMLDivElement | null>(null)
  const tipEl = useRef<HTMLDivElement | null>(null)
  /** an overlay beside its marker, inside the canvas: to the right, or flipped left; shifted up or down */
  const place = (el: HTMLElement | null, m: WorldMarker | undefined, gap: number): void => {
    if (!el || !m) return
    const { side, dy } = overlayPlacement(toScreen(m.world, camera), { w: el.offsetWidth, h: el.offsetHeight }, size, gap)
    el.dataset.side = side
    el.style.setProperty('--dy', `${dy}px`)
  }
  useScreenScale((perPx) => {
    const v = visual.current
    const h = hits.current
    for (let i = 0; i < markers.length; i++) {
      const m = markers[i]!
      const k = perPx(m.world)
      dummy.position.set(...m.world)
      dummy.quaternion.copy(camera.quaternion)
      dummy.scale.setScalar((m.stop ? STOP_PX : PLACE_PX) * k)
      dummy.updateMatrix()
      v?.setMatrixAt(i, dummy.matrix)
      dummy.scale.setScalar(HIT_PX * k)
      dummy.updateMatrix()
      h?.setMatrixAt(i, dummy.matrix)
    }
    if (v) v.instanceMatrix.needsUpdate = true
    if (h) {
      h.instanceMatrix.needsUpdate = true
      // the pick test reads the bounding sphere, which the moved instances made stale
      h.computeBoundingSphere()
    }
    place(cardEl.current, cardAt, CARD_GAP)
    place(tipEl.current, tipAt, TIP_GAP)
  })
  /** an overlay's element arrived (its own React root renders later than the scene): place it on a frame */
  const anchors = useMemo(() => {
    const anchor = (into: React.RefObject<HTMLDivElement | null>) => (el: HTMLDivElement | null) => {
      into.current = el
      if (el) invalidate()
    }
    return { card: anchor(cardEl), tip: anchor(tipEl) }
  }, [invalidate])
  /** the marker the pointer means among those whose pick square it is over (nearest on screen), stops only or any */
  const markerAt = (e: ThreeEvent<MouseEvent | PointerEvent>, stopsOnly: boolean): number | null => {
    const ids = new Set<number>()
    for (const i of e.intersections ?? []) if (i.object === hits.current && i.instanceId !== undefined) ids.add(i.instanceId)
    if (ids.size === 0 && e.instanceId !== undefined) ids.add(e.instanceId)
    const cands = [...ids].filter((i) => markers[i] !== undefined && (!stopsOnly || markers[i]!.stop))
    if (cands.length < 2 || !e.pointer) return cands[0] ?? null
    return nearestOnScreen(cands.map((i) => ({ item: i, screen: toScreen(markers[i]!.world, e.camera) })), toScreen.pointer(e.pointer))
  }
  const pointerType = (e: ThreeEvent<MouseEvent | PointerEvent>): string | undefined => (e.nativeEvent as PointerEvent | undefined)?.pointerType
  const onClick = (e: ThreeEvent<MouseEvent>): void => {
    if (!isClick(e.delta, pointerType(e))) return
    // every stop whose pick square is under the pointer; the one nearest it on screen wins
    const stop = markerAt(e, true)
    if (stop !== null) {
      e.stopPropagation()
      setTip(null)
      onSelectStop?.(markers[stop]!.stopNumbers[0]!)
      return
    }
    // a place without a stop: its tooltip (a finger has no hover)
    const spot = markerAt(e, false)
    if (spot === null || !tooltip) return
    holdTip(true)
    setTip(markers[spot]!.id)
  }
  const onHover = (e: ThreeEvent<PointerEvent>): void => {
    if (pointerType(e) !== 'mouse' || !tooltip) return
    const i = markerAt(e, false)
    if (i === null || markers[i]!.stop) return holdTip(false)
    holdTip(true)
    if (markers[i]!.id !== tip) setTip(markers[i]!.id)
  }
  return (
    <group name="marker-layer">
      <lineSegments geometry={drops} name="drop-lines" raycast={noRaycast}>
        <lineBasicMaterial color={STEEL} transparent opacity={0.6} depthWrite={false} />
      </lineSegments>
      <instancedMesh
        key={`v${markers.length}`}
        ref={visual}
        args={[square, undefined, markers.length]}
        name="markers"
        raycast={noRaycast}
        frustumCulled={false}
        renderOrder={ABOVE_BODIES + 1}
      >
        <meshBasicMaterial depthTest={false} depthWrite={false} />
      </instancedMesh>
      <instancedMesh
        key={`h${markers.length}`}
        ref={hits}
        args={[square, undefined, markers.length]}
        name="marker-hits"
        userData={hitData}
        onClick={onClick}
        onPointerMove={onHover}
        // a hover tooltip lingers, then closes; a tapped one stays (a finger leaving is no hover ending)
        onPointerOut={(e: ThreeEvent<PointerEvent>) => pointerType(e) === 'mouse' && holdTip(false)}
        onPointerMissed={() => setTip(null)}
        frustumCulled={false}
      >
        <meshBasicMaterial visible={false} />
      </instancedMesh>
      {markers
        .filter((m) => m.stop)
        .map((m) => (
          // the badge lets clicks through to the marker's pick square under it (MapHtml)
          <MapHtml key={m.id} position={m.world} center zIndexRange={[20, 10]}>
            <span className={`map-badge${selectedStop !== null && m.stopNumbers.includes(selectedStop) ? ' selected' : ''}`} style={{ background: m.color }}>
              {m.stopNumbers.join('·')}
            </span>
          </MapHtml>
        ))}
      {cardAt && (
        <MapHtml key={`card:${cardAt.id}`} position={cardAt.world} zIndexRange={[60, 50]}>
          <div className="map-card-anchor" ref={anchors.card}>
            {card}
          </div>
        </MapHtml>
      )}
      {tipAt && (
        <MapHtml key={`tip:${tipAt.id}`} position={tipAt.world} zIndexRange={[45, 41]}>
          <div className="map-tip-anchor" ref={anchors.tip} onPointerEnter={() => holdTip(true)} onPointerLeave={(e) => e.pointerType === 'mouse' && holdTip(false)}>
            {tooltip!(tipIndex)}
          </div>
        </MapHtml>
      )}
    </group>
  )
}