import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { CITY_NAMES, normalizeLocations } from '@core/data/reference'
import { loadReferenceData } from '@core/data/load'

const data = loadReferenceData(resolve(__dirname, '../../../data/reference'))

describe('reference data', () => {
  it('loads the three systems', () => {
    for (const s of ['stanton', 'pyro', 'nyx']) {
      expect(data.locations.some((l) => l.system === s)).toBe(true)
    }
  })

  it('pyro has freight-elevator stations', () => {
    expect(data.locations.filter((l) => l.system === 'pyro' && l.hasElevator).length).toBeGreaterThanOrEqual(20)
  })

  it('priority ships exist', () => {
    for (const n of ['Ironclad', 'Railen', 'C2 Hercules', 'Hull B', 'Hull C']) {
      const s = data.ships.find((x) => x.name.includes(n))
      expect(s, n).toBeDefined()
      expect(s!.scu).toBeGreaterThan(0)
    }
  })

  it('id is unique and indexed', () => {
    expect(new Set(data.locations.map((l) => l.id)).size).toBe(data.locations.length)
    expect(data.locationById.size).toBe(data.locations.length)
    expect(data.locationById.get(data.locations[0].id)).toBe(data.locations[0])
  })

  it('entries without system or position normalize to null, not undefined', () => {
    const [l] = normalizeLocations([{ name: 'X', code: 'X', maxContainerSize: 8, uexId: 1, hasElevator: false, x: 1 }])
    expect(l.system).toBeNull()
    expect(l.pos).toBeNull()
    expect(l.body).toBeNull()
    expect(l.aliases).toEqual([])
    expect(data.locations.some((x) => x.system === null)).toBe(true)
  })

  it('flags gateways and cities', () => {
    expect(data.locations.filter((l) => l.isGateway).length).toBeGreaterThanOrEqual(1)
    const gw = data.locations.find((l) => /^(Pyro|Stanton) Gateway/.test(l.name))
    expect(gw?.isGateway).toBe(true)
    expect(data.locations.find((l) => l.name === 'Lorville')!.isCity).toBe(true)
    expect(data.locations.find((l) => l.name === 'Everus Harbor')!.isCity).toBe(false)
  })

  it('every CITY_NAMES entry exists in the shipped data', () => {
    const names = new Set(data.locations.map((l) => l.name.toLowerCase()))
    for (const c of CITY_NAMES) expect(names.has(c), c).toBe(true)
  })

  it('makes ids unique and deterministic on duplicate or empty codes', () => {
    const raw = [
      { name: 'A', code: 'DUP', uexId: 1 },
      { name: 'B', code: 'DUP', uexId: 2 },
      { name: 'C', code: 'DUP', uexId: 2 },
      { name: 'No Code', code: '', uexId: 0 },
      { name: 'No Code', code: '', uexId: 0 }
    ]
    const ids = normalizeLocations(raw).map((l) => l.id)
    expect(new Set(ids).size).toBe(raw.length)
    expect(ids).toEqual(normalizeLocations(raw).map((l) => l.id))
    expect(ids[0]).toBe('DUP')
    expect(ids[1]).toBe('DUP-2')
  })
})
