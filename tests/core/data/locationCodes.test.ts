import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { loadReferenceData } from '@core/data/load'
import { normalizeLocationCodes } from '@core/data/reference'

const REF = resolve(__dirname, '../../../data/reference')
const ref = loadReferenceData(REF)
const file = JSON.parse(readFileSync(resolve(REF, 'location-codes.json'), 'utf8')) as {
  source: string
  codes: Record<string, { id: string; why: string }>
  unmapped: Record<string, string>
}

describe('location-codes.json', () => {
  it('names a source and a reason for every code', () => {
    expect(file.source.length).toBeGreaterThan(0)
    for (const [code, entry] of Object.entries(file.codes)) expect(entry.why.length, code).toBeGreaterThan(0)
    for (const [code, why] of Object.entries(file.unmapped)) expect(why.length, code).toBeGreaterThan(0)
  })

  it('maps only to BCA location ids that exist', () => {
    for (const [code, entry] of Object.entries(file.codes)) expect(ref.locationById.has(entry.id), `${code} -> ${entry.id}`).toBe(true)
  })

  it('never lists a code as both mapped and unmapped', () => {
    for (const code of Object.keys(file.unmapped)) expect(file.codes[code], code).toBeUndefined()
  })

  it('follows the naming rules: RR_<body>_LEO is the orbital station, RR_<body>_L<n> the Lagrange station', () => {
    expect(ref.locationCodes?.RR_ARC_LEO).toBe('Baijini Point')
    expect(ref.locationCodes?.RR_CRU_LEO).toBe('Seraphim')
    expect(ref.locationCodes?.RR_HUR_LEO).toBe('Everus Harbor')
    expect(ref.locationCodes?.RR_MIC_LEO).toBe('Port Tressler')
    expect(ref.locationCodes?.RR_CRU_L1).toBe('CRU-L1')
    expect(ref.locationCodes?.RR_P6_LEO).toBe('Ruin Station')
    expect(ref.locationCodes?.RR_P3_L1).toBe('Starlight Service')
    expect(ref.locationCodes?.Stanton2_Orison).toBe('orison')
    expect(ref.locationCodes?.Nyx_Levski).toBe('Levski')
  })
})

describe('normalizeLocationCodes', () => {
  const ids = new Set(['a-station', 'b-city'])

  it('keeps the codes whose id is a known location', () => {
    const raw = { codes: { X_1: { id: 'a-station', why: 'w' }, X_2: { id: 'nowhere', why: 'w' }, X_3: { id: 'b-city', why: 'w' } } }
    expect(normalizeLocationCodes(raw, ids)).toEqual({ X_1: 'a-station', X_3: 'b-city' })
  })

  it('reads anything malformed as no codes', () => {
    expect(normalizeLocationCodes(null, ids)).toEqual({})
    expect(normalizeLocationCodes({ codes: [] }, ids)).toEqual({})
    expect(normalizeLocationCodes({ codes: { X_1: 'a-station', X_2: { id: 3 } } }, ids)).toEqual({})
  })
})
