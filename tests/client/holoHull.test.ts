import { BoxGeometry, Group, Mesh, MeshStandardMaterial } from 'three'
import { beforeEach, describe, expect, it, vi } from 'vitest'

// the loaders are stand-ins: what was loaded, and which Draco loaders were disposed
const loaders = vi.hoisted(() => ({ disposed: 0, created: 0, fail: false, scenes: new Map<string, unknown>() }))
vi.mock('three/examples/jsm/loaders/DRACOLoader.js', () => ({
  DRACOLoader: class {
    constructor() {
      loaders.created++
    }
    dispose(): void {
      loaders.disposed++
    }
  }
}))
vi.mock('three/examples/jsm/loaders/GLTFLoader.js', () => ({
  GLTFLoader: class {
    setDRACOLoader(): void {}
    async loadAsync(url: string): Promise<{ scene: unknown }> {
      await Promise.resolve()
      if (loaders.fail) throw new Error('HTTP 503')
      return { scene: loaders.scenes.get(url) }
    }
  }
}))

const { loadHull, prepareHull } = await import('../../src/client/components/hold/holoHull')

const model = (): { scene: Group; geometry: BoxGeometry; material: MeshStandardMaterial } => {
  const geometry = new BoxGeometry(1, 1, 1)
  const material = new MeshStandardMaterial()
  const scene = new Group().add(new Mesh(geometry, material))
  return { scene, geometry, material }
}

beforeEach(() => {
  loaders.disposed = 0
  loaders.created = 0
  loaders.fail = false
})

describe('loading a ship hull (Polish 2 §3 fix round)', () => {
  it('frees the Draco decoder and its workers once the model is decoded, or has failed', async () => {
    const a = model()
    loaders.scenes.set('/holo/ship-a.glb', a.scene)
    await loadHull('ship-a')
    expect(loaders.disposed).toBe(loaders.created)
    expect(loaders.created).toBe(1)
    loaders.fail = true
    await expect(loadHull('ship-fail')).rejects.toThrow('HTTP 503')
    expect(loaders.disposed).toBe(loaders.created)
  })

  it("keeps one ship's hull: loading another frees the previous one's geometry", async () => {
    const b = model()
    const c = model()
    loaders.scenes.set('/holo/ship-b.glb', b.scene)
    loaders.scenes.set('/holo/ship-c.glb', c.scene)
    const dropped = vi.fn()
    b.geometry.addEventListener('dispose', dropped)
    await loadHull('ship-b')
    expect(await loadHull('ship-b')).toBe(await loadHull('ship-b'))
    expect(dropped).not.toHaveBeenCalled()
    await loadHull('ship-c')
    expect(dropped).toHaveBeenCalledTimes(1)
  })

  it("frees the model's own materials when the hologram material replaces them", () => {
    const d = model()
    const dropped = vi.fn()
    d.material.addEventListener('dispose', dropped)
    prepareHull(d.scene)
    expect(dropped).toHaveBeenCalledTimes(1)
  })
})
