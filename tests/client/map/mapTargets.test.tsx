// The zoom-level targets and cards of the 3D route map in the real DOM drei Html builds: which card a
// click or tap opens at each level, the hover hint, clicks inside a card, and the FOCUS flight.
import { useThree } from '@react-three/fiber'
import ReactThreeTestRenderer from '@react-three/test-renderer'
import { fireEvent } from '@testing-library/react'
import { createRef } from 'react'
import { Matrix4, Vector3, type InstancedMesh, type PerspectiveCamera } from 'three'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import css from '../../../src/client/theme.css?raw'
import type { MapModel, MapView } from '../../../src/client/components/map/mapModel'
import { MapScene, type MapCommands } from '../../../src/client/components/map/MapCanvas'
import { FLY_MS } from '../../../src/client/components/map/scene/Camera'

// the test renderer's CJS build require()s three, which logs a one-off deprecation warning
vi.hoisted(() => {
  ;(globalThis as unknown as { process: { noDeprecation: boolean } }).process.noDeprecation = true
})

// the real drei Html (its DOM is what is under test); only the WebGL-bound parts are stand-ins
vi.mock('@react-three/drei', async (orig) => ({ ...(await orig<object>()), Line: () => null, OrbitControls: () => null }))

const GM = 1e9
const MM = 1e6
const ASHLAND = { locationId: 'ashland', name: 'Ashland', stopNumbers: [2], hasElevator: true, color: '#5e8aa7' }

/** a whole system: Pyro V's system (a station, its moon Vuur with an outpost stop) is a speck on screen */
const SYSTEM: MapModel = {
  bodies: [
    { id: 'pyro-star', name: 'Pyro', pos: [0, 0, 0], radius: 0.6e6, kind: 'star', approx: false, outposts: [], parent: null },
    { id: 'pyro-v', name: 'Pyro V', pos: [40 * GM, 0, 0], radius: 7.8e6, kind: 'planet', approx: false, outposts: [], parent: null },
    { id: 'pyro-vuur', name: 'Vuur', pos: [40.3 * GM, 0, 0], radius: 0.45e6, kind: 'moon', approx: true, outposts: [ASHLAND], parent: 'pyro-v' }
  ],
  markers: [
    { locationId: 'hub', name: 'Hub', pos: [40.02 * GM, 0, 0], kind: 'station', stopNumbers: [1], color: '#a76b5e', approx: false, body: 'pyro-v', hasElevator: true },
    { locationId: 'body:pyro-vuur', name: 'Vuur · Ashland', pos: [40.3 * GM, 0, 0], kind: 'outpost', stopNumbers: [2], color: '#5e8aa7', approx: true, members: ['ashland'], body: 'pyro-vuur' },
    { locationId: 'checkmate', name: 'Checkmate', pos: [-20 * GM, 0, 0], kind: 'station', stopNumbers: [], color: null, approx: false, body: null, hasElevator: false }
  ],
  routeSegments: [],
  exits: [],
  unplaced: [],
  bounds: { min: [-20 * GM, 0, 0], max: [40.3 * GM, 0, 0] }
}
const SYSTEM_VIEW: MapView = { mode: 'system', system: 'pyro' }

/** Pyro V focused (true scale, Mm): Vuur 300 Mm out splits the system; the station `hubAt` Mm off the planet */
const focusModel = (hubAt: number): MapModel => ({
  bodies: [
    { id: 'pyro-v', name: 'Pyro V', pos: [0, 0, 0], radius: 7.8 * MM, kind: 'planet', approx: false, outposts: [], parent: null },
    { id: 'pyro-vuur', name: 'Vuur', pos: [300 * MM, 0, 0], radius: 0.45 * MM, kind: 'moon', approx: true, outposts: [ASHLAND], parent: 'pyro-v' }
  ],
  markers: [
    { locationId: 'hub', name: 'Hub', pos: [hubAt * MM, 0, 0], kind: 'station', stopNumbers: [1], color: '#a76b5e', approx: false, body: 'pyro-v', hasElevator: true },
    { locationId: 'quiet', name: 'Quiet Post', pos: [-hubAt * MM, 0, 0], kind: 'station', stopNumbers: [], color: null, approx: false, body: 'pyro-v', hasElevator: false },
    { locationId: 'body:pyro-vuur', name: 'Vuur · Ashland', pos: [300 * MM, 0, 0], kind: 'outpost', stopNumbers: [2], color: '#5e8aa7', approx: true, members: ['ashland'], body: 'pyro-vuur' }
  ],
  routeSegments: [],
  exits: [],
  unplaced: [],
  bounds: { min: [-300 * MM, -8 * MM, -8 * MM], max: [300 * MM, 8 * MM, 8 * MM] }
})
const FOCUS_VIEW: MapView = { mode: 'focus', system: 'pyro', bodyId: 'pyro-v' }

beforeAll(() => {
  const style = document.createElement('style')
  style.textContent = css
  document.head.appendChild(style)
})

let mounted: { unmount: () => Promise<void> } | null = null
afterEach(async () => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  await mounted?.unmount()
  mounted = null
  document.querySelectorAll('.map-canvas').forEach((e) => e.remove())
})

type Props = Partial<Parameters<typeof MapScene>[0]>

async function mount(props: Props) {
  const wrapper = document.createElement('div')
  wrapper.className = 'map-canvas'
  document.body.appendChild(wrapper)
  const onFocus = vi.fn()
  const onSelectStop = vi.fn()
  const all = { model: SYSTEM, view: SYSTEM_VIEW, onFocus, onSelectStop, htmlTarget: { current: wrapper }, ...props }
  const element = (p: Props = {}) => (
    <>
      <MapScene {...all} {...p} />
      <Probe />
    </>
  )
  const r = await ReactThreeTestRenderer.create(element())
  mounted = r
  // drei Html renders into its own DOM roots: let them commit, then a frame places them
  const settle = async (): Promise<void> => {
    await ReactThreeTestRenderer.act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
    await r.advanceFrames(1, 16)
  }
  await settle()
  const fire = async (name: string, event: string, data: Record<string, unknown>): Promise<void> => {
    await r.fireEvent(r.scene.findByProps({ name }), event, { delta: 0, stopPropagation: () => {}, ...data })
    await settle()
  }
  const hits = r.scene.findByProps({ name: 'marker-hits' })
  const marker = (instanceId: number, event: string, pointerType: string) => fire('marker-hits', event, { instanceId, intersections: [{ object: hits.instance, instanceId }], nativeEvent: { pointerType, timeStamp: 1 } })
  const body = (id: string, event: string, pointerType: string) => fire(`body:${id}`, event, { nativeEvent: { pointerType, timeStamp: 1 } })
  const card = (): HTMLElement | null => wrapper.querySelector<HTMLElement>('.map-target-card')
  return { r, wrapper, onFocus, onSelectStop, settle, fire, marker, body, card, rerender: (p: Props) => r.update(element(p)) }
}

/** the scene's camera and canvas */
const camera = { current: null as PerspectiveCamera | null }
const canvasEl = { current: null as HTMLCanvasElement | null }
function Probe(): null {
  camera.current = useThree((s) => s.camera) as PerspectiveCamera
  canvasEl.current = useThree((s) => s.gl.domElement)
  return null
}

/** the body rows of a card (a planet or moon: its whole row focuses it) */
const bodyRows = (card: HTMLElement): HTMLButtonElement[] => [...card.querySelectorAll<HTMLButtonElement>('.map-target-body > .map-row, .map-target-card > .map-row')]
const rowNames = (card: HTMLElement): string[] => bodyRows(card).map((r) => r.querySelector('.map-row-name')!.textContent!)
/** the place rows of a card: their names */
const placeNames = (card: HTMLElement): string[] => [...card.querySelectorAll('li .map-row-name')].map((e) => e.textContent!)
const button = (card: HTMLElement, text: string): HTMLButtonElement => [...card.querySelectorAll('button')].find((b) => b.textContent!.includes(text) || b.getAttribute('aria-label') === text)!

describe('zoomed out: one target per planet system', () => {
  it('the planet and its moon open the system card: every body with FOCUS, each with its stops', async () => {
    const m = await mount({})
    for (const open of [() => m.body('pyro-vuur', 'click', 'mouse'), () => m.body('pyro-v', 'click', 'touch')]) {
      await m.fire('marker-hits', 'pointerMissed', {})
      expect(m.card()).toBeNull()
      await open()
      const card = m.card()!
      expect(card.getAttribute('aria-label')).toBe('PYRO V SYSTEM')
      expect(rowNames(card)).toEqual(['Pyro V', 'Vuur'])
      expect(bodyRows(card).map((b) => b.getAttribute('aria-label'))).toEqual(['FOCUS PYRO V', 'FOCUS VUUR'])
      expect(placeNames(card)).toEqual(['Hub', 'Ashland'])
      expect([...card.querySelectorAll('li .map-badge')].map((b) => b.textContent)).toEqual(['1', '2'])
    }
    expect(m.onSelectStop).not.toHaveBeenCalled()
  })

  it('I1: one stop under the pointer is selected at once, at any level (map → list sync); a non-stop place beside it does not count', async () => {
    const m = await mount({})
    await m.marker(0, 'click', 'mouse')
    expect(m.onSelectStop.mock.calls).toEqual([[1]])
    expect(m.card()).toBeNull()
    // a finger on the moon's pick sphere and on its stop's square: the stop
    const hits = m.r.scene.findByProps({ name: 'marker-hits' }).instance
    const vuur = m.r.scene.findByProps({ name: 'body:pyro-vuur' }).instance
    await m.fire('body:pyro-vuur', 'click', { intersections: [{ object: vuur }, { object: hits, instanceId: 1 }, { object: hits, instanceId: 2 }], nativeEvent: { pointerType: 'touch', timeStamp: 1 } })
    expect(m.onSelectStop.mock.calls).toEqual([[1], [2]])
    expect(m.card()).toBeNull()
  })

  it('I1: several stops under the pointer open the system card to choose between them', async () => {
    const m = await mount({})
    const hits = m.r.scene.findByProps({ name: 'marker-hits' }).instance
    await m.fire('marker-hits', 'click', { instanceId: 0, intersections: [{ object: hits, instanceId: 0 }, { object: hits, instanceId: 1 }], nativeEvent: { pointerType: 'touch', timeStamp: 1 } })
    expect(m.onSelectStop).not.toHaveBeenCalled()
    expect(m.card()!.getAttribute('aria-label')).toBe('PYRO V SYSTEM')
  })

  it('marks only the estimated body ≈ POSITION ESTIMATED; a place of no body keeps its own tooltip', async () => {
    const m = await mount({ placeTooltip: (p) => <span className="probe-tip">TIP {p.name}</span> })
    await m.body('pyro-v', 'click', 'mouse')
    const rows = bodyRows(m.card()!)
    // in amber on the row itself, as before
    expect(rows.map((r) => r.querySelector('.map-row-est.amber') !== null)).toEqual([false, true])
    await m.marker(2, 'click', 'touch')
    expect(m.card()).toBeNull()
    expect(m.wrapper.querySelector('.probe-tip')?.textContent).toBe('TIP Checkmate')
  })

  it('FOCUS in the open card focuses that body; clicks inside the card never close it', async () => {
    const m = await mount({})
    await m.body('pyro-v', 'click', 'mouse')
    const card = m.card()!
    fireEvent.pointerDown(card)
    fireEvent.click(card)
    fireEvent.click(button(card, 'FOCUS VUUR'))
    await m.settle()
    expect(m.onFocus.mock.calls).toEqual([['pyro-vuur']])
    expect(m.card()).not.toBeNull()
  })

  it("a stop in the card opens that stop's own card (the zoom-level card closes)", async () => {
    const m = await mount({})
    await m.body('pyro-vuur', 'click', 'touch')
    fireEvent.click(button(m.card()!, 'Ashland'))
    await m.settle()
    expect(m.onSelectStop.mock.calls).toEqual([[2]])
    expect(m.card()).toBeNull()
  })

  it('every button in the card is a 56 px touch target', async () => {
    const m = await mount({})
    await m.body('pyro-v', 'click', 'touch')
    // the touch-target height (jsdom leaves the custom property unresolved: compared as written)
    const probe = document.createElement('button')
    probe.className = 'touch-target'
    document.body.appendChild(probe)
    const touch = getComputedStyle(probe).minHeight
    probe.remove()
    expect(touch).toBe('var(--touch)')
    const buttons = [...m.card()!.querySelectorAll('button')]
    expect(buttons.length).toBe(4)
    for (const b of buttons) expect(getComputedStyle(b).minHeight).toBe(touch)
  })
})

describe('the level follows the camera (never a mode switch)', () => {
  it('flying toward a planet splits its system into bodies on its own, and flying out joins them again', async () => {
    const m = await mount({})
    const label = async (): Promise<string | null> => {
      await m.body('pyro-vuur', 'click', 'mouse')
      return m.card()?.getAttribute('aria-label') ?? null
    }
    expect(await label()).toBe('PYRO V SYSTEM')
    // the same system view, the camera now 0.7 Gm from Pyro V's system
    camera.current!.position.set(40.15, 0.5, 0.5)
    camera.current!.lookAt(40.15, 0, 0)
    await m.r.advanceFrames(1, 16)
    expect(await label()).toBe('VUUR')
    camera.current!.position.set(40, 40, 50)
    camera.current!.lookAt(40, 0, 0)
    await m.r.advanceFrames(1, 16)
    expect(await label()).toBe('PYRO V SYSTEM')
  })
})

describe('nearer: one target per body; close: each place', () => {
  it("a body's card lists its stations and outposts, stops first, with FOCUS", async () => {
    const m = await mount({ model: focusModel(15), view: FOCUS_VIEW })
    // the station that is a stop selects itself (I1); the body opens the card
    await m.marker(0, 'click', 'mouse')
    expect(m.onSelectStop.mock.calls).toEqual([[1]])
    await m.body('pyro-v', 'click', 'mouse')
    const card = m.card()!
    expect(card.getAttribute('aria-label')).toBe('PYRO V')
    expect(placeNames(card)).toEqual(['Hub', 'Quiet Post'])
    // the elevator is the boxes icon, shown only where there is one
    expect([...card.querySelectorAll('li')].map((li) => li.querySelector('.elevator-badge') !== null)).toEqual([true, false])
    await m.body('pyro-vuur', 'click', 'mouse')
    expect(m.card()!.getAttribute('aria-label')).toBe('VUUR')
    expect(placeNames(m.card()!)).toEqual(['Ashland'])
    fireEvent.click(button(m.card()!, 'FOCUS VUUR'))
    expect(m.onFocus.mock.calls).toEqual([['pyro-vuur']])
  })

  it('close to a body its places are targets: a stop is selected, the body around them still opens its card', async () => {
    const m = await mount({ model: focusModel(200), view: FOCUS_VIEW })
    await m.marker(0, 'click', 'mouse')
    expect(m.onSelectStop.mock.calls).toEqual([[1]])
    expect(m.card()).toBeNull()
    await m.body('pyro-v', 'click', 'mouse')
    expect(m.card()!.getAttribute('aria-label')).toBe('PYRO V')
  })
})

describe('§11 card rows: each row is one full-width button', () => {
  it('every row of the system and body cards is uniform: kind icon, name, muted kind label, cyan target icon; 56 px, full width', async () => {
    const m = await mount({ model: focusModel(15), view: FOCUS_VIEW })
    for (const open of ['pyro-v', 'pyro-vuur']) {
      await m.body(open, 'click', 'touch')
      const rows = [...m.card()!.querySelectorAll<HTMLElement>('.map-row')]
      expect(rows.length).toBeGreaterThan(1)
      for (const r of rows) {
        // the whole row is the one button
        expect(r.tagName).toBe('BUTTON')
        expect(r.querySelector('button')).toBeNull()
        expect(r.querySelector('svg.kind-icon')).not.toBeNull()
        expect(r.querySelector('.map-row-go svg.target-icon')).not.toBeNull()
        expect(getComputedStyle(r).minHeight).toBe('var(--touch)')
        expect(getComputedStyle(r).width).toBe('100%')
      }
    }
    expect(getComputedStyle(m.card()!.querySelector('.map-row-go')!).color).toBe('var(--cyan)')
    expect(getComputedStyle(m.card()!.querySelector('.map-row-kind')!).color).toBe('var(--text-2)')
  })

  it('names each row its kind with the matching icon', async () => {
    const m = await mount({})
    await m.body('pyro-v', 'click', 'mouse')
    const rows = [...m.card()!.querySelectorAll<HTMLElement>('.map-row')]
    // Pyro V, its station stop Hub, its moon Vuur, Vuur's surface stop Ashland
    expect(rows.map((r) => r.querySelector('svg.kind-icon')!.getAttribute('data-kind'))).toEqual(['planet', 'station', 'moon', 'surface'])
    expect(rows.map((r) => r.querySelector('.map-row-kind')!.textContent)).toEqual(['PLANET', 'STATION', 'MOON', 'SURFACE'])
  })

  it("a tap anywhere on a body's row focuses it", async () => {
    const m = await mount({})
    await m.body('pyro-v', 'click', 'mouse')
    fireEvent.click(bodyRows(m.card()!)[1]!.querySelector('.map-row-kind')!)
    expect(m.onFocus.mock.calls).toEqual([['pyro-vuur']])
  })

  it('a place row zooms the camera to the place (a short flight, the view unchanged); a stop row also opens its card', async () => {
    let now = 1000
    vi.spyOn(performance, 'now').mockImplementation(() => now)
    const m = await mount({ model: focusModel(15), view: FOCUS_VIEW })
    const lookingAt = (p: [number, number, number]): { off: number; d: number } => {
      const cam = camera.current!
      cam.updateMatrixWorld()
      const v = new Vector3(...p).project(cam)
      return { off: Math.hypot(v.x, v.y), d: cam.position.distanceTo(new Vector3(...p)) }
    }
    const before = lookingAt([-15, 0, 0]).d
    await m.body('pyro-v', 'click', 'mouse')
    fireEvent.click(button(m.card()!, 'ZOOM TO QUIET POST'))
    await m.settle()
    now += FLY_MS * 1.5
    await m.r.advanceFrames(2, 16)
    // Quiet Post (15 Mm off Pyro V) is in the middle of the view, 4 x its least distance away (4 x 50 km)
    const quiet = lookingAt([-15, 0, 0])
    expect(quiet.off).toBeLessThan(1e-6)
    expect(quiet.d).toBeCloseTo(0.2, 6)
    expect(quiet.d).toBeLessThan(before)
    expect(m.onFocus).not.toHaveBeenCalled()

    // the card stays open after a row's zoom
    fireEvent.click(button(m.card()!, 'Hub'))
    await m.settle()
    expect(m.onSelectStop.mock.calls).toEqual([[1]])
    now += FLY_MS * 1.5
    await m.r.advanceFrames(2, 16)
    expect(lookingAt([15, 0, 0]).off).toBeLessThan(1e-6)
  })
})

describe('fix round 1: deep zoom without float jitter, surface places zoom to their body', () => {
  const lookingAt = (p: [number, number, number]): { off: number; d: number } => {
    const cam = camera.current!
    cam.updateMatrixWorld()
    const v = new Vector3(...p).project(cam)
    return { off: Math.hypot(v.x, v.y), d: cam.position.distanceTo(new Vector3(...p)) }
  }

  it("a surface place's row zooms to its moon, outside it", async () => {
    let now = 1000
    vi.spyOn(performance, 'now').mockImplementation(() => now)
    const m = await mount({ model: focusModel(15), view: FOCUS_VIEW })
    await m.body('pyro-vuur', 'click', 'mouse')
    fireEvent.click(button(m.card()!, 'Ashland'))
    await m.settle()
    now += FLY_MS * 1.5
    await m.r.advanceFrames(2, 16)
    // Vuur (0.45 Mm) from 4 × 2.5 radii
    const vuur = lookingAt([300, 0, 0])
    expect(vuur.off).toBeLessThan(1e-6)
    expect(vuur.d).toBeCloseTo(4 * 2.5 * 0.45, 6)
  })

  it('a zoom deep into the system view moves the floating origin to the target: the places and the route are drawn relative to it, where they are', async () => {
    let now = 1000
    vi.spyOn(performance, 'now').mockImplementation(() => now)
    const m = await mount({})
    const layer = () => m.r.scene.findByProps({ name: 'origin-layer' }).instance as unknown as { position: Vector3 }
    expect(layer().position.toArray()).toEqual([0, 0, 0])
    await m.body('pyro-v', 'click', 'mouse')
    // Hub, 40.02 Gm out: zoomed to from 200 km (4 × 50 km), 40 Gm from the origin
    fireEvent.click(button(m.card()!, 'Hub'))
    await m.settle()
    now += FLY_MS * 1.5
    await m.r.advanceFrames(3, 16)
    // the scene redraws relative to the new origin (a render later), then a frame places it
    await m.settle()
    expect(lookingAt([40.02, 0, 0]).d).toBeCloseTo(2e-4, 9)
    expect(layer().position.toArray()).toEqual([40.02, 0, 0])
    // the Hub's pick square: at the origin, its float32 offset zero
    const hits = m.r.scene.findByProps({ name: 'marker-hits' }).instance as unknown as InstancedMesh
    const local = new Matrix4()
    hits.getMatrixAt(0, local)
    expect(new Vector3().setFromMatrixPosition(local).toArray()).toEqual([0, 0, 0])
    ;(m.r.scene.findByProps({ name: 'origin-layer' }).instance as unknown as { updateMatrixWorld: (f: boolean) => void }).updateMatrixWorld(true)
    const world = new Vector3().setFromMatrixPosition(local.premultiply(hits.matrixWorld))
    expect(world.distanceTo(new Vector3(40.02, 0, 0))).toBeLessThan(1e-12)
    // the drop lines too, and the route's group
    const drops = m.r.scene.findByProps({ name: 'drop-lines' }).instance as unknown as { geometry: { getAttribute: (a: string) => { array: ArrayLike<number> } } }
    expect(Array.from(drops.geometry.getAttribute('position').array).slice(0, 6)).toEqual([0, 0, 0, 0, 0, 0])
  })
})

describe('touch', () => {
  it('a finger has no hover: a tap opens the card at once, a tap on nothing closes it', async () => {
    const m = await mount({ model: focusModel(15), view: FOCUS_VIEW })
    await m.body('pyro-vuur', 'pointerMove', 'touch')
    expect(m.card()).toBeNull()
    await m.body('pyro-vuur', 'click', 'touch')
    expect(m.card()!.getAttribute('aria-label')).toBe('VUUR')
    await m.body('pyro-v', 'click', 'touch')
    expect(m.card()!.getAttribute('aria-label')).toBe('PYRO V')
    await m.fire('marker-hits', 'pointerMissed', {})
    expect(m.card()).toBeNull()
  })

  it('M2: a tap on empty map closes a pinned card even when the finger drifts up to 10 px; a longer drag does not', async () => {
    const m = await mount({ model: focusModel(15), view: FOCUS_VIEW })
    const canvas = canvasEl.current!
    // the canvas sits in the wrapper, as MapCanvas renders it (the closer listens there, after R3F)
    m.wrapper.appendChild(canvas)
    const tapAt = async (dx: number): Promise<void> => {
      fireEvent.pointerDown(canvas, { clientX: 200, clientY: 200, pointerType: 'touch' })
      fireEvent.pointerUp(canvas, { clientX: 200 + dx, clientY: 200, pointerType: 'touch' })
      fireEvent.click(canvas, { clientX: 200 + dx, clientY: 200 })
      await m.settle()
    }
    await m.body('pyro-vuur', 'click', 'touch')
    await tapAt(30)
    expect(m.card()!.getAttribute('aria-label')).toBe('VUUR')
    await tapAt(9)
    expect(m.card()).toBeNull()
  })
})

describe('click to open, click again to close (in the order the browser dispatches)', () => {
  /** a real click: R3F's listener handles it on its div first (the target's handler), then it bubbles to the wrapper */
  const clickOn = async (m: Awaited<ReturnType<typeof mount>>, id: string | null, timeStamp: number): Promise<void> => {
    const canvas = canvasEl.current!
    const down = new MouseEvent('pointerdown', { bubbles: true, clientX: 200, clientY: 200 })
    canvas.dispatchEvent(down)
    const click = new MouseEvent('click', { bubbles: true, clientX: 201, clientY: 200, detail: 1 })
    Object.defineProperty(click, 'timeStamp', { value: timeStamp })
    if (id !== null) await m.fire(`body:${id}`, 'click', { nativeEvent: click })
    canvas.dispatchEvent(click)
    await m.settle()
  }

  it('a click on the open card’s target closes it once (the empty-map closer leaves a claimed click alone); on empty map it closes', async () => {
    const m = await mount({ model: focusModel(15), view: FOCUS_VIEW })
    m.wrapper.appendChild(canvasEl.current!)
    await clickOn(m, 'pyro-vuur', 1000)
    expect(m.card()!.getAttribute('aria-label')).toBe('VUUR')
    await clickOn(m, 'pyro-v', 2000)
    expect(m.card()!.getAttribute('aria-label')).toBe('PYRO V')
    await clickOn(m, 'pyro-v', 3000)
    expect(m.card()).toBeNull()
    await clickOn(m, 'pyro-v', 4000)
    expect(m.card()!.getAttribute('aria-label')).toBe('PYRO V')
    await clickOn(m, null, 5000)
    expect(m.card()).toBeNull()
  })

  it('a hover shows the name hint (no list, never in the pointer’s way) and the pointer cursor; Esc closes a card', async () => {
    const m = await mount({ model: focusModel(15), view: FOCUS_VIEW })
    const canvas = canvasEl.current!
    await m.body('pyro-vuur', 'pointerMove', 'mouse')
    expect(canvas.style.cursor).toBe('pointer')
    await ReactThreeTestRenderer.act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 200))
    })
    await m.settle()
    const hint = m.wrapper.querySelector<HTMLElement>('.map-hover-hint')!
    expect(hint.textContent).toBe('VUUR')
    expect(hint.querySelector('button, li')).toBeNull()
    expect(getComputedStyle(hint.closest('.map-hint-anchor')!).pointerEvents).toBe('none')
    expect(m.card()).toBeNull()
    await m.body('pyro-vuur', 'pointerOut', 'mouse')
    expect(canvas.style.cursor).toBe('')
    expect(m.wrapper.querySelector('.map-hover-hint')).toBeNull()
    await m.body('pyro-vuur', 'click', 'mouse')
    expect(m.card()).not.toBeNull()
    fireEvent.keyDown(window, { key: 'Escape' })
    await m.settle()
    expect(m.card()).toBeNull()
  })
})

describe('FOCUS flies to the body in the same view (no separate focus view)', () => {
  /** Pyro V's focus view as it drew SYSTEM's Pyro V (Mm about the planet, its bounds as the model takes them) */
  const NEIGHBOURHOOD: MapModel = {
    bodies: [
      { id: 'pyro-v', name: 'Pyro V', pos: [0, 0, 0], radius: 7.8 * MM, kind: 'planet', approx: false, outposts: [], parent: null },
      { id: 'pyro-vuur', name: 'Vuur', pos: [300 * MM, 0, 0], radius: 0.45 * MM, kind: 'moon', approx: true, outposts: [ASHLAND], parent: 'pyro-v' }
    ],
    markers: [
      { locationId: 'hub', name: 'Hub', pos: [20 * MM, 0, 0], kind: 'station', stopNumbers: [1], color: '#a76b5e', approx: false, body: 'pyro-v', hasElevator: true },
      { locationId: 'body:pyro-vuur', name: 'Vuur · Ashland', pos: [300 * MM, 0, 0], kind: 'outpost', stopNumbers: [2], color: '#5e8aa7', approx: true, members: ['ashland'], body: 'pyro-vuur' }
    ],
    routeSegments: [],
    exits: [],
    unplaced: [],
    bounds: { min: [-7.8 * MM, -7.8 * MM, -7.8 * MM], max: [300.45 * MM, 7.8 * MM, 7.8 * MM] }
  }
  /** Pyro V's centre in the system view (Gm) */
  const PYRO_V = new Vector3(40, 0, 0)
  /** where the focus view framed Pyro V, and its look */
  const focusFrame = async (): Promise<{ at: Vector3; look: Vector3 }> => {
    await mount({ model: NEIGHBOURHOOD, view: FOCUS_VIEW })
    const out = { at: camera.current!.position.clone(), look: camera.current!.getWorldDirection(new Vector3()) }
    await mounted!.unmount()
    mounted = null
    return out
  }
  /** the camera about Pyro V, in Mm */
  const aboutPyroV = (): Vector3 => camera.current!.position.clone().sub(PYRO_V).multiplyScalar(1000)
  const expectFramed = (end: { at: Vector3; look: Vector3 }): void => {
    const at = aboutPyroV()
    for (const k of ['x', 'y', 'z'] as const) expect(at[k]).toBeCloseTo(end.at[k], 4)
    expect(camera.current!.getWorldDirection(new Vector3()).angleTo(end.look)).toBeLessThan(1e-6)
  }
  const act = ReactThreeTestRenderer.act

  it('a FOCUS row or a double click asks the screen (onFocus) and moves nothing by itself', async () => {
    const m = await mount({})
    const before = camera.current!.position.clone()
    await m.body('pyro-v', 'click', 'mouse')
    fireEvent.click(button(m.card()!, 'FOCUS PYRO V'))
    await m.fire('body:pyro-vuur', 'doubleClick', { nativeEvent: { timeStamp: 5000 } })
    expect(m.onFocus.mock.calls).toEqual([['pyro-v'], ['pyro-vuur']])
    await m.r.advanceFrames(2, 16)
    expect(camera.current!.position.distanceTo(before)).toBe(0)
  })

  it("frameBody flies from where the camera is to the focus view's framing of the body (its moons and places in view), in FLY_MS, the view unchanged", async () => {
    let now = 1000
    vi.spyOn(performance, 'now').mockImplementation(() => now)
    const end = await focusFrame()
    const ref = createRef<MapCommands>()
    const m = await mount({ ref })
    const start = aboutPyroV().length()
    await act(async () => ref.current!.frameBody('pyro-v'))
    await m.settle()
    now += FLY_MS / 2
    await m.r.advanceFrames(1, 16)
    const mid = aboutPyroV().length()
    expect(mid).toBeLessThan(start)
    expect(mid).toBeGreaterThan(end.at.length())
    now += FLY_MS
    await m.r.advanceFrames(1, 16)
    expectFramed(end)
    // pressed again after the owner moved: framed again
    camera.current!.position.set(10, 30, 40)
    await act(async () => ref.current!.frameBody('pyro-v'))
    now += FLY_MS * 1.5
    await m.r.advanceFrames(2, 16)
    expectFramed(end)
  })

  it('a frameBody given in ALL (schematic) waits for the system view, then flies there', async () => {
    let now = 1000
    vi.spyOn(performance, 'now').mockImplementation(() => now)
    const end = await focusFrame()
    const ref = createRef<MapCommands>()
    const m = await mount({ ref, view: { mode: 'all' } })
    const all = camera.current!.position.clone()
    await act(async () => ref.current!.frameBody('pyro-v'))
    now += FLY_MS * 1.5
    await m.r.advanceFrames(2, 16)
    expect(camera.current!.position.distanceTo(all)).toBe(0)
    await m.rerender({ ref, view: SYSTEM_VIEW })
    now += FLY_MS * 1.5
    await m.r.advanceFrames(2, 16)
    expectFramed(end)
  })

  it('a frameBody for a body the next view does not show either gives up: a later view is framed as usual', async () => {
    let now = 1000
    vi.spyOn(performance, 'now').mockImplementation(() => now)
    const ref = createRef<MapCommands>()
    const m = await mount({ ref, view: { mode: 'all' } })
    await act(async () => ref.current!.frameBody('nowhere'))
    await m.rerender({ ref, view: SYSTEM_VIEW })
    const framed = camera.current!.position.clone()
    now += FLY_MS * 1.5
    await m.r.advanceFrames(2, 16)
    expect(camera.current!.position.distanceTo(framed)).toBe(0)
    // the command is gone: Pyro V's own model coming in later flies nowhere
    await m.rerender({ ref, view: SYSTEM_VIEW, model: { ...SYSTEM, markers: SYSTEM.markers.map((x) => ({ ...x })) } })
    now += FLY_MS * 1.5
    await m.r.advanceFrames(2, 16)
    expect(camera.current!.position.distanceTo(framed)).toBe(0)
  })
})
