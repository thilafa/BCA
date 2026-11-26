import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { loadReferenceData } from '@core/data/load'
import type { Location, SystemId } from '@core/data/reference'
import { DEFAULT_COSTS, stopCost, travelMatrix } from '@core/plan/travel'

const data = loadReferenceData(resolve(__dirname, '../../../data/reference'))
const byName = (n: string) => data.locations.find((l) => l.name === n)!

const GM = 1e9
function loc(id: string, system: SystemId | null, x: number | null, opts: Partial<Location> = {}): Location {
  return {
    id, name: opts.name ?? id, system, pos: x === null ? null : { x, y: 0, z: 0 },
    body: null, maxContainerSize: 32, hasElevator: true, isCity: false, isGateway: false, aliases: [],
    ...opts
  }
}
const dist = (a: Location, b: Location) =>
  Math.hypot(a.pos!.x - b.pos!.x, a.pos!.y - b.pos!.y, a.pos!.z - b.pos!.z) / GM

describe('travelMatrix', () => {
  it('same-system entries are Euclidean Gm, symmetric, zero diagonal', () => {
    const a = byName('Everus Harbor')
    const b = byName('Port Tressler')
    const m = travelMatrix([a, b], data.locations, DEFAULT_COSTS)
    expect(m[0][0]).toBe(0)
    expect(m[1][1]).toBe(0)
    expect(m[0][1]).toBeCloseTo(dist(a, b), 9)
    expect(m[1][0]).toBe(m[0][1])
  })

  it('cross-system entries use the directed gateways plus the hop cost', () => {
    const a = byName('Everus Harbor') // stanton
    const b = byName('Ruin Station') // pyro
    const exit = byName('Pyro Gateway (Stanton)')
    const arrival = byName('Stanton Gateway (Pyro)')
    expect(a.system).toBe('stanton')
    expect(b.system).toBe('pyro')
    const m = travelMatrix([a, b], data.locations, DEFAULT_COSTS)
    const expected = dist(a, exit) + DEFAULT_COSTS.gateHopGm + dist(arrival, b)
    expect(m[0][1]).toBeCloseTo(expected, 9)
    expect(m[1][0]).toBeCloseTo(expected, 9)
  })

  it('falls back to the nearest gateway in each system when the directed gateway is missing', () => {
    const a = loc('a', 'stanton', 0)
    const b = loc('b', 'pyro', 0)
    const all = [
      a, b,
      loc('g1', 'stanton', 10 * GM, { name: 'Terra Gateway (Stanton)', isGateway: true }),
      loc('g2', 'stanton', 30 * GM, { name: 'Magnus Gateway (Stanton)', isGateway: true }),
      loc('g3', 'pyro', 5 * GM, { name: 'Terra Gateway (Pyro)', isGateway: true })
    ]
    const m = travelMatrix([a, b], all, DEFAULT_COSTS)
    expect(m[0][1]).toBeCloseTo(10 + DEFAULT_COSTS.gateHopGm + 5, 9)
  })

  it('uses 200 Gm across systems when no gateway is usable', () => {
    const a = loc('a', 'stanton', 0)
    const b = loc('b', 'pyro', 0)
    const m = travelMatrix([a, b], [a, b], DEFAULT_COSTS)
    expect(m[0][1]).toBe(200)
  })

  it('uses 25 Gm within a system and 200 Gm across systems when a position is missing', () => {
    const a = loc('a', 'stanton', null)
    const b = loc('b', 'stanton', 0)
    const c = loc('c', 'pyro', 0)
    const m = travelMatrix([a, b, c], [a, b, c], DEFAULT_COSTS)
    expect(m[0][1]).toBe(25)
    expect(m[0][2]).toBe(200)
    expect(m[1][0]).toBe(25)
  })

  it('treats a null system like a missing position', () => {
    const a = loc('a', null, 0)
    const b = loc('b', null, 0)
    const c = loc('c', 'stanton', 0)
    const m = travelMatrix([a, b, c], [a, b, c], DEFAULT_COSTS)
    expect(m[0][1]).toBe(200)
    expect(m[0][2]).toBe(200)
  })
})

describe('stopCost', () => {
  const plain = loc('p', 'stanton', 0)
  const city = loc('c', 'stanton', 0, { isCity: true })

  it('adds the city and no-elevator extras', () => {
    expect(stopCost(plain, DEFAULT_COSTS, true)).toBe(20)
    expect(stopCost(city, DEFAULT_COSTS, true)).toBe(35)
    expect(stopCost(plain, DEFAULT_COSTS, false)).toBe(30)
    expect(stopCost(city, DEFAULT_COSTS, false)).toBe(45)
  })
})
