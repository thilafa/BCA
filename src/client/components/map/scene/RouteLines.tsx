// The route of the 3D route map: the magenta polyline, the exit arrows at the gateways it leaves or
// enters by, and in ALL view the jump lanes and each cluster's summary tag.
import { Line } from '@react-three/drei'
import { useThree, type ThreeEvent } from '@react-three/fiber'
import { useMemo, useRef } from 'react'
import { DoubleSide, Quaternion, Vector3, type Group, type Mesh } from 'three'
import type { SystemId } from '@core/data/reference'
import { noRaycast } from '../../hold/holdGeometry'
import { UNIT_M, toWorld, type V3 } from '../mapGeometry'
import { isClick } from '../mapPointer'
import { CLUSTER_SIZE, type MapModel } from '../mapModel'
import { localOf } from '../mapZoom'
import { ABOVE_BODIES, BONE, EXIT_PX, HIT_PX, ORIGIN, ROUTE, STEEL, useScreenScale } from './kit'
import { MapHtml } from './MapHtml'

/**
 * The route as one magenta screen-space line of segments, drawn above the bodies; its points relative to
 * the floating origin (mapZoom), so a close zoom sees it where its stops are.
 */
export function RouteLine({ points, origin = ORIGIN }: { points: V3[]; origin?: V3 }): React.JSX.Element | null {
  const local = useMemo(() => points.map((p) => localOf(p, origin)), [points, origin])
  if (points.length === 0) return null
  return (
    <group position={origin}>
      <Line name="route" points={local} segments color={ROUTE} lineWidth={3} raycast={noRaycast} depthTest={false} renderOrder={ABOVE_BODIES} />
    </group>
  )
}

/** the flown trail's opacity: dim, never the active route's look */
export const TRAIL_OPACITY = 0.35

/**
 * The path the run has flown between its done stops (Polish 4): magenta like the route but thin and faded, drawn
 * under it, so the active route stays the one that reads.
 */
export function FlownTrail({ points, origin = ORIGIN }: { points: V3[]; origin?: V3 }): React.JSX.Element | null {
  const local = useMemo(() => points.map((p) => localOf(p, origin)), [points, origin])
  if (points.length === 0) return null
  return (
    <group position={origin}>
      <Line
        name="flown-trail"
        points={local}
        segments
        color={ROUTE}
        lineWidth={1}
        transparent
        opacity={TRAIL_OPACITY}
        raycast={noRaycast}
        depthTest={false}
        renderOrder={ABOVE_BODIES - 1}
      />
    </group>
  )
}

/** the START leg's dashes: each piece cut into about this many dash-and-gap pairs, whatever its length */
const START_DASHES = 24

/**
 * The leg from the START to stop 1 (Polish 3): magenta like the route, thinner and dashed, since it is not a leg
 * flown yet. One line per piece (`points` in pairs), its dashes scaled to its length so every piece reads dashed.
 */
export function StartLeg({ points, origin = ORIGIN }: { points: V3[]; origin?: V3 }): React.JSX.Element | null {
  const pieces = useMemo(() => {
    const out: { points: [V3, V3]; dash: number }[] = []
    for (let i = 0; i + 1 < points.length; i += 2) {
      const [a, b] = [localOf(points[i]!, origin), localOf(points[i + 1]!, origin)]
      const len = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2])
      if (len > 0) out.push({ points: [a, b], dash: len / START_DASHES / 1.6 })
    }
    return out
  }, [points, origin])
  if (pieces.length === 0) return null
  return (
    <group position={origin}>
      {pieces.map((p, i) => (
        <Line
          key={i}
          name="start-leg"
          points={p.points}
          color={ROUTE}
          lineWidth={1.5}
          dashed
          dashSize={p.dash}
          gapSize={p.dash * 0.6}
          raycast={noRaycast}
          depthTest={false}
          renderOrder={ABOVE_BODIES}
        />
      ))}
    </group>
  )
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

/** the click area of a cluster: its span (its tag has a rectangle of its own) */
const CLUSTER_HIT = (1.4 * CLUSTER_SIZE) / UNIT_M.all

/** a click on a cluster or its tag opens the system, unless it was a pan or a planet's or a stop's own click */
const opensSystem = (e: ThreeEvent<MouseEvent>): boolean =>
  isClick(e.delta, (e.nativeEvent as PointerEvent | undefined)?.pointerType) &&
  !e.intersections.some((i) => i.object.userData?.bodyId !== undefined || i.object.userData?.stopInstances !== undefined)

/** before the tag is laid out: about its width (px) from its text */
const TAG_PX_PER_CHAR = 10

/**
 * A cluster's summary tag (DOM, letting the pointer through) and, under it, an invisible rectangle
 * facing the camera that spans the whole tag (at least HIT_PX tall): the tablet's natural tap target.
 */
function ClusterTag({ system, at, summary, onOpenSystem }: { system: SystemId; at: V3; summary: string; onOpenSystem?: (system: SystemId) => void }): React.JSX.Element {
  const camera = useThree((s) => s.camera)
  const hit = useRef<Mesh>(null)
  const tag = useRef<HTMLSpanElement | null>(null)
  useScreenScale((perPx) => {
    const m = hit.current
    if (!m) return
    const k = perPx(at)
    const w = tag.current?.offsetWidth || summary.length * TAG_PX_PER_CHAR
    const h = Math.max(tag.current?.offsetHeight ?? 0, HIT_PX)
    m.scale.set(w * k, h * k, 1)
    m.quaternion.copy(camera.quaternion)
  })
  return (
    <>
      <mesh ref={hit} name={`cluster-tag:${system}`} position={at} onClick={(e) => opensSystem(e) && onOpenSystem?.(system)}>
        <planeGeometry args={[1, 1]} />
        <meshBasicMaterial visible={false} side={DoubleSide} />
      </mesh>
      <MapHtml position={at} center zIndexRange={[15, 5]}>
        <span className="map-cluster-tag" ref={tag}>
          {summary}
        </span>
      </MapHtml>
    </>
  )
}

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
            {/* the whole cluster is one click target: it opens the system (a planet's or a stop's own click wins) */}
            <mesh name={`cluster:${c.system}`} position={o} rotation={[-Math.PI / 2, 0, 0]} onClick={(e) => opensSystem(e) && onOpenSystem?.(c.system)}>
              <circleGeometry args={[CLUSTER_HIT, 48]} />
              <meshBasicMaterial visible={false} side={DoubleSide} />
            </mesh>
            <ClusterTag system={c.system} at={[o[0], o[1], o[2] - CLUSTER_TAG_OFFSET]} summary={c.summary} onOpenSystem={onOpenSystem} />
          </group>
        )
      })}
    </group>
  )
}
