// The route of the 3D route map: the magenta polyline, the exit arrows at the gateways it leaves or
// enters by, and in ALL view the jump lanes and each cluster's summary tag.
import { Html, Line } from '@react-three/drei'
import { useMemo, useRef } from 'react'
import { Quaternion, Vector3, type Group } from 'three'
import { noRaycast } from '../../hold/holdGeometry'
import { useHtmlTarget } from '../../hold/htmlTarget'
import { UNIT_M, toWorld, type V3 } from '../mapGeometry'
import { CLUSTER_SIZE, type MapModel } from '../mapModel'
import { ABOVE_BODIES, BONE, EXIT_PX, ROUTE, STEEL, useScreenScale } from './kit'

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

/** ALL view: dashed jump lanes labelled JUMP between the clusters, and each cluster's summary tag above it. */
export function Lanes({ model, unit }: { model: MapModel; unit: number }): React.JSX.Element {
  const htmlTarget = useHtmlTarget()
  return (
    <group name="lanes">
      {model.lanes?.map((l, i) => {
        const [a, b] = [toWorld(l.from, unit), toWorld(l.to, unit)]
        return (
          <group key={i}>
            <Line name="lane" points={[a, b]} color={STEEL} lineWidth={1.5} dashed dashSize={1} gapSize={0.6} raycast={noRaycast} />
            <Html portal={htmlTarget} position={[(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2]} center pointerEvents="none" zIndexRange={[5, 0]}>
              <span className="map-grid-label">JUMP</span>
            </Html>
          </group>
        )
      })}
      {model.clusters?.map((c) => {
        const o = toWorld(c.offset, unit)
        return (
          <Html key={c.system} portal={htmlTarget} position={[o[0], o[1], o[2] - CLUSTER_TAG_OFFSET]} center pointerEvents="none" zIndexRange={[15, 5]}>
            <span className="map-cluster-tag">{c.summary}</span>
          </Html>
        )
      })}
    </group>
  )
}
