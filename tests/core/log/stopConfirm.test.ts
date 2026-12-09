// Polish 2 §1: a log completion -> the next stop's GAME LOG line, and its CONFIRM batch (STOP DONE for that part).
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { loadReferenceData } from '@core/data/load'
import { autoConfirmBatch, completionParts, estimatedLegs, logConfirmCommands, logHints, logNotes, type LogHint } from '@core/log/stopConfirm'
import { ALREADY_CONFIRMED, applyCommand, type Command } from '@core/model/commands'
import { completionKey, emptyState, type AppState, type PickupLeg } from '@core/model/types'
import { buildPlan, type PlanView } from '@core/plan/buildPlan'
import { allChecked, settledCompletions, stopCompleteCommands } from '@core/plan/stopCommands'
import { stopVisit, withVisit } from '@core/plan/stopVisit'
import { DEFAULT_COSTS } from '@core/plan/travel'

const ref = loadReferenceData(resolve(__dirname, '../../../data/reference'))
const NOW = '2026-11-27T02:00:00.000Z'
const AT = '2026-11-27T01:30:00.000Z'
const SHIP = 'Crusader C2 Hercules Starlifter'
const locId = (name: string): string => ref.locations.find((l) => l.name === name)!.id
const TRESSLER = locId('Port Tressler')
const EVERUS = locId('Everus Harbor')
const SERAPHIM = locId('Seraphim Station')

function run(state: AppState, cmds: Command[]): AppState {
  return cmds.reduce((s, c) => {
    const r = applyCommand(s, c, ref, NOW)
    if (!r.ok) throw new Error(`${c.type}: ${r.error}`)
    return r.state
  }, state)
}
const plan = (s: AppState): PlanView => buildPlan(s, ref, DEFAULT_COSTS)
/** a completion as the log sends it: `inventoryCode` is a fresh inventory location code just before it */
const done = (missionId: string, side: 'pickup' | 'dropoff', index: number, inventoryCode?: string): Command => ({
  type: 'log.objectiveCompleted', origin: 'log', missionId, side, index, at: AT, ...(inventoryCode !== undefined && { inventoryCode })
})

/** a log contract: Port Tressler > Everus Harbor, two commodities with their notification indices */
function logContract(indices: (number | undefined)[] = [0, 1]): AppState {
  const cmds: Command[] = [
    { type: 'ship.select', origin: 'user', name: SHIP },
    { type: 'contract.accepted', origin: 'log', id: 'L', title: 'Port Tressler > Everus Harbor', acceptedAt: AT, rawPickup: 'Port Tressler' },
    ...indices.map((logIndex, i): Command => ({
      type: 'objective.added', origin: 'log', contractId: 'L', commodity: ['Iron', 'Gold', 'Tin'][i]!, scuTotal: 16, rawDestination: 'Everus Harbor', ...(logIndex !== undefined && { logIndex })
    })),
    { type: 'location.setCurrent', origin: 'user', id: SERAPHIM }
  ]
  return run(emptyState(), cmds)
}

/** a manual multi-pickup contract: Gold from Port Tressler (~p0) and Seraphim (~p1) to Everus Harbor */
function multiPickup(scu: [number | null, number | null] = [8, 8], start = SERAPHIM): AppState {
  const leg = (n: number, location: string, s: number | null): PickupLeg => ({ id: `M:0~p${n}`, location, rawLocation: null, scu: s, source: 'log' })
  return run(emptyState(), [
    { type: 'ship.select', origin: 'user', name: SHIP },
    {
      type: 'contract.manual', origin: 'user',
      contract: {
        id: 'M', title: 'Multi', status: 'active', origin: 'user', acceptedAt: AT, reward: null, maxBoxSize: 8, rawPickup: null, provenance: {}, conflicts: [],
        objectives: [{ id: 'M:0', commodity: 'Gold', rawCommodity: 'Gold', scuTotal: 16, destination: EVERUS, rawDestination: null, pickups: [leg(0, TRESSLER, scu[0]), leg(1, SERAPHIM, scu[1])] }]
      }
    },
    { type: 'location.setCurrent', origin: 'user', id: start }
  ])
}

const objectiveIds = (s: AppState, contractId: string): string[] => s.contracts[contractId]!.objectives.map((o) => o.id)

describe('completionParts: which part a completion names', () => {
  it('drop-off N is the objective whose notification carried N', () => {
    const s = run(logContract([1, 0]), [done('L', 'dropoff', 0)])
    const [first, second] = objectiveIds(s, 'L')
    expect(completionParts(s, s.logCompletions![completionKey('L', 'dropoff', 0)]!)).toEqual([{ objectiveId: second, legId: null }])
    expect(first).toBeDefined()
  })

  it('pickup N of a one-pickup contract is the pickup of objective N', () => {
    const s = run(logContract([0, 1]), [done('L', 'pickup', 1)])
    const o = s.contracts.L!.objectives[1]!
    expect(completionParts(s, s.logCompletions![completionKey('L', 'pickup', 1)]!)).toEqual([{ objectiveId: o.id, legId: o.pickups[0]!.id }])
  })

  it('pickup N of a multi-pickup contract is the leg of marker N', () => {
    const s = run(multiPickup(), [done('M', 'pickup', 1)])
    expect(completionParts(s, s.logCompletions![completionKey('M', 'pickup', 1)]!)).toEqual([{ objectiveId: 'M:0', legId: 'M:0~p1' }])
  })

  it('a contract with one objective and no notification index takes index 0 as its own', () => {
    const s = run(logContract([undefined]), [done('L', 'pickup', 0), done('L', 'dropoff', 0)])
    const o = s.contracts.L!.objectives[0]!
    expect(completionParts(s, s.logCompletions![completionKey('L', 'pickup', 0)]!)).toEqual([{ objectiveId: o.id, legId: o.pickups[0]!.id }])
    expect(completionParts(s, s.logCompletions![completionKey('L', 'dropoff', 0)]!)).toEqual([{ objectiveId: o.id, legId: null }])
  })

  it('anything else is ambiguous (null): several objectives without indices, an index no objective has', () => {
    const s = run(logContract([undefined, undefined]), [done('L', 'pickup', 0)])
    expect(completionParts(s, s.logCompletions![completionKey('L', 'pickup', 0)]!)).toBeNull()
    const t = run(logContract([undefined]), [done('L', 'pickup', 2)])
    expect(completionParts(t, t.logCompletions![completionKey('L', 'pickup', 2)]!)).toBeNull()
    const u = run(logContract([0, 1]), [done('L', 'dropoff', 5)])
    expect(completionParts(u, u.logCompletions![completionKey('L', 'dropoff', 5)]!)).toBeNull()
  })
})

describe('logHints: the next stop only', () => {
  it('shows a specific line for the part the log reports done at the next stop', () => {
    const s = run(logContract(), [done('L', 'pickup', 0)])
    const p = plan(s)
    expect(p.nextStop?.locationId).toBe(TRESSLER)
    const [o0] = s.contracts.L!.objectives
    expect(logHints(s, p)).toEqual([
      { keys: [completionKey('L', 'pickup', 0)], side: 'pickup', contractId: 'L', title: 'Port Tressler > Everus Harbor', specific: true, automatic: true, commodities: ['Iron'], parts: [{ objectiveId: o0!.id, legId: o0!.pickups[0]!.id }] }
    ])
  })

  it('merges the completions of one contract and side into one line', () => {
    const s = run(logContract(), [done('L', 'pickup', 0), done('L', 'pickup', 1)])
    const hints = logHints(s, plan(s))
    expect(hints).toHaveLength(1)
    expect(hints[0]).toMatchObject({ specific: true, commodities: ['Iron', 'Gold'], keys: [completionKey('L', 'pickup', 0), completionKey('L', 'pickup', 1)] })
  })

  it('an ambiguous completion names the contract and covers its whole side at the stop', () => {
    const s = run(logContract([undefined, undefined]), [done('L', 'pickup', 0)])
    const [hint] = logHints(s, plan(s))
    expect(hint).toMatchObject({ specific: false, contractId: 'L', side: 'pickup', commodities: ['Iron', 'Gold'] })
    expect(hint!.parts).toHaveLength(2)
  })

  it('shows nothing for a part that is not at the next stop, a handled completion or an ended contract', () => {
    const s = run(logContract(), [done('L', 'dropoff', 0)])
    expect(logHints(s, plan(s))).toEqual([])
    const handled = run(logContract(), [done('L', 'pickup', 0), { type: 'log.completionHandled', origin: 'user', key: completionKey('L', 'pickup', 0) }])
    expect(logHints(handled, plan(handled))).toEqual([])
    const ended = run(logContract(), [done('L', 'pickup', 0), { type: 'contract.ended', origin: 'user', id: 'L', status: 'abandoned' }])
    expect(logHints(ended, plan(ended))).toEqual([])
  })

  it('clears once the part is done some other way (STOP DONE)', () => {
    const s = run(logContract(), [done('L', 'pickup', 0)])
    const p = plan(s)
    const step = p.hold.steps[0]!
    const after = run(s, stopCompleteCommands(step, p.nextStop!, allChecked(step), p.nextStop!.locationId, { state: s, hold: p.hold }))
    expect(logHints(after, plan(after))).toEqual([])
  })
})

describe('logConfirmCommands: STOP DONE for the part the log covered', () => {
  it('is STOP DONE itself when the part is all the stop has left, plus the completion handled', () => {
    const s = run(logContract(), [done('L', 'pickup', 0), done('L', 'pickup', 1)])
    const p = plan(s)
    const step = p.hold.steps[0]!
    const [hint] = logHints(s, p)
    const stopDone = stopCompleteCommands(step, p.nextStop!, allChecked(step), p.nextStop!.locationId, { state: s, hold: p.hold })
    // the completions first (a second device fails on them), then STOP DONE itself, which would settle them quietly
    const mine = [completionKey('L', 'pickup', 0), completionKey('L', 'pickup', 1)]
    expect(stopDone.filter((c) => c.type === 'log.completionHandled').map((c) => (c as { key: string }).key)).toEqual(mine)
    // the cargo names the visit at the completions' log time, and the finished visit closes the batch (SA-R2, SA-R4)
    const visit = stopVisit(s, p, 0, mine)!
    expect(visit.at).toBe(s.logCompletions![mine[1]!]!.at)
    expect(logConfirmCommands(hint!, { state: s, plan: p })).toEqual(
      withVisit([...mine.map((key): Command => ({ type: 'log.completionHandled', origin: 'user', key })), ...stopDone.filter((c) => c.type !== 'log.completionHandled')], visit, true)
    )
  })

  it('records the part by amount when there is no hold step (bug 10: it marked the line done and moved nothing)', () => {
    const s = run(logContract(), [done('L', 'pickup', 0)])
    const p = plan(s)
    const [hint] = logHints(s, p)
    const bare = { ...p, hold: { ...p.hold, steps: [] } }
    const batch = logConfirmCommands(hint!, { state: s, plan: bare })
    const [o0] = objectiveIds(s, 'L')
    expect(batch.filter((c) => c.type === 'cargo.pickedUp').map((c) => (c as { objectiveId: string }).objectiveId)).toEqual([o0])
    expect(run(s, batch).aboard[o0!]).toBe(16)
  })

  it('loads only that part otherwise: no arrival, the stop stays next', () => {
    const s = run(logContract(), [done('L', 'pickup', 0)])
    const p = plan(s)
    const [hint] = logHints(s, p)
    const batch = logConfirmCommands(hint!, { state: s, plan: p })
    const [o0, o1] = objectiveIds(s, 'L')
    expect(batch.filter((c) => c.type === 'cargo.pickedUp').map((c) => (c as { objectiveId: string }).objectiveId)).toEqual([o0])
    expect(batch.some((c) => c.type === 'location.setCurrent' || c.type === 'route.setManualOrder' || c.type === 'box.release')).toBe(false)
    const after = run(s, batch)
    expect(after.aboard[o0!]).toBe(16)
    expect(after.aboard[o1!]).toBeUndefined()
    expect(plan(after).nextStop?.locationId).toBe(TRESSLER)
    expect(logHints(after, plan(after))).toEqual([])
  })

  it('delivers an objective the log reports dropped off', () => {
    const loaded = run(logContract(), [done('L', 'pickup', 0), done('L', 'pickup', 1)])
    const p0 = plan(loaded)
    const atEverus = run(loaded, logConfirmCommands(logHints(loaded, p0)[0]!, { state: loaded, plan: p0 }))
    const s = run(atEverus, [done('L', 'dropoff', 1)])
    const p = plan(s)
    expect(p.nextStop?.locationId).toBe(EVERUS)
    const [hint] = logHints(s, p)
    expect(hint).toMatchObject({ side: 'dropoff', specific: true, commodities: ['Gold'] })
    const after = run(s, logConfirmCommands(hint!, { state: s, plan: p }))
    const [o0, o1] = objectiveIds(s, 'L')
    expect(after.delivered[o1!]).toBe(16)
    expect(after.aboard[o0!]).toBe(16)
  })

  it('a second confirm of the same lines is refused as a whole', () => {
    const s = run(logContract(), [done('L', 'pickup', 0)])
    const p = plan(s)
    const batch = logConfirmCommands(logHints(s, p)[0]!, { state: s, plan: p })
    const once = run(s, batch)
    expect(() => run(once, batch)).toThrow()
  })

  it('picks up the amount typed in SCU HERE? for an estimated leg', () => {
    const s = run(multiPickup([null, null], TRESSLER), [done('M', 'pickup', 0)])
    const p = plan(s)
    expect(p.nextStop?.locationId).toBe(TRESSLER)
    const [hint] = logHints(s, p)
    expect(estimatedLegs(s, hint!)).toEqual(['M:0~p0'])
    const batch = logConfirmCommands(hint!, { state: s, plan: p, entered: { 'M:0~p0': 5 } })
    const after = run(s, batch)
    expect(after.collected['M:0~p0']).toBe(5)
    expect(after.contracts.M!.objectives[0]!.pickups[0]!.scu).toBe(5)
  })
})

describe('autoConfirmBatch (AUTOMATIC)', () => {
  const hintFor = (s: AppState): LogHint => logHints(s, plan(s))[0]!

  it('applies the same batch as the tap for a new specific completion', () => {
    const s = run(logContract(), [done('L', 'pickup', 0)])
    expect(autoConfirmBatch(s, plan(s), new Set([completionKey('L', 'pickup', 0)]))).toEqual(logConfirmCommands(hintFor(s), { state: s, plan: plan(s) }))
  })

  it('leaves ambiguous lines, estimated legs and older completions to the owner', () => {
    const ambiguous = run(logContract([undefined, undefined]), [done('L', 'pickup', 0)])
    expect(autoConfirmBatch(ambiguous, plan(ambiguous), new Set([completionKey('L', 'pickup', 0)]))).toBeNull()
    const estimated = run(multiPickup([null, null], TRESSLER), [done('M', 'pickup', 0)])
    expect(autoConfirmBatch(estimated, plan(estimated), new Set([completionKey('M', 'pickup', 0)]))).toBeNull()
    const old = run(logContract(), [done('L', 'pickup', 0)])
    expect(autoConfirmBatch(old, plan(old), new Set())).toBeNull()
  })
})

describe('fix round 2: where a completion belongs', () => {
  /** Port Tressler > Everus Harbor (Iron) and Seraphim Station (Gold), no notification indices, both loaded */
  function twoDestinations(): AppState {
    const s = run(emptyState(), [
      { type: 'ship.select', origin: 'user', name: SHIP },
      { type: 'contract.accepted', origin: 'log', id: 'T', title: 'Two drops', acceptedAt: AT, rawPickup: 'Port Tressler' },
      { type: 'objective.added', origin: 'log', contractId: 'T', commodity: 'Iron', scuTotal: 16, rawDestination: 'Everus Harbor' },
      { type: 'objective.added', origin: 'log', contractId: 'T', commodity: 'Gold', scuTotal: 16, rawDestination: 'Seraphim Station' },
      { type: 'location.setCurrent', origin: 'user', id: TRESSLER }
    ])
    return stopDone(s)
  }
  function stopDone(s: AppState): AppState {
    const p = plan(s)
    const step = p.hold.steps[0]!
    return run(s, stopCompleteCommands(step, p.nextStop!, allChecked(step), p.nextStop!.locationId, { state: s, hold: p.hold }))
  }
  const key = completionKey('T', 'dropoff', 0)

  it('a contract-only completion with one stop left on its side binds to that stop (rule 1)', () => {
    const s = run(logContract([undefined, undefined]), [done('L', 'pickup', 0)])
    expect(s.logCompletions?.[completionKey('L', 'pickup', 0)]?.stop).toBe(TRESSLER)
  })

  it('with several stops left, the inventory code just before it binds it, if that is one of them (rule 2)', () => {
    const loaded = twoDestinations()
    expect(run(loaded, [done('T', 'dropoff', 0, 'RR_CRU_LEO')]).logCompletions?.[key]?.stop).toBe(SERAPHIM)
    // a code that is none of the contract's stops binds nothing
    expect(run(loaded, [done('T', 'dropoff', 0, 'RR_P6_LEO')]).logCompletions?.[key]?.stop).toBeNull()
  })

  it('otherwise it stays unbound: an informational note, no line to confirm anywhere', () => {
    const loaded = twoDestinations()
    const s = run(loaded, [done('T', 'dropoff', 0)])
    expect(s.logCompletions?.[key]?.stop).toBeNull()
    expect(logHints(s, plan(s))).toEqual([])
    expect(logNotes(s)).toEqual([{ keys: [key], side: 'dropoff', contractId: 'T', title: 'Two drops', commodities: ['Iron', 'Gold'] }])
    // never automatic
    expect(autoConfirmBatch(s, plan(s), new Set([key]))).toBeNull()
  })

  it('the note clears when the contract has nothing left on that side, or ends', () => {
    const s = run(twoDestinations(), [done('T', 'dropoff', 0)])
    const both = stopDone(stopDone(s))
    expect(logNotes(both)).toEqual([])
    expect(logNotes(run(s, [{ type: 'contract.ended', origin: 'user', id: 'T', status: 'abandoned' }]))).toEqual([])
  })

  it('a bound contract-only line shows only at its stop and STOP DONE there settles it', () => {
    const loaded = twoDestinations()
    const [first, second] = plan(loaded).stops.map((x) => x.locationId)
    const code = first === SERAPHIM ? 'RR_CRU_LEO' : 'RR_HUR_LEO'
    const s = run(loaded, [done('T', 'dropoff', 0, code)])
    expect(logHints(s, plan(s))).toMatchObject([{ specific: false, keys: [key] }])
    const reordered = run(s, [{ type: 'route.setManualOrder', origin: 'user', order: [second!, first!] }])
    expect(logHints(reordered, plan(reordered))).toEqual([])
    const p = plan(s)
    const step = p.hold.steps[0]!
    const batch = stopCompleteCommands(step, p.nextStop!, allChecked(step), first!, { state: s, hold: p.hold })
    expect(batch).toContainEqual({ type: 'log.completionHandled', origin: 'user', key, quiet: true })
    const after = run(s, batch)
    expect(logHints(after, plan(after))).toEqual([])
  })

  it('a specific completion belongs to its part: never shown at the stop the log location names', () => {
    // the player sits at Seraphim (inventory code) but the log reports Iron delivered: Iron goes to Everus
    const loaded = run(twoDestinations(), [{ type: 'route.setManualOrder', origin: 'user', order: [SERAPHIM, EVERUS] }])
    const indexed = run(loaded, [
      { type: 'objective.added', origin: 'log', contractId: 'T', commodity: 'Iron', scuTotal: 16, rawDestination: 'Everus Harbor', logIndex: 0 },
      done('T', 'dropoff', 0, 'RR_CRU_LEO')
    ])
    expect(plan(indexed).nextStop?.locationId).toBe(SERAPHIM)
    expect(logHints(indexed, plan(indexed))).toEqual([])
    const atEverus = stopDone(indexed)
    expect(plan(atEverus).nextStop?.locationId).toBe(EVERUS)
    expect(logHints(atEverus, plan(atEverus))).toMatchObject([{ specific: true, commodities: ['Iron'] }])
  })

  it('a partial turn-in settles nothing; the whole of the part does', () => {
    const s = run(logContract([undefined, undefined]), [done('L', 'pickup', 0)])
    const p = plan(s)
    const step = p.hold.steps[0]!
    const [o0] = s.contracts.L!.objectives
    const onlyIron = { unload: [], load: step.load.filter((id) => id.startsWith(o0!.pickups[0]!.id)) }
    const partial = stopCompleteCommands(step, p.nextStop!, onlyIron, TRESSLER, { state: s, hold: p.hold })
    expect(partial.some((c) => c.type === 'log.completionHandled')).toBe(false)
    const whole = stopCompleteCommands(step, p.nextStop!, allChecked(step), TRESSLER, { state: s, hold: p.hold })
    expect(whole).toContainEqual({ type: 'log.completionHandled', origin: 'user', key: completionKey('L', 'pickup', 0), quiet: true })
  })

  it('a specific completion settles only when its own part is fully moved', () => {
    const s = run(logContract([0, 1]), [done('L', 'pickup', 0), done('L', 'pickup', 1)])
    const p = plan(s)
    const step = p.hold.steps[0]!
    const [o0] = s.contracts.L!.objectives
    const ironBoxes = step.load.filter((id) => id.startsWith(o0!.pickups[0]!.id))
    const settled = (load: string[]): string[] =>
      stopCompleteCommands(step, p.nextStop!, { unload: [], load }, TRESSLER, { state: s, hold: p.hold }).flatMap((c) => (c.type === 'log.completionHandled' ? [c.key] : []))
    expect(settled(ironBoxes)).toEqual([completionKey('L', 'pickup', 0)])
    // part of the leg: still open
    const keys = (scu: number): string[] =>
      settledCompletions(s, TRESSLER, [{ type: 'cargo.pickedUp', origin: 'user', objectiveId: o0!.id, scu }]).map((c) => (c as { key: string }).key)
    expect(keys(8)).toEqual([])
    expect(keys(16)).toEqual([completionKey('L', 'pickup', 0)])
    // the same amount picked at another stop settles nothing here
    expect(settledCompletions(s, EVERUS, [{ type: 'cargo.pickedUp', origin: 'user', objectiveId: o0!.id, scu: 16 }])).toEqual([])
  })
})

describe('fix round 1 (I1, M1, M3): what AUTOMATIC and CONFIRM send', () => {
  it('AUTOMATIC sends only the fresh completion and its part, never an older one of the same line', () => {
    const s = run(logContract([0, 1]), [done('L', 'pickup', 0), done('L', 'pickup', 1)])
    const batch = autoConfirmBatch(s, plan(s), new Set([completionKey('L', 'pickup', 1)]))!
    const [, o1] = s.contracts.L!.objectives
    expect(batch.filter((c) => c.type === 'cargo.pickedUp').map((c) => (c as { objectiveId: string }).objectiveId)).toEqual([o1!.id])
    expect(batch.some((c) => c.type === 'log.completionHandled' && c.key === completionKey('L', 'pickup', 0))).toBe(false)
    expect(batch.filter((c) => c.type === 'log.completionHandled').map((c) => (c as { key: string }).key)).toEqual([completionKey('L', 'pickup', 1)])
  })

  it('AUTOMATIC leaves the lone-objective guess (no notification index) to the owner', () => {
    const s = run(logContract([undefined]), [done('L', 'pickup', 0)])
    expect(logHints(s, plan(s))).toMatchObject([{ specific: true }])
    expect(autoConfirmBatch(s, plan(s), new Set([completionKey('L', 'pickup', 0)]))).toBeNull()
  })

  it('CONFIRM marks its completions first, so a second device fails on that and nothing else', () => {
    const s = run(logContract(), [done('L', 'pickup', 0)])
    const p = plan(s)
    const batch = logConfirmCommands(logHints(s, p)[0]!, { state: s, plan: p })
    expect(batch[0]).toEqual({ type: 'log.completionHandled', origin: 'user', key: completionKey('L', 'pickup', 0) })
    const r = applyCommand(run(s, batch), batch[0]!, ref, NOW)
    expect(r.ok ? '' : r.error).toBe(ALREADY_CONFIRMED)
  })
})

describe('fix round 3 (R1): rule 1 never runs behind the owner', () => {
  /** Port Tressler > Everus Harbor (Iron) and Seraphim Station (Gold), no indices; loaded at Tressler by STOP DONE (NOW) */
  function loaded(dest2 = 'Seraphim Station'): AppState {
    const s = run(emptyState(), [
      { type: 'ship.select', origin: 'user', name: SHIP },
      { type: 'contract.accepted', origin: 'log', id: 'T', title: 'Two drops', acceptedAt: AT, rawPickup: 'Port Tressler' },
      { type: 'objective.added', origin: 'log', contractId: 'T', commodity: 'Iron', scuTotal: 16, rawDestination: 'Everus Harbor' },
      { type: 'objective.added', origin: 'log', contractId: 'T', commodity: 'Gold', scuTotal: 16, rawDestination: dest2 },
      { type: 'location.setCurrent', origin: 'user', id: TRESSLER }
    ])
    return stopDone(s)
  }
  function stopDone(s: AppState): AppState {
    const p = plan(s)
    const step = p.hold.steps[0]!
    return run(s, stopCompleteCommands(step, p.nextStop!, allChecked(step), p.nextStop!.locationId, { state: s, hold: p.hold }))
  }
  const dropAt = (at: string): Command => ({ ...done('T', 'dropoff', 0), at }) as Command
  const key = completionKey('T', 'dropoff', 0)

  it("STOP DONE at A, then A's late log line: no confirm line at B, only the note", () => {
    const atA = stopDone(loaded())
    const b = plan(atA).nextStop!.locationId
    // the game wrote A's drop-off a moment before the owner's tap (NOW), and the line arrives after it
    const s = run(atA, [dropAt('2026-11-27T01:59:30.000Z')])
    expect(s.logCompletions?.[key]?.stop).toBeNull()
    expect(plan(s).nextStop?.locationId).toBe(b)
    expect(logHints(s, plan(s))).toEqual([])
    expect(logNotes(s)).toMatchObject([{ keys: [key], side: 'dropoff' }])
  })

  it('a resync replaying an older completion after manual progress binds nothing by rule 1', () => {
    const s = run(stopDone(loaded()), [dropAt('2026-11-27T01:00:00.000Z')])
    expect(s.logCompletions?.[key]?.stop).toBeNull()
    expect(logHints(s, plan(s))).toEqual([])
  })

  it('rule 2 still binds when the inventory code names a candidate', () => {
    const atA = stopDone(loaded())
    const b = plan(atA).nextStop!.locationId
    const code = b === SERAPHIM ? 'RR_CRU_LEO' : 'RR_HUR_LEO'
    const s = run(atA, [{ ...done('T', 'dropoff', 0, code), at: '2026-11-27T01:59:30.000Z' } as Command])
    expect(s.logCompletions?.[key]?.stop).toBe(b)
  })

  it('rule 1 still applies without a recent owner command on that side', () => {
    // the owner's last drop-off is more than 10 minutes before the completion
    const atA = stopDone(loaded())
    const b = plan(atA).nextStop!.locationId
    expect(run(atA, [dropAt('2026-11-27T02:15:00.000Z')]).logCompletions?.[key]?.stop).toBe(b)
    // a pickup by the owner says nothing about the drop-off side
    const sameDest = loaded('Everus Harbor')
    expect(run(sameDest, [dropAt('2026-11-27T01:59:30.000Z')]).logCompletions?.[key]?.stop).toBe(EVERUS)
  })
})
