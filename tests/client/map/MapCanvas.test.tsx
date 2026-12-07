import { useThree } from '@react-three/fiber'
import ReactThreeTestRenderer from '@react-three/test-renderer'
import { createRef } from 'react'
import { Color, Matrix4, MOUSE, PerspectiveCamera, Raycaster, TOUCH, Vector2, Vector3, type InstancedMesh, type Object3D } from 'three'
import { describe, expect, it, vi } from 'vitest'
import type { MapModel, MapView } from '../../../src/client/components/map/mapModel'
import { MapScene, type MapCommands } from '../../../src/client/components/map/MapCanvas'
import { noRaycast } from '../../../src/client/components/hold/holdGeometry'
import { LAT_LONG_MIN_PX, PLANET_MIN_PX, latLongShown } from '../../../src/client/components/map/scene/Bodies'

// the test renderer's CJS build require()s three, which logs a one-off deprecation warning
vi.hoisted(() => {
  ;(globalThis as unknown as { process: { noDeprecation: boolean } }).process.noDeprecation = true
})

// drei needs a real WebGL canvas; the scene graph is what is under test (each mocked part records its props)
const drei = vi.hoisted(() => ({ portals: [] as unknown[], html: [] as Record<string, unknown>[], controls: [] as Record<string, unknown>[], lines: [] as Record<string, unknown>[] }))
vi.mock('@react-three/drei', () => ({
  Html: (props: { portal?: unknown }) => {
    drei.portals.push(props.portal)
    drei.html.push(props)
    return null
  },
  Line: (props: Record<string, unknown>) => {
    drei.lines.push(props)
    return null
  },
  OrbitControls: (props: Record<string, unknown>) => {
    drei.controls.push(props)
    return null
  }
}))

const GM = 1e9
const model: MapModel = {
  bodies: [
    { id: 'pyro-star', name: 'Pyro', pos: [0, 0, 0], radius: 0.6e6, kind: 'star', approx: false, outposts: [], parent: null },
    { id: 'pyro-v', name: 'Pyro V', pos: [40 * GM, 0, 0], radius: 7.8e6, kind: 'planet', approx: false, outposts: [], parent: null },
    { id: 'pyro-vuur', name: 'Vuur', pos: [40.3 * GM, 0, 0], radius: 0.45e6, kind: 'moon', approx: true, outposts: [], parent: 'pyro-v' }
  ],
  markers: [
    { locationId: 'ruin', name: 'Ruin Station', pos: [10 * GM, 5 * GM, 1 * GM], kind: 'station', stopNumbers: [1, 3], color: '#a76b5e', approx: false },
    { locationId: 'checkmate', name: 'Checkmate', pos: [-20 * GM, 0, 0], kind: 'station', stopNumbers: [], color: null, approx: false },
    { locationId: 'orbituary', name: 'Orbituary', pos: [0, -30 * GM, 0], kind: 'station', stopNumbers: [2], color: null, approx: false },
    { locationId: 'pyro-gw-stanton', name: 'Pyro Gateway (Stanton)', pos: [50 * GM, 0, 0], kind: 'gateway', stopNumbers: [], color: null, approx: false }
  ],
  routeSegments: [
    { from: [10 * GM, 5 * GM, 1 * GM], to: [0, -30 * GM, 0], stopFrom: 1, stopTo: 2 },
    { from: [0, -30 * GM, 0], to: [50 * GM, 0, 0], stopFrom: 2, stopTo: 3 }
  ],
  exits: [{ gatewayId: 'pyro-gw-stanton', toSystem: 'stanton', pos: [50 * GM, 0, 0] }],
  unplaced: [],
  bounds: { min: [-20 * GM, -30 * GM, 0], max: [50 * GM, 5 * GM, 1 * GM] }
}
const view: MapView = { mode: 'system', system: 'pyro' }

const instanceScale = (mesh: InstancedMesh, i: number): number => {
  const m = new Matrix4()
  mesh.getMatrixAt(i, m)
  return new Vector3().setFromMatrixScale(m).x
}

const render = (extra: Partial<Parameters<typeof MapScene>[0]> = {}) =>
  ReactThreeTestRenderer.create(<MapScene model={model} view={view} onSelectStop={() => {}} onFocus={() => {}} {...extra} />)

describe('MapScene', () => {
  it('wires the controls: left pans, right rotates, wheel zooms to the cursor; one finger pans, two rotate and pinch', async () => {
    drei.controls = []
    await render()
    const props = drei.controls.at(-1)!
    expect(props.mouseButtons).toEqual({ LEFT: MOUSE.PAN, MIDDLE: MOUSE.DOLLY, RIGHT: MOUSE.ROTATE })
    expect(props.touches).toEqual({ ONE: TOUCH.PAN, TWO: TOUCH.DOLLY_ROTATE })
    expect(props.zoomToCursor).toBe(true)
    expect(props.makeDefault).toBe(true)
    // §11: no fixed least distance; it follows what is under the cursor as a zoom starts and after every move
    expect(props.minDistance).toBeUndefined()
    expect(typeof props.onStart).toBe('function')
    expect(typeof props.onChange).toBe('function')
  })

  it('focuses a planet or moon on double-click, never the star', async () => {
    const onFocus = vi.fn()
    const r = await render({ onFocus })
    const dbl = { stopPropagation: () => {} }
    await r.fireEvent(r.scene.findByProps({ name: 'body:pyro-v' }), 'doubleClick', dbl)
    await r.fireEvent(r.scene.findByProps({ name: 'body:pyro-vuur' }), 'doubleClick', dbl)
    // the star has no pick target: it is never focused
    expect(r.scene.findAllByProps({ name: 'body:pyro-star' })).toHaveLength(0)
    expect(onFocus.mock.calls).toEqual([['pyro-v'], ['pyro-vuur']])
  })

  it('selects the stop of a clicked marker (its first stop number); a marker with no stop or a drag selects nothing', async () => {
    const onSelectStop = vi.fn()
    const r = await render({ onSelectStop })
    const hits = r.scene.findByProps({ name: 'marker-hits' })
    const click = (instanceId: number, delta = 0) => r.fireEvent(hits, 'click', { instanceId, delta, stopPropagation: () => {} })
    await click(0)
    await click(2)
    await click(1)
    await click(2, 40)
    expect(onSelectStop.mock.calls).toEqual([[1], [2]])
  })

  it('draws one instanced marker per model marker (by its kind model), plus a drop line to the ecliptic for each', async () => {
    const r = await render()
    const count = (name: string): number => (r.scene.findByProps({ name }).instance as unknown as { count: number }).count
    expect(count('markers:station') + count('markers:gateway')).toBe(4)
    expect(r.scene.findAllByProps({ name: 'markers:pin' })).toHaveLength(0)
    const drops = r.scene.findByProps({ name: 'drop-lines' }).instance as unknown as { geometry: { getAttribute: (a: string) => { array: ArrayLike<number> } } }
    const p = drops.geometry.getAttribute('position').array
    // ruin: (10, 1, -5) down to (10, 0, -5) in Gm world units
    expect(Array.from(p).slice(0, 6)).toEqual([10, 1, -5, 10, 0, -5])
  })

  it('draws the route as one magenta drei Line of segments in world units, never a pick target', async () => {
    drei.lines = []
    await render()
    const route = drei.lines.find((l) => l.name === 'route')!
    expect(route.color).toBe('#d946ef')
    expect(route.segments).toBe(true)
    expect(route.points).toEqual([[10, 1, -5], [0, 0, 30], [0, 0, 30], [50, 0, 0]])
    expect(route.raycast).toBe(noRaycast)
    expect(drei.lines.every((l) => l.raycast === noRaycast)).toBe(true)
  })

  describe('Polish 3: the START', () => {
    // START at Checkmate (-20, 0, 0) Gm, its dashed leg to stop 1 at Ruin
    const withStart: MapModel = {
      ...model,
      start: { locationId: 'checkmate', name: 'Checkmate', pos: [-20 * GM, 0, 0] },
      startSegments: [{ from: [-20 * GM, 0, 0], to: [10 * GM, 5 * GM, 1 * GM] }]
    }
    const htmlText = (node: unknown): string => {
      if (typeof node === 'string' || typeof node === 'number') return String(node)
      if (!node || typeof node !== 'object') return ''
      if (Array.isArray(node)) return node.map(htmlText).join('')
      return htmlText((node as { props?: { children?: unknown } }).props?.children)
    }

    it('draws a dashed, thinner magenta leg from the START to stop 1, above the bodies, never a pick target', async () => {
      drei.lines = []
      await render({ model: withStart })
      const route = drei.lines.find((l) => l.name === 'route')!
      const legs = drei.lines.filter((l) => l.name === 'start-leg')
      expect(legs).toHaveLength(1)
      const leg = legs[0]!
      expect(leg.color).toBe('#d946ef')
      expect(leg.dashed).toBe(true)
      expect(leg.dashSize as number).toBeGreaterThan(0)
      expect(leg.lineWidth as number).toBeLessThan(route.lineWidth as number)
      expect(leg.points).toEqual([[-20, 0, 0], [10, 1, -5]])
      expect(leg.raycast).toBe(noRaycast)
      expect(leg.depthTest).toBe(false)
    })

    it('marks the START with a neutral-outlined START badge (not cyan: no action), not numbered and not a location colour', async () => {
      drei.html = []
      await render({ model: withStart })
      const badges = drei.html.filter((h) => htmlText(h.children) === 'START')
      expect(badges).toHaveLength(1)
      expect(badges[0]!.position).toEqual([-20, 0, 0])
      const span = badges[0]!.children as { props: { className: string; style?: unknown } }
      expect(span.props.className).toBe('map-start-badge')
      expect(span.props.style).toBeUndefined()
    })

    it('no START: no badge and no leg', async () => {
      drei.lines = []
      drei.html = []
      await render()
      expect(drei.lines.filter((l) => l.name === 'start-leg')).toHaveLength(0)
      expect(drei.html.filter((h) => htmlText(h.children) === 'START')).toHaveLength(0)
    })
  })

  describe('Polish 4: the flown trail and the done checks', () => {
    const flown: MapModel = {
      ...model,
      trail: [{ from: [-20 * GM, 0, 0], to: [10 * GM, 5 * GM, 1 * GM] }],
      done: [{ locationId: 'checkmate', name: 'Checkmate', pos: [-20 * GM, 0, 0], stops: [0, 2] }]
    }
    const htmlText = (node: unknown): string => {
      if (typeof node === 'string' || typeof node === 'number') return String(node)
      if (!node || typeof node !== 'object') return ''
      if (Array.isArray(node)) return node.map(htmlText).join('')
      return htmlText((node as { props?: { children?: unknown } }).props?.children)
    }

    it('draws the flown path as a thin, faded magenta trail under the route, never a pick target', async () => {
      drei.lines = []
      await render({ model: flown })
      const route = drei.lines.find((l) => l.name === 'route')!
      const trail = drei.lines.find((l) => l.name === 'flown-trail')!
      expect(trail.color).toBe('#d946ef')
      expect(trail.transparent).toBe(true)
      expect(trail.opacity as number).toBeLessThan(0.5)
      expect(trail.lineWidth as number).toBeLessThan(route.lineWidth as number)
      expect(trail.dashed).toBeUndefined()
      expect(trail.renderOrder as number).toBeLessThan(route.renderOrder as number)
      expect(trail.points).toEqual([[-20, 0, 0], [10, 1, -5]])
      expect(trail.raycast).toBe(noRaycast)
    })

    it('marks each done stop with a small muted check', async () => {
      drei.html = []
      await render({ model: flown })
      const checks = drei.html.filter((h) => htmlText(h.children) === '✓')
      expect(checks).toHaveLength(1)
      expect(checks[0]!.position).toEqual([-20, 0, 0])
      const span = checks[0]!.children as { props: { className: string; title: string } }
      expect(span.props.className).toBe('map-done-mark')
      expect(span.props.title).toBe('DONE · Checkmate')
    })

    it('past stops P10: the check of the open done stop gets the cyan ring (still letting the pointer through)', async () => {
      const classOf = async (openDone: number | null): Promise<string> => {
        drei.html = []
        await render({ model: flown, openDone })
        const check = drei.html.filter((h) => htmlText(h.children) === '✓').at(-1)!
        return (check.children as { props: { className: string } }).props.className
      }
      expect(await classOf(2)).toBe('map-done-mark active')
      expect(await classOf(0)).toBe('map-done-mark active')
      expect(await classOf(1)).toBe('map-done-mark')
      expect(await classOf(null)).toBe('map-done-mark')
    })

    it('nothing flown: no trail and no check', async () => {
      drei.lines = []
      drei.html = []
      await render()
      expect(drei.lines.filter((l) => l.name === 'flown-trail')).toHaveLength(0)
      expect(drei.html.filter((h) => htmlText(h.children) === '✓')).toHaveLength(0)
    })
  })

  it('draws an exit arrow at each gateway the route leaves by', async () => {
    const r = await render()
    expect(r.scene.findAllByProps({ name: 'exit:pyro-gw-stanton' })).toHaveLength(1)
  })

  it('outlines an estimated body with a dashed ring and no other', async () => {
    const r = await render()
    expect(r.scene.findByProps({ name: 'body:pyro-vuur' }).parent!.findAllByProps({ name: 'approx-outline' })).toHaveLength(1)
    expect(r.scene.findByProps({ name: 'body:pyro-v' }).parent!.findAllByProps({ name: 'approx-outline' })).toHaveLength(0)
  })

  it('keeps a body visible in system view (minimum on-screen radius)', async () => {
    const scale = (r: Awaited<ReturnType<typeof render>>, id: string): number =>
      (r.scene.findByProps({ name: `sphere:${id}` }).parent!.instance as unknown as { scale: Vector3 }).scale.x
    // Pyro V is 7.8 Mm: 0.0078 Gm, far below a pixel across a whole system
    expect(scale(await render(), 'pyro-v')).toBeGreaterThan(0.0078 * 2)
  })

  it('rings the planets around the star and the moons around their planet', async () => {
    const r = await render()
    expect(r.scene.findAllByProps({ name: 'orbit:pyro-v' })).toHaveLength(1)
    expect(r.scene.findAllByProps({ name: 'orbit:pyro-vuur' })).toHaveLength(1)
  })

  it('never picks a decoration: rays through rings, grid, drop and lat/long lines hit no line', async () => {
    const r = await render()
    const scene = r.scene.instance as unknown as Object3D
    scene.updateMatrixWorld(true)
    const hit = (x: number, z: number): Object3D[] =>
      new Raycaster(new Vector3(x, 100, z), new Vector3(0, -1, 0)).intersectObject(scene, true).map((i) => i.object)
    // the planet's orbit ring (radius 40) and the polar grid on the ecliptic, the ruin marker's drop line
    for (const objects of [hit(0, -40), hit(-40, 0), hit(10, -5), hit(0, 0), hit(40, 0)]) {
      expect(objects.filter((o) => (o as { isLine?: boolean }).isLine).map((o) => o.name)).toEqual([])
    }
  })

  it('ALL view: dashed jump lanes in its schematic units and no polar grid; system view has the grid', async () => {
    drei.lines = []
    const all: MapModel = {
      ...model,
      routeSegments: [],
      exits: [],
      clusters: [{ system: 'pyro', offset: [0, 0, 0], summary: 'PYRO · 2 STOPS · 64 SCU DROP' }],
      lanes: [{ from: [-500, 0, 0], to: [2500, 0, 0] }]
    }
    const r = await render({ model: all, view: { mode: 'all' } })
    expect(r.scene.findAllByProps({ name: 'polar-grid' })).toHaveLength(0)
    const lane = drei.lines.find((l) => l.name === 'lane')!
    expect(lane.dashed).toBe(true)
    expect(lane.points).toEqual([[-5, 0, 0], [25, 0, 0]])
    expect((await render()).scene.findAllByProps({ name: 'polar-grid' })).toHaveLength(1)
  })

  describe('ALL view clusters', () => {
    const three: MapModel = {
      ...model,
      markers: [],
      bodies: [],
      routeSegments: [],
      exits: [],
      clusters: [
        { system: 'stanton', offset: [-3000, 0, 0], summary: 'STANTON · 2 STOPS · 64 SCU DROP' },
        { system: 'pyro', offset: [0, 0, 0], summary: 'PYRO · 1 STOP · 0 SCU DROP' },
        { system: 'nyx', offset: [3000, 0, 0], summary: 'NYX · —' }
      ]
    }
    const textIn = (node: unknown): string => (typeof node === 'string' ? node : '')
    const click = (r: Awaited<ReturnType<typeof render>>, system: string, data: Record<string, unknown> = {}) =>
      r.fireEvent(r.scene.findByProps({ name: `cluster:${system}` }), 'click', { delta: 0, stopPropagation: () => {}, intersections: [], ...data })

    it('draws one summary tag per system', async () => {
      drei.html = []
      await render({ model: three, view: { mode: 'all' } })
      const tags = drei.html.map((h) => (h.children as { props: { children: unknown } }).props.children).map(textIn)
      expect(tags).toEqual(expect.arrayContaining(['STANTON · 2 STOPS · 64 SCU DROP', 'PYRO · 1 STOP · 0 SCU DROP', 'NYX · —']))
    })

    it('a click on a cluster opens that system; a drag (pan) does not', async () => {
      const onOpenSystem = vi.fn()
      const r = await render({ model: three, view: { mode: 'all' }, onOpenSystem })
      await click(r, 'nyx')
      expect(onOpenSystem).toHaveBeenCalledWith('nyx')
      await click(r, 'stanton', { delta: 40 })
      expect(onOpenSystem).toHaveBeenCalledTimes(1)
    })

    it('a click that lands on a body or a stop marker belongs to it, not to the cluster', async () => {
      const onOpenSystem = vi.fn()
      const r = await render({ model: three, view: { mode: 'all' }, onOpenSystem })
      await click(r, 'pyro', { intersections: [{ object: { userData: { bodyId: 'pyro-v' } } }] })
      await click(r, 'pyro', { intersections: [{ object: { userData: { stopInstances: [true] } } }] })
      expect(onOpenSystem).not.toHaveBeenCalled()
    })

    it('the whole summary tag is a click target too (a tap on it opens the system), under the tag, never in front of a body', async () => {
      const onOpenSystem = vi.fn()
      drei.html = []
      const r = await render({ model: three, view: { mode: 'all' }, onOpenSystem })
      const tag = r.scene.findByProps({ name: 'cluster-tag:stanton' })
      const tagHtml = drei.html.find((h) => (h.children as { props: { children: unknown } }).props.children === 'STANTON · 2 STOPS · 64 SCU DROP')!
      expect((tag.instance as unknown as { position: Vector3 }).position.toArray()).toEqual(tagHtml.position)
      const hit = (data: Record<string, unknown>) => r.fireEvent(tag, 'click', { delta: 0, stopPropagation: () => {}, intersections: [], ...data })
      await hit({})
      await hit({ delta: 40 })
      await hit({ intersections: [{ object: { userData: { bodyId: 'stanton-hurston' } } }] })
      expect(onOpenSystem.mock.calls).toEqual([['stanton']])
      expect((tag.instance as unknown as { material: { visible: boolean } }).material.visible).toBe(false)
    })

    it('has no cluster targets outside ALL view', async () => {
      const r = await render()
      expect(r.scene.findAllByProps({ name: 'cluster:pyro' })).toHaveLength(0)
      expect(r.scene.findAllByProps({ name: 'cluster-tag:pyro' })).toHaveLength(0)
    })
  })

  describe('Polish 1 §11: kind colours and models', () => {
    const hex = (c: { getHexString: () => string }): string => `#${c.getHexString()}`
    const instanceHex = (mesh: InstancedMesh, i: number): string => {
      const c = new Color()
      mesh.getColorAt(i, c)
      return hex(c)
    }

    it('stations are one instanced low-poly model: route stops in their location colour, the rest white/steel', async () => {
      const r = await render()
      const mesh = r.scene.findByProps({ name: 'markers:station' }).instance as unknown as InstancedMesh & { material: { roughness: number; metalness: number } }
      // ruin (stop 1·3), checkmate (no stop), orbituary (stop 2, no colour given)
      expect(mesh.count).toBe(3)
      expect([0, 1, 2].map((i) => instanceHex(mesh, i))).toEqual(['#a76b5e', '#d8dee0', '#d8dee0'])
      // matte
      expect([mesh.material.roughness, mesh.material.metalness]).toEqual([1, 0])
      // against each one's 56 px pick square (the same distance): a stop at 22 px, another place at 14 px
      const hits = r.scene.findByProps({ name: 'marker-hits' }).instance as unknown as InstancedMesh
      expect(instanceScale(mesh, 0) / instanceScale(hits, 0)).toBeCloseTo(22 / 56, 6)
      expect(instanceScale(mesh, 1) / instanceScale(hits, 1)).toBeCloseTo(14 / 56, 6)
    })

    it('a gateway is a larger lilac portal ring with a faint glow inside', async () => {
      const r = await render()
      const ring = r.scene.findByProps({ name: 'markers:gateway' }).instance as unknown as InstancedMesh
      const glow = r.scene.findByProps({ name: 'markers:gateway-glow' }).instance as unknown as InstancedMesh & { material: { transparent: boolean; opacity: number } }
      expect([ring.count, glow.count]).toEqual([1, 1])
      expect(instanceHex(ring, 0)).toBe('#9b8ec4')
      expect(glow.material.transparent).toBe(true)
      expect(glow.material.opacity).toBeLessThan(0.35)
      const hits = r.scene.findByProps({ name: 'marker-hits' }).instance as unknown as InstancedMesh
      // the gateway is marker 3: drawn at 24 px against its 56 px pick square
      expect(instanceScale(ring, 0) / instanceScale(hits, 3)).toBeCloseTo(24 / 56, 6)
    })

    it('each marker keeps its own pick square: the pick squares are indexed by the model marker', async () => {
      const r = await render()
      const hits = r.scene.findByProps({ name: 'marker-hits' }).instance as unknown as InstancedMesh
      expect(hits.count).toBe(4)
    })

    it('planets are sand and moons blue-grey matte spheres', async () => {
      const r = await render()
      const material = (id: string) => (r.scene.findByProps({ name: `sphere:${id}` }).instance as unknown as { material: { color: Color; roughness: number } }).material
      expect(hex(material('pyro-v').color)).toBe('#b89b6a')
      expect(hex(material('pyro-vuur').color)).toBe('#7f97a6')
      expect(material('pyro-v').roughness).toBe(1)
    })
  })

  describe('fix round 1: touch targets, touch focus, markers above bodies', () => {
    const visualScale = (r: Awaited<ReturnType<typeof render>>, id: string): number =>
      (r.scene.findByProps({ name: `sphere:${id}` }).parent!.instance as unknown as { scale: Vector3 }).scale.x
    const pickScale = (r: Awaited<ReturnType<typeof render>>, id: string): number =>
      (r.scene.findByProps({ name: `body:${id}` }).instance as unknown as { scale: Vector3 }).scale.x

    it('gives every marker a 56 px pick square (stop markers are drawn at 22 px)', async () => {
      const r = await render()
      const visual = r.scene.findByProps({ name: 'markers:station' }).instance as unknown as InstancedMesh
      const hits = r.scene.findByProps({ name: 'marker-hits' }).instance as unknown as InstancedMesh
      expect(instanceScale(hits, 0) / instanceScale(visual, 0)).toBeCloseTo(56 / 22, 6)
    })

    it('picks the stop nearest the pointer on screen when pick squares overlap, not the nearest in depth', async () => {
      const onSelectStop = vi.fn()
      const r = await render({ onSelectStop })
      const hits = r.scene.findByProps({ name: 'marker-hits' })
      const camera = new PerspectiveCamera(45, 1.5, 0.1, 1000)
      camera.position.set(0, 100, 0.001)
      camera.lookAt(0, 0, 0)
      camera.updateMatrixWorld(true)
      const at = (p: [number, number, number]): Vector2 => {
        const v = new Vector3(...p).project(camera)
        return new Vector2(v.x + 0.01, v.y)
      }
      // ruin (stop 1) is first in depth, checkmate (no stop) second, orbituary (stop 2) under the finger
      const intersections = [0, 1, 2].map((instanceId) => ({ object: hits.instance, instanceId }))
      const click = (pointer: Vector2) => r.fireEvent(hits, 'click', { instanceId: 0, intersections, pointer, camera, delta: 0, stopPropagation: () => {} })
      await click(at([0, 0, 30]))
      await click(at([10, 1, -5]))
      expect(onSelectStop.mock.calls).toEqual([[2], [1]])
    })

    it('lets a finger drift up to 12 px on a tap; a mouse click that moved 10 px was a pan', async () => {
      const onSelectStop = vi.fn()
      const r = await render({ onSelectStop })
      const hits = r.scene.findByProps({ name: 'marker-hits' })
      await r.fireEvent(hits, 'click', { instanceId: 0, delta: 10, nativeEvent: { pointerType: 'mouse' }, stopPropagation: () => {} })
      await r.fireEvent(hits, 'click', { instanceId: 0, delta: 10, nativeEvent: { pointerType: 'touch' }, stopPropagation: () => {} })
      expect(onSelectStop.mock.calls).toEqual([[1]])
    })

    it('gives each planet and moon an invisible pick sphere of at least 28 px radius; the drawn sphere is never picked', async () => {
      const r = await render()
      for (const id of ['pyro-v', 'pyro-vuur']) {
        const pick = r.scene.findByProps({ name: `body:${id}` }).instance as unknown as { material: { visible: boolean } }
        expect(pick.material.visible).toBe(false)
        expect(pickScale(r, id)).toBeGreaterThan(visualScale(r, id))
        expect(r.scene.findByProps({ name: `sphere:${id}` }).props.raycast).toBe(noRaycast)
      }
      // 28 px vs the planet's 15 px minimum (§11 fix round 1)
      expect(pickScale(r, 'pyro-v') / visualScale(r, 'pyro-v')).toBeCloseTo(28 / PLANET_MIN_PX, 6)
    })

    it('focuses on a touch double tap (same body, 350 ms, 30 px), and a following dblclick does not focus again', async () => {
      const onFocus = vi.fn()
      const r = await render({ onFocus })
      const pick = r.scene.findByProps({ name: 'body:pyro-v' })
      const tap = (t: number, x: number) =>
        r.fireEvent(pick, 'click', { delta: 0, nativeEvent: { pointerType: 'touch', timeStamp: t, clientX: x, clientY: 300 }, stopPropagation: () => {} })
      await tap(1000, 300)
      expect(onFocus).not.toHaveBeenCalled()
      await tap(1250, 310)
      await r.fireEvent(pick, 'doubleClick', { nativeEvent: { timeStamp: 1260 }, stopPropagation: () => {} })
      expect(onFocus.mock.calls).toEqual([['pyro-v']])
      // too slow a second tap is no double tap
      await tap(5000, 300)
      await tap(5400, 300)
      expect(onFocus).toHaveBeenCalledTimes(1)
    })

    it('draws markers and the route above the bodies (no depth test, later render order)', async () => {
      drei.lines = []
      const r = await render()
      for (const name of ['markers:station', 'markers:gateway']) {
        const mesh = r.scene.findByProps({ name }).instance as unknown as { renderOrder: number; material: { depthTest: boolean } }
        expect(mesh.material.depthTest, name).toBe(false)
        expect(mesh.renderOrder, name).toBeGreaterThan(0)
      }
      const route = drei.lines.find((l) => l.name === 'route')!
      expect(route.depthTest).toBe(false)
      expect(route.renderOrder as number).toBeGreaterThan(0)
    })

    it('§11: a planet keeps its least size on screen however close its stations are (they are drawn over it); moons stay true to scale in system view', async () => {
      // the hub is 0.2 Gm off Pyro V (true radius 0.0078 Gm): before, the planet was capped at 0.08 Gm, a speck
      const hub = { locationId: 'hub', name: 'Hub', pos: [40.2 * GM, 0, 0] as [number, number, number], kind: 'station' as const, stopNumbers: [], color: null, approx: false }
      const r = await render({ model: { ...model, markers: [...model.markers, hub] } })
      // the drawn sphere against its 28 px pick sphere: 15 px on screen
      expect(visualScale(r, 'pyro-v') / pickScale(r, 'pyro-v')).toBeCloseTo(PLANET_MIN_PX / 28, 6)
      expect(PLANET_MIN_PX * 2).toBeGreaterThan(26)
      expect(visualScale(r, 'pyro-vuur')).toBeCloseTo(0.00045, 12)
    })

    it('§11: a small sphere is a plain sand disc (its lat/long lines would read as a glyph); a large one shows them', () => {
      expect(latLongShown(PLANET_MIN_PX)).toBe(false)
      expect(latLongShown(LAT_LONG_MIN_PX)).toBe(true)
    })

    it('§11: a small planet on screen hides its lat/long lines', async () => {
      const r = await render()
      expect((r.scene.findByProps({ name: 'sphere:pyro-v' }).parent!.findByProps({ name: 'lat-long' }).instance as unknown as { visible: boolean }).visible).toBe(false)
    })
  })

  describe('cards, tooltips and view commands', () => {
    /** the text in a recorded Html's element tree (function components are not rendered: their props' strings count) */
    const textOf = (node: unknown): string => {
      if (typeof node === 'string' || typeof node === 'number') return String(node)
      if (!node || typeof node !== 'object') return ''
      if (Array.isArray(node)) return node.map(textOf).join('')
      const props = (node as { props?: Record<string, unknown> }).props ?? {}
      return Object.values(props).map(textOf).join(' ')
    }
    /** the last recorded Html whose element tree contains `text` */
    const htmlWith = (text: string): Record<string, unknown> | undefined => drei.html.filter((h) => textOf(h.children).includes(text)).at(-1)
    const fire = (r: Awaited<ReturnType<typeof render>>, name: string, event: string, data: Record<string, unknown>) =>
      r.fireEvent(r.scene.findByProps({ name }), event, { delta: 0, stopPropagation: () => {}, ...data })

    it("anchors the selected stop's card at its marker", async () => {
      drei.html = []
      await render({ selectedStop: 3, card: <div className="probe-card">CARD-3</div> })
      // stop 3 is Ruin Station's second visit: its marker carries 1 and 3
      expect(htmlWith('CARD-3')?.position).toEqual([10, 1, -5])
      drei.html = []
      await render({ selectedStop: null, card: <div>CARD-X</div> })
      expect(htmlWith('CARD-X')).toBeUndefined()
    })

    /** recorded hover hints: the names they show */
    type HintAnchor = { props?: { className?: string; children?: { props: { className: string; children: string } } } }
    const hintNames = (): string[] =>
      drei.html.flatMap((h) => {
        const anchor = h.children as HintAnchor | undefined
        const hint = anchor?.props?.children?.props
        return anchor?.props?.className === 'map-hint-anchor' && hint?.className === 'map-tooltip map-hover-hint' ? [hint.children] : []
      })

    it('a mouse hover on a place without a stop shows only its name after 150 ms, never its tooltip; a click or a tap opens the tooltip; never for a stop', async () => {
      const placeTooltip = vi.fn((m: { name: string }) => <span>{`TIP ${m.name}`}</span>)
      drei.html = []
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
      try {
        const r = await render({ placeTooltip })
        await fire(r, 'marker-hits', 'pointerMove', { instanceId: 1, nativeEvent: { pointerType: 'mouse' } })
        await ReactThreeTestRenderer.act(async () => void vi.advanceTimersByTime(100))
        expect(hintNames()).toEqual([])
        await ReactThreeTestRenderer.act(async () => void vi.advanceTimersByTime(60))
        expect(hintNames().at(-1)).toBe('CHECKMATE')
        expect(drei.html.filter((h) => (h.children as HintAnchor).props?.className === 'map-hint-anchor').at(-1)?.position).toEqual([-20, 0, 0])
        // resting there longer still opens nothing
        await ReactThreeTestRenderer.act(async () => void vi.advanceTimersByTime(5000))
        expect(htmlWith('TIP Checkmate')).toBeUndefined()
        expect(placeTooltip).not.toHaveBeenCalled()
        await fire(r, 'marker-hits', 'click', { instanceId: 1, nativeEvent: { pointerType: 'mouse', timeStamp: 1000, detail: 1 } })
        expect(htmlWith('TIP Checkmate')?.position).toEqual([-20, 0, 0])
      } finally {
        vi.useRealTimers()
      }
      drei.html = []
      const t = await render({ placeTooltip })
      await fire(t, 'marker-hits', 'click', { instanceId: 3, nativeEvent: { pointerType: 'touch' } })
      expect(htmlWith('TIP Pyro Gateway (Stanton)')?.position).toEqual([50, 0, 0])
      drei.html = []
      placeTooltip.mockClear()
      const s = await render({ placeTooltip })
      await fire(s, 'marker-hits', 'pointerMove', { instanceId: 0, nativeEvent: { pointerType: 'mouse' } })
      await fire(s, 'marker-hits', 'click', { instanceId: 2, nativeEvent: { pointerType: 'touch' } })
      expect(placeTooltip.mock.calls.map(([m]) => m.name)).not.toContain('Ruin Station')
      expect(placeTooltip.mock.calls.map(([m]) => m.name)).not.toContain('Orbituary')
    })

    /** recorded zoom-level cards (a planet system's, a body's, a place tooltip) */
    const targetCards = (): Record<string, unknown>[] => drei.html.filter((h) => (h.children as { props?: { className?: string } } | undefined)?.props?.className === 'map-target-anchor')

    it("a stop marker in front of a body's pick sphere wins: the click selects the stop and opens no card", async () => {
      const onSelectStop = vi.fn()
      drei.html = []
      const r = await render({ onSelectStop })
      const hits = r.scene.findByProps({ name: 'marker-hits' })
      const pick = r.scene.findByProps({ name: 'body:pyro-v' })
      const intersections = [{ object: pick.instance }, { object: hits.instance, instanceId: 2 }]
      // whichever pick object the click reaches first, the stop under the pointer is meant
      await fire(r, 'body:pyro-v', 'click', { intersections, nativeEvent: { pointerType: 'mouse', timeStamp: 1 } })
      expect(onSelectStop.mock.calls).toEqual([[2]])
      expect(targetCards()).toEqual([])
    })

    it("a station overlapping a body wins the tap (its tooltip only); the body's card opens only with no marker under the pointer", async () => {
      const placeTooltip = (m: { name: string }) => <span>{`TIP ${m.name}`}</span>
      drei.html = []
      const r = await render({ placeTooltip })
      const pick = r.scene.findByProps({ name: 'body:pyro-v' })
      const hits = r.scene.findByProps({ name: 'marker-hits' })
      // Checkmate (no stop, index 1) under the finger, its pick square over the planet's pick sphere
      const over = [{ object: pick.instance }, { object: hits.instance, instanceId: 1 }]
      await fire(r, 'body:pyro-v', 'click', { intersections: over, nativeEvent: { pointerType: 'touch', timeStamp: 1 } })
      expect(htmlWith('TIP Checkmate')).toBeDefined()
      expect(targetCards().every((h) => textOf(h.children).includes('TIP Checkmate'))).toBe(true)
      // the body alone: the planet system's card
      drei.html = []
      await fire(r, 'body:pyro-v', 'click', { intersections: [{ object: pick.instance }], nativeEvent: { pointerType: 'mouse', timeStamp: 2 } })
      expect(targetCards().length).toBeGreaterThan(0)
      expect(htmlWith('TIP Checkmate')).toBeUndefined()
    })

    it('keeps a tapped tooltip through a new snapshot of the same view (new marker objects), and closes it on another view', async () => {
      const placeTooltip = (m: { name: string }) => <span>{`TIP ${m.name}`}</span>
      drei.html = []
      const r = await render({ placeTooltip })
      await fire(r, 'marker-hits', 'click', { instanceId: 1, nativeEvent: { pointerType: 'touch' } })
      expect(htmlWith('TIP Checkmate')).toBeDefined()
      drei.html = []
      const broadcast: MapModel = { ...model, markers: model.markers.map((m) => ({ ...m })) }
      await r.update(<MapScene model={broadcast} view={view} placeTooltip={placeTooltip} />)
      expect(htmlWith('TIP Checkmate')).toBeDefined()
      drei.html = []
      await r.update(<MapScene model={broadcast} view={{ mode: 'system', system: 'stanton' }} placeTooltip={placeTooltip} />)
      expect(htmlWith('TIP Checkmate')).toBeUndefined()
    })

    it('a tapped card stays when the pointer leaves (finger or mouse); a tap on nothing closes it', async () => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
      try {
        const placeTooltip = (m: { name: string }) => <span>{`TIP ${m.name}`}</span>
        const r = await render({ placeTooltip })
        const shown = async (): Promise<boolean> => {
          drei.html = []
          await r.update(<MapScene model={model} view={view} placeTooltip={placeTooltip} />)
          return htmlWith('TIP Checkmate') !== undefined
        }
        await fire(r, 'marker-hits', 'click', { instanceId: 1, nativeEvent: { pointerType: 'touch' } })
        await fire(r, 'marker-hits', 'pointerOut', { nativeEvent: { pointerType: 'touch' } })
        await fire(r, 'marker-hits', 'pointerOut', { nativeEvent: { pointerType: 'mouse' } })
        await ReactThreeTestRenderer.act(async () => void vi.advanceTimersByTime(5000))
        expect(await shown()).toBe(true)
        await fire(r, 'marker-hits', 'pointerMissed', {})
        expect(await shown()).toBe(false)
      } finally {
        vi.useRealTimers()
      }
    })

    describe('pointer intent: a hover names, a click opens (the flicker and FOCUS fixes)', () => {
      // Vuur 30 Gm off its planet: the system splits, each body is a target of its own
      const apart: MapModel = { ...model, bodies: model.bodies.map((b) => (b.id === 'pyro-vuur' ? { ...b, pos: [10 * GM, 30 * GM, 0] as [number, number, number] } : b)) }
      type Anchor = { children: { props?: { card?: { name: string } } } }
      const anchorOf = (h: Record<string, unknown> | undefined): Anchor | undefined => (h?.children as { props: Anchor } | undefined)?.props
      type Extra = Partial<Parameters<typeof MapScene>[0]>
      /** the open card's body name and the hover hints, read from a fresh render */
      const shown = async (r: Awaited<ReturnType<typeof render>>, extra: Extra = {}): Promise<{ card: string | null; hints: string[] }> => {
        drei.html = []
        await r.update(<MapScene model={apart} view={view} {...extra} />)
        return { card: anchorOf(targetCards().at(-1))?.children.props?.card?.name ?? null, hints: hintNames() }
      }
      const openCard = async (r: Awaited<ReturnType<typeof render>>, extra: Extra = {}): Promise<string | null> => (await shown(r, extra)).card
      const wait = (ms: number) => ReactThreeTestRenderer.act(async () => void vi.advanceTimersByTime(ms))
      const move = (r: Awaited<ReturnType<typeof render>>, id: string) => fire(r, `body:${id}`, 'pointerMove', { nativeEvent: { pointerType: 'mouse' } })
      const click = (r: Awaited<ReturnType<typeof render>>, id: string, timeStamp: number, detail = 1, pointerType = 'mouse') =>
        fire(r, `body:${id}`, 'click', { nativeEvent: { pointerType, timeStamp, detail, clientX: 300, clientY: 300 } })
      const key = (event: KeyboardEvent) => ReactThreeTestRenderer.act(async () => void window.dispatchEvent(event))

      it('a mouse resting 150 ms on a body shows its name only, never its card; moving back and forth between two bodies shows nothing', async () => {
        // the clock too: the hover intent reads performance.now, so a loaded machine cannot let real time slip in
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] })
        try {
          const r = await render({ model: apart })
          for (let i = 0; i < 20; i++) {
            await move(r, i % 2 === 0 ? 'pyro-v' : 'pyro-vuur')
            await wait(40)
          }
          expect(await shown(r)).toEqual({ card: null, hints: [] })
          // the last move was onto Vuur 40 ms ago: resting there names it at 150 ms
          await wait(100)
          expect(await shown(r)).toEqual({ card: null, hints: [] })
          await wait(20)
          expect(await shown(r)).toEqual({ card: null, hints: ['VUUR'] })
          await wait(10_000)
          expect(await shown(r)).toEqual({ card: null, hints: ['VUUR'] })
          // off every target: the hint goes
          await fire(r, 'body:pyro-vuur', 'pointerOut', { nativeEvent: { pointerType: 'mouse' } })
          expect(await shown(r)).toEqual({ card: null, hints: [] })
        } finally {
          vi.useRealTimers()
        }
      })

      it('a click opens the card and it stays (the pointer leaving, other hovers); the hint hides for the open card only', async () => {
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
        try {
          const r = await render({ model: apart })
          await move(r, 'pyro-v')
          await wait(160)
          expect((await shown(r)).hints).toEqual(['PYRO V'])
          await click(r, 'pyro-v', 1000)
          expect(await shown(r)).toEqual({ card: 'Pyro V', hints: [] })
          await move(r, 'pyro-vuur')
          await wait(160)
          await fire(r, 'body:pyro-vuur', 'pointerOut', { nativeEvent: { pointerType: 'mouse' } })
          await wait(10_000)
          expect(await openCard(r)).toBe('Pyro V')
          await move(r, 'pyro-vuur')
          await wait(160)
          expect(await shown(r)).toEqual({ card: 'Pyro V', hints: ['VUUR'] })
        } finally {
          vi.useRealTimers()
        }
      })

      it('a click on the same target closes its card; a click on another switches to it; a click on empty map closes it', async () => {
        const r = await render({ model: apart })
        await click(r, 'pyro-v', 1000)
        expect(await openCard(r)).toBe('Pyro V')
        await click(r, 'pyro-v', 3000)
        expect(await openCard(r)).toBeNull()
        await click(r, 'pyro-v', 5000)
        await click(r, 'pyro-vuur', 7000)
        expect(await openCard(r)).toBe('Vuur')
        await fire(r, 'body:pyro-v', 'pointerMissed', {})
        expect(await openCard(r)).toBeNull()
      })

      it('Esc closes the card (a key a field already used is left alone)', async () => {
        const r = await render({ model: apart })
        await click(r, 'pyro-v', 1000)
        const used = new KeyboardEvent('keydown', { key: 'Escape', cancelable: true })
        used.preventDefault()
        await key(used)
        expect(await openCard(r)).toBe('Pyro V')
        await key(new KeyboardEvent('keydown', { key: 'Enter' }))
        expect(await openCard(r)).toBe('Pyro V')
        await key(new KeyboardEvent('keydown', { key: 'Escape' }))
        expect(await openCard(r)).toBeNull()
      })

      it('a double click focuses the body once and closes the open card (the camera flies away from where it was anchored)', async () => {
        const onFocus = vi.fn()
        const r = await render({ model: apart, onFocus })
        // a card open elsewhere (Vuur), then a double click on Pyro V
        await click(r, 'pyro-vuur', 500, 1)
        expect(await openCard(r, { onFocus })).toBe('Vuur')
        await click(r, 'pyro-v', 1000, 1)
        await click(r, 'pyro-v', 1150, 2)
        await fire(r, 'body:pyro-v', 'doubleClick', { nativeEvent: { timeStamp: 1160, detail: 2 } })
        expect(onFocus.mock.calls).toEqual([['pyro-v']])
        expect(await openCard(r, { onFocus })).toBeNull()
        expect(targetCards()).toEqual([])
        // a dblclick the gate takes for the echo of that focus changes nothing: a card opened since stays
        await click(r, 'pyro-vuur', 1200, 1)
        await fire(r, 'body:pyro-v', 'doubleClick', { nativeEvent: { timeStamp: 1300, detail: 2 } })
        expect(onFocus).toHaveBeenCalledTimes(1)
        expect(await openCard(r, { onFocus })).toBe('Vuur')
      })

      it('a touch tap opens the card at once; a double tap focuses the body and closes it', async () => {
        const onFocus = vi.fn()
        const r = await render({ model: apart, onFocus })
        await click(r, 'pyro-vuur', 1000, 1, 'touch')
        expect(await openCard(r, { onFocus })).toBe('Vuur')
        expect(onFocus).not.toHaveBeenCalled()
        await click(r, 'pyro-vuur', 1250, 1, 'touch')
        expect(onFocus.mock.calls).toEqual([['pyro-vuur']])
        expect(await openCard(r, { onFocus })).toBeNull()
        expect(targetCards()).toEqual([])
        // a later single tap on it opens it again
        await click(r, 'pyro-vuur', 5000, 1, 'touch')
        expect(await openCard(r, { onFocus })).toBe('Vuur')
      })

      describe('a planet-bound stop (Hub, stop 5, 0.02 Gm off Pyro V; the system is whole from this far)', () => {
        const withHub: MapModel = {
          ...model,
          markers: [...model.markers, { locationId: 'hub', name: 'Hub', pos: [40.02 * GM, 0, 0], kind: 'station', stopNumbers: [5], color: '#a76b5e', approx: false, body: 'pyro-v' }]
        }
        const cam = { current: null as PerspectiveCamera | null }
        function Cam(): null {
          cam.current = useThree((s) => s.camera) as PerspectiveCamera
          return null
        }
        const scene = (extra: Extra = {}) => (
          <>
            <MapScene model={withHub} view={view} {...extra} />
            <Cam />
          </>
        )
        /** the open zoom-level card's name and the hover hints, from a fresh render */
        const now = async (r: Awaited<ReturnType<typeof render>>, extra: Extra = {}): Promise<{ card: string | null; hints: string[] }> => {
          // the second render shows what the first one's effects left
          await r.update(scene(extra))
          drei.html = []
          await r.update(scene(extra))
          return { card: anchorOf(targetCards().at(-1))?.children.props?.card?.name ?? null, hints: hintNames() }
        }

        it('I1: hovering the stop names its level target after the hover intent (no card); a click on it selects it', async () => {
          vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
          try {
            const onSelectStop = vi.fn()
            const r = await ReactThreeTestRenderer.create(scene({ onSelectStop }))
            await fire(r, 'marker-hits', 'pointerMove', { instanceId: 4, nativeEvent: { pointerType: 'mouse' } })
            await wait(160)
            expect(await now(r, { onSelectStop })).toEqual({ card: null, hints: ['PYRO V'] })
            expect(onSelectStop).not.toHaveBeenCalled()
            await fire(r, 'marker-hits', 'click', { instanceId: 4, nativeEvent: { pointerType: 'mouse' } })
            expect(onSelectStop.mock.calls).toEqual([[5]])
          } finally {
            vi.useRealTimers()
          }
        })

        it('M1: zooming in under a still mouse renames the hint on its own (no pointer move needed)', async () => {
          vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
          try {
            const r = await ReactThreeTestRenderer.create(scene())
            await move(r, 'pyro-vuur')
            await wait(160)
            expect((await now(r)).hints).toEqual(['PYRO V'])
            // the wheel zooms to the cursor: the camera 0.7 Gm from Vuur, the mouse where it was
            cam.current!.position.set(40.15, 0.5, 0.5)
            cam.current!.lookAt(40.15, 0, 0)
            await ReactThreeTestRenderer.act(async () => r.advanceFrames(1, 16))
            // the hover intent starts again on the new target
            await wait(100)
            expect((await now(r)).hints).toEqual([])
            await wait(60)
            expect(await now(r)).toEqual({ card: null, hints: ['VUUR'] })
          } finally {
            vi.useRealTimers()
          }
        })

        it('a new snapshot of the places forgets what the mouse rested on: no stale hit re-resolves on a zoom', async () => {
          vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
          try {
            const r = await ReactThreeTestRenderer.create(scene())
            await move(r, 'pyro-vuur')
            await wait(160)
            expect((await now(r)).hints).toEqual(['PYRO V'])
            const snapshot: MapModel = { ...withHub, markers: withHub.markers.map((m) => ({ ...m })), bodies: withHub.bodies.map((b) => ({ ...b })) }
            await r.update(scene({ model: snapshot }))
            cam.current!.position.set(40.15, 0.5, 0.5)
            cam.current!.lookAt(40.15, 0, 0)
            await ReactThreeTestRenderer.act(async () => r.advanceFrames(1, 16))
            await wait(200)
            expect((await now(r, { model: snapshot })).hints).toEqual(['PYRO V'])
          } finally {
            vi.useRealTimers()
          }
        })

        it('M5: a stop picked in the list closes an open zoom-level card, so the two never stack', async () => {
          const r = await ReactThreeTestRenderer.create(scene())
          await fire(r, 'body:pyro-v', 'click', { nativeEvent: { pointerType: 'touch', timeStamp: 1 } })
          expect((await now(r)).card).toBe('Pyro V')
          expect((await now(r, { selectedStop: 5, card: <div>CARD-5</div> })).card).toBeNull()
        })
      })
    })

    describe('view commands (the ref handle)', () => {
      const camera = { current: null as PerspectiveCamera | null }
      const resize = { current: null as null | ((width: number, height: number) => void) }
      function Probe(): null {
        camera.current = useThree((s) => s.camera) as PerspectiveCamera
        resize.current = useThree((s) => s.setSize)
        return null
      }
      const mount = (props: Partial<Parameters<typeof MapScene>[0]> = {}) => {
        const ref = createRef<MapCommands>()
        const element = (extra: Partial<Parameters<typeof MapScene>[0]> = {}) => (
          <>
            <MapScene model={model} view={view} ref={ref} {...props} {...extra} />
            <Probe />
          </>
        )
        return { ref, element, renderer: ReactThreeTestRenderer.create(element()) }
      }
      const ndc = (p: [number, number, number]): Vector3 => {
        camera.current!.updateMatrixWorld(true)
        return new Vector3(...p).project(camera.current!)
      }
      const act = ReactThreeTestRenderer.act

      it('frameStop pans to the stop: it ends up in the middle of the view, at the same zoom', async () => {
        const { ref, renderer } = mount()
        await renderer
        const look = (): Vector3 => camera.current!.getWorldDirection(new Vector3())
        const before = { dir: look(), at: camera.current!.position.clone() }
        await act(async () => ref.current!.frameStop(2))
        const c = ndc([0, 0, 30])
        expect(c.x).toBeCloseTo(0, 6)
        expect(c.y).toBeCloseTo(0, 6)
        // a pan: the camera moved, looking the same way from the same distance
        expect(camera.current!.position.distanceTo(before.at)).toBeGreaterThan(1)
        expect(look().angleTo(before.dir)).toBeCloseTo(0, 6)
      })

      it('FIT ROUTE frames the stops and the route closer than RESET VIEW frames the view; RESET VIEW restores the start', async () => {
        const { ref, renderer } = mount()
        await renderer
        const start = camera.current!.position.clone()
        await act(async () => ref.current!.fitRoute())
        const fit = camera.current!.position.clone()
        for (const p of [[10, 1, -5], [0, 0, 30], [50, 0, 0]] as [number, number, number][]) {
          const v = ndc(p)
          expect(Math.abs(v.x)).toBeLessThanOrEqual(1)
          expect(Math.abs(v.y)).toBeLessThanOrEqual(1)
        }
        await act(async () => ref.current!.frameStop(1))
        await act(async () => ref.current!.resetView())
        expect(camera.current!.position.distanceTo(start)).toBeCloseTo(0, 6)
        expect(fit.distanceTo(start)).toBeGreaterThan(0)
      })

      it('FIT ROUTE takes the START in', async () => {
        const far: MapModel = {
          ...model,
          start: { locationId: 'far', name: 'Far', pos: [-90 * GM, 0, 0] },
          startSegments: [{ from: [-90 * GM, 0, 0], to: [10 * GM, 5 * GM, 1 * GM] }],
          bounds: { min: [-90 * GM, -30 * GM, 0], max: [50 * GM, 5 * GM, 1 * GM] }
        }
        const { ref, renderer } = mount({ model: far })
        await renderer
        await act(async () => ref.current!.fitRoute())
        const v = ndc([-90, 0, 0])
        expect(Math.abs(v.x)).toBeLessThanOrEqual(1)
        expect(Math.abs(v.y)).toBeLessThanOrEqual(1)
      })

      it('a resize (a banner, full screen, the browser bars) keeps the camera where the owner left it; a new view frames again', async () => {
        const { ref, element, renderer } = mount()
        const r = await renderer
        const start = camera.current!.position.clone()
        await act(async () => ref.current!.frameStop(2))
        const framed = camera.current!.position.clone()
        expect(framed.distanceTo(start)).toBeGreaterThan(1)
        await act(async () => resize.current!(1280, 520))
        await act(async () => resize.current!(1280, 690))
        expect(camera.current!.position.distanceTo(framed)).toBeCloseTo(0, 6)
        // still a real view change frames the new view
        await r.update(element({ view: { mode: 'system', system: 'stanton' } }))
        expect(camera.current!.position.distanceTo(framed)).toBeGreaterThan(1)
      })

      it('frames a stop the view does not show yet once the new view shows it (list → map from another system)', async () => {
        const otherView: MapView = { mode: 'system', system: 'stanton' }
        const otherModel: MapModel = { ...model, bodies: [], markers: [], routeSegments: [], exits: [], bounds: { min: [-1e10, -1e10, -1e10], max: [1e10, 1e10, 1e10] } }
        const { ref, element, renderer } = mount({ model: otherModel, view: otherView })
        const r = await renderer
        await act(async () => ref.current!.frameStop(2))
        await r.update(element({ model, view }))
        const c = ndc([0, 0, 30])
        expect(c.x).toBeCloseTo(0, 6)
        expect(c.y).toBeCloseTo(0, 6)
      })
    })
  })

  it('pins every HTML label to the one element it is given', async () => {
    const target = { current: document.createElement('div') }
    drei.portals = []
    drei.html = []
    // with a card and a tooltip open too
    const r = await render({ htmlTarget: target, selectedStop: 1, card: <div>CARD</div>, placeTooltip: () => <span>TIP</span> })
    await r.fireEvent(r.scene.findByProps({ name: 'marker-hits' }), 'click', { instanceId: 1, delta: 0, nativeEvent: { pointerType: 'touch' }, stopPropagation: () => {} })
    expect(drei.portals.length).toBeGreaterThanOrEqual(5)
    expect(drei.portals.every((p) => p === target)).toBe(true)
    // and every one's wrapper lets the pointer through to the canvas (see mapHtmlHits.test.tsx)
    expect(drei.html.every((h) => h.wrapperClass === 'map-html')).toBe(true)
    await r.unmount()
  })
})

// ---- the build check: nothing the main chunk loads statically reaches three
// every source file the renderer can reach, as text, keyed by its root-relative path ('/src/...')
const SOURCES = import.meta.glob(['/src/client/**/*.{ts,tsx}', '/src/core/**/*.ts', '/src/shared/**/*.ts'], { query: '?raw', import: 'default', eager: true }) as Record<string, string>
const ALIAS: Record<string, string> = { '@core/': '/src/core/', '@shared/': '/src/shared/' }
const IMPORT = /^\s*(?:import|export)\s+(?!type\s)(?:[^'"]*?\s+from\s+)?['"]([^'"]+)['"]/gm

/** a '/'-separated path with its '.' and '..' steps folded */
function normalize(path: string): string {
  const out: string[] = []
  for (const part of path.split('/')) {
    if (part === '..') out.pop()
    else if (part !== '.' && part !== '') out.push(part)
  }
  return '/' + out.join('/')
}

function resolveLocal(from: string, spec: string): string | null {
  const alias = Object.keys(ALIAS).find((a) => spec.startsWith(a))
  const base = alias ? ALIAS[alias]! + spec.slice(alias.length) : spec.startsWith('.') ? from.slice(0, from.lastIndexOf('/') + 1) + spec : null
  if (!base) return null
  const path = normalize(base)
  return ['', '.ts', '.tsx', '/index.ts', '/index.tsx'].map((ext) => path + ext).find((f) => f in SOURCES) ?? null
}

/** every bare package the static import graph from `entry` reaches (a dynamic import() is a chunk boundary) */
function staticPackages(entry: string): Set<string> {
  expect(SOURCES[entry], entry).toBeDefined()
  const seen = new Set<string>()
  const packages = new Set<string>()
  const walk = (file: string): void => {
    if (seen.has(file)) return
    seen.add(file)
    for (const [, spec] of SOURCES[file]!.matchAll(IMPORT)) {
      const local = resolveLocal(file, spec!)
      if (local) walk(local)
      else if (!spec!.startsWith('.') && !spec!.startsWith('@core/') && !spec!.startsWith('@shared/')) packages.add(spec!)
    }
  }
  walk(entry)
  return packages
}

describe('the main chunk', () => {
  const isThree = (p: string): boolean => p === 'three' || p.startsWith('three/') || p.startsWith('@react-three/')

  it('(the check sees three where it is: the canvases themselves)', () => {
    expect([...staticPackages('/src/client/components/map/MapCanvas.tsx')]).toContain('three')
    expect([...staticPackages('/src/client/components/hold/HoldCanvas.tsx')]).toContain('@react-three/fiber')
  })

  it('statically reaches no three code from the app entry', () => {
    expect([...staticPackages('/src/client/main.tsx')].filter(isThree)).toEqual([])
  })

  it('reaches no three code through LazyMapCanvas: the map canvas is a dynamic import', () => {
    const lazy = '/src/client/components/map/LazyMapCanvas.tsx'
    expect(SOURCES[lazy]).toMatch(/import\(\s*'\.\/MapCanvas'\s*\)/)
    expect([...staticPackages(lazy)].filter(isThree)).toEqual([])
  })
})
