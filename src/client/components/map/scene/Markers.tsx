// The places of the 3D route map: instanced chamfered squares at a constant pixel size, their drop
// lines to the ecliptic, the invisible finger-sized pick squares, each stop's numbered badge and the
// selected stop's card. What a pick square's pointer events mean is decided by the scene (Targets).
import { useThree, type ThreeEvent } from '@react-three/fiber'
import { useEffect, useLayoutEffect, useMemo, useRef, type ReactNode } from 'react'
import { Color, Object3D, Shape, ShapeGeometry, type InstancedMesh } from 'three'
import { noRaycast } from '../../hold/holdGeometry'
import { overlayPlacement } from '../mapPointer'
import { ABOVE_BODIES, HIT_PX, PLACE_PX, STEEL, STOP_PX, lineGeometry, sharedGeometry, useGeometry, useScreenPx, useScreenScale, type WorldMarker } from './kit'
import { MapHtml } from './MapHtml'
import type { TargetEvents } from './Targets'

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
  /** the selected stop's card, anchored at its marker */
  card?: ReactNode
  /** what the pick squares report: the scene decides which target the pointer means */
  events: TargetEvents
}

/** the gap (px) between a marker and its card, beside it */
const CARD_GAP = 28

/**
 * Every place as one instanced chamfered square facing the camera at a constant pixel size, a drop
 * line to the ecliptic, and the numbered badge of each stop. An invisible, larger instanced square
 * under each takes the pointer (a finger-sized target). The selected stop's card is DOM, anchored at
 * the marker and kept inside the canvas (flipped to the left, shifted vertically).
 */
export function Markers({ markers, selectedStop, card, events }: MarkersProps): React.JSX.Element {
  const camera = useThree((s) => s.camera)
  const size = useThree((s) => s.size)
  const invalidate = useThree((s) => s.invalidate)
  // an overlay that just mounted is positioned on the next frame
  useEffect(() => invalidate(), [card, selectedStop, invalidate])
  const hitData = useMemo(() => ({ stopInstances: markers.map((m) => m.stop), markerIds: markers.map((m) => m.id) }), [markers])
  const visual = useRef<InstancedMesh>(null)
  const hits = useRef<InstancedMesh>(null)
  const square = sharedGeometry('chamfered-square', chamferedSquare)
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
  const cardEl = useRef<HTMLDivElement | null>(null)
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
    const el = cardEl.current
    if (el && cardAt) {
      const { side, dy } = overlayPlacement(toScreen(cardAt.world, camera), { w: el.offsetWidth, h: el.offsetHeight }, size, CARD_GAP)
      el.dataset.side = side
      el.style.setProperty('--dy', `${dy}px`)
    }
  })
  /** the card's element arrived (its own React root renders later than the scene): place it on a frame */
  const anchor = useMemo(
    () => (el: HTMLDivElement | null) => {
      cardEl.current = el
      if (el) invalidate()
    },
    [invalidate]
  )
  const own = (e: ThreeEvent<MouseEvent | PointerEvent>) => (e.instanceId === undefined ? null : { marker: e.instanceId })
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
        onClick={(e: ThreeEvent<MouseEvent>) => events.click(e, own(e))}
        onPointerMove={(e: ThreeEvent<PointerEvent>) => events.move(e, own(e))}
        onPointerOut={(e: ThreeEvent<PointerEvent>) => events.out(e)}
        onPointerMissed={(e: MouseEvent) => events.missed(e)}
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
          <div className="map-card-anchor" ref={anchor}>
            {card}
          </div>
        </MapHtml>
      )}
    </group>
  )
}
