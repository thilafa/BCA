import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { deriveBodies, fitSphere, frameCheck } from '@core/data/bodies'
import type { Body, ParentTable, RawObjectContainer } from '@core/data/bodies'
import type { Location } from '@core/data/reference'

const REF = resolve(__dirname, '../../../data/reference')

/** points spread over a sphere (golden spiral) */
function spherePoints(c: { x: number; y: number; z: number }, r: number, n: number) {
  return Array.from({ length: n }, (_, i) => {
    const t = Math.acos(1 - (2 * (i + 0.5)) / n)
    const p = Math.PI * (1 + Math.sqrt(5)) * (i + 0.5)
    return {
      x: c.x + r * Math.sin(t) * Math.cos(p),
      y: c.y + r * Math.sin(t) * Math.sin(p),
      z: c.z + r * Math.cos(t)
    }
  })
}

const loc = (id: string, body: string | null, pos: Location['pos'], system: Location['system'] = 'stanton'): Location => ({
  id,
  name: id,
  system,
  pos,
  body,
  maxContainerSize: 0,
  hasElevator: false,
  isCity: false,
  isGateway: false,
  aliases: []
})

describe('fitSphere', () => {
  it('recovers center and radius from 12 points within 1 m', () => {
    const c = { x: 1e10, y: -2e9, z: 3e6 }
    const fit = fitSphere(spherePoints(c, 2.84e6, 12))
    expect(fit).not.toBeNull()
    expect(Math.abs(fit!.x - c.x)).toBeLessThan(1)
    expect(Math.abs(fit!.y - c.y)).toBeLessThan(1)
    expect(Math.abs(fit!.z - c.z)).toBeLessThan(1)
    expect(Math.abs(fit!.radius - 2.84e6)).toBeLessThan(1)
  })

  it('needs at least 4 points', () => {
    expect(fitSphere(spherePoints({ x: 0, y: 0, z: 0 }, 10, 3))).toBeNull()
    expect(fitSphere([])).toBeNull()
  })

  it('is null for degenerate (coplanar) input', () => {
    const flat = [0, 1, 2, 3, 4].map((i) => ({ x: i, y: i * i, z: 0 }))
    expect(fitSphere(flat)).toBeNull()
  })
})

const parents: ParentTable = {
  bodies: [
    { system: 'stanton', name: 'Hurston', source: 'Hurston', kind: 'planet', parent: null },
    { system: 'stanton', name: 'Aberdeen', source: 'Aberdeen', kind: 'moon', parent: 'Hurston' },
    { system: 'pyro', name: 'Pyro V', source: 'Pyro5', kind: 'planet', parent: null },
    { system: 'pyro', name: 'Pyro IV', source: 'Pyro4', kind: 'moon', parent: 'Pyro V' }
  ]
}

const raw = (over: Partial<RawObjectContainer>): RawObjectContainer => ({
  item_id: 1,
  System: 'Stanton',
  ObjectContainer: 'Hurston',
  InternalName: 'x',
  Type: 'Planet',
  XCoord: 0,
  YCoord: 0,
  ZCoord: 0,
  BodyRadius: 1000,
  ...over
})

describe('deriveBodies', () => {
  const sample: RawObjectContainer[] = [
    raw({ item_id: 1, ObjectContainer: 'Stanton Star', Type: 'Star', XCoord: 136049870, YCoord: 1294427400, BodyRadius: 696000000 }),
    raw({ item_id: 13, ObjectContainer: 'Hurston', XCoord: 12850457093, BodyRadius: 1000000 }),
    raw({ item_id: 15, ObjectContainer: 'Aberdeen', XCoord: 12905757636, YCoord: 40955550, BodyRadius: 274000 }),
    raw({ item_id: 22, ObjectContainer: 'Stanton-Pyro Jump Point', Type: 'Jumppoint', XCoord: 3.3e9, YCoord: -2.8e10, ZCoord: -2.6e9, BodyRadius: null }),
    raw({ item_id: 40, ObjectContainer: 'ARC L1', Type: 'Lagrange Point', XCoord: 1.6e10 }),
    raw({ item_id: 39, ObjectContainer: 'INS Jericho', Type: 'Naval Station' }),
    raw({ item_id: 90, ObjectContainer: 'Aaron Halo', Type: 'AsteroidBelt' }),
    raw({ item_id: 68, System: 'Pyro', ObjectContainer: 'Pyro5', XCoord: -3.9e9, YCoord: -4.27e10, BodyRadius: 7812300 }),
    raw({ item_id: 69, System: 'Pyro', ObjectContainer: 'Pyro4', XCoord: -3.7e9, YCoord: -4.3e10, BodyRadius: 321400 })
  ]

  it('maps kinds and parents and drops non-space objects', () => {
    const bodies = deriveBodies(sample, parents, [])
    const byName = new Map(bodies.map((b) => [b.name, b]))
    expect(bodies.map((b) => b.kind).sort()).toEqual(['jumppoint', 'moon', 'moon', 'planet', 'planet', 'star'])
    expect(byName.get('Hurston')).toMatchObject({ kind: 'planet', parent: null, system: 'stanton', x: 12850457093, radius: 1000000, approx: false })
    expect(byName.get('Aberdeen')).toMatchObject({ kind: 'moon', parent: byName.get('Hurston')!.id })
    expect(byName.get('Pyro IV')).toMatchObject({ kind: 'moon', parent: byName.get('Pyro V')!.id, system: 'pyro' })
    expect(byName.get('Stanton-Pyro Jump Point')).toMatchObject({ kind: 'jumppoint', parent: null, radius: 0 })
    expect(bodies.some((b) => /L1|Jericho|Halo/.test(b.name))).toBe(false)
    expect(new Set(bodies.map((b) => b.id)).size).toBe(bodies.length)
  })

  it('pins the star to the system origin', () => {
    const star = deriveBodies(sample, parents, []).find((b) => b.kind === 'star')!
    expect([star.x, star.y, star.z]).toEqual([0, 0, 0])
    expect(star.radius).toBe(696000000)
  })

  it('falls back to a sphere fit over outposts for a body missing from the source', () => {
    const c = { x: 5e9, y: 1e9, z: 0 }
    const outposts = spherePoints(c, 300000, 8).map((p, i) => loc(`o${i}`, 'Aberdeen', p))
    const noAberdeen = sample.filter((r) => r.ObjectContainer !== 'Aberdeen')
    const ab = deriveBodies(noAberdeen, parents, outposts).find((b) => b.name === 'Aberdeen')!
    expect(ab.approx).toBe(true)
    expect(Math.abs(ab.x - c.x)).toBeLessThan(1)
    expect(Math.abs(ab.radius - 300000)).toBeLessThan(1)
    expect(ab.parent).toBe('stanton-hurston')
  })

  it('omits a missing body that has too few outposts', () => {
    const noAberdeen = sample.filter((r) => r.ObjectContainer !== 'Aberdeen')
    expect(deriveBodies(noAberdeen, parents, []).some((b) => b.name === 'Aberdeen')).toBe(false)
  })

  it('rotates a source frame that disagrees with our locations', () => {
    // outposts sit on Hurston in OUR frame; the source has the body at the 90-degree rotated position
    const c = { x: 12850457093, y: 0, z: 0 }
    const outposts = spherePoints(c, 1000000, 6).map((p, i) => loc(`h${i}`, 'Hurston', p))
    const rotated = sample.map((r) => (r.ObjectContainer === 'Hurston' ? { ...r, XCoord: 0, YCoord: 12850457093 } : r))
    const h = deriveBodies(rotated, parents, outposts).find((b) => b.name === 'Hurston')!
    expect(Math.abs(h.x - c.x)).toBeLessThan(1)
    expect(Math.abs(h.y)).toBeLessThan(1)
  })
})

describe('deriveBodies with a rotated frame', () => {
  it('recovers a rotation that no axis permutation explains and rotates the whole system', () => {
    const star = raw({ item_id: 1, ObjectContainer: 'Stanton Star', Type: 'Star', BodyRadius: 7e8 })
    const a = (85.23 * Math.PI) / 180
    const turn = (x: number, y: number) => ({ XCoord: x * Math.cos(-a) - y * Math.sin(-a), YCoord: x * Math.sin(-a) + y * Math.cos(-a) })
    const jump = raw({ item_id: 2, ObjectContainer: 'Jump', Type: 'Jumppoint', BodyRadius: null, ...turn(3e10, 1e10) })
    const hurston = raw({ item_id: 3, ObjectContainer: 'Hurston', BodyRadius: 1000000, ...turn(12.85e9, 4e9) })
    const outposts = spherePoints({ x: 12.85e9, y: 4e9, z: 0 }, 1000000, 6).map((p, i) => loc(`h${i}`, 'Hurston', p))
    // the angle comes from outpost centroids, so the result is good to a fraction of a body radius, not to the metre
    const bodies = deriveBodies([star, jump, hurston], parents, outposts)
    const h = bodies.find((b) => b.name === 'Hurston')!
    const j = bodies.find((b) => b.kind === 'jumppoint')!
    expect(Math.abs(h.x - 12.85e9)).toBeLessThan(1e5)
    expect(Math.abs(h.y - 4e9)).toBeLessThan(1e5)
    expect(Math.abs(j.x - 3e10)).toBeLessThan(1e5)
    expect(Math.abs(j.y - 1e10)).toBeLessThan(1e5)
  })
})

describe('frameCheck', () => {
  const hurston: Body = { id: 'stanton-hurston', name: 'Hurston', system: 'stanton', kind: 'planet', parent: null, x: 12850457093, y: 0, z: 0, radius: 1000000, approx: false }
  const outposts = spherePoints({ x: hurston.x, y: 0, z: 0 }, 1000000, 6).map((p, i) => loc(`h${i}`, 'Hurston', p))

  it('passes the right frame', () => {
    const [r] = frameCheck([hurston], outposts)
    expect(r.bodyId).toBe('stanton-hurston')
    expect(r.ok).toBe(true)
    expect(r.distM).toBeCloseTo(1000000, -2)
  })

  it('flags a 90 degree rotated frame', () => {
    const rotated = { ...hurston, x: 0, y: hurston.x }
    const [r] = frameCheck([rotated], outposts)
    expect(r.ok).toBe(false)
    expect(r.distM).toBeGreaterThan(1e10)
  })

  it('skips bodies without located outposts', () => {
    expect(frameCheck([hurston], [loc('x', 'Hurston', null)])).toEqual([])
    expect(frameCheck([hurston], [])).toEqual([])
  })
})

describe('committed bodies.json', () => {
  const json = JSON.parse(readFileSync(resolve(REF, 'bodies.json'), 'utf8')) as { source: unknown; bodies: Body[] }
  const table = JSON.parse(readFileSync(resolve(REF, 'body-parents.json'), 'utf8')) as ParentTable

  it('contains every body listed in body-parents.json for Stanton, Pyro and Nyx', () => {
    for (const system of ['stanton', 'pyro', 'nyx']) {
      const entries = table.bodies.filter((e) => e.system === system)
      expect(entries.some((e) => e.kind === 'planet'), system).toBe(true)
      for (const e of entries) {
        expect(json.bodies.some((b) => b.system === system && b.name === e.name && b.kind === e.kind), `${system} ${e.name}`).toBe(true)
      }
    }
  })

  it('records its provenance header', () => {
    const src = json.source as { provider: string; fetchedAt: string; axisTransform: Record<string, unknown> }
    expect(src.provider).toBe('starmap.space')
    expect(src.fetchedAt).toMatch(/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/)
    expect(Object.keys(src.axisTransform).sort()).toEqual(['nyx', 'pyro', 'stanton'])
  })

  it('places every moon within 50 Gm of its parent and gives every body a finite position', () => {
    const byId = new Map(json.bodies.map((b) => [b.id, b]))
    for (const b of json.bodies) {
      expect([b.x, b.y, b.z, b.radius].every(Number.isFinite), b.id).toBe(true)
      if (b.kind !== 'moon') continue
      const p = byId.get(b.parent!)!
      expect(Math.hypot(b.x - p.x, b.y - p.y, b.z - p.z), b.id).toBeLessThan(50e9)
    }
  })

  it('names jump points readably', () => {
    for (const b of json.bodies.filter((x) => x.kind === 'jumppoint')) expect(b.name, b.id).toMatch(/Jump Point → /)
  })

  it('has a star per system and resolvable parents', () => {
    for (const system of ['stanton', 'pyro', 'nyx']) expect(json.bodies.some((b) => b.system === system && b.kind === 'star')).toBe(true)
    const ids = new Set(json.bodies.map((b) => b.id))
    for (const b of json.bodies) if (b.parent !== null) expect(ids.has(b.parent), b.id).toBe(true)
  })
})
