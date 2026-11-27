// The star, planets and moons of the 3D route map: matte spheres in their kind colours (§11), orbit rings
// and pick spheres. What a
// pick sphere's pointer events mean (a zoom-level card, focus) is decided by the scene (Targets).
import { useThree, type ThreeEvent } from '@react-three/fiber'
import { useRef } from 'react'
import type { BufferGeometry, Group, LineLoop, LineSegments } from 'three'
import { noRaycast } from '../../hold/holdGeometry'
import { inflatedRadius, orbitRing, systemLineVisible, type V3 } from '../mapGeometry'
import { bodyColor } from '../mapKinds'
import type { MapBody, MapView } from '../mapModel'
import { BODY_PICK_PX, BONE, ORBIT, STAR, lineGeometry, sharedGeometry, useScreenScale, type WorldBody } from './kit'
import type { TargetEvents } from './Targets'

/**
 * The least on-screen radius (px) of a body. System/ALL views draw the star and planets visibly; moons
 * stay true to scale there (inflated, they would bury their planet's stations) and are reached through
 * their pick sphere. Focus is true scale, moons kept just visible.
 */
export const minBodyPx = (kind: MapBody['kind'], mode: MapView['mode']): number =>
  mode === 'focus' ? (kind === 'moon' ? 3 : 0) : kind === 'star' ? 10 : kind === 'planet' ? PLANET_MIN_PX : kind === 'moon' ? 0 : 4

/**
 * §11: a planet is never smaller on screen than this radius (px), whatever is near it: a sand disc wider
 * than a stop's badge (26 px) and a station's model, which are drawn over it, so it reads as a planet at
 * every zoom
 */
export const PLANET_MIN_PX = 15

/** the lat/long lines show on a sphere this large on screen (radius, px); on a smaller one they read as a glyph's spokes */
export const LAT_LONG_MIN_PX = 40

/** The lat/long lines of a body drawn `radiusPx` on screen show (a large sphere), or not (a small disc). */
export const latLongShown = (radiusPx: number): boolean => radiusPx >= LAT_LONG_MIN_PX

/** one unit circle on the ecliptic shared by every orbit ring (placed and scaled per ring) */
const unitRing = (): BufferGeometry => sharedGeometry('orbit-ring', () => lineGeometry(orbitRing([0, 0, 0], 1)))

/**
 * A faint ring: a planet around its star, a moon around its planet. It gives way while the camera is close
 * to it (§11: a zoom into a planet system; its straight segments would stray from the true orbit).
 */
function OrbitRing({ name, center, radius }: { name: string; center: V3; radius: number }): React.JSX.Element {
  const ring = useRef<LineLoop>(null)
  const camera = useThree((s) => s.camera)
  useScreenScale(() => {
    const p = camera.position
    const gap = Math.hypot(Math.hypot(p.x - center[0], p.z - center[2]) - radius, p.y - center[1])
    if (ring.current) ring.current.visible = systemLineVisible(gap, radius)
  })
  return (
    <lineLoop ref={ring} geometry={unitRing()} name={name} raycast={noRaycast} position={center} scale={radius}>
      <lineBasicMaterial color={ORBIT} transparent opacity={0.55} depthWrite={false} />
    </lineLoop>
  )
}

/** The orbit rings: planets around the nearest star, moons around their planet. */
export function OrbitRings({ bodies, nearestStar }: { bodies: WorldBody[]; nearestStar: (p: V3) => V3 | null }): React.JSX.Element {
  return (
    <>
      {bodies.map((b) => {
        if (b.kind === 'planet') {
          const star = nearestStar(b.world)
          const r = star ? Math.hypot(b.world[0] - star[0], b.world[2] - star[2]) : 0
          return star && r > 0 ? <OrbitRing key={`o:${b.id}`} name={`orbit:${b.id}`} center={[star[0], b.world[1], star[2]]} radius={r} /> : null
        }
        if (b.kind === 'moon') {
          const parent = bodies.find((p) => p.id === b.parent)
          const r = parent ? Math.hypot(b.world[0] - parent.world[0], b.world[2] - parent.world[2]) : 0
          return parent && r > 0 ? <OrbitRing key={`o:${b.id}`} name={`orbit:${b.id}`} center={[parent.world[0], b.world[1], parent.world[2]]} radius={r} /> : null
        }
        return null
      })}
    </>
  )
}

/** geometries every body shares: the drawn sphere, the pick sphere, the lat/long lines, the estimate ring */
export interface BodyGeometries {
  sphere: BufferGeometry
  pick: BufferGeometry
  latLong: BufferGeometry
  ring: BufferGeometry
}

/**
 * A matte sphere with light lat/long lines, a dashed outline when its position is estimated. A planet
 * or moon also has an invisible pick sphere of at least BODY_PICK_PX on screen, which takes the clicks,
 * taps and hovers; the drawn sphere is never picked.
 */
export function BodyView({ body, mode, geometries, events }: { body: WorldBody; mode: MapView['mode']; geometries: BodyGeometries; events: TargetEvents }): React.JSX.Element {
  const drawn = useRef<Group>(null)
  const pick = useRef<Group>(null)
  const outline = useRef<Group>(null)
  const latLong = useRef<LineSegments>(null)
  const camera = useThree((s) => s.camera)
  const minPx = minBodyPx(body.kind, mode)
  useScreenScale((perPx) => {
    const k = perPx(body.world)
    const r = Math.max(inflatedRadius(body.r, minPx * k, body.cap), 1e-9)
    drawn.current?.scale.setScalar(r)
    if (latLong.current) latLong.current.visible = latLongShown(r / k)
    pick.current?.scale.setScalar(Math.max(r, BODY_PICK_PX * k))
    outline.current?.quaternion.copy(camera.quaternion)
  })
  const star = body.kind === 'star'
  const focusable = body.kind === 'planet' || body.kind === 'moon'
  const own = { body: body.id }
  return (
    <group position={body.world}>
      <group ref={drawn}>
        <mesh name={`sphere:${body.id}`} geometry={geometries.sphere} raycast={noRaycast}>
          {star ? (
            <meshBasicMaterial color={STAR} />
          ) : (
            // §11: planets sand, moons blue-grey, matte
            <meshStandardMaterial color={bodyColor(body.kind)} roughness={1} metalness={0} />
          )}
        </mesh>
        {!star && (
          // a hair off the sphere: its 32 x 16 facets sag about 0.5 % between vertices
          <lineSegments ref={latLong} geometry={geometries.latLong} name="lat-long" raycast={noRaycast} scale={1.01}>
            <lineBasicMaterial color={BONE} transparent opacity={0.18} depthWrite={false} />
          </lineSegments>
        )}
        {body.approx && (
          <group ref={outline}>
            <lineLoop
              geometry={geometries.ring}
              name="approx-outline"
              rotation={[Math.PI / 2, 0, 0]}
              raycast={noRaycast}
              ref={(l: LineLoop | null) => void l?.computeLineDistances()}
            >
              <lineDashedMaterial color={BONE} dashSize={0.25} gapSize={0.18} transparent opacity={0.8} />
            </lineLoop>
          </group>
        )}
      </group>
      {focusable && (
        <mesh
          ref={pick as never}
          name={`body:${body.id}`}
          geometry={geometries.pick}
          userData={{ bodyId: body.id }}
          onClick={(e: ThreeEvent<MouseEvent>) => events.click(e, own)}
          onDoubleClick={(e: ThreeEvent<MouseEvent>) => events.doubleClick(e, own)}
          onPointerOver={(e: ThreeEvent<PointerEvent>) => events.move(e, own)}
          onPointerMove={(e: ThreeEvent<PointerEvent>) => events.move(e, own)}
          onPointerOut={(e: ThreeEvent<PointerEvent>) => events.out(e)}
          onPointerMissed={(e: MouseEvent) => events.missed(e)}
        >
          <meshBasicMaterial visible={false} />
        </mesh>
      )}
    </group>
  )
}
