// Matching freight headers to contracts, choosing the leg, and the auto-apply gate (Polish 2 §4.2, §4.5).
import { describe, expect, it } from 'vitest'
import { loadedText, pendingLegs, pickLeg, planFreight } from '@core/reader/freight/apply'
import { matchFreightHeader, titleCover, titleWords } from '@core/reader/freight/match'
import type { PlanView } from '@core/plan/buildPlan'
import { emptyState, type AppState, type Contract, type PickupLeg } from '@core/model/types'
import type { ReadResult } from '@core/reader/types'
import { objective } from '../../../builders'
import { freightRead, type GroupSpec } from './freightFixtures'

const GASLIGHT = 'LocationName, Gaslight > Starlight Service Station | Senior - L'
const DUDLEY = 'Endgame, Dudley & Daughters > Starlight Service Station | Senior - L'
const PATCH = 'Endgame, Patch City > Starlight Service Station | Senior - L'
/** what OCR read of the terminal's headers (owner shots 25, 28, 29) */
const READ_GASLIGHT = 'LECATIONNAME, GASLIGHT> STARLIGHT SERVICE STATION I SENIOR- L REP]'
const READ_DUDLEY = 'STATION ENDGAME RED WIND LUINEHAUL NATI SENIOR - L DUDLEY & DAUGHTERS REP] STARLIGHT SERVICE'
const READ_PATCH = 'S ENIOR -L RED WIND LINEHAUL ENDGAME, PATCH CITY>S REP] STARLIGHT SERVICE STATION I'

function contract(id: string, title: string, objectives: Contract['objectives'], over: Partial<Contract> = {}): Contract {
  return { id, title, status: 'active', origin: 'log', acceptedAt: '2026-11-27T10:00:00.000Z', reward: 100000, maxBoxSize: 32, objectives, provenance: {}, conflicts: [], ...over }
}
const leg = (id: string, location: string | null, scu: number | null = null): PickupLeg => ({ id, location, rawLocation: location, scu, source: 'log' })

function stateOf(contracts: Contract[], over: Partial<AppState> = {}): AppState {
  return { ...emptyState(), contracts: Object.fromEntries(contracts.map((c) => [c.id, c])), ...over }
}
const read = (groups: GroupSpec[], panels: Parameters<typeof freightRead>[1] = {}, over: Partial<ReadResult> = {}): ReadResult => ({
  id: 'r1',
  at: '2026-11-27T12:00:00.000Z',
  engine: 'paddle',
  model: null,
  ms: 900,
  fields: { title: null, reward: null, maxBoxSize: null, objectives: [], uncertain: [] },
  matchedContractId: null,
  freight: freightRead(groups, panels),
  ...over
})
/** a plan whose next stop is `locationId` (no boxes: the hold view is empty) */
const planAt = (locationId: string): PlanView =>
  ({
    stops: [],
    nextStop: { locationId, picks: [], drops: [], loadAfter: 0, loadRange: { min: 0, max: 0 }, mayNotFit: false, loadPct: 0, hasElevator: true, legGm: 0, flags: [] },
    hold: { hold: null, boxes: [], boxSizes: {}, current: [], initial: { placements: [], offGrid: [], moveBack: [], unplaced: [], concessions: [] }, steps: [], warnings: [] }
  }) as unknown as PlanView

const gaslight = (over: Partial<Contract> = {}): Contract =>
  contract('G', GASLIGHT, [objective({ id: 'G:0', scuTotal: 280, pickup: 'nyx-gateway', destination: 'starlight' })], over)

describe('matchFreightHeader', () => {
  const state = stateOf([gaslight(), contract('D', DUDLEY, [objective({ id: 'D:0', scuTotal: 176 })]), contract('P', PATCH, [objective({ id: 'P:0', scuTotal: 264 })])])

  it('matches each owner header to its contract despite the misreads', () => {
    expect(matchFreightHeader(READ_GASLIGHT, state)).toEqual(['G'])
    expect(matchFreightHeader(READ_DUDLEY, state)).toEqual(['D'])
    expect(matchFreightHeader(READ_PATCH, state)).toEqual(['P'])
  })

  it('reads the location placeholder as the Nyx Gateway (a contract titled with the gateway matches)', () => {
    const named = stateOf([contract('N', 'Nyx Gateway (Pyro), Gaslight > Starlight Service Station', [objective({ id: 'N:0', scuTotal: 280 })])])
    expect(matchFreightHeader(READ_GASLIGHT, named)).toEqual(['N'])
    expect(titleWords('LocationName, Gaslight')).toEqual(titleWords('Nyx Gateway, Gaslight'))
  })

  it('returns every contract that fits equally (same title), and none for an unknown header', () => {
    const twins = stateOf([gaslight(), gaslight({ id: 'G2' })])
    expect(matchFreightHeader(READ_GASLIGHT, twins)).toEqual(['G', 'G2'])
    expect(matchFreightHeader('ENDGAME, RUIN STATION > EVERUS HARBOR', state)).toEqual([])
    expect(matchFreightHeader(null, state)).toEqual([])
  })

  it('ignores ended contracts', () => {
    expect(matchFreightHeader(READ_GASLIGHT, stateOf([gaslight({ status: 'completed' })]))).toEqual([])
  })

  it('measures how much of a title the header covers', () => {
    expect(titleCover(titleWords(READ_PATCH), titleWords(PATCH))).toBe(1)
    expect(titleCover(titleWords(READ_PATCH), titleWords(DUDLEY))).toBeLessThan(0.7)
  })
})

describe('pickLeg', () => {
  const multi = contract('M', GASLIGHT, [
    objective({ id: 'M:0', scuTotal: 100, pickups: [leg('M:0~p0', 'everus'), leg('M:0~p1', 'tressler')] })
  ])

  it('takes the only pending leg', () => {
    expect(pickLeg(stateOf([gaslight()]), null, 'G')).toMatchObject({ ok: true, leg: { legId: 'G:0~p0' } })
  })

  it('takes the leg at the current location, else at the next stop', () => {
    expect(pickLeg(stateOf([multi], { currentLocation: 'tressler' }), null, 'M')).toMatchObject({ ok: true, leg: { legId: 'M:0~p1' } })
    expect(pickLeg(stateOf([multi]), planAt('everus'), 'M')).toMatchObject({ ok: true, leg: { legId: 'M:0~p0' } })
  })

  it('asks when the legs are elsewhere or two are here', () => {
    expect(pickLeg(stateOf([multi], { currentLocation: 'seraphim' }), null, 'M')).toMatchObject({ ok: false, reason: 'leg-ambiguous' })
    const twoHere = contract('T', GASLIGHT, [
      objective({ id: 'T:0', scuTotal: 50, pickup: 'everus' }),
      objective({ id: 'T:1', scuTotal: 50, commodity: 'Gold', pickup: 'everus' })
    ])
    const pick = pickLeg(stateOf([twoHere], { currentLocation: 'everus' }), null, 'T')
    expect(pick).toMatchObject({ ok: false, reason: 'leg-ambiguous' })
    expect(pick.ok ? [] : pick.options.map((o) => o.legId)).toEqual(['T:0~p0', 'T:1~p0'])
  })

  it('skips legs already collected and objectives all moved', () => {
    expect(pendingLegs(stateOf([multi], { collected: { 'M:0~p0': 40 }, aboard: { 'M:0': 40 } }), 'M').map((l) => l.legId)).toEqual(['M:0~p1'])
    expect(pickLeg(stateOf([gaslight()], { aboard: { 'G:0': 280 } }), null, 'G')).toEqual({ ok: false, reason: 'no-leg', options: [] })
  })
})

describe('planFreight', () => {
  it('a clean read (25): the pickup of 280 SCU at the leg, as SCU HERE? CONFIRM records it', () => {
    const plan = planFreight(read([{ title: READ_GASLIGHT, tiles: [[1, 24], [8, 32]] }]), stateOf([gaslight()]), null)
    expect(plan.clean).toBe(true)
    expect(plan.blocks).toEqual([])
    expect(plan.commands).toEqual([
      { type: 'cargo.pickedUp', origin: 'user', objectiveId: 'G:0', legId: 'G:0~p0', scu: 280, boxIds: [], placements: [] },
      { type: 'leg.setScu', origin: 'user', objectiveId: 'G:0', legId: 'G:0~p0', scu: 280 }
    ])
    expect(loadedText(plan)).toBe(`280 SCU · ${GASLIGHT}`)
  })

  it('fills an unknown leg amount of a multi-pickup contract', () => {
    const multi = contract('M', GASLIGHT, [objective({ id: 'M:0', scuTotal: 400, pickups: [leg('M:0~p0', 'nyx'), leg('M:0~p1', 'pyro1')] })])
    const plan = planFreight(read([{ title: READ_GASLIGHT, tiles: [[1, 24], [8, 32]] }]), stateOf([multi], { currentLocation: 'nyx' }), null)
    expect(plan.clean).toBe(true)
    expect(plan.rows[0]).toMatchObject({ leg: { legId: 'M:0~p0' }, scu: 280, was: null })
    expect(plan.commands.at(-1)).toEqual({ type: 'leg.setScu', origin: 'user', objectiveId: 'M:0', legId: 'M:0~p0', scu: 280 })
  })

  it('two contracts (28): both applied in one batch', () => {
    const state = stateOf([
      contract('D', DUDLEY, [objective({ id: 'D:0', scuTotal: 176 })]),
      contract('P', PATCH, [objective({ id: 'P:0', scuTotal: 264 })])
    ])
    const plan = planFreight(read([{ title: READ_DUDLEY, tiles: [[5, 32], [1, 16]] }, { title: READ_PATCH, tiles: [[1, 8], [8, 32]] }]), state, null)
    expect(plan.clean).toBe(true)
    expect(plan.rows.map((r) => [r.contractId, r.scu])).toEqual([
      ['D', 176],
      ['P', 264]
    ])
    expect(plan.commands.filter((c) => c.type === 'cargo.pickedUp')).toHaveLength(2)
    expect(loadedText(plan)).toBe(`176 SCU · ${DUDLEY} · 264 SCU · ${PATCH}`)
  })

  it.each([
    ['an unsure size', [{ title: READ_GASLIGHT, tiles: [[1, 24, false], [8, 32]] }] as GroupSpec[], {}, 'uncertain'],
    ['an unknown count', [{ title: READ_GASLIGHT, tiles: [[null, 24, true, true], [8, 32]] }] as GroupSpec[], {}, 'uncertain'],
    ['a header that fits no contract', [{ title: 'ENDGAME, RUIN STATION > EVERUS', tiles: [[1, 24]] }] as GroupSpec[], {}, 'unmatched'],
    ['an elevator mismatch', [{ panel: 'elevator', title: READ_GASLIGHT, tiles: [[1, 24], [8, 32]] }] as GroupSpec[], { elevator: { used: 300 } }, 'mismatch']
  ] as const)('is not clean with %s', (_, groups, panels, block) => {
    const plan = planFreight(read([...groups], panels), stateOf([gaslight()]), null)
    expect(plan.clean).toBe(false)
    expect(plan.blocks).toContain(block)
  })

  it('is not clean when two contracts share the title, and the review can pick one', () => {
    const state = stateOf([gaslight(), gaslight({ id: 'G2', objectives: [objective({ id: 'G2:0', scuTotal: 280 })] })])
    const r = read([{ title: READ_GASLIGHT, tiles: [[1, 24], [8, 32]] }])
    const plan = planFreight(r, state, null)
    expect(plan.blocks).toContain('ambiguous')
    expect(plan.rows[0]!.candidates).toEqual(['G', 'G2'])
    expect(plan.commands).toEqual([])
    const chosen = planFreight(r, state, null, { contracts: { 0: 'G2' } })
    expect(chosen.clean).toBe(true)
    expect(chosen.rows[0]!.leg?.legId).toBe('G2:0~p0')
  })

  it('a known different amount contradicts (review only); more than the objective cannot be confirmed', () => {
    const r = read([{ title: READ_GASLIGHT, tiles: [[1, 24], [8, 32]] }])
    const smaller = planFreight(r, stateOf([gaslight({ objectives: [objective({ id: 'G:0', scuTotal: 300, pickups: [leg('G:0~p0', 'nyx', 300)] })] })]), null)
    expect(smaller.blocks).toEqual(['contradicts'])
    expect(smaller.rows[0]!.was).toBe(300)
    const over = planFreight(r, stateOf([gaslight({ objectives: [objective({ id: 'G:0', scuTotal: 200 })] })]), null)
    expect(over.blocks).toContain('over')
    expect(over.commands).toEqual([])
  })

  it('asks for the leg when two are here, and takes the owner choice', () => {
    const twoHere = contract('T', GASLIGHT, [
      objective({ id: 'T:0', scuTotal: 280, pickup: 'nyx' }),
      objective({ id: 'T:1', scuTotal: 50, commodity: 'Gold', pickup: 'nyx' })
    ])
    const state = stateOf([twoHere], { currentLocation: 'nyx' })
    const r = read([{ title: READ_GASLIGHT, tiles: [[1, 24], [8, 32]] }])
    const plan = planFreight(r, state, null)
    expect(plan.blocks).toContain('leg-ambiguous')
    expect(plan.rows[0]!.legOptions.map((l) => l.legId)).toEqual(['T:0~p0', 'T:1~p0'])
    expect(planFreight(r, state, null, { legs: { T: 'T:0~p0' } }).clean).toBe(true)
  })

  it('a read with a warning is never clean', () => {
    expect(planFreight(read([{ title: READ_GASLIGHT, tiles: [[1, 24], [8, 32]] }], {}, { error: 'something' }), stateOf([gaslight()]), null).blocks).toContain('warning')
  })

  it('a contract whose leg was collected already has nothing to apply', () => {
    const plan = planFreight(read([{ title: READ_GASLIGHT, tiles: [[1, 24], [8, 32]] }]), stateOf([gaslight()], { collected: { 'G:0~p0': 280 }, aboard: { 'G:0': 280 } }), null)
    expect(plan.blocks).toContain('no-leg')
    expect(plan.clean).toBe(false)
  })

  it('names the boxes of the plan stop that loads the leg', () => {
    const state = stateOf([gaslight()])
    const line = { contractId: 'G', objectiveId: 'G:0', legId: 'G:0~p0', commodity: 'Iron', scu: 280, boxes: [32, 32, 32, 32, 32, 32, 32, 32, 24], estimated: false }
    const stop = { locationId: 'nyx-gateway', picks: [line], drops: [], loadAfter: 280, loadRange: { min: 280, max: 280 }, mayNotFit: false, loadPct: 0.3, hasElevator: true, legGm: 1, flags: [] }
    const ids = line.boxes.map((_, k) => `G:0~p0#${k}`)
    const plan = {
      stops: [stop],
      nextStop: stop,
      hold: {
        hold: null,
        boxes: ids.map((id, k) => ({ id, size: line.boxes[k]!, objectiveId: 'G:0', contractId: 'G', destId: null, commodity: 'Iron' })),
        boxSizes: {},
        current: [],
        initial: { placements: [], offGrid: [], moveBack: [], unplaced: [], concessions: [] },
        steps: [{ stopIndex: 0, placements: [], load: ids, unload: [], offGrid: [], moveBack: [], unplaced: [], concessions: [] }],
        warnings: []
      }
    } as unknown as PlanView
    const out = planFreight(read([{ title: READ_GASLIGHT, tiles: [[1, 24], [8, 32]] }]), state, plan)
    const pickup = out.commands.find((c) => c.type === 'cargo.pickedUp')
    expect(pickup).toMatchObject({ scu: 280 })
    expect(pickup && 'boxIds' in pickup ? [...pickup.boxIds!].sort() : []).toEqual([...ids].sort())
    // the leg was the stop's only work: CONFIRM completes the stop there
    expect(out.commands.some((c) => c.type === 'location.setCurrent')).toBe(true)
  })
})
