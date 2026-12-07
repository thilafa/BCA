// Past stops: the pure view of one completed stop of the current run (lines, AFTER, objectives loaded there).
import { describe, expect, it } from 'vitest'
import { livePastStopView, pastStopView } from '@core/model/pastStops'
import { emptyState, type AppState, type Contract, type Objective, type StopCargo, type StopMove, type StopRecord } from '@core/model/types'

const P = 'loc-p'
const Q = 'loc-q'
const R = 'loc-r'
const D = 'loc-d'

const objective = (id: string, commodity: string, pickups: (string | null)[], destination: string | null, scuTotal = 64): Objective => ({
  id, commodity, rawCommodity: commodity, scuTotal, destination, rawDestination: null,
  pickups: pickups.map((location, i) => ({ id: `${id}~p${i}`, location, rawLocation: null, scu: null, source: 'log' }))
})
const contract = (id: string, objectives: Objective[]): Contract => ({
  id, title: id, status: 'active', origin: 'log', acceptedAt: '2026-12-07T09:00:00.000Z', reward: null, maxBoxSize: 32,
  objectives, provenance: {}, conflicts: []
})
const cargo = (contractId: string, side: 'pick' | 'drop', scu: number, boxes = scu / 16): StopCargo => ({ contractId, side, scu, boxes })
/** the contract defaults to the objective id's prefix (`K:0` → `K`) */
const move = (objectiveId: string, side: 'pick' | 'drop', scu: number, boxes = scu / 16, legId: string | null = null, contractId = objectiveId.split(':')[0]!): StopMove => ({ contractId, objectiveId, legId, side, scu, boxes })
const stop = (place: string | null, at: string, c: StopCargo[], moves?: StopMove[]): StopRecord => ({ place, at, cargo: c, ...(moves ? { moves } : {}), leg: null })

function state(contracts: Contract[], stops: StopRecord[], aboard: Record<string, number> = {}): Pick<AppState, 'run' | 'contracts' | 'aboard'> {
  return {
    ...emptyState(),
    contracts: Object.fromEntries(contracts.map((c) => [c.id, c])),
    aboard,
    run: { id: 'run-1', startedAt: '2026-12-07T09:00:00.000Z', stops, contractIds: contracts.map((c) => c.id) }
  }
}

const T = (min: number): string => new Date(Date.parse('2026-12-07T10:00:00.000Z') + min * 60_000).toISOString()

describe('pastStopView', () => {
  it('null for an index outside run.stops', () => {
    const s = state([contract('K', [objective('K:0', 'Gold', [P], D)])], [stop(P, T(0), [cargo('K', 'pick', 32)], [move('K:0', 'pick', 32)])])
    expect(pastStopView(s, -1)).toBeNull()
    expect(pastStopView(s, 1)).toBeNull()
    expect(pastStopView(s, 0.5)).toBeNull()
  })

  it('null without a run', () => {
    expect(pastStopView({ ...emptyState(), run: null }, 0)).toBeNull()
  })

  it('lines from moves', () => {
    const s = state([contract('K', [objective('K:0', 'Gold', [P], D)])], [
      stop(P, T(0), [cargo('K', 'pick', 32, 2)], [move('K:0', 'pick', 32, 2, 'K:0~p0')]),
      stop(Q, T(10), [], []),
      stop(D, T(20), [cargo('K', 'drop', 32, 2)], [move('K:0', 'drop', 32, 2)])
    ])
    const pick = pastStopView(s, 0)!
    expect(pick).toMatchObject({ index: 0, place: P, at: T(0) })
    expect(pick.lines).toEqual([{ side: 'pick', contractId: 'K', objectiveId: 'K:0', commodity: 'Gold', scu: 32, boxes: 2, other: D }])
    expect(pastStopView(s, 2)!.lines).toEqual([{ side: 'drop', contractId: 'K', objectiveId: 'K:0', commodity: 'Gold', scu: 32, boxes: 2, other: P }])
  })

  it('a drop names the latest earlier pick stop, else the sole leg', () => {
    const k = contract('K', [objective('K:0', 'Gold', [P, Q], D), objective('K:1', 'Tin', [R], D)])
    const s = state([k], [
      stop(P, T(0), [cargo('K', 'pick', 16, 1)], [move('K:0', 'pick', 16, 1)]),
      stop(Q, T(10), [cargo('K', 'pick', 16, 1)], [move('K:0', 'pick', 16, 1)]),
      stop(D, T(20), [cargo('K', 'drop', 48, 3)], [move('K:0', 'drop', 32, 2), move('K:1', 'drop', 16, 1)])
    ])
    expect(pastStopView(s, 2)!.lines.map((l) => [l.objectiveId, l.other])).toEqual([['K:0', Q], ['K:1', R]])
  })

  it('after lists later deliveries and what is still aboard', () => {
    const s = state([contract('K', [objective('K:0', 'Gold', [P], D)])], [
      stop(P, T(0), [cargo('K', 'pick', 32, 2)], [move('K:0', 'pick', 32, 2)]),
      stop(Q, T(10), [], []),
      stop(D, T(20), [cargo('K', 'drop', 32, 2)], [move('K:0', 'drop', 32, 2)])
    ], { 'K:0': 0 })
    const view = pastStopView(s, 0)!
    expect(view.after).toEqual([{
      objectiveId: 'K:0', commodity: 'Gold', pickedHereScu: 32, pickedTotalScu: 32,
      delivered: [{ place: D, at: T(20), scu: 32, boxes: 2 }], aboardScu: 0
    }])
    expect(view.objectiveIds).toEqual(['K:0'])
  })

  it('aboardScu reads state.aboard, 0 when absent', () => {
    const k = contract('K', [objective('K:0', 'Gold', [P], D), objective('K:1', 'Tin', [P], D)])
    const s = state([k], [stop(P, T(0), [cargo('K', 'pick', 48, 3)], [move('K:0', 'pick', 32, 2), move('K:1', 'pick', 16, 1)])], { 'K:0': 32 })
    expect(pastStopView(s, 0)!.after.map((a) => [a.objectiveId, a.aboardScu, a.delivered])).toEqual([['K:0', 32, []], ['K:1', 0, []]])
  })

  it('partial when the objective was picked up at more than one stop', () => {
    const s = state([contract('K', [objective('K:0', 'Gold', [P, Q], D)])], [
      stop(P, T(0), [cargo('K', 'pick', 32, 2)], [move('K:0', 'pick', 32, 2, 'K:0~p0')]),
      stop(Q, T(10), [cargo('K', 'pick', 32, 2)], [move('K:0', 'pick', 32, 2, 'K:0~p1')])
    ], { 'K:0': 64 })
    expect(pastStopView(s, 0)!.after[0]).toMatchObject({ pickedHereScu: 32, pickedTotalScu: 64 })
    expect(pastStopView(s, 1)!.after[0]).toMatchObject({ pickedHereScu: 32, pickedTotalScu: 64 })
  })

  it('legacy stop (no moves) resolves objectives by place', () => {
    const k = contract('K', [objective('K:0', 'Gold', [P], D), objective('K:1', 'Tin', [Q], D)])
    const s = state([k], [stop(P, T(0), [cargo('K', 'pick', 32, 2)]), stop(D, T(10), [cargo('K', 'drop', 32, 2)])])
    const view = pastStopView(s, 0)!
    expect(view.lines).toEqual([{ side: 'pick', contractId: 'K', objectiveId: 'K:0', commodity: 'Gold', scu: 32, boxes: 2, other: D }])
    expect(view.objectiveIds).toEqual(['K:0'])
    expect(view.after).toEqual([{
      objectiveId: 'K:0', commodity: 'Gold', pickedHereScu: 32, pickedTotalScu: 32,
      delivered: [], aboardScu: 0
    }])
  })

  it('legacy stop that cannot be resolved hides the highlight', () => {
    const k = contract('K', [objective('K:0', 'Gold', [P], D), objective('K:1', 'Tin', [P], D)])
    const view = pastStopView(state([k], [stop(P, T(0), [cargo('K', 'pick', 48, 3)])]), 0)!
    expect(view.lines).toEqual([{ side: 'pick', contractId: 'K', objectiveId: null, commodity: null, scu: 48, boxes: 3, other: null }])
    expect(view.objectiveIds).toEqual([])
    expect(view.after).toEqual([])
  })

  it('a partly unresolved pick stop hides the highlight but keeps AFTER for what resolved', () => {
    const a = contract('A', [objective('A:0', 'Gold', [P], D)])
    const b = contract('B', [objective('B:0', 'Tin', [P], D), objective('B:1', 'Iron', [P], R)])
    const view = pastStopView(state([a, b], [stop(P, T(0), [cargo('A', 'pick', 16, 1), cargo('B', 'pick', 32, 2)])]), 0)!
    expect(view.lines.map((l) => l.objectiveId)).toEqual(['A:0', null])
    expect(view.after.map((x) => x.objectiveId)).toEqual(['A:0'])
    expect(view.objectiveIds).toEqual([])
  })

  it('a legacy drop at a later stop counts as a delivery of the objective', () => {
    const s = state([contract('K', [objective('K:0', 'Gold', [P], D)])], [
      stop(P, T(0), [cargo('K', 'pick', 32, 2)], [move('K:0', 'pick', 32, 2)]),
      stop(D, T(10), [cargo('K', 'drop', 32, 2)])
    ])
    expect(pastStopView(s, 0)!.after[0]!.delivered).toEqual([{ place: D, at: T(10), scu: 32, boxes: 2 }])
  })

  it("a removed contract's cargo is skipped", () => {
    const s = state([contract('K', [objective('K:0', 'Gold', [P], D)])], [
      stop(P, T(0), [cargo('GONE', 'pick', 16, 1), cargo('K', 'pick', 32, 2)])
    ])
    expect(pastStopView(s, 0)!.lines.map((l) => l.contractId)).toEqual(['K'])
    expect(pastStopView(s, 0)!.objectiveIds).toEqual(['K:0'])
  })

  it('drop-only stop has no objectiveIds', () => {
    const s = state([contract('K', [objective('K:0', 'Gold', [P], D)])], [
      stop(P, T(0), [cargo('K', 'pick', 32, 2)], [move('K:0', 'pick', 32, 2)]),
      stop(D, T(10), [cargo('K', 'drop', 32, 2)], [move('K:0', 'drop', 32, 2)])
    ])
    const view = pastStopView(s, 1)!
    expect(view.objectiveIds).toEqual([])
    expect(view.after).toEqual([])
  })

  // controller ruling: a move whose objective no longer exists is skipped
  it("a removed contract's moves still count toward the check but show nothing", () => {
    const k = contract('K', [objective('K:0', 'Gold', [P], D)])
    // contract X is missing from state.contracts: its cargo entry and its (stale) move match, so the stop stays trusted
    const s = state([k], [stop(P, T(0), [cargo('K', 'pick', 32, 2), cargo('X', 'pick', 16, 1)], [move('K:0', 'pick', 32, 2), move('X:0', 'pick', 16, 1)])])
    const view = pastStopView(s, 0)!
    expect(view.lines.map((l) => l.objectiveId)).toEqual(['K:0'])
    expect(view.objectiveIds).toEqual(['K:0'])
  })

  // controller ruling: a move whose objective no longer exists counts toward its contract's sum but is skipped
  it('skips a move whose objective was deleted from its contract, keeping the trusted moves', () => {
    // K:1 was picked up here and later deleted: K's moves (32 + 16) still sum to its cargo (48)
    const k = contract('K', [objective('K:0', 'Gold', [P], D)])
    const s = state([k], [stop(P, T(0), [cargo('K', 'pick', 48, 3)], [move('K:0', 'pick', 32, 2), move('K:1', 'pick', 16, 1)])], { 'K:0': 32 })
    const view = pastStopView(s, 0)!
    expect(view.lines).toEqual([{ side: 'pick', contractId: 'K', objectiveId: 'K:0', commodity: 'Gold', scu: 32, boxes: 2, other: D }])
    expect(view.after.map((a) => [a.objectiveId, a.pickedHereScu, a.pickedTotalScu])).toEqual([['K:0', 32, 32]])
    expect(view.objectiveIds).toEqual(['K:0'])
  })

  // controller ruling: fail closed both ways
  it('a move with no cargo entry for its contract and side uses the legacy rule', () => {
    const k = contract('K', [objective('K:0', 'Gold', [P], D), objective('K:1', 'Tin', [P], D)])
    // K's pick sums (32 = 32), but a drop move of K has no drop cargo entry
    const s = state([k], [stop(P, T(0), [cargo('K', 'pick', 32, 2)], [move('K:0', 'pick', 32, 2), move('K:1', 'drop', 16, 1)])])
    const view = pastStopView(s, 0)!
    expect(view.lines).toEqual([{ side: 'pick', contractId: 'K', objectiveId: null, commodity: null, scu: 32, boxes: 2, other: null }])
    expect(view.objectiveIds).toEqual([])
  })

  it('a move recorded under another contract than its cargo entry uses the legacy rule', () => {
    const k = contract('K', [objective('K:0', 'Gold', [P], D), objective('K:1', 'Tin', [P], D)])
    const s = state([k], [stop(P, T(0), [cargo('K', 'pick', 32, 2)], [move('K:0', 'pick', 32, 2, null, 'OTHER')])])
    expect(pastStopView(s, 0)!.lines[0]!.objectiveId).toBeNull()
  })

  // controller ruling: moves are trusted only when they account for every cargo entry
  it('moves that do not sum to the cargo (a stop merged into after the upgrade) use the legacy rule', () => {
    // 32 SCU recorded by the old version (cargo only), then 16 more merged in with a move
    const k = contract('K', [objective('K:0', 'Gold', [P], D), objective('K:1', 'Tin', [P], D)])
    const s = state([k], [stop(P, T(0), [cargo('K', 'pick', 48, 3)], [move('K:1', 'pick', 16, 1)])])
    const view = pastStopView(s, 0)!
    expect(view.lines).toEqual([{ side: 'pick', contractId: 'K', objectiveId: null, commodity: null, scu: 48, boxes: 3, other: null }])
    expect(view.objectiveIds).toEqual([])
  })

  it('moves are checked per side', () => {
    const k = contract('K', [objective('K:0', 'Gold', [P], Q), objective('K:1', 'Tin', [R], P)])
    // pick side sums (32 = 32), drop side does not (16 recorded, 32 in cargo)
    const s = state([k], [
      stop(R, T(0), [cargo('K', 'pick', 32, 2)], [move('K:1', 'pick', 32, 2)]),
      stop(P, T(10), [cargo('K', 'pick', 32, 2), cargo('K', 'drop', 32, 2)], [move('K:0', 'pick', 32, 2), move('K:1', 'drop', 16, 1)])
    ])
    // legacy: pick K at P → K:0 alone; drop K at P → K:1 alone (destination P), with the cargo's amounts
    expect(pastStopView(s, 1)!.lines.map((l) => [l.side, l.objectiveId, l.scu])).toEqual([['pick', 'K:0', 32], ['drop', 'K:1', 32]])
  })

  it('a stop with an unknown place reads null and resolves nothing by place', () => {
    const k = contract('K', [objective('K:0', 'Gold', [null], D)])
    const view = pastStopView(state([k], [stop(null, T(0), [cargo('K', 'pick', 16, 1)])]), 0)!
    expect(view.place).toBeNull()
    expect(view.lines[0]!.objectiveId).toBeNull()
    expect(view.objectiveIds).toEqual([])
  })
})

describe('livePastStopView', () => {
  const k = contract('K', [objective('K:0', 'Gold', [P], D)])
  const s = state([k], [
    stop(P, T(0), [cargo('K', 'pick', 32, 2)], [move('K:0', 'pick', 32, 2)]),
    stop(D, T(20), [cargo('K', 'drop', 32, 2)], [move('K:0', 'drop', 32, 2)])
  ])

  it('the view of the stop held, live from the state', () => {
    expect(livePastStopView(s, { index: 1, at: T(20) })).toEqual(pastStopView(s, 1))
  })

  it('null once another stop takes that position, the stop is gone, or nothing is held', () => {
    expect(livePastStopView(s, { index: 0, at: T(20) })).toBeNull()
    expect(livePastStopView(s, { index: 2, at: T(20) })).toBeNull()
    expect(livePastStopView({ ...s, run: null }, { index: 1, at: T(20) })).toBeNull()
    expect(livePastStopView(s, null)).toBeNull()
    expect(livePastStopView(null, { index: 1, at: T(20) })).toBeNull()
  })
})
