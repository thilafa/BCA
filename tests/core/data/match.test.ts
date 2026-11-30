import { readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { loadReferenceData } from '@core/data/load'
import { matchLocation } from '@core/data/match'
import { createLogContext, linesToCommands } from '@core/log/toCommands'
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

  it('rejects digit-mismatched stations instead of guessing', () => {
    expect(matchLocation('ArcCorp Mining 046', data.locations)).toBeNull()
    expect(matchLocation('ArcCorp Mining 0S6', data.locations)).toBeNull()
  })

  it('maps an exact numbered station to itself', () => {
    expect(matchLocation('ArcCorp Mining 045', data.locations)).toEqual({ id: idOf('ArcCorp Mining 045'), score: 1 })
  })

  it('returns null when two different locations are near-tied', () => {
    const base = data.locations[0]
    const locs = [
      { ...base, id: 'a', name: 'Seraphim Station', aliases: [] },
      { ...base, id: 'b', name: 'Seraphim Statian', aliases: [] }
    ]
    expect(matchLocation('Seraphim Statien', locs)).toBeNull()
  })

  it('does not let a substring map to a longer name', () => {
    expect(matchLocation('Lorville', data.locations)).toEqual({ id: idOf('Lorville'), score: 1 })
    const locs = data.locations.filter((l) => l.name !== 'Lorville')
    expect(matchLocation('Lorville', locs)?.id).not.toBe(idOf('Reclamation and Disposal in Lorville'))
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

describe('matchLocation: game destination wording', () => {
  const nameOf = (raw: string): string | null => {
    const m = matchLocation(raw, data.locations)
    return m ? data.locationById.get(m.id)!.name : null
  }

  it('strips "above <body>", "at the L<n> Lagrange of <body>", "on <body>", a leading "the" and "outpost"', () => {
    expect(nameOf('Ruin Station above Pyro VI')).toBe('Ruin Station')
    expect(nameOf('Gaslight at the L2 Lagrange of Pyro V')).toBe('Gaslight')
    expect(nameOf('the Hickes Research outpost on Cellin')).toBe('Hickes Research Outpost')
    expect(nameOf('the Gallete Farms outpost on Cellin')).toBe('Gallete Farms')
  })

  it("uses the dataset's Lagrange codes for the body", () => {
    expect(nameOf('Green Glade Station at the L1 Lagrange of Hurston')).toBe('HUR-L1 Green Glade Station')
  })

  it('accepts a Lagrange station only when its name matches too, never by the code alone', () => {
    expect(nameOf('Nowhere Station at the L1 Lagrange of Hurston')).toBeNull()
    expect(nameOf("Nowhere Station at Hurston's L1 Lagrange point")).toBeNull()
  })

  it('resolves the possessive wording "<name> at <Body>\'s L<n> Lagrange point" (real reads)', () => {
    expect(nameOf("Faithful Dream Station at Hurston's L2 Lagrange point")).toBe('HUR-L2 Faithful Dream Station')
    expect(nameOf("High Course Station at Hurston's L5 Lagrange point")).toBe('HUR-L5 High Course Station')
    expect(nameOf("Melodic Fields Station at Hurston's L4 Lagrange point")).toBe('HUR-L4 Melodic Fields Station')
    expect(nameOf("Green Glade Station at Hurston's L1 Lagrange point")).toBe('HUR-L1 Green Glade Station')
  })

  it('takes the possessive Lagrange wording for every Stanton body, either apostrophe, "point" optional', () => {
    expect(nameOf("Wide Forest Station at ArcCorp's L1 Lagrange point")).toBe('ARC-L1 Wide Forest Station')
    expect(nameOf("Ambitious Dream Station at Crusader's L1 Lagrange point")).toBe('CRU-L1 Ambitious Dream Station')
    expect(nameOf("Long Forest Station at microTech's L2 Lagrange point")).toBe('MIC-L2 Long Forest Station')
    expect(nameOf('Green Glade Station at Hurston’s L1 Lagrange point')).toBe('HUR-L1 Green Glade Station')
    expect(nameOf("Green Glade Station at Hurston's L1 Lagrange")).toBe('HUR-L1 Green Glade Station')
    expect(nameOf("the Green Glade Station at hurston's l1 lagrange point")).toBe('HUR-L1 Green Glade Station')
  })

  it('reads the possessive and the "of" Lagrange wording the same way', () => {
    for (const [possessive, of] of [
      ["Green Glade Station at Hurston's L1 Lagrange point", 'Green Glade Station at the L1 Lagrange of Hurston'],
      ["Modern Icarus Station at microTech's L5 Lagrange point", 'Modern Icarus Station at the L5 Lagrange of microTech'],
      ["Shallow Fields Station at Crusader's L4 Lagrange point", 'Shallow Fields Station at the L4 Lagrange of Crusader']
    ])
      expect(matchLocation(possessive!, data.locations)).toEqual(matchLocation(of!, data.locations))
  })

  it("keeps the Lagrange code of the body in the wording: the wrong body's code never matches", () => {
    expect(nameOf("Green Glade Station at ArcCorp's L1 Lagrange point")).toBeNull()
    expect(nameOf("Green Glade Station at Hurston's L2 Lagrange point")).toBeNull()
  })

  it('tries the full name before stripping "outpost"', () => {
    expect(nameOf('Rayari Kaltag Research Outpost on Calliope')).toBe('Rayari Kaltag Research Outpost')
  })

  it('never accepts a fuzzy or digit-mismatched name after stripping', () => {
    expect(nameOf('Ruin Statoin above Pyro VI')).toBeNull()
    expect(nameOf('ArcCorp Mining 046 on Lyria')).toBeNull()
  })

  it('rejects a qualifier that contradicts the location', () => {
    expect(nameOf('Ruin Station above Hurston')).toBeNull()
  })

  it('keeps an ambiguous name null unless a body/system qualifier picks one', () => {
    expect(nameOf('Stanton Gateway')).toBeNull()
    expect(nameOf('Stanton Gateway above Pyro VI')).toBe('Stanton Gateway (Pyro)')
    expect(nameOf('Terra Gateway')).toBe('Terra Gateway (Stanton)')
  })

  it('a system hint picks one of the locations sharing a name, and nothing else', () => {
    const inSystem = (raw: string, system: string | null) => {
      const m = matchLocation(raw, data.locations, { system })
      return m ? data.locations.find((l) => l.id === m.id)!.name : null
    }
    expect(inSystem('Stanton Gateway', 'pyro')).toBe('Stanton Gateway (Pyro)')
    expect(inSystem('Stanton Gateway', 'nyx')).toBe('Stanton Gateway (Nyx)')
    expect(inSystem('Stanton Gateway', 'stanton')).toBeNull() // neither is there: still a tie
    expect(inSystem('Stanton Gateway', null)).toBeNull()
    // a hint only breaks a tie: the qualifier and an unambiguous name win over it
    expect(inSystem('Stanton Gateway above Pyro VI', 'nyx')).toBe('Stanton Gateway (Pyro)')
    expect(inSystem('Ruin Station', 'stanton')).toBe('Ruin Station')
  })

  it('maps every distinct destination/pickup string in the log fixtures as expected', () => {
    const dir = resolve(__dirname, '../../fixtures/logs')
    const seen = new Set<string>()
    for (const f of readdirSync(dir)) {
      const lines = readFileSync(join(dir, f), 'utf8').split(/\r?\n/).filter(Boolean)
      for (const c of linesToCommands(lines, createLogContext())) {
        if (c.type === 'contract.accepted' && c.rawPickup) seen.add(c.rawPickup)
        if (c.type === 'objective.added') seen.add(c.rawDestination)
      }
    }
    const expected: Record<string, string | null> = {
      'HDPC-Cassillo': 'HDPC-Cassillo',
      'Teasa Spaceport': 'Teasa Spaceport',
      'Hickes Research Outpost': 'Hickes Research Outpost',
      // not in the reference dataset
      'the Terra Mills outpost on Cellin': null,
      'Seraphim Station': 'Seraphim Station',
      'August Dunlow Spaceport': 'August Dunlow Spaceport',
      'Ruin Station above Pyro VI': 'Ruin Station',
      // a whole system is not a stop
      'Stanton System': null,
      'Pyro System': null,
      'Baijini Point': 'Baijini Point',
      Orison: 'Orison',
      'Canard View': 'Canard View',
      'Sunset Mesa': 'Sunset Mesa',
      'Gaslight at the L2 Lagrange of Pyro V': 'Gaslight',
      "Chawla's Beach": "Chawla's Beach",
      'Ruin Station': 'Ruin Station',
      Gaslight: 'Gaslight',
      // exists in Nyx and in Pyro; the log gives no qualifier
      'Stanton Gateway': null
    }
    expect([...seen].sort()).toEqual(Object.keys(expected).sort())
    for (const raw of seen) expect([raw, nameOf(raw)]).toEqual([raw, expected[raw]])
  })
})

describe('emptyState', () => {
  it('returns a fresh independent state', () => {
    const a = emptyState()
    expect(a).toMatchObject({ version: 4, contracts: {}, currentLocation: null, manualOrder: null, boxPlacements: {}, boxPins: {}, collected: {}, boxOffGrid: [], run: null, history: [] })
    a.contracts.x = {} as never
    expect(emptyState().contracts).toEqual({})
  })
})
