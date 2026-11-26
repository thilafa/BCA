import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { loadReferenceData } from '@core/data/load'
import { matchLocation } from '@core/data/match'
import { emptyState } from '@core/model/types'

const data = loadReferenceData(resolve(__dirname, '../../../data/reference'))
const idOf = (name: string) => data.locations.find((l) => l.name === name)!.id

describe('matchLocation', () => {
  it('exact name matches with score 1', () => {
    expect(matchLocation('Everus Harbor', data.locations)).toEqual({ id: idOf('Everus Harbor'), score: 1 })
  })

  it('British spelling matches Everus Harbor', () => {
    expect(matchLocation('Everus Harbour', data.locations)?.id).toBe(idOf('Everus Harbor'))
  })

  it('ignores case and punctuation noise', () => {
    expect(matchLocation('ruin station.', data.locations)?.id).toBe(idOf('Ruin Station'))
  })

  it('returns null for unknown places', () => {
    expect(matchLocation('Totally Unknown Outpost 999', data.locations)).toBeNull()
  })

  it('returns null for empty input', () => {
    expect(matchLocation('  ', data.locations)).toBeNull()
  })

  it('matches by alias and by id with score 1, first in list order on ties', () => {
    const base = data.locations[0]
    const locs = [
      { ...base, id: 'aaa', name: 'Alpha Depot', aliases: ['The Alpha Spot'] },
      { ...base, id: 'bbb', name: 'Alpha Depot', aliases: [] }
    ]
    expect(matchLocation('the alpha spot', locs)).toEqual({ id: 'aaa', score: 1 })
    expect(matchLocation('BBB', locs)).toEqual({ id: 'bbb', score: 1 })
    expect(matchLocation('Alpha Depot', locs)?.id).toBe('aaa')
  })
})

describe('emptyState', () => {
  it('returns a fresh independent state', () => {
    const a = emptyState()
    expect(a).toMatchObject({ version: 1, contracts: {}, currentLocation: null, manualOrder: null })
    a.contracts.x = {} as never
    expect(emptyState().contracts).toEqual({})
  })
})
