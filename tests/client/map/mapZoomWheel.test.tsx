// Polish 1 §11, fix rounds 2–3: the deep zoom through the real wiring. The real three OrbitControls
// (through drei, as MapCanvas mounts it) on the scene's canvas, driven by real wheel and touch pointer
// events, over the real Stanton data and a seeded route. Only the DOM overlays (Html, Line) are stubbed.
// - 200 wheel ticks at ArcCorp's screen position reach its neighbourhood (2–3 radii) and split it into
//   its stations, with no FOCUS.
// - The camera never enters a planet: three moves the camera along the cursor's ray (or a pinch's
//   midpoint ray), which is not the line to the orbit target when the cursor is off the view's centre.
// - A card row's flight never passes through a planet on its way.
import { useThree } from '@react-three/fiber'
import ReactThreeTestRenderer from '@react-three/test-renderer'
import { createRef } from 'react'
import { Vector3, type PerspectiveCamera } from 'three'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Body } from '@core/data/bodies'
import { normalizeLocations } from '@core/data/reference'
import type { PlanStop, PlanView } from '@core/plan/buildPlan'
import { UNIT_M, toWorld, worldPerPixel } from '../../../src/client/components/map/mapGeometry'
import { buildTargetTree, resolveSplits, type Splits } from '../../../src/client/components/map/mapLevels'
import { buildMapModel, type MapView } from '../../../src/client/components/map/mapModel'
import { MapScene, type MapCommands } from '../../../src/client/components/map/MapCanvas'
import { CLEAR_RADII } from '../../../src/client/components/map/mapZoom'
import { FLY_MS, ZOOM_SPEED } from '../../../src/client/components/map/scene/Camera'
import bodiesJson from '../../../data/reference/bodies.json?raw'
import locationsJson from '../../../data/reference/locations.json?raw'

// the test renderer's CJS build require()s three, which logs a one-off deprecation warning
vi.hoisted(() => {
  ;(globalThis as unknown as { process: { noDeprecation: boolean } }).process.noDeprecation = true
})

// the real OrbitControls; only the DOM overlays are stand-ins
vi.mock('@react-three/drei', async (orig) => ({ ...(await orig<object>()), Html: () => null, Line: () => null }))

const W = 1280
const H = 800
const locations = normalizeLocations((JSON.parse(locationsJson) as { locations: unknown }).locations)
const bodies = (JSON.parse(bodiesJson) as { bodies: Body[] }).bodies
const idOf = (name: string): string => locations.find((l) => l.name === name)!.id
const stopAt = (locationId: string): PlanStop => ({
  locationId,
  picks: [],
  drops: [],
  loadAfter: 0,
  loadRange: { min: 0, max: 0 },
  mayNotFit: false,
  loadPct: 0,
  hasElevator: true,
  legGm: 1,
  flags: []
})
const ROUTE = ['Area18', 'Baijini Point', 'Lorville', 'Port Tressler', 'Orison']
const plan = { stops: ROUTE.map((n) => stopAt(idOf(n))), stopCount: ROUTE.length } as unknown as PlanView
const view: MapView = { mode: 'system', system: 'stanton' }
const model = buildMapModel(plan, locations, bodies, view)
const GM = UNIT_M.system
/** every planet and moon of the view, in world units */
const spheres = model.bodies.filter((b) => b.kind === 'planet' || b.kind === 'moon').map((b) => ({ id: b.id, centre: new Vector3(...toWorld(b.pos, GM)), r: b.radius / GM }))
const sphereOf = (id: string) => spheres.find((s) => s.id === id)!

/** the least distance from the straight move a → b to `c`: a step of the camera that jumps through a planet counts */
function passDistance(a: Vector3, b: Vector3, c: Vector3): number {
  const ab = b.clone().sub(a)
  const len2 = ab.lengthSq()
  const t = len2 > 0 ? Math.min(1, Math.max(0, c.clone().sub(a).dot(ab) / len2)) : 0
  return a.clone().addScaledVector(ab, t).distanceTo(c)
}
/** a hair under the clearance: rounding at the stop */
const CLEAR = CLEAR_RADII * (1 - 1e-4)

interface Controls {
  target: Vector3
  update: () => void
}
const probe = {
  camera: null as PerspectiveCamera | null,
  canvas: null as HTMLCanvasElement | null,
  controls: null as Controls | null,
  get: null as null | (() => { internal: { frames: number }; setFrameloop: (f: 'demand') => void })
}
function Probe(): null {
  probe.get = useThree((s) => s.get) as unknown as typeof probe.get
  probe.camera = useThree((s) => s.camera) as PerspectiveCamera
  probe.canvas = useThree((s) => s.gl.domElement) as HTMLCanvasElement
  probe.controls = useThree((s) => s.controls) as Controls | null
  return null
}

let mounted: { unmount: () => Promise<void> } | null = null
const detach: (() => void)[] = []
afterEach(async () => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  await mounted?.unmount()
  mounted = null
  for (const d of detach.splice(0)) d()
})

async function mount({ w = W, h = H }: { w?: number; h?: number } = {}) {
  const commands = createRef<MapCommands>()
  const r = await ReactThreeTestRenderer.create(
    <>
      <MapScene model={model} view={view} ref={commands} />
      <Probe />
    </>,
    { width: w, height: h }
  )
  mounted = r
  const canvas = probe.canvas!
  // in the page, as in the browser: r3f's wrapper div around the canvas, the div is where three listens
  const wrapper = document.createElement('div')
  wrapper.appendChild(canvas)
  document.body.appendChild(wrapper)
  detach.push(() => wrapper.remove())
  // jsdom lays nothing out: the canvas is the whole 1280 × 800 view; pointer capture is a no-op
  canvas.getBoundingClientRect = () => ({ left: 0, top: 0, right: w, bottom: h, width: w, height: h, x: 0, y: 0, toJSON: () => ({}) }) as DOMRect
  Object.defineProperty(canvas, 'clientWidth', { value: w, configurable: true })
  Object.defineProperty(canvas, 'clientHeight', { value: h, configurable: true })
  canvas.setPointerCapture = () => {}
  canvas.releasePointerCapture = () => {}
  await r.advanceFrames(3, 16)
  expect(probe.controls, 'the real OrbitControls are mounted').not.toBeNull()
  const camera = probe.camera!
  /** a world point's position on the canvas */
  const screenOf = (p: Vector3): { clientX: number; clientY: number } => {
    camera.updateMatrixWorld()
    const v = p.clone().project(camera)
    return { clientX: ((v.x + 1) / 2) * w, clientY: ((1 - v.y) / 2) * h }
  }
  /** the camera's least distance to any planet or moon's centre, in its radii */
  const nearestRadii = (): { id: string; radii: number } =>
    spheres.reduce((best, s) => {
      const radii = camera.position.distanceTo(s.centre) / s.r
      return radii < best.radii ? { id: s.id, radii } : best
    }, { id: '', radii: Infinity })
  /** put the camera and the orbit target by hand (as a pan or rotate would leave them) */
  const pose = async (position: Vector3, target: Vector3): Promise<void> => {
    camera.position.copy(position)
    probe.controls!.target.copy(target)
    // as the rig does before it frames: the least distance never pushes a posed camera back
    ;(probe.controls as unknown as { minDistance: number }).minDistance = 0
    probe.controls!.update()
    await r.advanceFrames(1, 16)
  }
  const wheel = async (at: { clientX: number; clientY: number }): Promise<void> => {
    canvas.dispatchEvent(new WheelEvent('wheel', { deltaY: -100, deltaMode: 0, bubbles: true, cancelable: true, ...at }))
    await r.advanceFrames(1, 16)
  }
  const touch = (type: string, pointerId: number, clientX: number, clientY: number): void => {
    const target = type === 'pointerdown' ? canvas : canvas.ownerDocument
    const e = new PointerEvent(type, { pointerId, pointerType: 'touch', clientX, clientY, bubbles: true, cancelable: true, isPrimary: pointerId === 1 })
    // jsdom has no page coordinates; three's touch handling reads them (no scroll here: page = client)
    Object.defineProperty(e, 'pageX', { value: clientX })
    Object.defineProperty(e, 'pageY', { value: clientY })
    target.dispatchEvent(e)
  }
  return { r, camera, canvas, commands, screenOf, nearestRadii, pose, wheel, touch }
}

/** the zoom levels the scene's targets would resolve from where the camera is (mapLevels, as Targets runs it) */
function splitsAt(camera: Vector3, h = H): Splits {
  const tree = buildTargetTree(
    model.bodies.map((b) => ({ id: b.id, kind: b.kind, parent: b.parent, world: toWorld(b.pos, GM), r: b.radius / GM })),
    model.markers.map((m) => ({ id: m.locationId, world: toWorld(m.pos, GM), body: m.body, stop: m.stopNumbers.length > 0 }))
  )
  let splits: Splits = new Map()
  for (let i = 0; i < 2; i++) splits = resolveSplits(tree, (p) => worldPerPixel(camera.distanceTo(new Vector3(...p)), 45, h), splits)
  return splits
}

/**
 * ArcCorp seen off the view's centre: the camera level with it, 20 radii out and 0.004 rad to one side, the
 * orbit target 200 radii beyond (a level view: three keeps the target, so the cursor's ray and the line to
 * the target stay apart all the way)
 */
function offAxis(): { camera: Vector3; target: Vector3; arc: { centre: Vector3; r: number } } {
  const arc = sphereOf('stanton-arccorp')
  const camera = arc.centre.clone().add(new Vector3(0.004 * 20 * arc.r, 0, 20 * arc.r))
  return { camera, target: camera.clone().add(new Vector3(0, 0, -220 * arc.r)), arc }
}

/** drei's controls (three-stdlib's OrbitControls), as far as these tests reach into them */
interface ThreeControls {
  domElement: HTMLElement
  connect: (el: HTMLElement) => void
  dispose: () => void
  addEventListener: (type: string, f: () => void) => void
  minDistance: number
  zoomSpeed: number
}

describe('fix round 4: the map takes the whole wheel; three never zooms it too', () => {
  it("three's own wheel handler never runs, also where three listens on r3f's wrapper div (as in the browser): 10 ticks are 10 single steps", async () => {
    const m = await mount()
    const three = probe.controls as unknown as ThreeControls
    // as in the browser: three on the wrapper div, the wheel aimed at the canvas inside it
    three.dispose()
    three.connect(m.canvas.parentElement!)
    // a native event runs the microtask checkpoint between listeners: anything queued in one has run by the next
    vi.stubGlobal('queueMicrotask', (f: () => void) => f())
    // three's wheel handler announces itself with 'start' before it zooms
    let handled = 0
    three.addEventListener('start', () => void handled++)
    // far out in empty space: no least distance in the way
    const before = m.camera.position.distanceTo(probe.controls!.target)
    for (let i = 0; i < 10; i++) await m.wheel({ clientX: 40, clientY: 40 })
    expect(handled).toBe(0)
    expect(m.camera.position.distanceTo(probe.controls!.target) / before).toBeCloseTo((0.95 ** ZOOM_SPEED) ** 10, 9)
  })

  it("the pinch keeps three's own speed; only the wheel is faster", async () => {
    await mount()
    expect((probe.controls as unknown as ThreeControls).zoomSpeed).toBe(1)
    expect(ZOOM_SPEED).toBeGreaterThan(1)
  })

  it('a deep step (well under three’s 1e-3 change threshold) still asks for a frame and runs the least-distance rule', async () => {
    const m = await mount()
    const arc = sphereOf('stanton-arccorp')
    const three = probe.controls as unknown as ThreeControls
    // 3 ArcCorp radii out, looking at it: a tick moves the camera about 0.15 radius, 120 km
    await m.pose(arc.centre.clone().add(new Vector3(0, 0.6, 0.8).multiplyScalar(3 * arc.r)), arc.centre.clone())
    const frames = (): number => probe.get!().internal.frames
    probe.get!().setFrameloop('demand')
    three.minDistance = 0
    const at = m.screenOf(arc.centre)
    // no frame pending
    probe.get!().internal.frames = 0
    m.canvas.dispatchEvent(new WheelEvent('wheel', { deltaY: -100, deltaMode: 0, bubbles: true, cancelable: true, ...at }))
    // no frame advanced: the wheel itself asked for one and ran the rule
    expect(frames()).toBeGreaterThan(0)
    expect(three.minDistance).toBeGreaterThan(0)
    expect(three.minDistance).toBeLessThanOrEqual(m.camera.position.distanceTo(probe.controls!.target) + 1e-12)
  })
})

describe('real wheel ticks through the real OrbitControls (Stanton, a seeded route)', () => {
  it('200 ticks at ArcCorp reach 2–3 radii and split ArcCorp into its stations, without FOCUS, never inside a planet', async () => {
    const m = await mount()
    const arc = sphereOf('stanton-arccorp')
    const at = m.screenOf(arc.centre)
    const start = m.camera.position.distanceTo(arc.centre)
    let closest = Infinity
    for (let tick = 0; tick < 200; tick++) {
      const before = m.camera.position.clone()
      await m.wheel(at)
      for (const p of spheres) closest = Math.min(closest, passDistance(before, m.camera.position, p.centre) / p.r)
    }
    const end = m.camera.position.distanceTo(arc.centre)
    expect(Number.isFinite(end)).toBe(true)
    expect(end).toBeLessThan(start / 1000)
    expect(end / arc.r).toBeGreaterThanOrEqual(2)
    expect(end / arc.r).toBeLessThanOrEqual(3)
    expect(closest).toBeGreaterThanOrEqual(CLEAR)
    const splits = splitsAt(m.camera.position)
    expect(splits.get('s:stanton-arccorp')).toBe(true)
    expect(splits.get('b:stanton-arccorp')).toBe(true)
  })

  it('zoom to the cursor holds ArcCorp under the cursor (an off-centre cursor, an 800 × 640 canvas, as in the browser): 200 ticks aimed once reach it', async () => {
    const w = 800
    const h = 640
    const m = await mount({ w, h })
    const arc = sphereOf('stanton-arccorp')
    const at = m.screenOf(arc.centre)
    // the browser check aimed off the view's centre
    expect(Math.hypot(at.clientX - w / 2, at.clientY - h / 2)).toBeGreaterThan(40)
    let worst = 0
    let off = 0
    for (let tick = 0; tick < 200; tick++) {
      const before = m.screenOf(arc.centre)
      await m.wheel(at)
      const after = m.screenOf(arc.centre)
      worst = Math.max(worst, Math.hypot(after.clientX - before.clientX, after.clientY - before.clientY))
      off = Math.max(off, Math.hypot(after.clientX - at.clientX, after.clientY - at.clientY))
    }
    // the world point under the cursor stays under it: within a pixel or two per tick, and overall
    expect(worst).toBeLessThanOrEqual(2)
    expect(off).toBeLessThanOrEqual(4)
    const end = m.camera.position.distanceTo(arc.centre) / arc.r
    expect(end).toBeGreaterThanOrEqual(2)
    expect(end).toBeLessThanOrEqual(3)
    expect(splitsAt(m.camera.position, h).get('b:stanton-arccorp')).toBe(true)
  })

  for (const [what, rise] of [
    ['looking down 40° (the opening look)', 0.85],
    ['a low look, 14° above the ecliptic (three alone turns the view there)', 0.25]
  ] as const) {
    it(`zoom to the cursor holds the point under it: ${what}, the target off to one side`, async () => {
      const w = 800
      const h = 640
      const m = await mount({ w, h })
      const arc = sphereOf('stanton-arccorp')
      const target = arc.centre.clone().add(new Vector3(-24, 0, -10))
      await m.pose(target.clone().addScaledVector(new Vector3(0, rise, 1).normalize(), 120), target)
      const at = m.screenOf(arc.centre)
      expect(Math.hypot(at.clientX - w / 2, at.clientY - h / 2)).toBeGreaterThan(40)
      let worst = 0
      let off = 0
      for (let tick = 0; tick < 200; tick++) {
        const before = m.screenOf(arc.centre)
        await m.wheel(at)
        const after = m.screenOf(arc.centre)
        worst = Math.max(worst, Math.hypot(after.clientX - before.clientX, after.clientY - before.clientY))
        off = Math.max(off, Math.hypot(after.clientX - at.clientX, after.clientY - at.clientY))
      }
      expect(worst).toBeLessThanOrEqual(2)
      expect(off).toBeLessThanOrEqual(4)
      // aimed once, it reaches ArcCorp
      expect(m.camera.position.distanceTo(arc.centre) / arc.r).toBeLessThanOrEqual(3)
    })
  }

  for (const [what, dx] of [
    ['on its centre', 0],
    ['2 px off its centre', 2],
    ['5 px off its centre', 5]
  ] as const) {
    it(`the cursor ${what}, ArcCorp off the view's centre and the target far behind it: the zoom stops a few radii from ArcCorp, never inside`, async () => {
      const m = await mount()
      const s = offAxis()
      await m.pose(s.camera, s.target)
      const at = m.screenOf(s.arc.centre)
      at.clientX += dx
      let closest = Infinity
      for (let tick = 0; tick < 200; tick++) {
        const before = m.camera.position.clone()
        await m.wheel(at)
        closest = Math.min(closest, passDistance(before, m.camera.position, s.arc.centre) / s.arc.r)
      }
      expect(closest).toBeGreaterThanOrEqual(CLEAR)
      // it closes in on ArcCorp itself (not on the far target): its own least distance, 2.5 radii, stops it
      const end = m.camera.position.distanceTo(s.arc.centre) / s.arc.r
      expect(end).toBeGreaterThanOrEqual(2)
      expect(end).toBeLessThanOrEqual(3)
    })
  }
})

describe('a real two-finger pinch through the real OrbitControls', () => {
  /** two fingers spread apart about ArcCorp's screen position (one pointer event per finger, as browsers send them) */
  async function pinch(rotate: boolean) {
    const m = await mount()
    const s = offAxis()
    await m.pose(s.camera, s.target)
    ;(probe.controls as unknown as { enableRotate: boolean }).enableRotate = rotate
    const mid = m.screenOf(s.arc.centre)
    const y = mid.clientY
    let gap = 20
    m.touch('pointerdown', 1, mid.clientX - gap / 2, y)
    m.touch('pointerdown', 2, mid.clientX + gap / 2, y)
    await m.r.advanceFrames(1, 16)
    const start = m.camera.position.distanceTo(s.arc.centre)
    let closest = Infinity
    let nearest = Infinity
    while (gap < 1200) {
      gap *= 1.04
      for (const [id, x] of [[1, mid.clientX - gap / 2], [2, mid.clientX + gap / 2]] as const) {
        const before = m.camera.position.clone()
        m.touch('pointermove', id, x, y)
        await m.r.advanceFrames(1, 16)
        closest = Math.min(closest, passDistance(before, m.camera.position, s.arc.centre) / s.arc.r)
        nearest = Math.min(nearest, m.camera.position.distanceTo(s.arc.centre))
      }
    }
    m.touch('pointerup', 1, mid.clientX - gap / 2, y)
    m.touch('pointerup', 2, mid.clientX + gap / 2, y)
    return { start, closest, nearest, end: m.camera.position.distanceTo(s.arc.centre), r: s.arc.r }
  }

  it("a pinch about ArcCorp, off the view's centre, zooms toward the fingers' midpoint and stops a few radii out", async () => {
    // rotation off: the pinch's dolly alone
    const p = await pinch(false)
    expect(p.closest).toBeGreaterThanOrEqual(CLEAR)
    expect(p.end / p.r).toBeGreaterThanOrEqual(2)
    expect(p.end / p.r).toBeLessThanOrEqual(3)
  })

  it("with the two-finger rotation on (the map's own gesture), the fingers' small drift never takes the camera into ArcCorp", async () => {
    const p = await pinch(true)
    expect(p.closest).toBeGreaterThanOrEqual(CLEAR)
    // it came right in toward ArcCorp first (the drift then orbits it round the far target)
    expect(p.nearest).toBeLessThan(p.start / 4)
  })
})

describe("a card row's flight never passes through a planet", () => {
  it('zooming to Baijini Point from the far side of ArcCorp: every frame of the flight stays outside ArcCorp, and it lands clear of it', async () => {
    let now = 1000
    vi.spyOn(performance, 'now').mockImplementation(() => now)
    const m = await mount()
    const arc = sphereOf('stanton-arccorp')
    const baijini = new Vector3(...toWorld(model.markers.find((x) => x.name === 'Baijini Point')!.pos, GM))
    // the camera 12 radii out on the far side of ArcCorp from Baijini, looking at ArcCorp
    const away = arc.centre.clone().sub(baijini).normalize()
    await m.pose(arc.centre.clone().addScaledVector(away, 12 * arc.r), arc.centre.clone())
    // the command is a state update of the scene: let React apply it
    const before = m.camera.position.distanceTo(baijini)
    await ReactThreeTestRenderer.act(async () => m.commands.current!.zoomToPlace(idOf('Baijini Point')))
    await m.r.advanceFrames(1, 16)
    let closest = Infinity
    for (let f = 0; f <= 40; f++) {
      const before = m.camera.position.clone()
      now += FLY_MS / 32
      await m.r.advanceFrames(1, 16)
      closest = Math.min(closest, passDistance(before, m.camera.position, arc.centre) / arc.r)
    }
    expect(closest).toBeGreaterThanOrEqual(CLEAR)
    // it landed looking at Baijini
    m.camera.updateMatrixWorld()
    const v = baijini.clone().project(m.camera)
    expect(Math.hypot(v.x, v.y)).toBeLessThan(1e-6)
    // it flew: much nearer Baijini than it started
    expect(m.camera.position.distanceTo(baijini)).toBeLessThan(before / 2)
  })

  it('from a camera to one side, looking away from both (the line to Baijini grazes ArcCorp): the flight stays clear all the way', async () => {
    let now = 1000
    vi.spyOn(performance, 'now').mockImplementation(() => now)
    const m = await mount()
    const arc = sphereOf('stanton-arccorp')
    const baijini = new Vector3(...toWorld(model.markers.find((x) => x.name === 'Baijini Point')!.pos, GM))
    const away = arc.centre.clone().sub(baijini).normalize()
    const side = new Vector3(0, 1, 0).cross(away).normalize()
    const camera = arc.centre.clone().addScaledVector(away, 8 * arc.r).addScaledVector(side, 8 * arc.r)
    await m.pose(camera, arc.centre.clone().addScaledVector(side, 16 * arc.r))
    // the command is a state update of the scene: let React apply it
    const before = m.camera.position.distanceTo(baijini)
    await ReactThreeTestRenderer.act(async () => m.commands.current!.zoomToPlace(idOf('Baijini Point')))
    await m.r.advanceFrames(1, 16)
    let closest = Infinity
    for (let f = 0; f <= 40; f++) {
      const before = m.camera.position.clone()
      now += FLY_MS / 32
      await m.r.advanceFrames(1, 16)
      closest = Math.min(closest, passDistance(before, m.camera.position, arc.centre) / arc.r)
    }
    expect(closest).toBeGreaterThanOrEqual(CLEAR)
    m.camera.updateMatrixWorld()
    const v = baijini.clone().project(m.camera)
    expect(Math.hypot(v.x, v.y)).toBeLessThan(1e-6)
    // it flew: much nearer Baijini than it started
    expect(m.camera.position.distanceTo(baijini)).toBeLessThan(before / 2)
  })
})

describe('a mouse drag through the real OrbitControls: right orbits about the point under the cursor, left pans', () => {
  /** a mouse drag on the canvas: pressed at `from`, moved in `steps` (px), let go (three follows on the document) */
  const drag = async (m: Awaited<ReturnType<typeof mount>>, button: number, from: { clientX: number; clientY: number }, steps: [number, number][]): Promise<void> => {
    const at = { ...from }
    const fire = (target: EventTarget, type: string): void =>
      void target.dispatchEvent(new PointerEvent(type, { pointerId: 9, pointerType: 'mouse', button, buttons: button === 2 ? 2 : 1, bubbles: true, cancelable: true, isPrimary: true, ...at }))
    fire(m.canvas, 'pointerdown')
    for (const [dx, dy] of steps) {
      at.clientX += dx
      at.clientY += dy
      fire(m.canvas.ownerDocument, 'pointermove')
      await m.r.advanceFrames(1, 16)
    }
    fire(m.canvas.ownerDocument, 'pointerup')
    await m.r.advanceFrames(1, 16)
  }
  /** the camera's unit ray through a canvas point */
  const rayThrough = (camera: PerspectiveCamera, { clientX, clientY }: { clientX: number; clientY: number }): Vector3 => {
    camera.updateMatrixWorld()
    return new Vector3((clientX / W) * 2 - 1, -(clientY / H) * 2 + 1, 1).unproject(camera).sub(camera.position).normalize()
  }
  const steps: [number, number][] = [[12, 0], [12, 4], [10, -6], [0, 8], [-6, 5]]

  it('ArcCorp’s surface point under the cursor stays under it through the drag, while the view turns', async () => {
    const m = await mount()
    const arc = sphereOf('stanton-arccorp')
    // ArcCorp 20 radii ahead and below, the orbit target far off to one side of it
    await m.pose(arc.centre.clone().add(new Vector3(0, 8 * arc.r, 20 * arc.r)), arc.centre.clone().add(new Vector3(40 * arc.r, 0, -30 * arc.r)))
    const press = m.screenOf(arc.centre)
    // where the cursor's ray first meets ArcCorp's true sphere
    const dir = rayThrough(m.camera, press)
    const o = m.camera.position.clone().sub(arc.centre)
    const b = o.dot(dir)
    const pivot = m.camera.position.clone().addScaledVector(dir, -b - Math.sqrt(b * b - (o.lengthSq() - arc.r * arc.r)))
    const look = m.camera.getWorldDirection(new Vector3())
    await drag(m, 2, press, steps)
    expect(m.camera.getWorldDirection(new Vector3()).angleTo(look)).toBeGreaterThan(0.2)
    const now = m.screenOf(pivot)
    expect(Math.hypot(now.clientX - press.clientX, now.clientY - press.clientY)).toBeLessThan(1e-3)
    // and the camera never went into ArcCorp
    expect(m.camera.position.distanceTo(arc.centre)).toBeGreaterThan(CLEAR * arc.r)
  })

  it('over empty space it orbits about where the cursor meets the map’s plane', async () => {
    const m = await mount()
    const target = new Vector3(5, 0, 5)
    await m.pose(new Vector3(5, 30, 45), target)
    const press = { clientX: W * 0.3, clientY: H * 0.7 }
    const dir = rayThrough(m.camera, press)
    const pivot = m.camera.position.clone().addScaledVector(dir, (target.y - m.camera.position.y) / dir.y)
    await drag(m, 2, press, steps)
    const now = m.screenOf(pivot)
    expect(Math.hypot(now.clientX - press.clientX, now.clientY - press.clientY)).toBeLessThan(1e-3)
    expect(probe.controls!.target.distanceTo(target)).toBeGreaterThan(1)
  })

  it('a left drag still pans: the view keeps its direction', async () => {
    const m = await mount()
    await m.pose(new Vector3(5, 30, 45), new Vector3(5, 0, 5))
    const look = m.camera.getWorldDirection(new Vector3())
    const target = probe.controls!.target.clone()
    await drag(m, 0, { clientX: W / 2, clientY: H / 2 }, steps)
    expect(m.camera.getWorldDirection(new Vector3()).angleTo(look)).toBeLessThan(1e-9)
    expect(probe.controls!.target.distanceTo(target)).toBeGreaterThan(0.1)
  })
})
