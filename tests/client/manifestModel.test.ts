import { describe, expect, it } from 'vitest'
import { emptyState } from '@core/model/types'
import {
  UNMATCHED,
  buildFixCommands,
  destinationColor,
  fixProblems,
  groupByDestination,
  holdSegments,
  parseConflictPath,
  suggestLocations
} from '../../src/client/components/manifest/manifestModel'
import { describeRecalc } from '../../src/client/components/manifest/useRecalcNotice'
import { LOCATIONS, contract, line, planView } from './bcaFixtures'

describe('destinationColor', () => {
  it('is deterministic and within 1..5', () => {
    for (const id of ['seraphim', 'everus', 'x', '']) {
      expect(destinationColor(id)).toBe(destinationColor(id))
      expect(destinationColor(id)).toBeGreaterThanOrEqual(1)
      expect(destinationColor(id)).toBeLessThanOrEqual(5)
    }
  })
})

describe('suggestLocations', () => {
  it('ranks by shared words, best first, and drops zero-overlap names', () => {
    const names = suggestLocations('Everus Harbour Annex', LOCATIONS).map((l) => l.name)
    expect(names).toEqual(['Everus Harbor Annex', 'Everus Harbor'])
    expect(suggestLocations('zzz', LOCATIONS)).toEqual([])
  })
})

describe('groupByDestination', () => {
  it('puts UNMATCHED first', () => {
    const c = contract()
    const unmatched = contract({ id: 'C2', objectives: [{ ...c.objectives[0]!, id: 'C2:0', destination: null }] })
    const groups = groupByDestination([c, unmatched], planView())
    expect(groups.map((g) => g.key)).toEqual([UNMATCHED, 'seraphim'])
  })
})

describe('holdSegments', () => {
  it('splits the planned load after the next stop by destination, matching loadAfter', () => {
    const ended = contract({ id: 'C9', status: 'completed', objectives: [{ ...contract().objectives[0]!, id: 'C9:0' }] })
    // C9's 30 SCU still count as aboard, but its contract has ended so the plan does not carry them
    const state = { ...emptyState(), contracts: { C1: contract(), C9: ended }, aboard: { 'C1:0': 10, 'C9:0': 30 } }
    const [first, second] = planView().stops
    // 10 aboard + 64 picked up at the next stop, all dropped at seraphim
    const stops = [{ ...first!, loadAfter: 74 }, { ...second!, drops: [line({ scu: 74, boxes: [32, 32, 8, 2] })] }]
    const plan = planView({ stops, nextStop: stops[0] })
    const segments = holdSegments(state, plan)
    expect(segments).toEqual([{ key: 'seraphim', scu: 74 }])
    expect(segments.reduce((a, s) => a + s.scu, 0)).toBe(plan.nextStop!.loadAfter)
    expect(holdSegments(state, { ...plan, nextStop: null })).toEqual([])
  })
})

describe('describeRecalc', () => {
  it('signs the Gm delta and returns null when the sequence is unchanged', () => {
    const before = planView()
    const swapped = { ...before, stops: [before.stops[1]!, before.stops[0]!] }
    expect(describeRecalc(before, { ...swapped, travelGm: 14 })).toBe('ROUTE RECALCULATED · 2 STOPS REORDERED · +4.0 Gm')
    expect(describeRecalc(before, { ...before, travelGm: 99 })).toBeNull()
  })

  it('says how many stops were added or removed, with correct plurals', () => {
    const before = planView()
    const [a, b] = before.stops
    const more = { ...before, stops: [a!, { ...a!, locationId: 'everus' }, { ...b!, locationId: 'everus-annex' }, b!], travelGm: 22.3 }
    expect(describeRecalc(before, more)).toBe('ROUTE RECALCULATED · +2 STOPS ADDED · +12.3 Gm')
    const fewer = { ...before, stops: [b!], travelGm: 4 }
    expect(describeRecalc(before, fewer)).toBe('ROUTE RECALCULATED · 1 STOP REMOVED · -6.0 Gm')
    const oneMore = { ...before, stops: [a!, b!, { ...b!, locationId: 'everus' }] }
    expect(describeRecalc(before, oneMore)).toBe('ROUTE RECALCULATED · +1 STOP ADDED')
  })

  it('omits a Gm change below 0.05 and names replaced stops as changed', () => {
    const before = planView()
    const [a, b] = before.stops
    const fewer = { ...before, stops: [b!], travelGm: before.travelGm - 0.04 }
    expect(describeRecalc(before, fewer)).toBe('ROUTE RECALCULATED · 1 STOP REMOVED')
    const replaced = { ...before, stops: [a!, { ...b!, locationId: 'everus' }] }
    expect(describeRecalc(before, replaced)).toBe('ROUTE RECALCULATED · 1 STOP CHANGED')
  })
})

describe('buildFixCommands', () => {
  const locations = new Map(LOCATIONS.map((l) => [l.id, l]))
  const newArgs = (edits = {}) => ({
    contract: null,
    newId: 'N',
    acceptedAt: '2026-11-26T00:00:00.000Z',
    now: { maxBoxSize: null, reward: '', objectives: { 'N:0': { commodity: 'Scrap', scuTotal: 8, pickup: null, destination: 'seraphim' } } },
    edits: { objectives: {}, ...edits },
    locations
  })
  it('is stable for identical input (no time-dependent output)', () => {
    expect(JSON.stringify(buildFixCommands(newArgs()))).toBe(JSON.stringify(buildFixCommands(newArgs())))
  })
  it('skips unchanged and cleared values for an existing contract', () => {
    const c = contract()
    const cmds = buildFixCommands({
      contract: c,
      newId: 'x',
      acceptedAt: 'x',
      now: { maxBoxSize: 16, reward: '', objectives: {} },
      edits: { reward: '', objectives: { 'C1:0': { scuTotal: 64, commodity: ' ' } } },
      locations
    })
    expect(cmds).toEqual([])
    expect(fixProblems(c, { reward: '', objectives: { 'C1:0': { commodity: ' ' } } })).toEqual({
      commodity: { 'C1:0': 'Commodity is required' },
      reward: 'Reward needs a number'
    })
  })
})

describe('parseConflictPath', () => {
  it('reads pickup leg paths as the pickup field of their objective, other paths as before', () => {
    expect(parseConflictPath('objectives.C1:0.pickups.C1:0~p2.location')).toEqual({ objectiveId: 'C1:0', field: 'pickup', legId: 'C1:0~p2' })
    expect(parseConflictPath('objectives.C1:0.pickups.C1:0~u0.scu')).toEqual({ objectiveId: 'C1:0', field: 'pickupScu', legId: 'C1:0~u0' })
    expect(parseConflictPath('objectives.C1:0.destination')).toEqual({ objectiveId: 'C1:0', field: 'destination' })
    // only a literal '.pickups.' segment is a leg path
    expect(parseConflictPath('objectives.C1:0Xpickups.C1:0~p0.scu')).toEqual({ objectiveId: 'C1:0Xpickups.C1:0~p0', field: 'scu' })
    expect(parseConflictPath('reward')).toEqual({ objectiveId: null, field: 'reward' })
  })
})
