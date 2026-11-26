// The route of the 3D route map: the magenta polyline, the exit arrows at the gateways it leaves or
// enters by, and in ALL view the jump lanes and each cluster's summary tag.
import { Line } from '@react-three/drei'
import { useMemo, useRef } from 'react'
import { DoubleSide, Quaternion, Vector3, type Group } from 'three'
import type { SystemId } from '@core/data/reference'
import { noRaycast } from '../../hold/holdGeometry'
import { UNIT_M, toWorld, type V3 } from '../mapGeometry'
import { isClick } from '../mapPointer'
import { CLUSTER_SIZE, type MapModel } from '../mapModel'
import { ABOVE_BODIES, BONE, EXIT_PX, ROUTE, STEEL, useScreenScale } from './kit'
import { MapHtml } from './MapHtml'

/** The route as one magenta screen-space line of segments, drawn above the bodies. */
export function RouteLine({ points }: { points: V3[] }): React.JSX.Element | null {
  if (points.length === 0) return null
  return <Line name="route" points={points} segments color={ROUTE} lineWidth={3} raycast={noRaycast} depthTest={false} renderOrder={ABOVE_BODIES} />
}

/** An arrow glyph at a gateway the route leaves or enters by, pointing out of the system. */
export function ExitArrow({ id, world, star }: { id: string; world: V3; star: V3 }): React.JSX.Element {
  const group = useRef<Group>(null)
  const out = useMemo(() => {
    const d = new Vector3(world[0] - star[0], 0, world[2] - star[2])
    return d.lengthSq() > 0 ? d.normalize() : new Vector3(1, 0, 0)
  }, [world, star])
  const turn = useMemo(() => new Quaternion().setFromUnitVectors(new Vector3(0, 1, 0), out), [out])
  useScreenScale((perPx) => {
    const g = group.current
    if (!g) return
    const s = EXIT_PX * perPx(world)
    g.scale.setScalar(s)
    // just outside the gateway's square, toward the jump
    g.position.set(world[0] + out.x * s * 1.6, world[1], world[2] + out.z * s * 1.6)
  })
  return (
    <group ref={group} name={`exit:${id}`} position={world} quaternion={turn}>
      <mesh raycast={noRaycast} renderOrder={ABOVE_BODIES + 1}>
        <coneGeometry args={[0.45, 1, 3]} />
        <meshBasicMaterial color={BONE} depthTest={false} depthWrite={false} />
      </mesh>
    </group>
  )
}

/** a cluster spans CLUSTER_SIZE model units: its tag sits just beyond the north edge */
const CLUSTER_TAG_OFFSET = (1.3 * CLUSTER_SIZE) / UNIT_M.all

/** the click area of a cluster: its span and the tag above it */
const CLUSTER_HIT = (1.4 * CLUSTER_SIZE) / UNIT_M.all

/** ALL view: dashed jump lanes labelled JUMP between the clusters, and each cluster's summary tag above it. */
export function Lanes({ model, unit, onOpenSystem }: { model: MapModel; unit: number; onOpenSystem?: (system: SystemId) => void }): React.JSX.Element {
  return (
    <group name="lanes">
      {model.lanes?.map((l, i) => {
        const [a, b] = [toWorld(l.from, unit), toWorld(l.to, unit)]
        return (
          <group key={i}>
            <Line name="lane" points={[a, b]} color={STEEL} lineWidth={1.5} dashed dashSize={1} gapSize={0.6} raycast={noRaycast} />
            <MapHtml position={[(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2]} center zIndexRange={[5, 0]}>
              <span className="map-grid-label">JUMP</span>
            </MapHtml>
          </group>
        )
      })}
      {model.clusters?.map((c) => {
        const o = toWorld(c.offset, unit)
        return (
          <group key={c.system}>
            {/* the whole cluster, tag included, is one click target: it opens the system (a planet's or a stop's own click wins) */}
            <mesh
              name={`cluster:${c.system}`}
              position={o}
              rotation={[-Math.PI / 2, 0, 0]}
              onClick={(e) => {
                if (!isClick(e.delta, (e.nativeEvent as PointerEvent | undefined)?.pointerType)) return
                if (e.intersections.some((i) => i.object.userData?.bodyId !== undefined || i.object.userData?.stopInstances !== undefined)) return
                onOpenSystem?.(c.system)
              }}
            >
              <circleGeometry args={[CLUSTER_HIT, 48]} />
              <meshBasicMaterial visible={false} side={DoubleSide} />
            </mesh>
            <MapHtml position={[o[0], o[1], o[2] - CLUSTER_TAG_OFFSET]} center zIndexRange={[15, 5]}>
              <span className="map-cluster-tag">{c.summary}</span>
            </MapHtml>
          </group>
        )
      })}
    </group>
  )
}
