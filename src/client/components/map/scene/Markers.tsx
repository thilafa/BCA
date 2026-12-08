// The places of the 3D route map: each kind's procedural model (Polish 1 §11) instanced at a constant
// pixel size, their drop lines to the ecliptic, the invisible finger-sized pick squares, each stop's
// numbered badge and the selected stop's card. What a pick square's pointer events mean is decided by
// the scene (Targets).
import { useThree, type ThreeEvent } from '@react-three/fiber'
import { useEffect, useLayoutEffect, useMemo, useRef, type ReactNode } from 'react'
import { Color, Object3D, Quaternion, Vector3, type BufferGeometry, type InstancedMesh } from 'three'
import { noRaycast } from '../../hold/holdGeometry'
import { KIND_COLOR, markerLook, type MarkerModel } from '../mapKinds'
import { messageKeepOut } from '../messageKeepOut'
import { overlayPlacement } from '../mapPointer'
import { localOf } from '../mapZoom'
import type { V3 } from '../mapGeometry'
import { ABOVE_BODIES, HIT_PX, ORIGIN, STEEL, lineGeometry, sharedGeometry, useGeometry, useScreenPx, useScreenScale, type WorldMarker } from './kit'
import { MapHtml } from './MapHtml'
import { chamferedSquare, gatewayGlowGeometry, gatewayRingGeometry, stationGeometry } from './models'
import type { TargetEvents } from './Targets'

export interface MarkersProps {
  markers: WorldMarker[]
  selectedStop: number | null
  /** the selected stop's card, anchored at its marker */
  card?: ReactNode
  /** what the pick squares report: the scene decides which target the pointer means */
  events: TargetEvents
  /** the floating origin the instanced places and drop lines are drawn relative to (mapZoom) */
  origin?: V3
}

/**
 * Where the route starts (Polish 3): a small neutral-outlined START badge (no cyan: no action) above its place (clear of a stop's numbered
 * badge there), not numbered and in no location colour. Clicks pass through to the map (MapHtml).
 */
export function StartBadge({ world, name }: { world: V3; name: string }): React.JSX.Element {
  return (
    <MapHtml position={world} center zIndexRange={[25, 15]}>
      <span className="map-start-badge" title={`START · ${name}`}>
        START
      </span>
    </MapHtml>
  )
}

/**
 * a done stop of the run (Polish 4): a small check beside its place, letting the pointer through; `active` (the place
 * of the open done stop, past stops P10) rings it in cyan
 */
export function DoneMark({ world, name, active = false }: { world: V3; name: string; active?: boolean }): React.JSX.Element {
  return (
    <MapHtml position={world} center zIndexRange={[24, 14]}>
      <span className={`map-done-mark${active ? ' active' : ''}`} title={`DONE · ${name}`}>
        ✓
      </span>
    </MapHtml>
  )
}

/** the gap (px) between a marker and its card, beside it */
const CARD_GAP = 28

const MODELS: MarkerModel[] = ['station', 'gateway', 'pin']

/** each model's unit geometry, built once for the app's life */
const modelGeometry = (model: MarkerModel): BufferGeometry =>
  model === 'station'
    ? sharedGeometry('station-model', stationGeometry)
    : model === 'gateway'
      ? sharedGeometry('gateway-ring', gatewayRingGeometry)
      : sharedGeometry('chamfered-square', chamferedSquare)

/**
 * Each model faces the camera, turned back about its horizontal axis so its depth reads: the station's
 * ring is seen at an angle with its hub standing out, the gateway's portal nearly face on.
 */
const TILT: Record<MarkerModel, Quaternion> = {
  station: new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), -0.95),
  gateway: new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), -0.35),
  pin: new Quaternion()
}

/** the faint glow inside a gateway's ring */
const GLOW_OPACITY = 0.22

/** a model's instanced mesh: lit and matte, or flat for the pin; drawn above the bodies, never depth-tested */
function ModelMesh({ model, count, meshRef }: { model: MarkerModel; count: number; meshRef: (m: InstancedMesh | null) => void }): React.JSX.Element {
  return (
    <instancedMesh ref={meshRef} args={[modelGeometry(model), undefined, count]} name={`markers:${model}`} raycast={noRaycast} frustumCulled={false} renderOrder={ABOVE_BODIES + 1}>
      {model === 'pin' ? (
        <meshBasicMaterial depthTest={false} depthWrite={false} />
      ) : (
        <meshStandardMaterial roughness={1} metalness={0} flatShading depthTest={false} depthWrite={false} />
      )}
    </instancedMesh>
  )
}

/**
 * Every place as its kind's model (a station, a gateway's portal ring, a surface stop's flat pin), one
 * instanced mesh per model, facing the camera at a constant pixel size; a drop line to the ecliptic, and
 * the numbered badge of each stop. An invisible, larger instanced square under each takes the pointer
 * (a finger-sized target). The selected stop's card is DOM, anchored at the marker and kept inside the
 * canvas (flipped to the left, shifted vertically).
 */
export function Markers({ markers, selectedStop, card, events, origin = ORIGIN }: MarkersProps): React.JSX.Element {
  const camera = useThree((s) => s.camera)
  const size = useThree((s) => s.size)
  const canvas = useThree((s) => s.gl.domElement) as HTMLElement | undefined
  const invalidate = useThree((s) => s.invalidate)
  // an overlay that just mounted is positioned on the next frame
  useEffect(() => invalidate(), [card, selectedStop, invalidate])
  const hitData = useMemo(() => ({ stopInstances: markers.map((m) => m.stop), markerIds: markers.map((m) => m.id) }), [markers])
  // each marker's look, and the markers each model draws (by marker index)
  const looks = useMemo(() => markers.map((m) => markerLook({ kind: m.kind, color: m.color, stop: m.stop })), [markers])
  const byModel = useMemo(() => {
    const out: Record<MarkerModel, number[]> = { station: [], gateway: [], pin: [] }
    looks.forEach((l, i) => out[l.model].push(i))
    return out
  }, [looks])
  const visuals = useRef<Partial<Record<MarkerModel, InstancedMesh | null>>>({})
  const meshRefs = useMemo(
    () =>
      Object.fromEntries(MODELS.map((model) => [model, (mesh: InstancedMesh | null) => void (visuals.current[model] = mesh)])) as Record<
        MarkerModel,
        (m: InstancedMesh | null) => void
      >,
    []
  )
  const glow = useRef<InstancedMesh>(null)
  const hits = useRef<InstancedMesh>(null)
  const square = sharedGeometry('chamfered-square', chamferedSquare)
  const drops = useGeometry(() => lineGeometry(markers.flatMap((m) => [...localOf(m.world, origin), ...localOf([m.world[0], 0, m.world[2]], origin)])), [markers, origin])
  const dummy = useMemo(() => new Object3D(), [])
  useLayoutEffect(() => {
    const color = new Color()
    for (const model of MODELS) {
      const mesh = visuals.current[model]
      if (!mesh) continue
      byModel[model].forEach((m, j) => mesh.setColorAt(j, color.set(looks[m]!.color)))
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true
    }
  }, [byModel, looks])
  const toScreen = useScreenPx()
  const cardAt = card && selectedStop !== null ? markers.find((m) => m.stopNumbers.includes(selectedStop)) : undefined
  const cardEl = useRef<HTMLDivElement | null>(null)
  useScreenScale((perPx) => {
    for (const model of MODELS) {
      const v = visuals.current[model]
      const g = model === 'gateway' ? glow.current : null
      byModel[model].forEach((i, j) => {
        const m = markers[i]!
        dummy.position.set(...localOf(m.world, origin))
        dummy.quaternion.copy(camera.quaternion).multiply(TILT[model])
        dummy.scale.setScalar(looks[i]!.px * perPx(m.world))
        dummy.updateMatrix()
        v?.setMatrixAt(j, dummy.matrix)
        g?.setMatrixAt(j, dummy.matrix)
      })
      if (v) v.instanceMatrix.needsUpdate = true
      if (g) g.instanceMatrix.needsUpdate = true
    }
    const h = hits.current
    if (h) {
      for (let i = 0; i < markers.length; i++) {
        const m = markers[i]!
        dummy.position.set(...localOf(m.world, origin))
        dummy.quaternion.copy(camera.quaternion)
        dummy.scale.setScalar(HIT_PX * perPx(m.world))
        dummy.updateMatrix()
        h.setMatrixAt(i, dummy.matrix)
      }
      h.instanceMatrix.needsUpdate = true
      // the pick test reads the bounding sphere, which the moved instances made stale
      h.computeBoundingSphere()
    }
    const el = cardEl.current
    if (el && cardAt) {
      const { side, dy } = overlayPlacement(toScreen(cardAt.world, camera), { w: el.offsetWidth, h: el.offsetHeight }, size, CARD_GAP, undefined, messageKeepOut(canvas))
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
      {/* drawn relative to the floating origin: precise however deep the zoom (mapZoom) */}
      <group name="origin-layer" position={origin}>
        <lineSegments geometry={drops} name="drop-lines" raycast={noRaycast}>
          <lineBasicMaterial color={STEEL} transparent opacity={0.6} depthWrite={false} />
        </lineSegments>
        {MODELS.map((model) =>
          byModel[model].length > 0 ? <ModelMesh key={`${model}${byModel[model].length}`} model={model} count={byModel[model].length} meshRef={meshRefs[model]} /> : null
        )}
        {byModel.gateway.length > 0 && (
          <instancedMesh
            key={`glow${byModel.gateway.length}`}
            ref={glow}
            args={[sharedGeometry('gateway-glow', gatewayGlowGeometry), undefined, byModel.gateway.length]}
            name="markers:gateway-glow"
            raycast={noRaycast}
            frustumCulled={false}
            renderOrder={ABOVE_BODIES + 1}
          >
            <meshBasicMaterial color={KIND_COLOR.gateway} transparent opacity={GLOW_OPACITY} depthTest={false} depthWrite={false} />
          </instancedMesh>
        )}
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
      </group>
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
