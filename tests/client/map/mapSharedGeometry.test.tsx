// M3: the unit geometries every map scene shares (kit.sharedGeometry) outlive the meshes that draw them:
// unmounting a scene, or switching views, never disposes them.
import ReactThreeTestRenderer from '@react-three/test-renderer'
import { describe, expect, it, vi } from 'vitest'
import type { BufferGeometry } from 'three'
import type { MapModel, MapView } from '../../../src/client/components/map/mapModel'
import { MapScene } from '../../../src/client/components/map/MapCanvas'

// the test renderer's CJS build require()s three, which logs a one-off deprecation warning
vi.hoisted(() => {
  ;(globalThis as unknown as { process: { noDeprecation: boolean } }).process.noDeprecation = true
})

vi.mock('@react-three/drei', () => ({ Html: () => null, Line: () => null, OrbitControls: () => null }))

const GM = 1e9
const model: MapModel = {
  bodies: [
    { id: 'pyro-star', name: 'Pyro', pos: [0, 0, 0], radius: 0.6e6, kind: 'star', approx: false, outposts: [], parent: null },
    { id: 'pyro-v', name: 'Pyro V', pos: [40 * GM, 0, 0], radius: 7.8e6, kind: 'planet', approx: true, outposts: [], parent: null },
    { id: 'pyro-vuur', name: 'Vuur', pos: [40.3 * GM, 0, 0], radius: 0.45e6, kind: 'moon', approx: false, outposts: [], parent: 'pyro-v' }
  ],
  markers: [
    { locationId: 'ruin', name: 'Ruin Station', pos: [10 * GM, 5 * GM, 0], kind: 'station', stopNumbers: [1], color: '#a76b5e', approx: false, body: null },
    { locationId: 'gate', name: 'Pyro Gateway (Nyx)', pos: [50 * GM, 0, 0], kind: 'gateway', stopNumbers: [], color: null, approx: false, body: null },
    { locationId: 'body:pyro-vuur', name: 'Vuur · Camp', pos: [40.3 * GM, 0, 0], kind: 'outpost', stopNumbers: [2], color: '#5e8aa7', approx: false, body: 'pyro-vuur', members: ['camp'] }
  ],
  routeSegments: [],
  exits: [],
  unplaced: [],
  bounds: { min: [0, 0, 0], max: [40.3 * GM, 5 * GM, 0] }
}
const view: MapView = { mode: 'system', system: 'pyro' }

/** every geometry the scene draws with, by object name */
function geometries(scene: { children: unknown[] }): Map<string, BufferGeometry> {
  const out = new Map<string, BufferGeometry>()
  const walk = (o: { name?: string; geometry?: BufferGeometry; children?: unknown[] }): void => {
    if (o.geometry && o.name) out.set(o.name, o.geometry)
    for (const c of o.children ?? []) walk(c as typeof o)
  }
  for (const c of scene.children) walk(c as Parameters<typeof walk>[0])
  return out
}

describe('shared map geometry (M3)', () => {
  it('is never disposed when the scene unmounts or the view changes; per-scene geometry is', async () => {
    const r = await ReactThreeTestRenderer.create(<MapScene model={model} view={view} />)
    const all = geometries(r.scene.instance as unknown as { children: unknown[] })
    const shared = ['sphere:pyro-v', 'lat-long', 'approx-outline', 'body:pyro-v', 'orbit:pyro-v', 'markers:station', 'markers:gateway', 'markers:gateway-glow', 'markers:pin', 'marker-hits'].map((n) => {
      expect(all.has(n), n).toBe(true)
      return all.get(n)!
    })
    const disposed = new Set<BufferGeometry>()
    for (const g of [...all.values()]) g.addEventListener('dispose', () => disposed.add(g))
    const drops = all.get('drop-lines')!
    await r.update(<MapScene model={model} view={{ mode: 'system', system: 'stanton' }} />)
    await r.unmount()
    expect(shared.filter((g) => disposed.has(g))).toEqual([])
    // the drop lines belong to this scene's markers: they go with it
    expect(disposed.has(drops)).toBe(true)
  })

  it('the materials of the meshes and lines drawing it are disposed on unmount: nothing leaks per remount', async () => {
    // R3F 9.8 disposes the unmounted object and its child instances (the materials), never a prop geometry: no
    // dispose={null} is needed to keep the shared geometry, and one would leak these materials
    const r = await ReactThreeTestRenderer.create(<MapScene model={model} view={view} />)
    const names = ['sphere:pyro-v', 'lat-long', 'approx-outline', 'body:pyro-v', 'orbit:pyro-v', 'markers:station', 'markers:gateway', 'markers:gateway-glow', 'markers:pin', 'marker-hits']
    const materials = names.flatMap((name) => r.scene.findAllByProps({ name }).map((n) => (n.instance as unknown as { material: { addEventListener: (t: string, f: () => void) => void } }).material))
    expect(materials.length).toBeGreaterThanOrEqual(names.length)
    let disposed = 0
    for (const m of materials) m.addEventListener('dispose', () => disposed++)
    for (const name of names) for (const n of r.scene.findAllByProps({ name })) expect(n.props.dispose, name).toBeUndefined()
    await r.unmount()
    expect(disposed).toBe(materials.length)
  })
})
