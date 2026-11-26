import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { loadReferenceData } from '@core/data/load'
import type { Ship } from '@core/data/reference'
import { emptyState, type AppState, type Contract } from '@core/model/types'
import { matchReadToContract, normalizeRead } from '@core/reader/normalize'
import type { RawRead, ReadFields } from '@core/reader/types'

const ref = loadReferenceData(resolve(__dirname, '../../../data/reference'))
const idOf = (name: string) => ref.locations.find((l) => l.name === name)!.id
const commodity = ref.commodities[0]!.name
const ship: Ship = { name: 'Test Ship', scu: 100, containerSizes: [1, 2, 4, 8, 16] }

const CONF = 0.95
function raw(over: Partial<RawRead> = {}): RawRead {
  return {
    title: 'Haul Cargo',
    issuer: 'Covalex',
    reward: '184,250 aUEC',
    maxBoxSize: '16 SCU',
    objectives: [{ commodity, scu: '0/64', pickup: 'Everus Harbor', destination: 'Ruin Station' }],
    confidence: {
      title: CONF,
      reward: CONF,
      maxBoxSize: CONF,
      'objectives.0.commodity': CONF,
      'objectives.0.scu': CONF,
      'objectives.0.pickup': CONF,
      'objectives.0.destination': CONF
    },
    ...over
  }
}

describe('normalizeRead', () => {
  it('reads a clean screen with nothing uncertain', () => {
    const f = normalizeRead(raw(), ref, ship)
    expect(f).toEqual({
      title: 'Haul Cargo',
      reward: 184250,
      maxBoxSize: 16,
      objectives: [
        {
          commodity,
          scuTotal: 64,
          pickupId: idOf('Everus Harbor'),
          rawPickup: 'Everus Harbor',
          destinationId: idOf('Ruin Station'),
          rawDestination: 'Ruin Station'
        }
      ],
      uncertain: []
    })
  })

  it.each([
    ['184,250 aUEC', 184250],
    ['184.250', 184250],
    ['  184250 ', 184250],
    ['184 250 aUEC', 184250],
    ['1,200', 1200]
  ])('parses reward %j as %d', (text, value) => {
    const f = normalizeRead(raw({ reward: text }), ref, ship)
    expect(f.reward).toBe(value)
    expect(f.uncertain).not.toContain('reward')
  })

  it.each(['1.2M', '', null, 'abc', '12.5', '0'])('reward %j is null and uncertain', (text) => {
    const f = normalizeRead(raw({ reward: text }), ref, ship)
    expect(f.reward).toBeNull()
    expect(f.uncertain).toContain('reward')
  })

  it('max box "16 SCU" is 16; "20" is not a box size', () => {
    expect(normalizeRead(raw({ maxBoxSize: '16 SCU' }), ref, ship).maxBoxSize).toBe(16)
    const f = normalizeRead(raw({ maxBoxSize: '20' }), ref, ship)
    expect(f.maxBoxSize).toBeNull()
    expect(f.uncertain).toContain('maxBoxSize')
  })

  it('max box must be allowed for the ship', () => {
    const small: Ship = { name: 'Small', scu: 10, containerSizes: [1, 2, 4] }
    const f = normalizeRead(raw({ maxBoxSize: '16' }), ref, small)
    expect(f.maxBoxSize).toBeNull()
    expect(f.uncertain).toContain('maxBoxSize')
    expect(normalizeRead(raw({ maxBoxSize: '16' }), ref, null).maxBoxSize).toBe(16)
  })

  it.each([
    ['0/64', 64],
    ['12 / 48 SCU', 48],
    ['64 SCU', 64],
    ['64', 64]
  ])('SCU %j parses to %d', (text, value) => {
    const f = normalizeRead(raw({ objectives: [{ commodity, scu: text, pickup: null, destination: null }] }), ref, ship)
    expect(f.objectives[0]!.scuTotal).toBe(value)
    expect(f.uncertain).not.toContain('objectives.0.scuTotal')
  })

  it('unparsable SCU is null and uncertain', () => {
    const f = normalizeRead(raw({ objectives: [{ commodity, scu: 'lots', pickup: null, destination: null }] }), ref, ship)
    expect(f.objectives[0]!.scuTotal).toBeNull()
    expect(f.uncertain).toContain('objectives.0.scuTotal')
  })

  it('unknown destination keeps raw text, null id, uncertain', () => {
    const f = normalizeRead(
      raw({ objectives: [{ commodity, scu: '0/8', pickup: 'Everus Harbor', destination: 'Totally Unknown Outpost 999' }] }),
      ref,
      ship
    )
    const o = f.objectives[0]!
    expect(o.destinationId).toBeNull()
    expect(o.rawDestination).toBe('Totally Unknown Outpost 999')
    expect(f.uncertain).toContain('objectives.0.destination')
    expect(f.uncertain).not.toContain('objectives.0.pickup')
  })

  it('commodity matches case-insensitively to the canonical name; unmatched keeps raw and is uncertain', () => {
    const lower = normalizeRead(
      raw({ objectives: [{ commodity: `  ${commodity.toLowerCase()} `, scu: '8', pickup: null, destination: null }] }),
      ref,
      ship
    )
    expect(lower.objectives[0]!.commodity).toBe(commodity)
    expect(lower.uncertain).not.toContain('objectives.0.commodity')

    const unknown = normalizeRead(
      raw({ objectives: [{ commodity: 'Space Cheese', scu: '8', pickup: null, destination: null }] }),
      ref,
      ship
    )
    expect(unknown.objectives[0]!.commodity).toBe('Space Cheese')
    expect(unknown.uncertain).toContain('objectives.0.commodity')
  })

  it('confidence below 0.8 or missing flags the field', () => {
    const f = normalizeRead(raw({ confidence: { title: 0.79, reward: 0.8, maxBoxSize: CONF, 'objectives.0.scu': 0.5 } }), ref, ship)
    expect(f.uncertain).toContain('title')
    expect(f.uncertain).not.toContain('reward')
    expect(f.uncertain).not.toContain('maxBoxSize')
    expect(f.uncertain).toContain('objectives.0.scuTotal')
    // no confidence given for these
    expect(f.uncertain).toContain('objectives.0.commodity')
    expect(f.uncertain).toContain('objectives.0.pickup')
    expect(f.uncertain).toContain('objectives.0.destination')
  })

  it('missing title is null and uncertain', () => {
    const f = normalizeRead(raw({ title: '  ' }), ref, ship)
    expect(f.title).toBeNull()
    expect(f.uncertain).toContain('title')
  })
})

type Obj = [commodity: string, destination: string, scu: number]

function contract(id: string, title: string, objectives: Obj[], status: Contract['status'] = 'active'): Contract {
  return {
    id,
    title,
    status,
    origin: 'log',
    acceptedAt: '2026-01-01T00:00:00Z',
    reward: null,
    maxBoxSize: null,
    objectives: objectives.map(([c, dest, scu], i) => ({
      id: `${id}-o${i}`,
      commodity: c,
      rawCommodity: c,
      scuTotal: scu,
      pickup: null,
      rawPickup: null,
      destination: dest,
      rawDestination: dest
    })),
    provenance: {},
    conflicts: []
  }
}
const stateOf = (...cs: Contract[]): AppState => ({ ...emptyState(), contracts: Object.fromEntries(cs.map((c) => [c.id, c])) })
function fields(title: string | null, objs: Obj[]): ReadFields {
  return {
    title,
    reward: null,
    maxBoxSize: null,
    objectives: objs.map(([c, d, s]) => ({ commodity: c, scuTotal: s, pickupId: null, rawPickup: null, destinationId: d, rawDestination: d })),
    uncertain: []
  }
}

describe('matchReadToContract', () => {
  it('matches the active contract with the same normalized title', () => {
    const s = stateOf(contract('a', 'Haul Cargo - Stanton', [['Gold', 'X', 8]]), contract('b', 'Other', [['Gold', 'X', 8]]))
    expect(matchReadToContract(fields('  haul cargo  stanton ', []), s)).toBe('a')
  })

  it('title wins over an objective-set match elsewhere', () => {
    const s = stateOf(contract('a', 'Alpha', [['Gold', 'X', 8]]), contract('b', 'Beta', [['Gold', 'Y', 4]]))
    expect(matchReadToContract(fields('Beta', [['Gold', 'X', 8]]), s)).toBe('b')
  })

  it('falls back to an identical objective set (multiset, commodity case-insensitive)', () => {
    const s = stateOf(
      contract('a', 'Alpha', [['Gold', 'X', 8], ['Iron', 'Y', 4], ['Gold', 'X', 8]]),
      contract('b', 'Beta', [['Gold', 'X', 8]])
    )
    expect(matchReadToContract(fields('Unreadable', [['Gold', 'X', 8], ['gold', 'X', 8], ['Iron', 'Y', 4]]), s)).toBe('a')
    expect(matchReadToContract(fields(null, [['Gold', 'X', 8], ['Iron', 'Y', 4]]), s)).toBeNull()
  })

  it('ignores contracts that are not active', () => {
    const s = stateOf(contract('a', 'Alpha', [['Gold', 'X', 8]], 'completed'), contract('c', 'Gamma', [['Gold', 'X', 8]], 'candidate'))
    expect(matchReadToContract(fields('Alpha', [['Gold', 'X', 8]]), s)).toBeNull()
  })

  it('ties return null', () => {
    const twinTitles = stateOf(contract('a', 'Alpha', [['Gold', 'X', 8]]), contract('b', 'alpha', [['Iron', 'Y', 4]]))
    expect(matchReadToContract(fields('Alpha', []), twinTitles)).toBeNull()
    const twinSets = stateOf(contract('a', 'Alpha', [['Gold', 'X', 8]]), contract('b', 'Beta', [['Gold', 'X', 8]]))
    expect(matchReadToContract(fields(null, [['Gold', 'X', 8]]), twinSets)).toBeNull()
  })

  it('never matches on an incomplete objective (unknown destination or SCU) or an empty set', () => {
    const s = stateOf(contract('a', 'Alpha', [['Gold', 'X', 8]]))
    const f = fields(null, [['Gold', 'X', 8]])
    expect(matchReadToContract({ ...f, objectives: [{ ...f.objectives[0]!, destinationId: null }] }, s)).toBeNull()
    expect(matchReadToContract({ ...f, objectives: [{ ...f.objectives[0]!, scuTotal: null }] }, s)).toBeNull()
    expect(matchReadToContract(fields(null, []), s)).toBeNull()
  })
})
