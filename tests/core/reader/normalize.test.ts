import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { loadReferenceData } from '@core/data/load'
import type { Location, ReferenceData, Ship } from '@core/data/reference'
import { emptyState, type AppState, type Contract, type PickupLeg } from '@core/model/types'
import { endedContractsWithReadTitle, matchReadCandidates, matchReadToContract, normalizeRead, readNotes } from '@core/reader/normalize'
import type { RawRead, ReadFields } from '@core/reader/types'
import { objective } from '../../builders'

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
          pickups: [{ locationId: idOf('Everus Harbor'), rawLocation: 'Everus Harbor', scu: null }],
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

  // what an AI copies from the screen "with separators and units", and the OCR fixtures' value strings
  it.each([
    ['¤ 325,250', 325250],
    ['¤325,250', 325250],
    ['325,250 ¤', 325250],
    ['aUEC 184,250', 184250],
    ['UEC 184,250', 184250],
    ['184,250 UEC', 184250],
    ['184,250aUEC', 184250],
    ['$ 52,500', 52500],
    ['184\u00a0250', 184250],
    ['184\u202f250 aUEC', 184250],
    ['184\u2009250', 184250],
    ['184 250', 184250],
    ['325.250', 325250],
    ['1.250.000', 1250000],
    ['¤\u00a01,250,000', 1250000]
  ])('parses an AI-copied reward %j as %d', (text, value) => {
    const f = normalizeRead(raw({ reward: text }), ref, ship)
    expect(f.reward).toBe(value)
    expect(f.uncertain).not.toContain('reward')
  })

  it.each(['1.2M', '', null, 'abc', '12.5', '0', '1,250.50', '1,250.000', '184,25', '¤', 'aUEC', 'Reward 52,500 aUEC', '52,500 aUEC + bonus'])('reward %j is null and uncertain', (text) => {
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

  it.each([
    ['16 SCU', 16],
    ['16SCU', 16],
    ['16', 16],
    ['16 SCU or smaller', 16],
    ['16 SCU in size or smaller', 16],
    ['Up to 16 SCU', 16],
    ['up to 8 scu', 8],
    ['8 SCU', 8],
    // the box size quoted from the details prose: "(16 SCU or smaller)"
    ['16 SCU or smaller)', 16],
    ['(16 SCU or smaller).', 16],
    ['16.', 16]
  ])('max box %j is %d', (text, value) => {
    const f = normalizeRead(raw({ maxBoxSize: text }), ref, ship)
    expect(f.maxBoxSize).toBe(value)
    expect(f.uncertain).not.toContain('maxBoxSize')
  })

  it.each(['1 6 SCU', '16 SCU or larger', 'about 16', 'Up to', 'SCU'])('max box %j is null and uncertain', (text) => {
    const f = normalizeRead(raw({ maxBoxSize: text }), ref, ship)
    expect(f.maxBoxSize).toBeNull()
    expect(f.uncertain).toContain('maxBoxSize')
  })

  // the contract screen often does not show it: absent is expected
  it.each(['', '  ', null])('max box %j is null and not uncertain', (text) => {
    const f = normalizeRead(raw({ maxBoxSize: text }), ref, ship)
    expect(f.maxBoxSize).toBeNull()
    expect(f.uncertain).not.toContain('maxBoxSize')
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
    // a place's name read in full is certain whatever the confidence; one not read in full follows it
    expect(f.uncertain).not.toContain('objectives.0.pickup')
    expect(f.uncertain).not.toContain('objectives.0.destination')
    const partial = normalizeRead(raw({ objectives: [{ commodity, scu: '0/64', pickup: 'Port Tressle', destination: 'Port Tresler' }], confidence: {} }), ref, ship)
    expect(partial.objectives[0]).toMatchObject({ pickupId: idOf('Port Tressler'), destinationId: idOf('Port Tressler') })
    expect(partial.uncertain).toContain('objectives.0.pickup')
    expect(partial.uncertain).toContain('objectives.0.destination')
  })

  it('missing title is null and uncertain', () => {
    const f = normalizeRead(raw({ title: '  ' }), ref, ship)
    expect(f.title).toBeNull()
    expect(f.uncertain).toContain('title')
  })
})

describe('normalizeRead pickups', () => {
  const pickupConf = (n: number, c = CONF) => Object.fromEntries(Array.from({ length: n }, (_, j) => [`objectives.0.pickups.${j}.location`, c]))
  const withPickups = (pickups: { location: string | null; scu: string | null }[], over: Partial<RawRead> = {}): RawRead => {
    const base = raw()
    return raw({
      objectives: [{ ...base.objectives[0]!, pickup: null, pickups }],
      confidence: { ...base.confidence, ...pickupConf(pickups.length) },
      ...over
    })
  }

  it('matches every pickup location through the strict matcher, in screen order', () => {
    const f = normalizeRead(withPickups([{ location: 'Everus Harbor', scu: null }, { location: 'Port Tressler', scu: null }]), ref, ship)
    expect(f.objectives[0]!.pickups!).toEqual([
      { locationId: idOf('Everus Harbor'), rawLocation: 'Everus Harbor', scu: null },
      { locationId: idOf('Port Tressler'), rawLocation: 'Port Tressler', scu: null }
    ])
    expect(f.uncertain).toEqual([])
  })

  it('a location nothing matches stays raw text and is uncertain; a low-confidence one not read in full is uncertain too', () => {
    const f = normalizeRead(
      withPickups([{ location: 'Totally Unknown Outpost 999', scu: null }, { location: 'Port Tressle', scu: null }], {
        confidence: { ...raw().confidence, 'objectives.0.pickups.0.location': CONF, 'objectives.0.pickups.1.location': 0.4 }
      }),
      ref,
      ship
    )
    expect(f.objectives[0]!.pickups![0]).toEqual({ locationId: null, rawLocation: 'Totally Unknown Outpost 999', scu: null })
    expect(f.uncertain).toEqual(expect.arrayContaining(['objectives.0.pickups.0.location', 'objectives.0.pickups.1.location']))
  })

  it('an amount is read like a total; an absent one is expected, not uncertain; an unreadable one is', () => {
    const f = normalizeRead(
      withPickups([{ location: 'Everus Harbor', scu: '20 SCU' }, { location: 'Port Tressler', scu: null }, { location: 'Ruin Station', scu: 'lots' }], {
        confidence: { ...raw().confidence, ...pickupConf(3), 'objectives.0.pickups.0.scu': CONF, 'objectives.0.pickups.2.scu': CONF }
      }),
      ref,
      ship
    )
    expect(f.objectives[0]!.pickups!.map((p) => p.scu)).toEqual([20, null, null])
    expect(f.uncertain).toContain('objectives.0.pickups.2.scu')
    expect(f.uncertain).not.toContain('objectives.0.pickups.0.scu')
    expect(f.uncertain).not.toContain('objectives.0.pickups.1.scu')
  })

  it('a pickup with neither location nor amount is dropped', () => {
    const f = normalizeRead(withPickups([{ location: null, scu: null }, { location: 'Everus Harbor', scu: null }]), ref, ship)
    expect(f.objectives[0]!.pickups!).toHaveLength(1)
  })

  it('the single pickup is only a fallback when the list is empty, and a list wins over it', () => {
    const fallback = normalizeRead(raw(), ref, ship)
    expect(fallback.objectives[0]!.pickups).toEqual([{ locationId: idOf('Everus Harbor'), rawLocation: 'Everus Harbor', scu: null }])
    const both = normalizeRead(withPickups([{ location: 'Port Tressler', scu: null }, { location: 'Ruin Station', scu: null }]), ref, ship)
    expect(both.objectives[0]!.pickups!.map((p) => p.locationId)).toEqual([idOf('Port Tressler'), idOf('Ruin Station')])
    expect(both.objectives[0]!.pickupId).toBeNull() // no single pickup with several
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
    objectives: objectives.map(([c, dest, scu], i) => objective({ id: `${id}-o${i}`, commodity: c, scuTotal: scu, destination: dest, rawDestination: dest })),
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

/** A read objective whose commodity or destination the reader left null. */
function partial(title: string | null, objs: [commodity: string | null, destination: string | null, scu: number | null][]): ReadFields {
  return {
    title,
    reward: null,
    maxBoxSize: null,
    objectives: objs.map(([c, d, s]) => ({ commodity: c, scuTotal: s, pickupId: null, rawPickup: null, destinationId: d, rawDestination: d })),
    uncertain: []
  }
}

describe('matchReadCandidates / matchReadToContract', () => {
  it('matches the active contract with the same normalized title and the same commodity+destination set', () => {
    const s = stateOf(contract('a', 'Haul Cargo - Stanton', [['Gold', 'X', 8]]), contract('b', 'Other', [['Gold', 'X', 8]]))
    expect(matchReadToContract(fields('  haul cargo  stanton ', [['gold', 'X', 8]]), s)).toBe('a')
    expect(matchReadCandidates(fields('Haul Cargo - Stanton', [['Gold', 'X', 8]]), s)).toEqual(['a'])
  })

  it('a title match with no objectives read, or on a contract the log gave no objectives, is a match', () => {
    const s = stateOf(contract('a', 'Alpha', [['Gold', 'X', 8]]), contract('b', 'Beta', []))
    expect(matchReadToContract(fields('Alpha', []), s)).toBe('a')
    expect(matchReadToContract(fields('Beta', [['Iron', 'Y', 4]]), s)).toBe('b')
  })

  // owner rule (capture-fill CF-R1): a read never duplicates a contract with its title; the review shows what differs
  it('a different SCU contradicts, yet the one active contract with the title stays the target', () => {
    const s = stateOf(contract('a', 'Alpha', [['Gold', 'X', 64]]))
    expect(matchReadCandidates(fields('Alpha', [['Gold', 'X', 40]]), s)).toEqual(['a'])
    expect(matchReadToContract(fields('Alpha', [['Gold', 'X', 64]]), s)).toBe('a')
  })

  it('a same-title contract whose objectives contradict the read is still its target, and the title does not fall back elsewhere', () => {
    const s = stateOf(contract('a', 'Covalex Local Delivery', [['Gold', 'X', 8]]), contract('b', 'Beta', [['Iron', 'Y', 4]]))
    // a different commodity or destination under the same title: the review shows the difference, nothing is duplicated
    expect(matchReadCandidates(fields('Covalex Local Delivery', [['Iron', 'X', 8]]), s)).toEqual(['a'])
    expect(matchReadCandidates(fields('Covalex Local Delivery', [['Gold', 'Y', 8]]), s)).toEqual(['a'])
    // b has exactly the read's objectives but another title: the read's title says it is not b
    expect(matchReadToContract(fields('Covalex Local Delivery', [['Iron', 'Y', 4]]), s)).toBe('a')
  })

  it('every read row must agree with a different contract objective to fit; a lone same-title contract is the target either way', () => {
    const s = stateOf(contract('a', 'Alpha', [['Gold', 'X', 8], ['Iron', 'Y', 4]]), contract('b', 'Alpha', [['Gold', 'X', 8], ['Iron', 'Y', 4], ['Tin', 'Z', 2]]))
    // a row not in a: only b fits
    expect(matchReadToContract(fields('Alpha', [['Gold', 'X', 8], ['Iron', 'Y', 4], ['Tin', 'Z', 2]]), s)).toBe('b')
    const one = stateOf(contract('a', 'Alpha', [['Gold', 'X', 8], ['Iron', 'Y', 4]]))
    expect(matchReadToContract(fields('Alpha', [['Iron', 'Y', 4], ['Gold', 'X', 8]]), one)).toBe('a')
    expect(matchReadToContract(fields('Alpha', [['Gold', 'X', 8], ['Iron', 'Y', 4], ['Tin', 'Z', 2]]), one)).toBe('a')
    // one contract objective cannot answer two read rows: a does not fit, b (Gold twice) does
    const twice = stateOf(contract('a', 'Alpha', [['Gold', 'X', 8], ['Iron', 'Y', 4]]), contract('b', 'Alpha', [['Gold', 'X', 8], ['Gold', 'X', 8]]))
    expect(matchReadCandidates(fields('Alpha', [['Gold', 'X', 8], ['Gold', 'X', 8]]), twice)).toEqual(['b'])
  })

  describe('a partial read of a tracked contract (missing, blank or unrecognized rows)', () => {
    const tracked = () => stateOf(contract('a', 'Alpha', [['Gold', 'X', 40], ['Iron', 'Y', 24]]))

    it('matches when a row is blank', () => {
      expect(matchReadToContract(partial('Alpha', [['Gold', 'X', 40], [null, null, null]]), tracked())).toBe('a')
    })

    it('matches when a row is missing', () => {
      expect(matchReadToContract(fields('Alpha', [['Gold', 'X', 40]]), tracked())).toBe('a')
    })

    it('matches when a commodity is not in the reference data (kept as raw text, flagged uncertain)', () => {
      const read = { ...fields('Alpha', [['Goldd', 'X', 40]]), uncertain: ['objectives.0.commodity'] }
      expect(matchReadToContract(read, tracked())).toBe('a')
    })

    it('a row not in the contract does not make another contract: the one with the title stays the target', () => {
      expect(matchReadCandidates(fields('Alpha', [['Gold', 'X', 40], ['Copper', 'Z', 8]]), tracked())).toEqual(['a'])
    })

    it('lists every compatible same-title contract for the picker', () => {
      const s = stateOf(contract('a', 'Alpha', [['Gold', 'X', 40], ['Iron', 'Y', 24]]), contract('b', 'Alpha', [['Gold', 'X', 40], ['Tin', 'Z', 8]]))
      expect(matchReadCandidates(fields('Alpha', [['Gold', 'X', 40]]), s)).toEqual(['a', 'b'])
    })

    it('an SCU flagged uncertain never blocks the fit; the same value unflagged does', () => {
      // d fits nothing read: unflagged, neither fits and both same-title contracts are offered
      const s = stateOf(contract('a', 'Alpha', [['Gold', 'X', 64], ['Iron', 'Y', 24]]), contract('d', 'Alpha', [['Tin', 'Z', 8]]))
      const read = fields('Alpha', [['Gold', 'X', 164]])
      expect(matchReadCandidates(read, s)).toEqual(['a', 'd'])
      expect(matchReadCandidates({ ...read, uncertain: ['objectives.0.scuTotal'] }, s)).toEqual(['a'])
    })

    it('a destination flagged uncertain never blocks the fit; the same value unflagged does', () => {
      const s = stateOf(contract('a', 'Alpha', [['Gold', 'X', 64], ['Iron', 'Y', 24]]), contract('d', 'Alpha', [['Tin', 'Z', 8]]))
      const read = fields('Alpha', [['Gold', 'Q', 64]])
      expect(matchReadCandidates(read, s)).toEqual(['a', 'd'])
      expect(matchReadCandidates({ ...read, uncertain: ['objectives.0.destination'] }, s)).toEqual(['a'])
    })

    it('a contradicting SCU does not fit, yet never makes a second contract of the title', () => {
      const s = stateOf(contract('a', 'Alpha', [['Gold', 'X', 64], ['Iron', 'Y', 24]]))
      expect(matchReadCandidates(fields('Alpha', [['Gold', 'X', 40]]), s)).toEqual(['a'])
    })
  })

  it('fields the read left null do not contradict', () => {
    const s = stateOf(contract('a', 'Alpha', [['Gold', 'X', 8], ['Iron', 'Y', 4]]))
    expect(matchReadToContract(partial('Alpha', [[null, 'X', 8], ['Iron', null, null]]), s)).toBe('a')
    expect(matchReadToContract(partial('Alpha', [[null, null, null], ['Gold', 'X', 8], ['Iron', 'Y', 4]]), s)).toBe('a')
    // a row that contradicts: the contract does not fit, but it is still the one with the title
    expect(matchReadToContract(partial('Alpha', [[null, 'Z', 8], ['Iron', 'Y', 4]]), s)).toBe('a')
  })

  it('same-title ties are resolved by the objective set', () => {
    const s = stateOf(
      contract('a', 'Alpha', [['Gold', 'X', 8]]),
      contract('b', 'alpha', [['Iron', 'Y', 4]]),
      contract('c', 'ALPHA', [['Iron', 'Y', 16]])
    )
    expect(matchReadToContract(fields('Alpha', [['Gold', 'X', 8]]), s)).toBe('a')
    // b and c are both compatible; the full set with SCU picks one
    expect(matchReadToContract(fields('Alpha', [['Iron', 'Y', 16]]), s)).toBe('c')
  })

  it('a tie the objective set cannot resolve is no match, and the candidates are listed for a picker', () => {
    const s = stateOf(contract('a', 'Alpha', [['Gold', 'X', 8]]), contract('b', 'alpha', [['Gold', 'X', 8]]), contract('c', 'Alpha', [['Iron', 'Y', 4]]))
    expect(matchReadToContract(fields('Alpha', [['Gold', 'X', 8]]), s)).toBeNull()
    expect(matchReadCandidates(fields('Alpha', [['Gold', 'X', 8]]), s)).toEqual(['a', 'b'])
    expect(matchReadCandidates(fields('Alpha', []), s)).toEqual(['a', 'b', 'c'])
  })

  it('without a title hit, falls back to an identical objective set (multiset, commodity case-insensitive)', () => {
    const s = stateOf(
      contract('a', 'Alpha', [['Gold', 'X', 8], ['Iron', 'Y', 4], ['Gold', 'X', 8]]),
      contract('b', 'Beta', [['Gold', 'X', 8]])
    )
    expect(matchReadToContract(fields('Unreadable', [['Gold', 'X', 8], ['gold', 'X', 8], ['Iron', 'Y', 4]]), s)).toBe('a')
    expect(matchReadToContract(fields(null, [['Gold', 'X', 8], ['Iron', 'Y', 4]]), s)).toBeNull()
    const twinSets = stateOf(contract('a', 'Alpha', [['Gold', 'X', 8]]), contract('b', 'Beta', [['Gold', 'X', 8]]))
    expect(matchReadToContract(fields(null, [['Gold', 'X', 8]]), twinSets)).toBeNull()
    expect(matchReadCandidates(fields(null, [['Gold', 'X', 8]]), twinSets)).toEqual(['a', 'b'])
  })

  it('never matches on an incomplete objective set without a title, or on nothing', () => {
    const s = stateOf(contract('a', 'Alpha', [['Gold', 'X', 8]]))
    const f = fields(null, [['Gold', 'X', 8]])
    expect(matchReadToContract({ ...f, objectives: [{ ...f.objectives[0]!, destinationId: null }] }, s)).toBeNull()
    expect(matchReadToContract({ ...f, objectives: [{ ...f.objectives[0]!, scuTotal: null }] }, s)).toBeNull()
    expect(matchReadToContract(fields(null, []), s)).toBeNull()
  })

  it('ignores contracts that are not active', () => {
    const s = stateOf(contract('a', 'Alpha', [['Gold', 'X', 8]], 'completed'), contract('c', 'Gamma', [['Gold', 'X', 8]], 'candidate'))
    expect(matchReadToContract(fields('Alpha', [['Gold', 'X', 8]]), s)).toBeNull()
  })

  it('a read whose contract has ended since is a NEW CONTRACT, unless another active contract matches it', () => {
    const read = fields('Alpha', [['Gold', 'X', 8]])
    const before = stateOf(contract('a', 'Alpha', [['Gold', 'X', 8]]))
    expect(matchReadToContract(read, before)).toBe('a')
    const ended = stateOf(contract('a', 'Alpha', [['Gold', 'X', 8]], 'abandoned'))
    expect(matchReadCandidates(read, ended)).toEqual([])
    const another = stateOf(contract('a', 'Alpha', [['Gold', 'X', 8]], 'completed'), contract('n', 'Alpha', [['Gold', 'X', 8]]))
    expect(matchReadToContract(read, another)).toBe('n')
  })

  it('no objective-set fallback while a contract of this run has the read title, ended or not (CF-R5)', () => {
    const read = fields('Alpha', [['Gold', 'X', 8]])
    for (const status of ['abandoned', 'failed', 'completed'] as const) {
      const s = stateOf(contract('a', 'Alpha', [['Gold', 'X', 8]], status), contract('y', 'Beta', [['Gold', 'X', 8]]))
      expect(matchReadCandidates(read, s)).toEqual([])
    }
    expect(matchReadCandidates(read, stateOf(contract('y', 'Beta', [['Gold', 'X', 8]])))).toEqual(['y'])
  })
})

describe('matching a read with a pickup list', () => {
  const leg = (id: string, location: string | null, scu: number | null = null): PickupLeg => ({ id, location, rawLocation: null, scu, source: 'log' })
  const withLegs = (...legs: (string | null)[]): Contract => {
    const c = contract('a', 'Alpha', [['Gold', 'X', 60]])
    return { ...c, objectives: [objective({ id: 'a-o0', commodity: 'Gold', scuTotal: 60, destination: 'X', pickups: legs.map((l, i) => leg(`a-o0~p${i}`, l)) })] }
  }
  const read = (...locs: string[]): ReadFields => {
    const f = fields('Alpha', [['Gold', 'X', 60]])
    return { ...f, objectives: [{ ...f.objectives[0]!, pickups: locs.map((l) => ({ locationId: l, rawLocation: l, scu: null })) }] }
  }

  it('a read pickup that is one of the contract legs agrees; a subset or the full list too', () => {
    const s = stateOf(withLegs('P', 'Q', 'R'))
    expect(matchReadToContract(read('Q'), s)).toBe('a')
    expect(matchReadToContract(read('R', 'P', 'Q'), s)).toBe('a')
  })

  it('a confident pickup the contract lacks never breaks the match (a misread place must not duplicate a contract)', () => {
    const s = stateOf(withLegs('P', 'Q'))
    expect(matchReadToContract(read('P', 'Z'), s)).toBe('a')
    expect(matchReadToContract(read('Z'), s)).toBe('a')
  })

  it('unknown leg locations and unmatched pickup places do not matter either', () => {
    expect(matchReadToContract(read('P', 'Z'), stateOf(withLegs('P', null)))).toBe('a')
    const unmatched = read('P')
    unmatched.objectives[0]!.pickups!.push({ locationId: null, rawLocation: 'Prt Tresler', scu: null })
    expect(matchReadToContract(unmatched, stateOf(withLegs('P', 'Q')))).toBe('a')
  })

  it('a read without pickups, or the legacy single pickup fields, match as before', () => {
    const s = stateOf(withLegs('P', 'Q'))
    expect(matchReadToContract(fields('Alpha', [['Gold', 'X', 60]]), s)).toBe('a')
  })
})

describe('places the game did not name, and names shared by several locations', () => {
  const read = (destination: string | null, pickups: string[], title = 'Haul Cargo'): RawRead =>
    raw({
      title,
      objectives: [{ commodity, scu: '0/64', pickup: null, pickups: pickups.map((location) => ({ location, scu: null })), destination }],
      confidence: {
        title: CONF,
        reward: CONF,
        maxBoxSize: CONF,
        'objectives.0.commodity': CONF,
        'objectives.0.scu': CONF,
        'objectives.0.destination': CONF,
        ...Object.fromEntries(pickups.map((_, j) => [`objectives.0.pickups.${j}.location`, CONF]))
      }
    })

  it.each(['DestinationAddress', 'Destinationname', 'destination name.', 'DESTINATIONADDRESS', 'Destination1name', 'Destination2Address'])('the placeholder %j is no destination: null, amber, never matched, with a note', (placeholder) => {
    const f = normalizeRead(read(placeholder, ['Everus Harbor']), ref, ship)
    expect(f.objectives[0]).toMatchObject({ destinationId: null, rawDestination: placeholder })
    expect(f.uncertain).toEqual(['objectives.0.destination'])
    expect(readNotes(f)).toEqual(['GAME DID NOT NAME THE DESTINATION'])
  })

  it('a placeholder in the title is kept verbatim and noted', () => {
    const title = "Stanton Gateway, Rat's Nest > Destinationname | Senior - L"
    const f = normalizeRead(read('Ruin Station', ['Everus Harbor'], title), ref, ship)
    expect(f.title).toBe(title)
    expect(f.uncertain).toEqual([])
    expect(readNotes(f)).toEqual(['GAME DID NOT NAME THE DESTINATION'])
    expect(readNotes(normalizeRead(read('Ruin Station', ['Everus Harbor']), ref, ship))).toEqual([])
  })

  it("the game's location placeholder in a Pyro contract is the Nyx Gateway (Pyro), marked as assumed, not amber", () => {
    const f = normalizeRead(read('Starlight Service Station at the L1 Lagrange of Pyro III', ['location.', 'Gaslight']), ref, ship)
    expect(f.objectives[0]!.pickups).toEqual([
      { locationId: idOf('Nyx Gateway (Pyro)'), rawLocation: 'location.', scu: null, assumed: 'game-placeholder' },
      { locationId: idOf('Gaslight'), rawLocation: 'Gaslight', scu: null }
    ])
    expect(f.objectives[0]!.destinationId).toBe(idOf('Starlight Service Station'))
    expect(f.objectives[0]!.destinationAssumed).toBeUndefined()
    expect(f.uncertain).toEqual([])
    expect(readNotes(f)).toEqual([])
  })

  it.each([
    ["Faithful Dream Station at Hurston's L2 Lagrange point", 'HUR-L2 Faithful Dream Station'],
    ["High Course Station at Hurston's L5 Lagrange point", 'HUR-L5 High Course Station'],
    ["Melodic Fields Station at Hurston's L4 Lagrange point", 'HUR-L4 Melodic Fields Station'],
    ["Green Glade Station at Hurston's L1 Lagrange point", 'HUR-L1 Green Glade Station']
  ])('the destination %j resolves to %j and is not uncertain', (destination, place) => {
    const f = normalizeRead(read(destination, ['Everus Harbor']), ref, ship)
    expect(f.objectives[0]).toMatchObject({ destinationId: idOf(place), rawDestination: destination })
    expect(f.uncertain).toEqual([])
    expect(readNotes(f)).toEqual([])
  })

  it.each(['Location', 'Locationname', 'location name', 'LocationAddress', 'Location Address.', 'Location1name', 'Location2Address', 'location 3 name.'])('%j is the placeholder, as a pickup or a destination', (placeholder) => {
    const asPickup = normalizeRead(read('Ruin Station', [placeholder, 'Gaslight']), ref, ship)
    expect(asPickup.objectives[0]!.pickups![0]).toMatchObject({ locationId: idOf('Nyx Gateway (Pyro)'), assumed: 'game-placeholder' })
    const asDestination = normalizeRead(read(placeholder, ['Gaslight']), ref, ship)
    expect(asDestination.objectives[0]).toMatchObject({ destinationId: idOf('Nyx Gateway (Pyro)'), rawDestination: placeholder, destinationAssumed: 'game-placeholder' })
    expect(asDestination.uncertain).toEqual([])
  })

  it('a placeholder with no other place to tell the system is the Nyx Gateway (Pyro) too', () => {
    const f = normalizeRead(read('Locationname', ['location']), ref, ship)
    expect(f.objectives[0]).toMatchObject({ destinationId: idOf('Nyx Gateway (Pyro)'), destinationAssumed: 'game-placeholder' })
    expect(f.objectives[0]!.pickups![0]).toMatchObject({ locationId: idOf('Nyx Gateway (Pyro)'), assumed: 'game-placeholder' })
    expect(f.uncertain).toEqual([])
  })

  it('a placeholder in a contract whose other places are all in Stanton stays null and amber', () => {
    const f = normalizeRead(read('Everus Harbor', ['location', 'Port Tressler']), ref, ship)
    expect(f.objectives[0]!.pickups![0]).toEqual({ locationId: null, rawLocation: 'location', scu: null })
    expect(f.uncertain).toEqual(['objectives.0.pickups.0.location'])
  })

  it('a real place whose name merely contains "location" is matched as itself', () => {
    const pyro = ref.locations.find((l) => l.name === 'Gaslight')!
    const named: Location = { ...pyro, id: 'location-seven', name: 'Location Seven Outpost', aliases: [] }
    const withNamed: ReferenceData = { ...ref, locations: [...ref.locations, named], locationById: new Map([...ref.locationById, [named.id, named]]) }
    const f = normalizeRead(read('Ruin Station', ['Location Seven Outpost', 'Gaslight']), withNamed, ship)
    expect(f.objectives[0]!.pickups![0]).toEqual({ locationId: 'location-seven', rawLocation: 'Location Seven Outpost', scu: null })
    // and a place nothing knows that has the word in it is not the placeholder
    const unknown = normalizeRead(read('Ruin Station', ['Location Nine', 'Gaslight']), ref, ship)
    expect(unknown.objectives[0]!.pickups![0]).toEqual({ locationId: null, rawLocation: 'Location Nine', scu: null })
  })

  it("an ambiguous name takes the system of the contract's other matched places; unique there, it is certain (RRF-R4)", () => {
    const f = normalizeRead(read('Ruin Station', ['Stanton Gateway', "Rat's Nest"]), ref, ship)
    expect(f.objectives[0]!.pickups!.map((p) => p.locationId)).toEqual([idOf('Stanton Gateway (Pyro)'), idOf("Rat's Nest")])
    expect(f.uncertain).toEqual([])
    // the places of every objective count
    const two = raw({
      objectives: [
        { commodity, scu: '0/8', pickup: null, pickups: [{ location: 'Stanton Gateway', scu: null }], destination: null },
        { commodity, scu: '0/8', pickup: null, pickups: [], destination: 'Ruin Station' }
      ]
    })
    expect(normalizeRead(two, ref, ship).objectives[0]!.pickups![0]!.locationId).toBe(idOf('Stanton Gateway (Pyro)'))
  })

  it('the owner read of 2026-12-08: Stanton Gateway with Starlight Service Station and Orbituary is the Pyro one, certain', () => {
    const f = normalizeRead(read('Ruin Station', ['Stanton Gateway', 'Starlight Service Station', 'Orbituary']), ref, ship)
    expect(f.objectives[0]!.pickups!.map((p) => p.locationId)).toEqual([idOf('Stanton Gateway (Pyro)'), idOf('Starlight Service Station'), idOf('Orbituary')])
    expect(f.uncertain).toEqual([])
  })

  it('an ambiguous name stays null and amber when the other places are in several systems, or there are none', () => {
    const mixed = normalizeRead(read('Everus Harbor', ['Stanton Gateway', "Rat's Nest"]), ref, ship)
    expect(mixed.objectives[0]!.pickups![0]!.locationId).toBeNull()
    expect(mixed.uncertain).toEqual(['objectives.0.pickups.0.location'])
    const alone = normalizeRead(read('DestinationAddress', ['Stanton Gateway']), ref, ship)
    expect(alone.objectives[0]!.pickups![0]!.locationId).toBeNull()
  })
})

describe('a read without objectives', () => {
  it('is uncertain and noted, whichever engine read it', () => {
    const f = normalizeRead(raw({ objectives: [] }), ref, ship)
    expect(f.uncertain).toContain('objectives')
    expect(readNotes(f)).toEqual(['NO OBJECTIVE RECOGNIZED — CHECK THE READ'])
  })

  it('a read with nothing at all gets no such note (the banner says nothing was recognized)', () => {
    const f = normalizeRead(raw({ title: null, reward: null, maxBoxSize: null, objectives: [] }), ref, ship)
    expect(readNotes(f)).toEqual([])
  })
})

describe('matching a read title', () => {
  it('the "| Senior - L" rank suffix does not decide a title match', () => {
    const s = stateOf(contract('a', 'Endgame, Gaslight > Ruin Station | Senior - L', [['Carbon', 'X', 556]]))
    // a partial row (no destination, no SCU) can only match by title
    expect(matchReadToContract(partial('Endgame, Gaslight > Ruin Station', [['Carbon', null, null]]), s)).toBe('a')
    expect(matchReadToContract(partial('Endgame, Gaslight > Ruin Station | Senior - M', [['Carbon', null, null]]), s)).toBe('a')
    expect(matchReadToContract(partial('Endgame, Gaslight > Ruin Station | Senior - L', [['Carbon', null, null]]), s)).toBe('a')
    expect(matchReadToContract(fields('Endgame > Ruin Station | Senior - L', [['Carbon', 'Y', 556]]), s)).toBeNull()
  })
})

describe('fix round 1: placeholders and ended contracts', () => {
  const read = (destination: string | null, pickups: string[]): RawRead =>
    raw({
      objectives: [{ commodity, scu: '0/64', pickup: null, pickups: pickups.map((location) => ({ location, scu: null })), destination }],
      confidence: {
        title: CONF,
        reward: CONF,
        maxBoxSize: CONF,
        'objectives.0.commodity': CONF,
        'objectives.0.scu': CONF,
        'objectives.0.destination': CONF,
        ...Object.fromEntries(pickups.map((_, j) => [`objectives.0.pickups.${j}.location`, CONF]))
      }
    })

  it('a placeholder in a read whose other places are in Pyro and in Stanton stays null and amber', () => {
    const f = normalizeRead(read('Everus Harbor', ['location', 'Gaslight']), ref, ship)
    expect(f.objectives[0]!.pickups![0]).toEqual({ locationId: null, rawLocation: 'location', scu: null })
    expect(f.uncertain).toEqual(['objectives.0.pickups.0.location'])
  })

  it('an assumed destination counts as unknown when matching, never as a value', () => {
    const f = normalizeRead(read('Locationname', ['Gaslight']), ref, ship)
    expect(f.objectives[0]!.destinationAssumed).toBe('game-placeholder')
    // the log's contract of the same title goes elsewhere: the assumed destination does not contradict it
    const logged = contract('a', 'Haul Cargo', [[commodity, idOf('Ruin Station'), 64]])
    expect(matchReadToContract(f, stateOf(logged))).toBe('a')
    // without a title the read is never matched on its assumed destination
    const same = contract('b', 'Other', [[commodity, idOf('Nyx Gateway (Pyro)'), 64]])
    expect(matchReadCandidates({ ...f, title: null }, stateOf(same))).toEqual([])
  })

  // owner rule (capture-fill CF-R2/CF-R4): by title alone, whatever the objectives
  it('finds the ended contracts with the read title: the abandoned or failed ones to restore (latest first), and the completed ones', () => {
    const f = fields('Haul Cargo | Senior - L', [['Gold', 'X', 8]])
    const done = contract('a', 'Haul Cargo', [['Gold', 'X', 8]], 'completed')
    const other = { ...contract('b', 'Haul Cargo', [['Gold', 'Y', 8]], 'abandoned'), endedAt: '2026-11-30T10:00:00.000Z' }
    const failed = { ...contract('f', 'Haul Cargo', [['Iron', 'Y', 4]], 'failed'), endedAt: '2026-11-30T11:00:00.000Z' }
    const active = contract('c', 'Haul Cargo', [['Gold', 'X', 8]])
    const elsewhere = contract('d', 'Other Cargo', [['Gold', 'X', 8]], 'abandoned')
    expect(endedContractsWithReadTitle(f, stateOf(done, other, failed, active, elsewhere))).toEqual({ restorable: ['f', 'b'], completed: ['a'] })
    expect(endedContractsWithReadTitle({ ...f, title: null }, stateOf(done, other))).toEqual({ restorable: [], completed: [] })
  })
})
