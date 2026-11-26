// The places of the 3D route map: instanced chamfered squares at a constant pixel size, their drop
// lines to the ecliptic, the invisible finger-sized pick squares, and each stop's numbered badge.
import { Html } from '@react-three/drei'
import { useThree, type ThreeEvent } from '@react-three/fiber'
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Color, Object3D, Shape, ShapeGeometry, type InstancedMesh } from 'three'
import { noRaycast } from '../../hold/holdGeometry'
import { useHtmlTarget } from '../../hold/htmlTarget'
import { nearestOnScreen } from '../mapPointer'
import {
  ABOVE_BODIES,
  CHIP_LINGER_MS,
  CLICK_SLOP,
  HIT_PX,
  PLACE_PX,
  STEEL,
  STOP_PX,
  TAP_SLOP,
  lineGeometry,
  useGeometry,
  useScreenPx,
  useScreenScale,
  type WorldMarker
} from './kit'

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
  selectedStop: number | null
  onSelectStop?: (n: number) => void
  /** the selected stop's card, anchored at its marker */
  card?: ReactNode
  /** the tooltip of a place without a stop (by marker index): on mouse hover, or tapped */
  tooltip?: (index: number) => ReactNode
}

/**
 * Every place as one instanced chamfered square facing the camera at a constant pixel size, a drop
 * line to the ecliptic, and the numbered badge of each stop. An invisible, larger instanced square
 * under each takes the clicks (a finger-sized target). The selected stop's card and a place's tooltip
 * are DOM, anchored at the marker.
 */
export function Markers({ markers, selectedStop, onSelectStop, card, tooltip }: MarkersProps): React.JSX.Element {
  const htmlTarget = useHtmlTarget()
  const camera = useThree((s) => s.camera)
  const invalidate = useThree((s) => s.invalidate)
  // ---- the place tooltip: a hover lingers like the FOCUS chip; a tap keeps it until a click elsewhere
  const [tip, setTip] = useState<number | null>(null)
  const tipTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const holdTip = (held: boolean): void => {
    if (tipTimer.current) clearTimeout(tipTimer.current)
    tipTimer.current = held ? null : setTimeout(() => setTip(null), CHIP_LINGER_MS)
  }
  useEffect(() => () => void (tipTimer.current && clearTimeout(tipTimer.current)), [])
  // a new set of places (another view) closes it
  useEffect(() => setTip(null), [markers])
  // an overlay that just mounted is positioned on the next frame
  useEffect(() => invalidate(), [tip, card, selectedStop, invalidate])
  const stopInstances = useMemo(() => markers.map((m) => m.stop), [markers])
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
  })
  /** the marker the pointer means among those whose pick square it is over (nearest on screen), stops only or any */
  const markerAt = (e: ThreeEvent<MouseEvent | PointerEvent>, stopsOnly: boolean): number | null => {
    const ids = new Set<number>()
    for (const i of e.intersections ?? []) if (i.object === hits.current && i.instanceId !== undefined) ids.add(i.instanceId)
    if (ids.size === 0 && e.instanceId !== undefined) ids.add(e.instanceId)
    const cands = [...ids].filter((i) => markers[i] !== undefined && (!stopsOnly || markers[i]!.stop))
    if (cands.length < 2 || !e.pointer) return cands[0] ?? null
    return nearestOnScreen(cands.map((i) => ({ item: i, screen: toScreen(markers[i]!.world, e.camera) })), toScreen.pointer(e.pointer))
  }
  const onClick = (e: ThreeEvent<MouseEvent>): void => {
    const touch = (e.nativeEvent as PointerEvent | undefined)?.pointerType === 'touch'
    if ((e.delta ?? 0) > (touch ? TAP_SLOP : CLICK_SLOP)) return
    // every stop whose pick square is under the pointer; the one nearest it on screen wins
    const stop = markerAt(e, true)
    if (stop !== null) {
      e.stopPropagation()
      setTip(null)
      onSelectStop?.(markers[stop]!.stopNumbers[0]!)
      return
    }
    // a place without a stop: its tooltip (a finger has no hover)
    const place = markerAt(e, false)
    if (place === null || !tooltip) return
    holdTip(true)
    setTip(place)
  }
  const onHover = (e: ThreeEvent<PointerEvent>): void => {
    if ((e.nativeEvent as PointerEvent | undefined)?.pointerType !== 'mouse' || !tooltip) return
    const i = markerAt(e, false)
    if (i === null || markers[i]!.stop) return holdTip(false)
    holdTip(true)
    if (i !== tip) setTip(i)
  }
  const cardAt = card && selectedStop !== null ? markers.find((m) => m.stopNumbers.includes(selectedStop)) : undefined
  const tipAt = tip !== null && tooltip ? markers[tip] : undefined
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
        userData={{ stopInstances }}
        onClick={onClick}
        onPointerMove={onHover}
        onPointerOut={() => holdTip(false)}
        onPointerMissed={() => setTip(null)}
        frustumCulled={false}
      >
        <meshBasicMaterial visible={false} />
      </instancedMesh>
      {markers
        .filter((m) => m.stop)
        .map((m) => (
          <Html key={m.id} portal={htmlTarget} position={m.world} center pointerEvents="none" zIndexRange={[20, 10]}>
            <span className={`map-badge${selectedStop !== null && m.stopNumbers.includes(selectedStop) ? ' selected' : ''}`} style={{ background: m.color }}>
              {m.stopNumbers.join('·')}
            </span>
          </Html>
        ))}
      {cardAt && (
        <Html key={`card:${cardAt.id}`} portal={htmlTarget} position={cardAt.world} pointerEvents="auto" zIndexRange={[60, 50]}>
          <div className="map-card-anchor">{card}</div>
        </Html>
      )}
      {tipAt && (
        <Html key={`tip:${tipAt.id}`} portal={htmlTarget} position={tipAt.world} pointerEvents="auto" zIndexRange={[45, 41]}>
          <div className="map-tip-anchor" onPointerEnter={() => holdTip(true)} onPointerLeave={() => holdTip(false)}>
            {tooltip!(tip!)}
          </div>
        </Html>
      )}
    </group>
  )
}
