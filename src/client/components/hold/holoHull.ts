// The ship hologram's hull: the FleetYards model the PC serves at /holo/<slug>.glb, drawn as a translucent blue
// Fresnel shell (the look of the holo spike). Part of the hold's lazy three chunk.
import { useEffect, useState } from 'react'
import { AdditiveBlending, Box3, Color, FrontSide, ShaderMaterial, type Material, type Mesh, type Object3D } from 'three'
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import type { Vec3 } from './holdGeometry'
import { noRaycast } from './holdGeometry'

const HULL_COLOR = '#3a8cff'

export interface LoadedHull {
  /** the model, every mesh on the hologram material and never a pick target */
  object: Object3D
  /** its bounding box in its own frame (metres) */
  box: { min: Vec3; max: Vec3 }
}

export type HoloStatus = 'off' | 'loading' | 'ready' | 'unavailable'

let material: ShaderMaterial | null = null

/**
 * Fresnel rim, additive, no depth write: the hull glows at its silhouette and never hides the cargo grids. Front faces
 * only: a double-sided shell drew every pixel of the hull twice (the far side through the near one).
 */
export function holoMaterial(): ShaderMaterial {
  material ??= new ShaderMaterial({
    name: 'holo-hull',
    uniforms: { color: { value: new Color(HULL_COLOR) } },
    vertexShader: `varying vec3 vN; varying vec3 vV; varying float vY;
      void main() {
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vN = normalize(normalMatrix * normal);
        vV = normalize(-mv.xyz);
        vY = (modelMatrix * vec4(position, 1.0)).y;
        gl_Position = projectionMatrix * mv;
      }`,
    // static scan lines: the hold renders on demand, so nothing animates
    fragmentShader: `uniform vec3 color; varying vec3 vN; varying vec3 vV; varying float vY;
      void main() {
        float f = pow(1.0 - abs(dot(normalize(vN), normalize(vV))), 2.2);
        float scan = 0.85 + 0.15 * sin(vY * 6.0);
        gl_FragColor = vec4(color * (0.08 + f * 0.9) * scan, 0.015 + f * 0.3);
      }`,
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
    side: FrontSide
  })
  return material
}

/**
 * Puts every mesh of a loaded model on the hologram material (its own materials freed), drawn before the grids and
 * never picked.
 */
export function prepareHull(object: Object3D): LoadedHull {
  const shared = holoMaterial()
  object.traverse((o) => {
    const mesh = o as Mesh
    if (!mesh.isMesh) return
    for (const m of ([] as Material[]).concat(mesh.material)) if (m !== shared) m.dispose()
    mesh.material = shared
    mesh.raycast = noRaycast
    mesh.renderOrder = -1
  })
  const box = new Box3().setFromObject(object)
  return { object, box: { min: box.min.toArray(), max: box.max.toArray() } }
}

/** A copy of the hull for one canvas (an object has one parent): geometry and material shared, still never picked. */
export function cloneHull(hull: LoadedHull): Object3D {
  const copy = hull.object.clone()
  copy.traverse((o) => {
    if ((o as Mesh).isMesh) o.raycast = noRaycast
  })
  return copy
}

/**
 * Loads and decodes one model, then frees the Draco decoder and its worker pool (up to 4 workers, each holding a wasm
 * instance): a tablet keeps none of them alive between ships. three's DRACOLoader names its decoder files by
 * import.meta.url, so the build bundles them as the app's own assets, served by the PC (never a CDN).
 */
async function decode(url: string): Promise<Object3D> {
  const draco = new DRACOLoader()
  const loader = new GLTFLoader()
  loader.setDRACOLoader(draco)
  try {
    return (await loader.loadAsync(url)).scene
  } finally {
    draco.dispose()
  }
}

/** frees a hull no canvas shows any more (another ship's): its geometry is the bulk of its memory */
function release(hull: Promise<LoadedHull>): void {
  hull.then(
    (h) =>
      h.object.traverse((o) => {
        if ((o as Mesh).isMesh) (o as Mesh).geometry.dispose()
      }),
    () => undefined
  )
}

/** the hull of the ship in view: one at a time */
const hulls = new Map<string, Promise<LoadedHull>>()

/**
 * The ship's model from the PC, kept while it is the ship in view; a failure is not kept, so the next hold view asks
 * again. Asking for another ship frees the previous one.
 */
export function loadHull(slug: string): Promise<LoadedHull> {
  let hull = hulls.get(slug)
  if (!hull) {
    for (const [other, old] of hulls) {
      hulls.delete(other)
      release(old)
    }
    const loading = decode(`/holo/${slug}.glb`).then(prepareHull)
    loading.catch(() => hulls.get(slug) === loading && hulls.delete(slug))
    hulls.set(slug, loading)
    hull = loading
  }
  return hull
}

/** Loads a ship's hull without holding up the hold; `off` without a slug. */
export function useHoloHull(slug: string | null): { status: HoloStatus; hull: LoadedHull | null } {
  const [state, setState] = useState<{ slug: string | null; status: HoloStatus; hull: LoadedHull | null }>({ slug: null, status: 'off', hull: null })
  useEffect(() => {
    if (!slug) return
    let alive = true
    loadHull(slug).then(
      (hull) => alive && setState({ slug, status: 'ready', hull }),
      () => alive && setState({ slug, status: 'unavailable', hull: null })
    )
    return () => {
      alive = false
    }
  }, [slug])
  if (!slug) return { status: 'off', hull: null }
  return state.slug === slug ? state : { status: 'loading', hull: null }
}
