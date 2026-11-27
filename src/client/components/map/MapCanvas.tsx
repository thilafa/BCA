import { Canvas, useThree } from '@react-three/fiber'
import { useEffect, useImperativeHandle, useMemo, useRef, useState, type ReactNode, type Ref, type RefObject } from 'react'
import type { SystemId } from '@core/data/reference'
import { SphereGeometry, type Camera, type Scene } from 'three'
import { HtmlTarget } from '../hold/htmlTarget'
import { MapLoading } from './MapLoading'
import { GRID_UNIT, UNIT_M, inflateCap, latLongSegments, orbitRing, toWorld, worldBounds, type V3 } from './mapGeometry'
import { markerLook } from './mapKinds'
import { zoomScale, zoomSubjectsOf, zoomToDistance, type ZoomSubject } from './mapZoom'
import type { MapMarker, MapModel, MapView } from './mapModel'
import { BodyView, OrbitRings, type BodyGeometries } from './scene/Bodies'
import { CameraRig, MapControls, type Flight, type IssuedCommand, type MapCommands, type ViewCommand } from './scene/Camera'
import { FOV, ORIGIN, lineGeometry, sharedGeometry, type OrbitHandle, type WorldBody, type WorldMarker } from './scene/kit'
import { Labels, PolarGrid, type LabelItem } from './scene/Labels'
import { DoneMark, Markers, StartBadge } from './scene/Markers'
import { ExitArrow, FlownTrail, Lanes, RouteLine, StartLeg } from './scene/RouteLines'
import { useMapTargets } from './scene/Targets'
import { onContextLost } from './webgl'

/** the unit geometries every body draws with, built once for the app's life (kit.sharedGeometry) */
const sharedBodyGeometries = (): BodyGeometries => ({
  sphere: sharedGeometry('sphere', () => new SphereGeometry(1, 32, 16)),
  pick: sharedGeometry('pick-sphere', () => new SphereGeometry(1, 12, 8)),
  latLong: sharedGeometry('lat-long', () => lineGeometry(latLongSegments())),
  ring: sharedGeometry('approx-ring', () => lineGeometry(orbitRing([0, 0, 0], 1.2, 64)))
})

export interface MapCanvasProps {
  model: MapModel
  view: MapView
  /** 1-based plan position of the selected stop: its badge gets the cyan ring */
  selectedStop?: number | null
  /** a stop marker was clicked: its first stop number (1-based plan position) */
  onSelectStop?: (stopNumber: number) => void
  /** a planet or moon was double-clicked (or its FOCUS chip pressed) */
  onFocus?: (bodyId: string) => void
  /** the selected stop's waypoint card (DOM), anchored at its marker */
  card?: ReactNode
  /** the tooltip of a place without a stop, shown on mouse hover or a tap */
  placeTooltip?: (marker: MapMarker) => ReactNode
  /** a system cluster was clicked in ALL view */
  onOpenSystem?: (system: SystemId) => void
  /** the browser took the WebGL context away: the owner shows the 2D chart instead */
  onContextLost?: () => void
  /** the view commands: FIT ROUTE, RESET VIEW, frame a stop */
  ref?: Ref<MapCommands>
}

export type { MapCommands }

export interface MapSceneProps extends MapCanvasProps {
  /** the element every HTML label attaches to (see hold/htmlTarget); the canvas wrapper */
  htmlTarget?: RefObject<HTMLElement | null>
}

const viewKeyOf = (view: MapView): string => (view.mode === 'all' ? 'all' : view.mode === 'focus' ? `focus:${view.system}:${view.bodyId}` : `system:${view.system}`)

/** Everything inside the canvas: grid, orbits, bodies, markers, route, exits, labels and the controls. */
export function MapScene({ model, view, selectedStop = null, onSelectStop, onFocus, onOpenSystem, card, placeTooltip, ref, htmlTarget }: MapSceneProps): React.JSX.Element {
  const unit = UNIT_M[view.mode]
  const camera = useThree((s) => s.camera)
  const controls = useThree((s) => s.controls) as OrbitHandle | null
  const geometries = sharedBodyGeometries()

  const markers: WorldMarker[] = useMemo(
    () =>
      model.markers.map((m) => ({
        id: m.locationId,
        name: m.name,
        world: toWorld(m.pos, unit),
        kind: m.kind,
        color: markerLook({ kind: m.kind, color: m.color, stop: m.stopNumbers.length > 0 }).color,
        stop: m.stopNumbers.length > 0,
        stopNumbers: m.stopNumbers,
        approx: m.approx,
        body: m.body
      })),
    [model.markers, unit]
  )
  const bodies: WorldBody[] = useMemo(() => {
    const places = markers.map((m) => m.world)
    return model.bodies.map((b) => {
      const world = toWorld(b.pos, unit)
      const r = b.radius / unit
      // inflation never swallows the stations around a moon (focus is true scale: nothing to cap); a planet
      // keeps its least size whatever is near (§11: it reads as a sand sphere at every zoom; the places are
      // drawn over it)
      return { ...b, world, r, cap: view.mode === 'focus' || b.kind === 'planet' ? Infinity : inflateCap(world, r, places) }
    })
  }, [model.bodies, markers, unit, view.mode])
  const stars = bodies.filter((b) => b.kind === 'star')
  const nearestStar = (p: V3): V3 | null =>
    stars.reduce<V3 | null>((best, s) => (!best || Math.hypot(p[0] - s.world[0], p[2] - s.world[2]) < Math.hypot(p[0] - best[0], p[2] - best[2]) ? s.world : best), null)
  const exits = useMemo(() => model.exits.map((x) => ({ id: x.gatewayId, world: toWorld(x.pos, unit) })), [model.exits, unit])

  const viewKey = viewKeyOf(view)
  // ---- view commands: kept until the rig applies them (a framed stop may wait for the next view)
  const [command, setCommand] = useState<IssuedCommand | null>(null)
  const latestViewKey = useRef(viewKey)
  latestViewKey.current = viewKey
  useImperativeHandle(ref, (): MapCommands => {
    const issue = (c: ViewCommand): void => setCommand({ command: c, viewKey: latestViewKey.current })
    return {
      fitRoute: () => issue({ kind: 'route' }),
      resetView: () => issue({ kind: 'reset' }),
      frameStop: (stop) => issue({ kind: 'stop', stop }),
      zoomToPlace: (locationId) => zoomToPlace.current(locationId)
    }
  }, [])
  // ---- FOCUS: the camera flies from where it is into the body's focus view
  const [flight, setFlight] = useState<Flight | null>(null)
  const focusBody = (bodyId: string): void => {
    const b = bodies.find((x) => x.id === bodyId)
    if (!b) return
    if (view.mode === 'focus' && view.bodyId === bodyId) {
      // already there: back to its opening frame
      setCommand({ command: { kind: 'reset' }, viewKey })
      return
    }
    // ALL is schematic (no true distances): its flight starts from afar along the view's own direction (M6)
    if (view.mode === 'all') setFlight({ bodyId, from: null, at: performance.now() })
    else {
      const look = controls?.target ?? null
      const rel = (p: { x: number; y: number; z: number }): V3 => [(p.x - b.world[0]) * unit, (p.y - b.world[1]) * unit, (p.z - b.world[2]) * unit]
      setFlight({ bodyId, from: { position: rel(camera.position), target: look ? rel(look) : [0, 0, 0] }, at: performance.now() })
    }
    onFocus?.(bodyId)
  }
  // ---- §11: a card row zooms to its place (a short flight; the view and its units stay): a station or
  // gateway at its marker, a surface place at its planet or moon
  const zoomToPlace = useRef<(locationId: string) => void>(() => {})
  zoomToPlace.current = (locationId) => {
    const m = markers.find((x) => x.id === locationId && x.kind !== 'outpost')
    const host = m ? undefined : model.bodies.find((b) => b.outposts.some((o) => o.locationId === locationId))
    const b = host && bodies.find((x) => x.id === host.id)
    const subject: ZoomSubject | null = m ? { id: m.id, world: m.world, r: 0 } : b ? { id: b.id, world: b.world, r: b.r } : null
    if (subject) setCommand({ command: { kind: 'zoom', world: subject.world, distance: zoomToDistance(subject, scale) }, viewKey: latestViewKey.current })
  }
  // ---- the floating origin of the drawn positions (mapZoom): a new view starts at its own origin
  const [rebased, setRebased] = useState<{ viewKey: string; origin: V3 }>({ viewKey, origin: ORIGIN })
  const origin = rebased.viewKey === viewKey ? rebased.origin : ORIGIN
  // the selected stop's card: a card of the same place goes on its other side
  const cardMarker = card && selectedStop !== null ? markers.find((m) => m.stopNumbers.includes(selectedStop)) : undefined
  const targets = useMapTargets({
    model,
    bodies,
    markers,
    viewKey,
    onSelectStop,
    onFocus: focusBody,
    onZoomTo: (locationId) => zoomToPlace.current(locationId),
    placeTooltip: placeTooltip && ((i) => placeTooltip(model.markers[i]!)),
    stopCardAt: cardMarker?.world ?? null,
    selectedStop,
    htmlTarget
  })
  const { min, max } = useMemo(() => worldBounds(model.bounds, unit), [model.bounds, unit])
  const radius = Math.max(Math.hypot(max[0] - min[0], max[1] - min[1], max[2] - min[2]) / 2, 1)
  // §11: the view's least zoom distances (in the schematic ALL view a place keeps its old one)
  const scale = useMemo(() => zoomScale(view.mode === 'all' ? null : unit, radius), [view.mode, unit, radius])
  // the grid reaches the farthest corner of the bounds from the view's centre (the star, or the focused body)
  const extent = Math.max(...[min[0], max[0]].flatMap((x) => [min[2], max[2]].map((z) => Math.hypot(x, z))), 1)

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
  const route = useMemo(() => model.routeSegments.flatMap((s) => [toWorld(s.from, unit), toWorld(s.to, unit)]), [model.routeSegments, unit])
  // Polish 3: the START badge and its dashed leg to stop 1; FIT ROUTE frames them with the route
  const startWorld = useMemo(() => (model.start ? toWorld(model.start.pos, unit) : null), [model.start, unit])
  const startLeg = useMemo(() => (model.startSegments ?? []).flatMap((s) => [toWorld(s.from, unit), toWorld(s.to, unit)]), [model.startSegments, unit])
  const fitPoints = useMemo(() => [...route, ...startLeg, ...(startWorld ? [startWorld] : [])], [route, startLeg, startWorld])
  // Polish 4: the flown trail and the done checks (FIT ROUTE frames the route ahead, not the trail)
  const trail = useMemo(() => (model.trail ?? []).flatMap((s) => [toWorld(s.from, unit), toWorld(s.to, unit)]), [model.trail, unit])
  const done = useMemo(() => (model.done ?? []).map((d) => ({ id: d.locationId, world: toWorld(d.pos, unit), name: d.name })), [model.done, unit])
  // §11: what a wheel or pinch zoom closes in on: every body (its true radius), every station and gateway
  const zoomSubjects = useMemo(() => zoomSubjectsOf(bodies, markers), [bodies, markers])
  const guards = useMemo(() => zoomSubjects.filter((s) => s.r > 0), [zoomSubjects])

  return (
    <HtmlTarget.Provider value={htmlTarget}>
      <MapControls min={min} max={max} radius={radius} subjects={zoomSubjects} scale={scale} />
      <CameraRig
        viewKey={viewKey}
        min={min}
        max={max}
        radius={radius}
        markers={markers}
        route={fitPoints}
        command={command}
        onCommandDone={() => setCommand(null)}
        unit={unit}
        flight={flight}
        onFlightDone={() => setFlight(null)}
        bodies={guards}
        origin={origin}
        onRebase={(o) => setRebased({ viewKey, origin: o })}
      />
      <ambientLight intensity={0.9} />
      <directionalLight position={[0.5, 1, 0.3]} intensity={1.4} />
      {view.mode !== 'all' && <PolarGrid extent={extent} unit={GRID_UNIT[view.mode]} />}
      <OrbitRings bodies={bodies} nearestStar={nearestStar} />
      {bodies.map((b) => (
        <BodyView key={b.id} body={b} mode={view.mode} geometries={geometries} events={targets.events} />
      ))}
      <FlownTrail points={trail} origin={origin} />
      <RouteLine points={route} origin={origin} />
      <StartLeg points={startLeg} origin={origin} />
      <Markers markers={markers} selectedStop={selectedStop} card={card} events={targets.events} origin={origin} />
      {startWorld && model.start && <StartBadge world={startWorld} name={model.start.name} />}
      {done.map((d) => (
        <DoneMark key={d.id} world={d.world} name={d.name} />
      ))}
      {exits.map((x) => (
        <ExitArrow key={x.id} id={x.id} world={x.world} star={nearestStar(x.world) ?? [0, 0, 0]} />
      ))}
      {targets.card}
      <Lanes model={model} unit={unit} onOpenSystem={onOpenSystem} />
      <Labels items={labels} />
    </HtmlTarget.Provider>
  )
}

/** The 3D route map: one system, a focused body, or every system; pan/rotate/zoom, click a stop, double-click a body. */
export default function MapCanvas(props: MapCanvasProps): React.JSX.Element {
  // the canvas is created once: the latest callback is read when the context is lost
  const lost = useRef(props.onContextLost)
  lost.current = props.onContextLost
  // listened to while the map is mounted: R3F's own teardown force-loses the context of the canvas it
  // leaves (unmountComponentAtNode), which is no loss to report; a late event is ignored too
  const [canvas, setCanvas] = useState<HTMLCanvasElement | null>(null)
  const alive = useRef(false)
  useEffect(() => {
    if (!canvas) return
    alive.current = true
    const stop = onContextLost(canvas, () => alive.current && lost.current?.())
    return () => {
      alive.current = false
      stop()
    }
  }, [canvas])
  // the HTML labels' one element: set before the canvas renders its scene, never moved
  const wrapper = useRef<HTMLDivElement>(null)
  // nothing is drawn until the shaders are compiled (see ShaderWarmup)
  const [warm, setWarm] = useState(false)
  return (
    // right-drag rotates: the browser menu must not open over the map
    <div className="map-canvas" ref={wrapper} onContextMenu={(e) => e.preventDefault()}>
      <Canvas
        dpr={[1, 2]}
        gl={{ antialias: true }}
        onCreated={({ gl }) => setCanvas(gl.domElement)}
        camera={{ fov: FOV, position: [0, 80, 100], near: 0.01, far: 1000 }}
        frameloop={warm ? 'demand' : 'never'}
      >
        <MapScene {...props} htmlTarget={wrapper} />
        <ShaderWarmup warm={warm} onWarm={() => setWarm(true)} />
      </Canvas>
      {!warm && <MapLoading over />}
    </div>
  )
}

interface AsyncCompiler {
  compileAsync?: (scene: Scene, camera: Camera) => Promise<unknown>
}

/**
 * The first frame of a new scene compiles every shader program, which can hold the main thread for
 * seconds on some drivers. The canvas starts with no frame loop; this compiles the scene's programs
 * with `compileAsync` (the driver compiles in parallel where it has KHR_parallel_shader_compile, and
 * the page stays responsive), then lets the loop draw. Without it the scene simply draws at once.
 */
export function ShaderWarmup({ warm, onWarm }: { warm: boolean; onWarm: () => void }): null {
  const gl = useThree((s) => s.gl) as unknown as AsyncCompiler
  const scene = useThree((s) => s.scene)
  const camera = useThree((s) => s.camera)
  const invalidate = useThree((s) => s.invalidate)
  const done = useRef(onWarm)
  done.current = onWarm
  useEffect(() => {
    let live = true
    const finish = (): void => void (live && done.current())
    // after the scene's own effects: every object is in place
    const id = setTimeout(() => {
      if (typeof gl.compileAsync !== 'function') return finish()
      gl.compileAsync(scene, camera).then(finish, finish)
    }, 0)
    return () => {
      live = false
      clearTimeout(id)
    }
  }, [gl, scene, camera])
  // the loop now draws on demand: the first frame
  useEffect(() => {
    if (warm) invalidate()
  }, [warm, invalidate])
  return null
}
