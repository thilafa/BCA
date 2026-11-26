import { Html, Line, OrbitControls } from '@react-three/drei'
import { Canvas, useFrame, useThree, type ThreeEvent } from '@react-three/fiber'
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react'
import {
  BufferGeometry,
  Color,
  Float32BufferAttribute,
  MOUSE,
  Object3D,
  Quaternion,
  Shape,
  ShapeGeometry,
  TOUCH,
  Vector3,
  type Group,
  type InstancedMesh,
  type LineLoop,
  type PerspectiveCamera
} from 'three'
import { noRaycast } from '../hold/holdGeometry'
import { HtmlTarget, useHtmlTarget } from '../hold/htmlTarget'
import {
  GRID_UNIT,
  UNIT_M,
  clampToBox,
  gridRings,
  latLongSegments,
  mapCameraFrame,
  orbitRing,
  polarGridSegments,
  toWorld,
  worldBounds,
  worldPerPixel,
  type V3
} from './mapGeometry'
import { cullLabels, type MapBody, type MapModel, type MapView } from './mapModel'

const FOV = 45
/** the default look: from above the ecliptic, about 40 degrees up, north (game +y) away from the viewer */
const VIEW_DIR: V3 = [0, 0.85, 1]
const ROUTE = '#d946ef'
const STEEL = '#6b7479'
const BONE = '#dce0d8'
const GRID = '#2a3236'
const ORBIT = '#3d474c'
const STAR = '#f0bf6a'
/** muted body tones: never a destination color, never an accent */
const BODY_TONES = ['#8b9095', '#9a8b78', '#7d8f9b', '#8c9983', '#9c8a8f', '#a39a86']
/** marker sizes on screen (CSS px): a stop, any other place, and the invisible pick area around each */
const STOP_PX = 22
const PLACE_PX = 12
const HIT_PX = 44
const EXIT_PX = 16
/** a click that moved farther than this (px) was a pan, not a pick */
const CLICK_SLOP = 6
/** labels closer than this (px) to a higher-priority one are hidden */
const LABEL_MIN_PX = 56

export interface MapCanvasProps {
  model: MapModel
  view: MapView
  /** 1-based plan position of the selected stop: its badge gets the cyan ring */
  selectedStop?: number | null
  /** a stop marker was clicked: its first stop number (1-based plan position) */
  onSelectStop?: (stopNumber: number) => void
  /** a planet or moon was double-clicked */
  onFocus?: (bodyId: string) => void
}

export interface MapSceneProps extends MapCanvasProps {
  /** the element every HTML label attaches to (see hold/htmlTarget); the canvas wrapper */
  htmlTarget?: RefObject<HTMLElement | null>
}

interface OrbitHandle {
  target: Vector3
  update: () => void
}

/** the least on-screen radius (px) of a body: system/ALL views draw every body visibly; focus is true scale */
const minBodyPx = (kind: MapBody['kind'], mode: MapView['mode']): number =>
  mode === 'focus' ? (kind === 'moon' ? 3 : 0) : kind === 'star' ? 10 : kind === 'planet' ? 7 : kind === 'moon' ? 3 : 4

const hash = (s: string): number => [...s].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7)
const bodyTone = (id: string): string => BODY_TONES[hash(id) % BODY_TONES.length]!
const fmt = (n: number): string => String(Number(n.toPrecision(3)))

const scratch = new Vector3()

/**
 * Calls `apply` with a world-units-per-pixel function for a point, before the first paint and on every
 * frame: whatever it scales keeps a constant size on screen.
 */
function useScreenScale(apply: (perPx: (p: V3) => number) => void): void {
  const camera = useThree((s) => s.camera)
  const height = useThree((s) => s.size.height)
  const run = (): void => {
    const fov = (camera as PerspectiveCamera).fov ?? FOV
    apply((p) => worldPerPixel(camera.position.distanceTo(scratch.set(...p)), fov, height))
  }
  useLayoutEffect(run)
  useFrame(run)
}

const lineGeometry = (positions: Float32Array | number[]): BufferGeometry =>
  new BufferGeometry().setAttribute('position', new Float32BufferAttribute(positions, 3))

/** a geometry made from `make`, disposed when it is replaced or the component leaves */
function useGeometry(make: () => BufferGeometry, deps: unknown[]): BufferGeometry {
  // eslint-disable-next-line react-hooks/exhaustive-deps -- the caller names what the geometry depends on
  const geometry = useMemo(make, deps)
  useEffect(() => () => geometry.dispose(), [geometry])
  return geometry
}

/**
 * Frames the view when it changes (system, focus body, ALL) or the canvas resizes; the controls take
 * over after. Every frame, near/far follow the camera distance so the depth buffer keeps its precision
 * from a whole system down to a single moon.
 */
function CameraRig({ viewKey, min, max, radius }: { viewKey: string; min: V3; max: V3; radius: number }): null {
  const camera = useThree((s) => s.camera) as PerspectiveCamera
  const controls = useThree((s) => s.controls) as OrbitHandle | null
  const size = useThree((s) => s.size)
  const latest = useRef({ min, max, aspect: 1 })
  latest.current = { min, max, aspect: size.width / Math.max(1, size.height) }
  const ready = controls !== null
  useEffect(() => {
    const { min: lo, max: hi, aspect } = latest.current
    const frame = mapCameraFrame(VIEW_DIR, lo, hi, FOV, aspect)
    camera.position.set(...frame.position)
    if (controls) {
      controls.target.set(...frame.target)
      controls.update()
    } else camera.lookAt(...frame.target)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- deliberately only on view / size / controls arrival
  }, [camera, viewKey, ready, size.width, size.height])
  useFrame(() => {
    const d = camera.position.distanceTo(controls?.target ?? scratch.set(0, 0, 0))
    const near = Math.max(d / 2000, radius * 1e-7)
    const far = d + radius * 6
    if (camera.near !== near || camera.far !== far) {
      camera.near = near
      camera.far = far
      camera.updateProjectionMatrix()
    }
  })
  return null
}

/** The polar grid on the ecliptic with its distance rings labelled in the view's unit. */
function PolarGrid({ extent, unit }: { extent: number; unit: string }): React.JSX.Element {
  const htmlTarget = useHtmlTarget()
  const { radii } = useMemo(() => gridRings(extent), [extent])
  const geometry = useGeometry(() => lineGeometry(polarGridSegments(radii)), [radii])
  return (
    <group name="polar-grid">
      <lineSegments geometry={geometry} name="grid-lines" raycast={noRaycast}>
        <lineBasicMaterial color={GRID} transparent opacity={0.7} depthWrite={false} />
      </lineSegments>
      {radii.map((r) => (
        <Html key={r} portal={htmlTarget} position={[0, 0, -r]} center pointerEvents="none" zIndexRange={[5, 0]}>
          <span className="map-grid-label">
            {fmt(r)} {unit}
          </span>
        </Html>
      ))}
    </group>
  )
}

/** A faint ring: a planet around its star, a moon around its planet. */
function OrbitRing({ name, center, radius }: { name: string; center: V3; radius: number }): React.JSX.Element {
  const geometry = useGeometry(() => lineGeometry(orbitRing(center, radius)), [center[0], center[1], center[2], radius])
  return (
    <lineLoop geometry={geometry} name={name} raycast={noRaycast}>
      <lineBasicMaterial color={ORBIT} transparent opacity={0.55} depthWrite={false} />
    </lineLoop>
  )
}

interface WorldBody extends MapBody {
  world: V3
  r: number
}

/** A matte sphere with light lat/long lines, a dashed outline when its position is estimated. */
function BodyView({ body, mode, latLong, onFocus }: { body: WorldBody; mode: MapView['mode']; latLong: BufferGeometry; onFocus?: (id: string) => void }): React.JSX.Element {
  const group = useRef<Group>(null)
  const outline = useRef<Group>(null)
  const camera = useThree((s) => s.camera)
  const minPx = minBodyPx(body.kind, mode)
  useScreenScale((perPx) => {
    group.current?.scale.setScalar(Math.max(body.r, minPx * perPx(body.world), 1e-9))
    outline.current?.quaternion.copy(camera.quaternion)
  })
  const star = body.kind === 'star'
  const focusable = body.kind === 'planet' || body.kind === 'moon'
  const ring = useGeometry(() => lineGeometry(orbitRing([0, 0, 0], 1.2, 64)), [])
  return (
    <group ref={group} position={body.world}>
      <mesh
        name={`body:${body.id}`}
        onDoubleClick={(e: ThreeEvent<MouseEvent>) => {
          if (!focusable) return
          e.stopPropagation()
          onFocus?.(body.id)
        }}
      >
        <sphereGeometry args={[1, 32, 16]} />
        {star ? (
          <meshBasicMaterial color={STAR} />
        ) : (
          <meshStandardMaterial color={body.kind === 'jumppoint' ? STEEL : bodyTone(body.id)} roughness={1} metalness={0} />
        )}
      </mesh>
      {!star && (
        <lineSegments geometry={latLong} name="lat-long" raycast={noRaycast} scale={1.003}>
          <lineBasicMaterial color={BONE} transparent opacity={0.18} depthWrite={false} />
        </lineSegments>
      )}
      {body.approx && (
        <group ref={outline}>
          <lineLoop
            geometry={ring}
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
  )
}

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

interface WorldMarker {
  id: string
  world: V3
  color: string
  stop: boolean
  stopNumbers: number[]
}

/**
 * Every place as one instanced chamfered square facing the camera at a constant pixel size, a drop
 * line to the ecliptic, and the numbered badge of each stop. An invisible, larger instanced square
 * under each takes the clicks (a finger-sized target).
 */
function Markers({ markers, selectedStop, onSelectStop }: { markers: WorldMarker[]; selectedStop: number | null; onSelectStop?: (n: number) => void }): React.JSX.Element {
  const htmlTarget = useHtmlTarget()
  const camera = useThree((s) => s.camera)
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
  useScreenScale((perPx) => {
    for (const [mesh, size] of [[visual.current, null], [hits.current, HIT_PX]] as [InstancedMesh | null, number | null][]) {
      if (!mesh) continue
      markers.forEach((m, i) => {
        dummy.position.set(...m.world)
        dummy.quaternion.copy(camera.quaternion)
        dummy.scale.setScalar((size ?? (m.stop ? STOP_PX : PLACE_PX)) * perPx(m.world))
        dummy.updateMatrix()
        mesh.setMatrixAt(i, dummy.matrix)
      })
      mesh.instanceMatrix.needsUpdate = true
      // the pick test and culling read the bounding sphere, which the moved instances made stale
      mesh.computeBoundingSphere()
    }
  })
  const onClick = (e: ThreeEvent<MouseEvent>): void => {
    if ((e.delta ?? 0) > CLICK_SLOP) return
    const m = e.instanceId === undefined ? undefined : markers[e.instanceId]
    if (!m || m.stopNumbers.length === 0) return
    e.stopPropagation()
    onSelectStop?.(m.stopNumbers[0]!)
  }
  return (
    <group name="marker-layer">
      <lineSegments geometry={drops} name="drop-lines" raycast={noRaycast}>
        <lineBasicMaterial color={STEEL} transparent opacity={0.6} depthWrite={false} />
      </lineSegments>
      <instancedMesh key={`v${markers.length}`} ref={visual} args={[square, undefined, markers.length]} name="markers" raycast={noRaycast} frustumCulled={false}>
        <meshBasicMaterial />
      </instancedMesh>
      <instancedMesh key={`h${markers.length}`} ref={hits} args={[square, undefined, markers.length]} name="marker-hits" onClick={onClick} frustumCulled={false}>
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
    </group>
  )
}

/** An arrow glyph at a gateway the route leaves or enters by, pointing out of the system. */
function ExitArrow({ id, world, star }: { id: string; world: V3; star: V3 }): React.JSX.Element {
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
      <mesh raycast={noRaycast}>
        <coneGeometry args={[0.45, 1, 3]} />
        <meshBasicMaterial color={BONE} />
      </mesh>
    </group>
  )
}

/** ALL view: dashed jump lanes labelled JUMP between the clusters, and each cluster's summary tag above it. */
function Lanes({ model, unit }: { model: MapModel; unit: number }): React.JSX.Element {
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
        // a cluster spans about CLUSTER_SIZE / UNIT_M.all = 10 units: the tag sits just beyond its north edge
        return (
          <Html key={c.system} portal={htmlTarget} position={[o[0], o[1], o[2] - 13]} center pointerEvents="none" zIndexRange={[15, 5]}>
            <span className="map-cluster-tag">{c.summary}</span>
          </Html>
        )
      })}
    </group>
  )
}

interface LabelItem {
  id: string
  text: string
  world: V3
  priority: number
}

/** Place and body names, culled every frame so none sits within LABEL_MIN_PX of a higher-priority one. */
function Labels({ items }: { items: LabelItem[] }): React.JSX.Element {
  const htmlTarget = useHtmlTarget()
  const camera = useThree((s) => s.camera)
  const size = useThree((s) => s.size)
  const invalidate = useThree((s) => s.invalidate)
  // before the first frame: the stops only
  const [shown, setShown] = useState<Set<string>>(() => new Set(items.filter((i) => i.priority >= 5).map((i) => i.id)))
  const last = useRef('')
  useFrame(() => {
    const onScreen = items.flatMap((it) => {
      const v = scratch.set(...it.world).project(camera)
      if (v.z > 1 || Math.abs(v.x) > 1.2 || Math.abs(v.y) > 1.2) return []
      return [{ id: it.id, priority: it.priority, screen: [((v.x + 1) / 2) * size.width, ((1 - v.y) / 2) * size.height] as [number, number] }]
    })
    const keep = cullLabels(onScreen, LABEL_MIN_PX)
    const key = [...keep].sort().join('|')
    if (key === last.current) return
    last.current = key
    setShown(keep)
    // a label that just mounted is positioned on the next frame
    invalidate()
  })
  return (
    <group name="labels">
      {items
        .filter((it) => shown.has(it.id))
        .map((it) => (
          <Html key={it.id} portal={htmlTarget} position={it.world} pointerEvents="none" zIndexRange={[15, 5]}>
            <span className={`map-label${it.priority >= 5 ? ' stop' : ''}`}>{it.text}</span>
          </Html>
        ))}
    </group>
  )
}

/** Everything inside the canvas: grid, orbits, bodies, markers, route, exits, labels and the controls. */
export function MapScene({ model, view, selectedStop = null, onSelectStop, onFocus, htmlTarget }: MapSceneProps): React.JSX.Element {
  const unit = UNIT_M[view.mode]
  const camera = useThree((s) => s.camera)
  const controls = useRef<OrbitHandle | null>(null)
  const latLong = useGeometry(() => lineGeometry(latLongSegments()), [])

  const bodies: WorldBody[] = useMemo(() => model.bodies.map((b) => ({ ...b, world: toWorld(b.pos, unit), r: b.radius / unit })), [model.bodies, unit])
  const stars = bodies.filter((b) => b.kind === 'star')
  const nearestStar = (p: V3): V3 =>
    stars.reduce<V3 | null>((best, s) => (!best || Math.hypot(p[0] - s.world[0], p[2] - s.world[2]) < Math.hypot(p[0] - best[0], p[2] - best[2]) ? s.world : best), null) ?? [0, 0, 0]
  const markers: WorldMarker[] = useMemo(
    () =>
      model.markers.map((m) => ({
        id: m.locationId,
        world: toWorld(m.pos, unit),
        color: m.color ?? STEEL,
        stop: m.stopNumbers.length > 0,
        stopNumbers: m.stopNumbers
      })),
    [model.markers, unit]
  )
  const { min, max } = useMemo(() => worldBounds(model.bounds, unit), [model.bounds, unit])
  const radius = Math.max(Math.hypot(max[0] - min[0], max[1] - min[1], max[2] - min[2]) / 2, 1)
  // the grid reaches the farthest corner of the bounds from the view's centre (the star, or the focused body)
  const extent = Math.max(...[min[0], max[0]].flatMap((x) => [min[2], max[2]].map((z) => Math.hypot(x, z))), 1)
  // the controls' target stays within the bounds and a margin around them
  const margin = Math.max(radius * 0.25, 1)
  const lo: V3 = [min[0] - margin, min[1] - margin, min[2] - margin]
  const hi: V3 = [max[0] + margin, max[1] + margin, max[2] + margin]
  const clampTarget = (): void => {
    const c = controls.current
    if (!c) return
    const t = c.target
    const [x, y, z] = clampToBox([t.x, t.y, t.z], lo, hi)
    if (x === t.x && y === t.y && z === t.z) return
    // move the camera with the target, so a clamped pan stops instead of turning the view
    camera.position.add(scratch.set(x - t.x, y - t.y, z - t.z))
    t.set(x, y, z)
  }

  const labels: LabelItem[] = [
    ...model.markers.map((m, i) => ({
      id: `m:${m.locationId}`,
      text: m.name,
      world: markers[i]!.world,
      priority: m.stopNumbers.length > 0 ? 5 : m.kind === 'gateway' ? 2 : 1
    })),
    ...bodies
      .filter((b) => b.kind !== 'jumppoint' || view.mode !== 'all')
      .map((b) => ({ id: `b:${b.id}`, text: b.name, world: b.world, priority: b.kind === 'star' || b.kind === 'planet' ? 3 : b.kind === 'jumppoint' ? 1 : 0 }))
  ]
  const route = model.routeSegments.flatMap((s) => [toWorld(s.from, unit), toWorld(s.to, unit)])
  const viewKey = view.mode === 'all' ? 'all' : view.mode === 'focus' ? `focus:${view.system}:${view.bodyId}` : `system:${view.system}`

  return (
    <HtmlTarget.Provider value={htmlTarget}>
      <OrbitControls
        ref={controls as never}
        makeDefault
        enableDamping={false}
        mouseButtons={{ LEFT: MOUSE.PAN, MIDDLE: MOUSE.DOLLY, RIGHT: MOUSE.ROTATE }}
        touches={{ ONE: TOUCH.PAN, TWO: TOUCH.DOLLY_ROTATE }}
        zoomToCursor
        // pan slides over the ecliptic, like a map
        screenSpacePanning={false}
        minDistance={radius / 5000}
        maxDistance={radius * 8}
        onChange={clampTarget}
      />
      <CameraRig viewKey={viewKey} min={min} max={max} radius={radius} />
      <ambientLight intensity={0.9} />
      <directionalLight position={[0.5, 1, 0.3]} intensity={1.4} />
      {view.mode !== 'all' && <PolarGrid extent={extent} unit={GRID_UNIT[view.mode]} />}
      {bodies.map((b) => {
        if (b.kind === 'planet') {
          const star = stars.length > 0 ? nearestStar(b.world) : null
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
      {bodies.map((b) => (
        <BodyView key={b.id} body={b} mode={view.mode} latLong={latLong} onFocus={onFocus} />
      ))}
      {route.length > 0 && <Line name="route" points={route} segments color={ROUTE} lineWidth={3} raycast={noRaycast} />}
      <Markers markers={markers} selectedStop={selectedStop} onSelectStop={onSelectStop} />
      {model.exits.map((x) => {
        const world = toWorld(x.pos, unit)
        return <ExitArrow key={x.gatewayId} id={x.gatewayId} world={world} star={nearestStar(world)} />
      })}
      <Lanes model={model} unit={unit} />
      <Labels items={labels} />
    </HtmlTarget.Provider>
  )
}

/** The 3D route map: one system, a focused body, or every system; pan/rotate/zoom, click a stop, double-click a body. */
export default function MapCanvas(props: MapCanvasProps): React.JSX.Element {
  // the HTML labels' one element: set before the canvas renders its scene, never moved
  const wrapper = useRef<HTMLDivElement>(null)
  return (
    // right-drag rotates: the browser menu must not open over the map
    <div className="map-canvas" ref={wrapper} onContextMenu={(e) => e.preventDefault()}>
      <Canvas dpr={[1, 2]} gl={{ antialias: true }} camera={{ fov: FOV, position: [0, 80, 100], near: 0.01, far: 1000 }} frameloop="demand">
        <MapScene {...props} htmlTarget={wrapper} />
      </Canvas>
    </div>
  )
}
