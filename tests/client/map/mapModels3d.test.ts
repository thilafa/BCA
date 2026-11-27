// Polish 1 §11: the procedural low-poly models of the route map's places. Each is one unit-sized
// geometry built once, drawn instanced and scaled to a constant size on screen.
import { describe, expect, it } from 'vitest'
import { Box3, type BufferGeometry } from 'three'
import { chamferedSquare, gatewayGlowGeometry, gatewayRingGeometry, stationGeometry, stationParts } from '../../../src/client/components/map/scene/models'

const triangles = (g: BufferGeometry): number => (g.index ? g.index.count : g.getAttribute('position').count) / 3
const box = (g: BufferGeometry): Box3 => new Box3().setFromBufferAttribute(g.getAttribute('position') as never)

describe('procedural place models', () => {
  it('the station is a ring, a hub and three spokes merged into one lit geometry, one unit across', () => {
    const parts = stationParts()
    expect(parts.map((p) => p.name)).toEqual(['ring', 'spoke', 'spoke', 'spoke', 'hub'])
    const g = stationGeometry()
    expect(g.getAttribute('normal').count).toBe(g.getAttribute('position').count)
    // the merged geometry is every part, nothing more
    expect(triangles(g)).toBe(parts.reduce((n, p) => n + triangles(p.geometry), 0))
    const b = box(g)
    expect(Math.max(b.max.x - b.min.x, b.max.y - b.min.y)).toBeCloseTo(1, 1)
    expect(b.max.x).toBeLessThanOrEqual(0.5 + 1e-6)
  })

  it('stays low-poly: dozens of stations instanced cost little', () => {
    expect(triangles(stationGeometry())).toBeLessThan(400)
    expect(triangles(gatewayRingGeometry())).toBeLessThan(200)
    expect(triangles(gatewayGlowGeometry())).toBeLessThan(64)
  })

  it('the gateway is a ring one unit across with a glow disc inside it', () => {
    const ring = box(gatewayRingGeometry())
    expect(ring.max.x - ring.min.x).toBeCloseTo(1, 2)
    const glow = box(gatewayGlowGeometry())
    expect(glow.max.x).toBeLessThan(ring.max.x)
  })

  it('the surface pin is the flat chamfered square of before', () => {
    const b = box(chamferedSquare())
    expect([b.min.x, b.max.x, b.max.z - b.min.z]).toEqual([-0.5, 0.5, 0])
  })
})
