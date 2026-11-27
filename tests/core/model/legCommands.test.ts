import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { loadReferenceData } from '@core/data/load'
import { applyCommand, type Command, type ManualContract } from '@core/model/commands'
import { legAmounts } from '@core/model/legs'
import { Store } from '@core/model/store'
import { emptyState, type AppState, type PickupLeg } from '@core/model/types'
import { DEFAULT_COSTS } from '@core/plan/travel'

const ref = loadReferenceData(resolve(__dirname, '../../../data/reference'))
const NOW = '2026-11-26T10:00:00.000Z'
const locId = (name: string): string => ref.locations.find((l) => l.name === name)!.id
const ruin = locId('Ruin Station')
const tressler = locId('Port Tressler')
const everus = locId('Everus Harbor')

function deepFreeze<T>(o: T): T {
  if (o && typeof o === 'object' && !Object.isFrozen(o)) {
    Object.freeze(o)
    for (const v of Object.values(o as object)) deepFreeze(v)
  }
  return o
}

function run(state: AppState, cmd: Command): AppState {
  const r = applyCommand(deepFreeze(state), cmd, ref, NOW)
  if (!r.ok) throw new Error(r.error)
  return r.state
}
const runAll = (state: AppState, cmds: Command[]): AppState => cmds.reduce(run, state)
const reject = (state: AppState, cmd: Command): string => {
  const r = applyCommand(deepFreeze(state), cmd, ref, NOW)
  if (r.ok) throw new Error(`${cmd.type} was accepted`)
  return r.error
}

const leg = (id: string, location: string | null): PickupLeg => ({ id, location, rawLocation: null, scu: null, source: 'log' })

/** 300 SCU of Iron to Ruin Station over three pickups of unknown size */
function threePickups(): AppState {
  const contract: ManualContract = {
    id: 'm', title: 'Three pickups', status: 'active', origin: 'user', acceptedAt: NOW, reward: null, maxBoxSize: null,
    objectives: [{
      id: 'm:0', commodity: 'Iron', rawCommodity: 'Iron', scuTotal: 300, destination: ruin, rawDestination: 'Ruin Station',
      pickups: [leg('m:0~p0', tressler), leg('m:0~p1', everus), leg('m:0~p2', null)]
    }],
    provenance: {}, conflicts: []
  }
  return run(emptyState(), { type: 'contract.manual', origin: 'user', contract })
}
/** Iron 64 to Ruin Station, picked up at Port Tressler: the log's single leg */
function logSingle(): AppState {
  const s = run(emptyState(), { type: 'contract.accepted', origin: 'log', id: 'c1', title: 'Haul', acceptedAt: NOW, rawPickup: 'Port Tressler' })
  return run(s, { type: 'objective.added', origin: 'log', contractId: 'c1', commodity: 'Iron', scuTotal: 64, rawDestination: 'Ruin Station' })
}
const setScu = (legId: string, scu: number | null, origin: 'user' | 'log' | 'reader' = 'user'): Command => ({ type: 'leg.setScu', origin, objectiveId: 'm:0', legId, scu })
const pickedUp = (legId: string, scu: number): Command => ({ type: 'cargo.pickedUp', origin: 'user', objectiveId: 'm:0', scu, legId })
const legsOf = (s: AppState): PickupLeg[] => s.contracts.m!.objectives[0]!.pickups

describe('leg.setScu', () => {
  it('rejects an entry above the remaining total with the exact message and changes nothing', () => {
    const s = run(threePickups(), setScu('m:0~p0', 150))
    expect(reject(s, setScu('m:0~p1', 250))).toBe('MORE THAN THE CONTRACT TOTAL (300 SCU)')
    // through the store: no state change and no history entry
    const store = new Store(s, ref, DEFAULT_COSTS, () => NOW)
    const before = store.state
    expect(store.dispatch(setScu('m:0~p1', 250))).toEqual({ ok: false, error: '0: MORE THAN THE CONTRACT TOTAL (300 SCU)' })
    expect(store.state).toBe(before)
    expect(store.undo()).toBe(false)
  })

  it('the reader is held to the same limit', () => {
    const s = run(threePickups(), setScu('m:0~p0', 150))
    expect(reject(s, setScu('m:0~p1', 151, 'reader'))).toBe('MORE THAN THE CONTRACT TOTAL (300 SCU)')
  })

  it('records a known amount with provenance; null makes the leg unknown again', () => {
    const s = run(threePickups(), setScu('m:0~p0', 150))
    expect(legsOf(s)[0]!.scu).toBe(150)
    expect(s.contracts.m!.provenance['objectives.m:0.pickups.m:0~p0.scu']).toEqual({ origin: 'user', at: NOW })
    expect(legAmounts(s.contracts.m!.objectives[0]!).map((a) => [a.scu, a.kind])).toEqual([[150, 'known'], [75, 'estimated'], [75, 'estimated']])
    const back = run(s, setScu('m:0~p0', null))
    expect(legsOf(back)[0]!.scu).toBeNull()
    expect(legAmounts(back.contracts.m!.objectives[0]!).map((a) => a.kind)).toEqual(['estimated', 'estimated', 'estimated'])
  })

  it('rejects a negative or fractional amount', () => {
    expect(reject(threePickups(), setScu('m:0~p0', -1))).toMatch(/scu/)
    expect(reject(threePickups(), setScu('m:0~p0', 1.5))).toMatch(/scu/)
  })

  it('on a collected leg also sets collected and moves aboard by the difference', () => {
    let s = runAll(threePickups(), [setScu('m:0~p0', 150), pickedUp('m:0~p0', 150)])
    expect(s.aboard['m:0']).toBe(150)
    expect(s.collected['m:0~p0']).toBe(150)
    s = run(s, setScu('m:0~p0', 120))
    expect(s.collected['m:0~p0']).toBe(120)
    expect(s.aboard['m:0']).toBe(120)
    s = run(s, setScu('m:0~p0', 160))
    expect(s.aboard['m:0']).toBe(160)
    // aboard is floored at 0 when part of the leg was already delivered
    s = run(s, { type: 'cargo.delivered', origin: 'user', objectiveId: 'm:0', scu: 150 })
    s = run(s, setScu('m:0~p0', 0))
    expect(s.aboard['m:0']).toBe(0)
    expect(s.collected['m:0~p0']).toBe(0)
  })
})

describe('cargo.pickedUp with a leg', () => {
  it('adds the SCU to that leg only', () => {
    const s = runAll(threePickups(), [pickedUp('m:0~p1', 40), pickedUp('m:0~p1', 10)])
    expect(s.collected).toEqual({ 'm:0~p1': 50 })
    expect(s.aboard['m:0']).toBe(50)
  })

  it('rejects a leg of another objective', () => {
    expect(reject(threePickups(), pickedUp('nope~p0', 1))).toMatch(/nope~p0/)
  })
})

describe('field.edit pickup', () => {
  it('is rejected on an objective with several legs', () => {
    expect(reject(threePickups(), { type: 'field.edit', origin: 'user', contractId: 'm', objectiveId: 'm:0', field: 'pickup', value: ruin })).toMatch(/pickup/)
  })

  it('writes the single leg location with the leg provenance path', () => {
    let s = run(emptyState(), { type: 'contract.accepted', origin: 'log', id: 'c1', title: 'Haul', acceptedAt: NOW, rawPickup: 'Port Tressler' })
    s = run(s, { type: 'objective.added', origin: 'log', contractId: 'c1', commodity: 'Iron', scuTotal: 64, rawDestination: 'Ruin Station' })
    expect(s.contracts.c1!.objectives[0]!.pickups).toEqual([{ id: 'c1:0~p0', location: tressler, rawLocation: 'Port Tressler', scu: 64, source: 'single' }])
    s = run(s, { type: 'field.edit', origin: 'user', contractId: 'c1', objectiveId: 'c1:0', field: 'pickup', value: everus })
    expect(s.contracts.c1!.objectives[0]!.pickups[0]).toMatchObject({ location: everus, rawLocation: 'Port Tressler' })
    expect(s.contracts.c1!.provenance['objectives.c1:0.pickups.c1:0~p0.location']).toEqual({ origin: 'user', at: NOW })
  })

  it('a single leg follows the objective total', () => {
    let s = run(emptyState(), { type: 'contract.accepted', origin: 'log', id: 'c1', title: 'Haul', acceptedAt: NOW, rawPickup: 'Port Tressler' })
    s = run(s, { type: 'objective.added', origin: 'log', contractId: 'c1', commodity: 'Iron', scuTotal: 64, rawDestination: 'Ruin Station' })
    s = run(s, { type: 'field.edit', origin: 'user', contractId: 'c1', objectiveId: 'c1:0', field: 'scuTotal', value: 80 })
    expect(s.contracts.c1!.objectives[0]!.pickups[0]!.scu).toBe(80)
  })

  it('a single leg amount the owner entered is kept when the log total changes', () => {
    let s = logSingle()
    s = run(s, { type: 'leg.setScu', origin: 'user', objectiveId: 'c1:0', legId: 'c1:0~p0', scu: 50 })
    s = run(s, { type: 'objective.added', origin: 'log', contractId: 'c1', commodity: 'Iron', scuTotal: 80, rawDestination: 'Ruin Station' })
    expect(s.contracts.c1!.objectives[0]!.scuTotal).toBe(80)
    expect(s.contracts.c1!.objectives[0]!.pickups[0]!.scu).toBe(50)
    expect(s.contracts.c1!.provenance['objectives.c1:0.pickups.c1:0~p0.scu']).toMatchObject({ origin: 'user' })
  })
})

describe('leg.add / leg.remove', () => {
  const add: Command = { type: 'leg.add', origin: 'user', objectiveId: 'c1:0', location: ruin }
  const legs1 = (s: AppState) => s.contracts.c1!.objectives[0]!

  it('a second pickup turns a fresh single leg unknown: both are estimates', () => {
    const s = run(logSingle(), add)
    expect(legs1(s).pickups).toEqual([
      { id: 'c1:0~p0', location: tressler, rawLocation: 'Port Tressler', scu: null, source: 'user' },
      { id: 'c1:0~u0', location: ruin, rawLocation: null, scu: null, source: 'user' }
    ])
    expect(legAmounts(legs1(s)).map((a) => [a.scu, a.kind])).toEqual([[32, 'estimated'], [32, 'estimated']])
  })

  it('a collected single leg keeps its amount when a pickup is added', () => {
    let s = run(logSingle(), { type: 'cargo.pickedUp', origin: 'user', objectiveId: 'c1:0', scu: 10 })
    s = run(s, add)
    expect(legs1(s).pickups[0]).toMatchObject({ scu: 64, source: 'user' })
    expect(legAmounts(legs1(s))[0]).toEqual({ legId: 'c1:0~p0', scu: 64, kind: 'known' })
  })

  it('a single leg amount the owner or the reader entered stays known when a pickup is added', () => {
    for (const origin of ['user', 'reader'] as const) {
      let s = run(logSingle(), { type: 'leg.setScu', origin, objectiveId: 'c1:0', legId: 'c1:0~p0', scu: 40 })
      s = run(s, add)
      expect(legAmounts(legs1(s)).map((a) => [a.scu, a.kind])).toEqual([[40, 'known'], [24, 'deduced']])
    }
  })

  it("a pickup added from a read keeps the game's placeholder text it stands for", () => {
    const nyx = locId('Nyx Gateway (Pyro)')
    const s = run(threePickups(), { type: 'leg.add', origin: 'user', objectiveId: 'm:0', location: nyx, rawLocation: 'location' })
    expect(legsOf(s)[3]).toEqual({ id: 'm:0~u0', location: nyx, rawLocation: 'location', scu: null, source: 'user' })
  })

  it("a pickup or destination edited from a read keeps the game's placeholder text it stands for", () => {
    const nyx = locId('Nyx Gateway (Pyro)')
    let s = run(logSingle(), { type: 'field.edit', origin: 'user', contractId: 'c1', objectiveId: 'c1:0', field: 'pickup', value: nyx, rawText: 'location' })
    s = run(s, { type: 'field.edit', origin: 'user', contractId: 'c1', objectiveId: 'c1:0', field: 'destination', value: nyx, rawText: 'Locationname' })
    expect(legs1(s).pickups[0]).toMatchObject({ location: nyx, rawLocation: 'location' })
    expect(legs1(s)).toMatchObject({ destination: nyx, rawDestination: 'Locationname' })
  })

  it('adds unknown user legs with fresh ids', () => {
    let s = run(threePickups(), { type: 'leg.add', origin: 'user', objectiveId: 'm:0', location: ruin })
    s = run(s, { type: 'leg.add', origin: 'user', objectiveId: 'm:0', location: null })
    expect(legsOf(s).slice(3)).toEqual([
      { id: 'm:0~u0', location: ruin, rawLocation: null, scu: null, source: 'user' },
      { id: 'm:0~u1', location: null, rawLocation: null, scu: null, source: 'user' }
    ])
    expect(s.contracts.m!.provenance['objectives.m:0.pickups.m:0~u0.location']).toEqual({ origin: 'user', at: NOW })
  })

  it('removes an uncollected leg with its provenance', () => {
    let s = runAll(threePickups(), [setScu('m:0~p2', 10)])
    s = run(s, { type: 'leg.remove', origin: 'user', objectiveId: 'm:0', legId: 'm:0~p2' })
    expect(legsOf(s).map((l) => l.id)).toEqual(['m:0~p0', 'm:0~p1'])
    expect(Object.keys(s.contracts.m!.provenance).some((p) => p.includes('m:0~p2'))).toBe(false)
  })

  it('rejects removing a collected leg', () => {
    const s = runAll(threePickups(), [setScu('m:0~p0', 20), pickedUp('m:0~p0', 20)])
    expect(reject(s, { type: 'leg.remove', origin: 'user', objectiveId: 'm:0', legId: 'm:0~p0' })).toMatch(/collected/)
  })

  it('rejects removing the last leg', () => {
    let s = threePickups()
    for (const id of ['m:0~p0', 'm:0~p1']) s = run(s, { type: 'leg.remove', origin: 'user', objectiveId: 'm:0', legId: id })
    expect(reject(s, { type: 'leg.remove', origin: 'user', objectiveId: 'm:0', legId: 'm:0~p2' })).toMatch(/pickup/)
  })
})

describe('leg.setLocation provenance', () => {
  it('a log location after a user one raises a conflict and does not overwrite', () => {
    let s = run(threePickups(), { type: 'leg.setLocation', origin: 'user', objectiveId: 'm:0', legId: 'm:0~p2', location: everus })
    s = run(s, { type: 'leg.setLocation', origin: 'log', objectiveId: 'm:0', legId: 'm:0~p2', location: ruin, rawLocation: 'Ruin Station' })
    expect(legsOf(s)[2]!.location).toBe(everus)
    expect(s.contracts.m!.conflicts).toEqual([
      { path: 'objectives.m:0.pickups.m:0~p2.location', current: everus, incoming: ruin, origin: 'log', at: NOW }
    ])
  })

  it('a log location fills a leg nobody set', () => {
    const s = run(threePickups(), { type: 'leg.setLocation', origin: 'log', objectiveId: 'm:0', legId: 'm:0~p2', location: ruin, rawLocation: 'Ruin Station' })
    expect(legsOf(s)[2]).toMatchObject({ location: ruin, rawLocation: 'Ruin Station' })
    expect(s.contracts.m!.provenance['objectives.m:0.pickups.m:0~p2.location']).toEqual({ origin: 'log', at: NOW })
  })

  it('rejects an unknown location id', () => {
    expect(reject(threePickups(), { type: 'leg.setLocation', origin: 'user', objectiveId: 'm:0', legId: 'm:0~p2', location: 'nowhere' })).toMatch(/location/)
  })
})

describe('contract.manual legs', () => {
  const manual = (pickups: PickupLeg[], id = 'n', objectiveId = 'n:0'): Command => ({
    type: 'contract.manual', origin: 'user',
    contract: {
      id, title: 'Manual', status: 'active', origin: 'user', acceptedAt: NOW, reward: null, maxBoxSize: null,
      objectives: [{ id: objectiveId, commodity: 'Gold', rawCommodity: 'Gold', scuTotal: 8, destination: ruin, rawDestination: 'Ruin Station', pickups }],
      provenance: {}, conflicts: []
    }
  })
  const l = (id: string, over: Partial<PickupLeg> = {}): PickupLeg => ({ id, location: null, rawLocation: null, scu: null, source: 'user', ...over })

  it('accepts legs that follow the id scheme', () => {
    expect(applyCommand(emptyState(), manual([l('n:0~p0'), l('n:0~p3', { source: 'log' }), l('n:0~u1')]), ref, NOW).ok).toBe(true)
    expect(applyCommand(emptyState(), manual([l('n:0~p0', { scu: 8, source: 'single' })]), ref, NOW).ok).toBe(true)
  })

  it('rejects leg ids outside the scheme', () => {
    for (const id of ['n:0~p0#1', 'x:0~p0', 'n:0~q0', 'n:0~p', 'n:0~p01', 'n:0~u-1', 'n:0']) {
      expect(reject(emptyState(), manual([l(id)])), id).toMatch(/pickup id/)
    }
  })

  it('rejects a leg id already used anywhere in the state', () => {
    const s = run(emptyState(), manual([l('n:0~p0'), l('n:0~p1')]))
    expect(reject(s, manual([l('n:0~p1')], 'n2'))).toMatch(/pickup id/)
  })

  it('allows a single leg only alone and carrying the whole total', () => {
    expect(reject(emptyState(), manual([l('n:0~p0', { scu: 8, source: 'single' }), l('n:0~u0')]))).toMatch(/single/)
    expect(reject(emptyState(), manual([l('n:0~p0', { scu: 5, source: 'single' })]))).toMatch(/single/)
    expect(reject(emptyState(), manual([l('n:0~p0', { scu: null, source: 'single' })]))).toMatch(/single/)
  })

  it('an objective without pickups gets one single leg for its total', () => {
    const contract: ManualContract = {
      id: 'm1', title: 'Manual', status: 'active', origin: 'user', acceptedAt: NOW, reward: null, maxBoxSize: null,
      objectives: [{ id: 'm1:0', commodity: 'Gold', rawCommodity: 'Gold', scuTotal: 8, destination: ruin, rawDestination: 'Ruin Station' }],
      provenance: {}, conflicts: []
    }
    const s = run(emptyState(), { type: 'contract.manual', origin: 'user', contract })
    expect(s.contracts.m1!.objectives[0]!.pickups).toEqual([{ id: 'm1:0~p0', location: null, rawLocation: null, scu: 8, source: 'single' }])
  })
})

describe('box.setOffGrid', () => {
  it('adds and removes box ids once each; only boxes aboard', () => {
    let s = run(threePickups(), { type: 'cargo.pickedUp', origin: 'user', objectiveId: 'm:0', scu: 100, legId: 'm:0~p0' })
    s = run(s, { type: 'box.setOffGrid', origin: 'user', boxIds: ['m:0#0', 'm:0#1'], offGrid: true })
    s = run(s, { type: 'box.setOffGrid', origin: 'user', boxIds: ['m:0#0', 'm:0#2'], offGrid: true })
    expect(s.boxOffGrid).toEqual(['m:0#0', 'm:0#1', 'm:0#2'])
    s = run(s, { type: 'box.setOffGrid', origin: 'user', boxIds: ['m:0#0'], offGrid: false })
    expect(s.boxOffGrid).toEqual(['m:0#1', 'm:0#2'])
    expect(reject(s, { type: 'box.setOffGrid', origin: 'user', boxIds: ['m:0~p1#0'], offGrid: true })).toBe('box m:0~p1#0 is not aboard')
  })
})
