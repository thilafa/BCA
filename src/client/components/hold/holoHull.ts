// The ship hologram's hull: the FleetYards model the PC serves at /holo/<slug>.glb, drawn as a translucent blue
// Fresnel shell (the look of the holo spike). Part of the hold's lazy three chunk.
import { useEffect, useState } from 'react'
import { AdditiveBlending, Box3, Color, DoubleSide, ShaderMaterial, type Mesh, type Object3D } from 'three'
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

/** Fresnel rim, additive, no depth write: the hull glows at its silhouette and never hides the cargo grids. */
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
    side: DoubleSide
  })
  return material
}

/** Puts every mesh of a loaded model on the hologram material, drawn before the grids and never picked. */
export function prepareHull(object: Object3D): LoadedHull {
  object.traverse((o) => {
    const mesh = o as Mesh
    if (!mesh.isMesh) return
    mesh.material = holoMaterial()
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

let loader: GLTFLoader | null = null
function gltfLoader(): GLTFLoader {
  if (!loader) {
    loader = new GLTFLoader()
    // three's DRACOLoader names its decoder files by import.meta.url: the build bundles them as the app's own assets,
    // served by the PC like the rest of the client (never a CDN)
    loader.setDRACOLoader(new DRACOLoader())
  }
  return loader
}

const hulls = new Map<string, Promise<LoadedHull>>()

/** The ship's model from the PC, once per page; a failure is not kept, so the next hold view asks again. */
export function loadHull(slug: string): Promise<LoadedHull> {
  let hull = hulls.get(slug)
  if (!hull) {
    hull = gltfLoader()
      .loadAsync(`/holo/${slug}.glb`)
      .then((gltf) => prepareHull(gltf.scene))
    hull.catch(() => hulls.delete(slug))
    hulls.set(slug, hull)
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
