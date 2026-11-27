// The star, planets and moons of the 3D route map: matte spheres, orbit rings, pick spheres, and the
// focus path (double click, touch double tap, or the FOCUS chip).
import { useFrame, useThree, type ThreeEvent } from '@react-three/fiber'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { BufferGeometry, Group, LineLoop } from 'three'
import { ElevatorBadge } from '../../ElevatorBadge'
import { noRaycast } from '../../hold/holdGeometry'
import { useHtmlTarget } from '../../hold/htmlTarget'
import { inflatedRadius, orbitRing, type V3 } from '../mapGeometry'
import type { MapBody, MapView } from '../mapModel'
import { FocusGate, isClick, nearestOnScreen } from '../mapPointer'
import {
  BODY_PICK_PX,
  BONE,
  CHIP_LINGER_MS,
  ORBIT,
  PLANET_BONUS_PX,
  STAR,
  STEEL,
  lineGeometry,
  markerUnder,
  useGeometry,
  useScreenPx,
  useScreenScale,
  type WorldBody
} from './kit'
import { MapHtml } from './MapHtml'

/** body tones: neutral greys only (MC-R2: nothing outside the run takes a hue) */
const BODY_TONES = ['#8b9095', '#7f878c', '#979c9e', '#868d90']

/**
 * The least on-screen radius (px) of a body. System/ALL views draw the star and planets visibly; moons
 * stay true to scale there (inflated, they would bury their planet's stations) and are reached through
 * their pick sphere. Focus is true scale, moons kept just visible.
 */
const minBodyPx = (kind: MapBody['kind'], mode: MapView['mode']): number =>
  mode === 'focus' ? (kind === 'moon' ? 3 : 0) : kind === 'star' ? 10 : kind === 'planet' ? 7 : kind === 'moon' ? 0 : 4

const hash = (s: string): number => [...s].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7)
const bodyTone = (id: string): string => BODY_TONES[hash(id) % BODY_TONES.length]!

/** A faint ring: a planet around its star, a moon around its planet. */
function OrbitRing({ name, center, radius }: { name: string; center: V3; radius: number }): React.JSX.Element {
  const geometry = useGeometry(() => lineGeometry(orbitRing(center, radius)), [center[0], center[1], center[2], radius])
  return (
    <lineLoop geometry={geometry} name={name} raycast={noRaycast}>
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

/** what a body's pick sphere reports; the scene decides which body the pointer means */
export interface BodyEvents {
  click: (e: ThreeEvent<MouseEvent>, own: WorldBody) => void
  doubleClick: (e: ThreeEvent<MouseEvent>, own: WorldBody) => void
  hover: (e: ThreeEvent<PointerEvent>, own: WorldBody, over: boolean) => void
  missed: (own: WorldBody) => void
}

/**
 * A matte sphere with light lat/long lines, a dashed outline when its position is estimated. A planet
 * or moon also has an invisible pick sphere of at least BODY_PICK_PX on screen, which takes the clicks
 * and taps; the drawn sphere is never picked.
 */
export function BodyView({ body, mode, geometries, events }: { body: WorldBody; mode: MapView['mode']; geometries: BodyGeometries; events: BodyEvents }): React.JSX.Element {
  const drawn = useRef<Group>(null)
  const pick = useRef<Group>(null)
  const outline = useRef<Group>(null)
  const camera = useThree((s) => s.camera)
  const minPx = minBodyPx(body.kind, mode)
  useScreenScale((perPx) => {
    const k = perPx(body.world)
    const r = Math.max(inflatedRadius(body.r, minPx * k, body.cap), 1e-9)
    drawn.current?.scale.setScalar(r)
    pick.current?.scale.setScalar(Math.max(r, BODY_PICK_PX * k))
    outline.current?.quaternion.copy(camera.quaternion)
  })
  const star = body.kind === 'star'
  const focusable = body.kind === 'planet' || body.kind === 'moon'
  return (
    <group position={body.world}>
      <group ref={drawn}>
        <mesh name={`sphere:${body.id}`} geometry={geometries.sphere} raycast={noRaycast}>
          {star ? (
            <meshBasicMaterial color={STAR} />
          ) : (
            <meshStandardMaterial color={body.kind === 'jumppoint' ? STEEL : bodyTone(body.id)} roughness={1} metalness={0} />
          )}
        </mesh>
        {!star && (
          // a hair off the sphere: its 32 x 16 facets sag about 0.5 % between vertices
          <lineSegments geometry={geometries.latLong} name="lat-long" raycast={noRaycast} scale={1.01}>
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
          onClick={(e: ThreeEvent<MouseEvent>) => events.click(e, body)}
          onDoubleClick={(e: ThreeEvent<MouseEvent>) => events.doubleClick(e, body)}
          onPointerOver={(e: ThreeEvent<PointerEvent>) => events.hover(e, body, true)}
          onPointerOut={(e: ThreeEvent<PointerEvent>) => events.hover(e, body, false)}
          onPointerMissed={() => events.missed(body)}
        >
          <meshBasicMaterial visible={false} />
        </mesh>
      )}
    </group>
  )
}

/**
 * A planet's or moon's card: its name with a FOCUS button (the focus path that works on any device), and
 * the surface places collapsed onto it (MC-R1/MC-R14), stops first with their badge, each with the
 * elevator icon when it has one. Beside the card of its own stop (`besideCard`) it takes the other side.
 */
export function FocusChip({ body, onFocus, onHold, besideCard = false }: { body: WorldBody; onFocus: () => void; onHold: (held: boolean) => void; besideCard?: boolean }): React.JSX.Element {
  const htmlTarget = useHtmlTarget()
  const chip = useRef<HTMLSpanElement>(null)
  // the stop card's side is set on every frame (Markers): the chip follows it
  const side = (): void => {
    const el = chip.current
    if (!el) return
    const cardSide = besideCard ? htmlTarget?.current?.querySelector<HTMLElement>('.map-card-anchor')?.dataset.side : undefined
    const next = besideCard && cardSide !== 'left' ? 'left' : 'right'
    if (el.dataset.side !== next) el.dataset.side = next
  }
  useLayoutEffect(side)
  useFrame(side)
  return (
    <MapHtml position={body.world} zIndexRange={[40, 30]}>
      <span className="map-focus-chip" ref={chip} onPointerEnter={() => onHold(true)} onPointerLeave={() => onHold(false)}>
        <span className="map-focus-head">
          <span className="map-focus-name">{body.name}</span>
          {body.approx && <span className="map-focus-est amber">≈ POSITION ESTIMATED</span>}
          <button type="button" className="map-focus" onClick={onFocus}>
            FOCUS
          </button>
        </span>
        {body.outposts.length > 0 && (
          <ul className="map-focus-places" aria-label={`${body.name} surface places`}>
            {body.outposts.map((o) => (
              <li key={o.locationId} className={`map-focus-place${o.stopNumbers.length > 0 ? ' stop' : ''}`}>
                {o.stopNumbers.length > 0 && (
                  <span className="map-badge" style={{ background: o.color ?? STEEL }}>
                    {o.stopNumbers.join('·')}
                  </span>
                )}
                <span className="map-focus-place-name">{o.name}</span>
                <ElevatorBadge has={o.hasElevator} />
              </li>
            ))}
          </ul>
        )}
      </span>
    </MapHtml>
  )
}

/**
 * Focus by double click, touch double tap, or the FOCUS chip of a hovered or tapped body: the pick
 * spheres' events, and the body whose chip is open.
 */
export function useBodyFocus(
  bodies: WorldBody[],
  viewKey: string,
  onFocus: ((bodyId: string) => void) | undefined,
  /** the body whose collapsed marker carries the open stop card, if any */
  cardBody: string | null = null
): { events: BodyEvents; chip: React.JSX.Element | null } {
  const toScreen = useScreenPx()
  const gate = useRef<FocusGate | null>(null)
  gate.current ??= new FocusGate(() => {})
  gate.current.onFocus = (id) => onFocus?.(id)
  const [chip, setChip] = useState<string | null>(null)
  const chipTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const holdChip = (held: boolean): void => {
    if (chipTimer.current) clearTimeout(chipTimer.current)
    chipTimer.current = held ? null : setTimeout(() => setChip(null), CHIP_LINGER_MS)
  }
  useEffect(() => () => void (chipTimer.current && clearTimeout(chipTimer.current)), [])
  // a new view closes the chip
  useEffect(() => setChip(null), [viewKey])
  /** the body the pointer means: among the pick spheres it is over, the nearest on screen (planets win near ties) */
  const bodyAt = (e: ThreeEvent<MouseEvent | PointerEvent>, own: WorldBody): WorldBody => {
    const hit = new Set((e.intersections ?? []).map((i) => i.object.userData?.bodyId as string | undefined))
    const cands = bodies.filter((b) => hit.has(b.id))
    if (!e.pointer || cands.length < 2) return own
    const scored = cands.map((b) => ({ item: b, screen: toScreen(b.world, e.camera), bonusPx: b.kind === 'planet' ? PLANET_BONUS_PX : 0 }))
    return nearestOnScreen(scored, toScreen.pointer(e.pointer)) ?? own
  }
  const native = (e: ThreeEvent<MouseEvent | PointerEvent>): Partial<PointerEvent> => (e.nativeEvent ?? {}) as Partial<PointerEvent>
  const events: BodyEvents = {
    click: (e, own) => {
      const n = native(e)
      const touch = n.pointerType === 'touch'
      if (!isClick(e.delta, n.pointerType)) return
      const b = bodyAt(e, own)
      // a marker in front of or on the body takes the click (a stop is selected, a station shows its
      // tooltip): no chip; the body's own collapsed marker selects its stop and the chip opens too
      if (!markerUnder(e, `body:${b.id}`)) {
        holdChip(true)
        setChip(b.id)
      }
      if (touch) gate.current!.tap({ id: b.id, t: n.timeStamp ?? performance.now(), x: n.clientX ?? 0, y: n.clientY ?? 0 })
    },
    doubleClick: (e, own) => {
      e.stopPropagation()
      gate.current!.doubleClick(bodyAt(e, own).id, native(e).timeStamp ?? performance.now())
    },
    hover: (e, own, over) => {
      // a mouse hover opens the chip; a finger opens it by tapping
      if (native(e).pointerType !== 'mouse') return
      const b = bodyAt(e, own)
      if (over && !markerUnder(e, `body:${b.id}`)) {
        holdChip(true)
        setChip(b.id)
      } else holdChip(false)
    },
    missed: (own) => setChip((c) => (c === own.id ? null : c))
  }
  const chipBody = chip === null ? undefined : bodies.find((b) => b.id === chip)
  const chipView = chipBody ? (
    <FocusChip
      body={chipBody}
      besideCard={chipBody.id === cardBody}
      onHold={holdChip}
      onFocus={() => {
        setChip(null)
        onFocus?.(chipBody.id)
      }}
    />
  ) : null
  return { events, chip: chipView }
}
