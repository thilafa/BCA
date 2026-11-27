// The procedural low-poly models of the 3D route map's places (Polish 1 §11): no downloaded models.
// Each is one unit-sized geometry (1 unit across, facing +z), built once for the app's life
// (kit.sharedGeometry), drawn instanced and scaled to a constant size on screen.
import { BoxGeometry, BufferGeometry, CircleGeometry, CylinderGeometry, Float32BufferAttribute, Matrix4, Shape, ShapeGeometry, TorusGeometry } from 'three'

/** a square with its corners cut, centred, 1 unit across, facing +z: a surface stop's flat pin */
export function chamferedSquare(): ShapeGeometry {
  const c = 0.22
  const h = 0.5
  const s = new Shape()
  s.moveTo(-h + c, -h)
  for (const [x, y] of [[h - c, -h], [h, -h + c], [h, h - c], [h - c, h], [-h + c, h], [-h, h - c], [-h, -h + c]] as [number, number][]) s.lineTo(x, y)
  s.closePath()
  return new ShapeGeometry(s)
}

/** One non-indexed geometry of the parts' positions and normals, in the parts' order (later parts draw over earlier ones). */
export function mergeParts(parts: BufferGeometry[]): BufferGeometry {
  const position: number[] = []
  const normal: number[] = []
  for (const part of parts) {
    const g = part.index ? part.toNonIndexed() : part
    position.push(...Array.from(g.getAttribute('position').array as ArrayLike<number>))
    normal.push(...Array.from(g.getAttribute('normal').array as ArrayLike<number>))
  }
  const merged = new BufferGeometry().setAttribute('position', new Float32BufferAttribute(position, 3)).setAttribute('normal', new Float32BufferAttribute(normal, 3))
  merged.computeBoundingSphere()
  return merged
}

const RING_R = 0.42
const RING_TUBE = 0.08
const HUB_R = 0.13
const SPOKES = 3

/**
 * The station's parts, placed: a ring, three spokes and the hub (drawn last: the markers draw without a
 * depth test, so the hub at the centre goes over the spokes' inner ends).
 */
export function stationParts(): { name: 'ring' | 'spoke' | 'hub'; geometry: BufferGeometry }[] {
  const inner = RING_R - RING_TUBE / 2
  const spokeLength = inner - HUB_R + 0.04
  const spokes = Array.from({ length: SPOKES }, (_, i) => {
    const a = Math.PI / 2 + (i * 2 * Math.PI) / SPOKES
    const mid = HUB_R + spokeLength / 2 - 0.02
    const g = new BoxGeometry(spokeLength, 0.05, 0.05)
    g.applyMatrix4(new Matrix4().makeRotationZ(a).setPosition(Math.cos(a) * mid, Math.sin(a) * mid, 0))
    return { name: 'spoke' as const, geometry: g }
  })
  // the hub's axis through the ring's centre (+z, toward the viewer)
  const hub = new CylinderGeometry(HUB_R, HUB_R, 0.18, 8).applyMatrix4(new Matrix4().makeRotationX(Math.PI / 2))
  return [{ name: 'ring', geometry: new TorusGeometry(RING_R, RING_TUBE, 6, 20) }, ...spokes, { name: 'hub', geometry: hub }]
}

/** a station: ring, hub and spokes in one lit geometry */
export const stationGeometry = (): BufferGeometry => mergeParts(stationParts().map((p) => p.geometry))

/** a gateway: a thin portal ring one unit across */
export const gatewayRingGeometry = (): BufferGeometry => new TorusGeometry(0.46, 0.04, 4, 24)

/** the faint glow inside a gateway's ring */
export const gatewayGlowGeometry = (): BufferGeometry => new CircleGeometry(0.42, 24)
