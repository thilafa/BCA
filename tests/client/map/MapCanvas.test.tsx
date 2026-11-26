import ReactThreeTestRenderer from '@react-three/test-renderer'
import { MOUSE, Raycaster, TOUCH, Vector3, type Object3D } from 'three'
import { describe, expect, it, vi } from 'vitest'
import type { MapModel, MapView } from '../../../src/client/components/map/mapModel'
import { MapScene } from '../../../src/client/components/map/MapCanvas'
import { noRaycast } from '../../../src/client/components/hold/holdGeometry'

// the test renderer's CJS build require()s three, which logs a one-off deprecation warning
vi.hoisted(() => {
  ;(globalThis as unknown as { process: { noDeprecation: boolean } }).process.noDeprecation = true
})

// drei needs a real WebGL canvas; the scene graph is what is under test (each mocked part records its props)
const drei = vi.hoisted(() => ({ portals: [] as unknown[], controls: [] as Record<string, unknown>[], lines: [] as Record<string, unknown>[] }))
vi.mock('@react-three/drei', () => ({
  Html: ({ portal }: { portal?: unknown }) => {
    drei.portals.push(portal)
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
  })

  it('focuses a planet or moon on double-click, never the star', async () => {
    const onFocus = vi.fn()
    const r = await render({ onFocus })
    const dbl = { stopPropagation: () => {} }
    await r.fireEvent(r.scene.findByProps({ name: 'body:pyro-v' }), 'doubleClick', dbl)
    await r.fireEvent(r.scene.findByProps({ name: 'body:pyro-vuur' }), 'doubleClick', dbl)
    await r.fireEvent(r.scene.findByProps({ name: 'body:pyro-star' }), 'doubleClick', dbl)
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

  it('draws one instanced marker per model marker, plus a drop line to the ecliptic for each', async () => {
    const r = await render()
    const markers = r.scene.findByProps({ name: 'markers' }).instance as unknown as { count: number }
    expect(markers.count).toBe(4)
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

  it('draws an exit arrow at each gateway the route leaves by', async () => {
    const r = await render()
    expect(r.scene.findAllByProps({ name: 'exit:pyro-gw-stanton' })).toHaveLength(1)
  })

  it('outlines an estimated body with a dashed ring and no other', async () => {
    const r = await render()
    expect(r.scene.findByProps({ name: 'body:pyro-vuur' }).parent!.findAllByProps({ name: 'approx-outline' })).toHaveLength(1)
    expect(r.scene.findByProps({ name: 'body:pyro-v' }).parent!.findAllByProps({ name: 'approx-outline' })).toHaveLength(0)
  })

  it('keeps a body visible in system view (minimum on-screen radius) and true to scale in focus view', async () => {
    const scale = (r: Awaited<ReturnType<typeof render>>, id: string): number =>
      (r.scene.findByProps({ name: `body:${id}` }).parent!.instance as unknown as { scale: Vector3 }).scale.x
    // Pyro V is 7.8 Mm: 0.0078 Gm, far below a pixel across a whole system
    expect(scale(await render(), 'pyro-v')).toBeGreaterThan(0.0078 * 2)
    const focus: MapModel = { ...model, bodies: [{ ...model.bodies[1]!, pos: [0, 0, 0] }], markers: [], routeSegments: [], exits: [], bounds: { min: [-7.8e6, -7.8e6, -7.8e6], max: [7.8e6, 7.8e6, 7.8e6] } }
    expect(scale(await render({ model: focus, view: { mode: 'focus', system: 'pyro', bodyId: 'pyro-v' } }), 'pyro-v')).toBeCloseTo(7.8, 9)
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

  it('pins every HTML label to the one element it is given', async () => {
    const target = { current: document.createElement('div') }
    drei.portals = []
    const r = await render({ htmlTarget: target })
    expect(drei.portals.length).toBeGreaterThanOrEqual(3)
    expect(drei.portals.every((p) => p === target)).toBe(true)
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
