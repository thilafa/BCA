import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { loadReferenceData } from '@core/data/load'
import { Store } from '@core/model/store'
import { emptyState } from '@core/model/types'
import { normalizeRead, readNotes } from '@core/reader/normalize'
import type { RawRead, ReadFields, ReadResult } from '@core/reader/types'
import { DEFAULT_COSTS } from '@core/plan/travel'
import { planAutoApply } from '../../../src/client/components/autoApply'

const ref = loadReferenceData(resolve(__dirname, '../../../data/reference'))
const locations = new Map(ref.locations.map((l) => [l.id, l]))
const idOf = (name: string): string => ref.locations.find((l) => l.name === name)!.id
const AT = '2026-12-06T04:07:30.000Z'
const PICKUP = 'ARC-L1 Wide Forest Station'

/** a confident one-objective read; `over` replaces fields, `low` lists the confidence keys at 0.5 */
const read = (over: Partial<RawRead> & { destination?: string; pickupLocation?: string }, low: string[] = []): RawRead => {
  const { destination = 'Baijini Point', pickupLocation = PICKUP, ...rest } = over
  const raw: RawRead = {
    title: 'ARC-L1 Wide Forest Station > Baijini Point | Member - M',
    issuer: null,
    reward: '76,000',
    maxBoxSize: '16',
    objectives: [{ commodity: 'Aluminum', scu: '27', pickup: pickupLocation, pickups: [{ location: pickupLocation, scu: null }], destination }],
    confidence: {},
    ...rest
  }
  const confidence: Record<string, number> = { title: 1, reward: 1, maxBoxSize: 1 }
  for (const f of ['commodity', 'scu', 'pickup', 'destination', 'pickups.0.location']) confidence[`objectives.0.${f}`] = 1
  for (const k of low) confidence[k] = 0.5
  return { ...raw, confidence }
}
const fieldsOf = (raw: RawRead): ReadFields => normalizeRead(raw, ref, null)

describe('a max box size the screen does not show', () => {
  it('an absent max box size is null and not uncertain', () => {
    for (const maxBoxSize of [null, '']) {
      const f = fieldsOf(read({ maxBoxSize }))
      expect(f.maxBoxSize).toBeNull()
      expect(f.uncertain).not.toContain('maxBoxSize')
    }
  })

  it('an unreadable max box size stays uncertain', () => {
    expect(fieldsOf(read({ maxBoxSize: 'abc' })).uncertain).toContain('maxBoxSize')
  })

  it('a low-confidence max box size that parses stays uncertain', () => {
    const f = fieldsOf(read({ maxBoxSize: '16' }, ['maxBoxSize']))
    expect(f.maxBoxSize).toBe(16)
    expect(f.uncertain).toContain('maxBoxSize')
  })
})

describe('a station name read in full', () => {
  it('a station name read in full is certain whatever the engine confidence', () => {
    const tressler = fieldsOf(read({ destination: 'Port Tressler above micr' }, ['objectives.0.destination']))
    expect(tressler.objectives[0]!.destinationId).toBe('Port Tressler')
    expect(tressler.uncertain).not.toContain('objectives.0.destination')

    const seraphim = fieldsOf(read({ destination: 'Seraphim Station above C' }, ['objectives.0.destination']))
    expect(seraphim.objectives[0]!.destinationId).toBe(idOf('Seraphim Station'))
    expect(seraphim.objectives[0]!.destinationId).toBe('Seraphim')
    expect(seraphim.uncertain).not.toContain('objectives.0.destination')

    const leg = fieldsOf(read({ pickupLocation: 'Port Tressler above micr' }, ['objectives.0.pickups.0.location']))
    expect(leg.objectives[0]!.pickups![0]!.locationId).toBe('Port Tressler')
    expect(leg.uncertain).not.toContain('objectives.0.pickups.0.location')

    // the single pickup (a read that lists no pickups) follows the same rule
    const sole = read({ pickupLocation: 'Port Tressler above micr' }, ['objectives.0.pickup'])
    sole.objectives[0]!.pickups = []
    const single = fieldsOf(sole)
    expect(single.objectives[0]!.pickupId).toBe('Port Tressler')
    expect(single.uncertain).not.toContain('objectives.0.pickup')
  })

  it('a partial station name stays uncertain', () => {
    // matched to the station, but the name is not read in full
    const f = fieldsOf(read({ destination: 'Port Tressle' }, ['objectives.0.destination']))
    expect(f.objectives[0]!.destinationId).toBe('Port Tressler')
    expect(f.uncertain).toContain('objectives.0.destination')
    // nothing matched
    expect(fieldsOf(read({ destination: 'Port Tress' }, ['objectives.0.destination'])).uncertain).toContain('objectives.0.destination')
  })

  it("a name unique in the system of the read's other places is certain (RRF-R4)", () => {
    const raw = read({ destination: 'Ruin Station', pickupLocation: 'Stanton Gateway' })
    raw.objectives[0]!.pickups!.push({ location: "Rat's Nest", scu: null })
    raw.confidence['objectives.0.pickups.1.location'] = 1
    const f = fieldsOf(raw)
    expect(f.objectives[0]!.pickups![0]!.locationId).toBe(idOf('Stanton Gateway (Pyro)'))
    expect(f.uncertain).toEqual([])
  })
})

interface FixtureRead {
  id: string
  fields: ReadFields
  matchedContractId: string
  raw: RawRead
}
const fixture = JSON.parse(readFileSync(resolve(__dirname, '../../fixtures/reads/2026-12-05-covalex.json'), 'utf8')) as { reads: FixtureRead[] }

describe('the owner reads of 2026-12-05', () => {
  it('the three Covalex reads auto-apply', () => {
    const [cru, arc1, arc2] = fixture.reads as [FixtureRead, FixtureRead, FixtureRead]
    const store = new Store(emptyState(), ref, DEFAULT_COSTS, () => AT)
    // the log: the CRU-L1 contract with its four objectives, the two ARC-L1 ones with none (cannot resolve contract template)
    const accepted = (r: FixtureRead, title: string, rawPickup: string): void => {
      expect(store.dispatch({ type: 'contract.accepted', origin: 'log', id: r.matchedContractId, title, acceptedAt: '2026-12-06T04:06:00.000Z', rawPickup }).ok).toBe(true)
    }
    accepted(cru, 'CRU-L1 Ambitious Dream Station > Port Tressler, Baijini Point | Member - M [BP?]', 'CRU-L1 Ambitious Dream Station')
    for (const o of cru.fields.objectives) {
      const r = store.dispatch({ type: 'objective.added', origin: 'log', contractId: cru.matchedContractId, commodity: o.commodity!, scuTotal: o.scuTotal!, rawDestination: o.rawDestination! })
      expect(r.ok).toBe(true)
    }
    accepted(arc1, 'ARC-L1 Wide Forest Station > Baijini Point, Everus Harbor | Member - M [BP?]', PICKUP)
    accepted(arc2, 'ARC-L1 Wide Forest Station > Port Tressler, Seraphim Station | Member - M [BP?]', PICKUP)
    expect(store.state.contracts[cru.matchedContractId]!.objectives).toHaveLength(4)

    const plan = (r: FixtureRead): ReturnType<typeof planAutoApply> => {
      const result: ReadResult = { id: r.id, at: AT, engine: 'claude', model: 'claude-opus-5-5', ms: 6000, fields: normalizeRead(r.raw, ref, null), matchedContractId: null }
      expect(result.fields.uncertain).toEqual([])
      return planAutoApply(result, store.state, locations, AT)
    }

    const first = plan(cru)
    expect(first).toMatchObject({ ok: true, kind: 'updated', contractId: cru.matchedContractId })
    if (!first.ok) return
    expect(first.commands).toContainEqual(expect.objectContaining({ type: 'field.edit', field: 'reward', value: 79250 }))

    for (const r of [arc1, arc2]) {
      const p = plan(r)
      expect(p).toMatchObject({ ok: true, contractId: r.matchedContractId })
      if (!p.ok) return
      expect(p.commands.filter((c) => c.type === 'objective.added')).toHaveLength(4)
    }
  })
})

describe('the game\'s location placeholder is where the owner is', () => {
  const NYX = idOf('Nyx Gateway (Pyro)')
  /** a Stanton read whose first pickup the game left as its placeholder */
  const stanton = (): RawRead => read({ pickupLocation: 'location' })
  /** a Pyro read whose first pickup the game left as its placeholder */
  const pyro = (): RawRead => {
    const raw = read({ title: 'Locationname, Gaslight > Ruin Station', destination: 'Ruin Station', pickupLocation: 'location' })
    raw.objectives[0]!.pickups!.push({ location: 'Gaslight', scu: null })
    raw.confidence['objectives.0.pickups.1.location'] = 1
    return raw
  }

  it('the placeholder is where the owner is, quietly', () => {
    const f = normalizeRead(stanton(), ref, null, 'Everus Harbor')
    expect(f.objectives[0]!.pickups![0]).toEqual({ locationId: 'Everus Harbor', rawLocation: 'location', scu: null })
    expect(f.uncertain).toEqual([])
    expect(readNotes(f)).toEqual([])
    expect(readNotes(f)).toEqual(readNotes(normalizeRead(read({}), ref, null)))
    // a fix, not a doubt: certain whatever the engine's confidence in the placeholder text
    const unsure = normalizeRead(read({ pickupLocation: 'location' }, ['objectives.0.pickups.0.location', 'objectives.0.pickup']), ref, null, 'Everus Harbor')
    expect(unsure.uncertain).toEqual([])

    const store = new Store(emptyState(), ref, DEFAULT_COSTS, () => AT)
    expect(store.dispatch({ type: 'contract.accepted', origin: 'log', id: 'c1', title: f.title!, acceptedAt: AT, rawPickup: null }).ok).toBe(true)
    const plan = planAutoApply({ id: 'r1', at: AT, engine: 'claude', model: null, ms: 1, fields: f, matchedContractId: null }, store.state, locations, AT)
    expect(plan).toMatchObject({ ok: true, contractId: 'c1' })
    if (!plan.ok) return
    expect(store.dispatchAll(plan.commands).ok).toBe(true)
    const legs = store.state.contracts.c1!.objectives[0]!.pickups!
    expect(legs[0]).toMatchObject({ location: 'Everus Harbor', rawLocation: 'location' })
  })

  it('in Pyro too', () => {
    const f = normalizeRead(pyro(), ref, null, NYX)
    expect(f.objectives[0]!.pickups![0]).toEqual({ locationId: NYX, rawLocation: 'location', scu: null })
    expect(f.uncertain).toEqual([])
    expect(readNotes(f)).toEqual([])
  })

  it("an unknown current location keeps today's rule", () => {
    const inPyro = normalizeRead(pyro(), ref, null, null)
    expect(inPyro.objectives[0]!.pickups![0]).toEqual({ locationId: NYX, rawLocation: 'location', scu: null, assumed: 'game-placeholder' })
    expect(inPyro.uncertain).toEqual([])

    const inStanton = normalizeRead(stanton(), ref, null, null)
    expect(inStanton.objectives[0]!.pickups![0]).toEqual({ locationId: null, rawLocation: 'location', scu: null })
    expect(inStanton.uncertain).toEqual(['objectives.0.pickups.0.location'])
  })

  it('a destination placeholder is never where the owner is: cargo is not delivered where it is picked up', () => {
    const inStanton = normalizeRead(read({ destination: 'location' }), ref, null, 'Everus Harbor')
    expect(inStanton.objectives[0]).toMatchObject({ destinationId: null, rawDestination: 'location' })
    expect(inStanton.objectives[0]!.destinationAssumed).toBeUndefined()
    expect(inStanton.uncertain).toEqual(['objectives.0.destination'])

    const raw = read({ title: 'Gaslight > Locationname', destination: 'location', pickupLocation: 'Gaslight' })
    const inPyro = normalizeRead(raw, ref, null, 'Everus Harbor')
    expect(inPyro.objectives[0]).toMatchObject({ destinationId: NYX, rawDestination: 'location', destinationAssumed: 'game-placeholder' })
    expect(inPyro).toEqual(normalizeRead(raw, ref, null, null))
    // the owner at the Nyx Gateway: still the assumed stand-in, not a resolved place
    expect(normalizeRead(raw, ref, null, NYX)).toEqual(normalizeRead(raw, ref, null, null))
  })

  it('a current location that is not a known location id counts as unknown', () => {
    expect(normalizeRead(pyro(), ref, null, 'Nowhere')).toEqual(normalizeRead(pyro(), ref, null, null))
    expect(normalizeRead(stanton(), ref, null, 'Nowhere')).toEqual(normalizeRead(stanton(), ref, null, null))
  })
})
