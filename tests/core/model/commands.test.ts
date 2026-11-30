import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { loadReferenceData } from '@core/data/load'
import { applyCommand, type Command, type ManualContract } from '@core/model/commands'
import { objectivePickup, soleLeg } from '@core/model/legs'
import { nextObjectiveId } from '@core/model/objectiveId'
import { emptyState, type AppState } from '@core/model/types'

const ref = loadReferenceData(resolve(__dirname, '../../../data/reference'))
const ruinId = ref.locations.find((l) => l.name === 'Ruin Station')!.id
const NOW = '2026-11-26T10:00:00.000Z'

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

const accept: Command = {
  type: 'contract.accepted', origin: 'log', id: 'c1', title: 'Haul', acceptedAt: '2026-11-26T09:00:00Z', rawPickup: 'Area 18'
}
const addObj: Command = {
  type: 'objective.added', origin: 'log', contractId: 'c1', commodity: 'Iron', scuTotal: 64, rawDestination: 'Ruin Station'
}
const withObjective = () => run(run(emptyState(), accept), addObj)

describe('applyCommand', () => {
  it('accepts a contract', () => {
    const c = run(emptyState(), accept).contracts.c1
    expect(c.status).toBe('active')
    expect(c.objectives).toEqual([])
    expect(c.provenance.title).toEqual({ origin: 'log', at: NOW })
  })

  it('accepted is idempotent', () => {
    const once = run(emptyState(), accept)
    const twice = run(once, accept)
    expect(Object.keys(twice.contracts)).toEqual(['c1'])
    expect(twice).toEqual(once)
  })

  it('objective.added resolves destination and dedupes', () => {
    const s = withObjective()
    const o = s.contracts.c1.objectives[0]
    expect(o.id).toBe('c1:0')
    expect(o.destination).toBe(ruinId)
    expect(o.rawDestination).toBe('Ruin Station')
    expect(run(s, addObj).contracts.c1.objectives).toHaveLength(1)
  })

  it('objective.added takes the first free id from the objective count up: a contract saved with gaps gets no duplicate', () => {
    const s = withObjective()
    // an earlier version saved ids :0 and :2
    const c = s.contracts.c1!
    const gapped: AppState = { ...s, contracts: { c1: { ...c, objectives: [c.objectives[0]!, { ...c.objectives[0]!, id: 'c1:2', commodity: 'Gold', rawCommodity: 'Gold' }] } } }
    const once = run(gapped, { ...addObj, commodity: 'Tin' } as Command)
    const twice = run(once, { ...addObj, commodity: 'Zinc' } as Command)
    expect(twice.contracts.c1!.objectives.map((o) => o.id)).toEqual(['c1:0', 'c1:2', 'c1:3', 'c1:4'])
    expect(nextObjectiveId('c1', ['c1:0', 'c1:2'])).toBe('c1:3')
    expect(nextObjectiveId('c1', [])).toBe('c1:0')
  })

  it('keeps an unmatched destination as raw text', () => {
    const s = run(run(emptyState(), accept), { ...addObj, rawDestination: 'Nowhere Prime 77' } as Command)
    const o = s.contracts.c1.objectives[0]
    expect(o.destination).toBeNull()
    expect(o.rawDestination).toBe('Nowhere Prime 77')
  })

  it('rejects objective.added for an unknown contract', () => {
    expect(applyCommand(emptyState(), addObj, ref, NOW).ok).toBe(false)
  })

  it('user edit wins over log', () => {
    let s = withObjective()
    s = run(s, { type: 'field.edit', origin: 'user', contractId: 'c1', objectiveId: 'c1:0', field: 'scuTotal', value: 56 })
    s = run(s, { type: 'field.edit', origin: 'log', contractId: 'c1', objectiveId: 'c1:0', field: 'scuTotal', value: 64 })
    expect(s.contracts.c1.objectives[0].scuTotal).toBe(56)
    expect(s.contracts.c1.conflicts).toEqual([
      { path: 'objectives.c1:0.scuTotal', current: 56, incoming: 64, origin: 'log', at: NOW }
    ])
  })

  it('a user write clears conflicts on that path', () => {
    const edit = (origin: 'user' | 'log', value: number): Command =>
      ({ type: 'field.edit', origin, contractId: 'c1', objectiveId: 'c1:0', field: 'scuTotal', value })
    const s = run(run(run(withObjective(), edit('user', 56)), edit('log', 70)), edit('user', 60))
    expect(s.contracts.c1.conflicts).toEqual([])
  })

  it('log edit applies when no user edit', () => {
    const s = run(run(emptyState(), accept), { type: 'field.edit', origin: 'log', contractId: 'c1', objectiveId: null, field: 'reward', value: 184250 })
    expect(s.contracts.c1.reward).toBe(184250)
  })

  it('contract.reward follows the user-wins rule', () => {
    let s = run(emptyState(), accept)
    s = run(s, { type: 'field.edit', origin: 'user', contractId: 'c1', objectiveId: null, field: 'reward', value: 100 })
    s = run(s, { type: 'contract.reward', origin: 'log', id: 'c1', amount: 200 })
    expect(s.contracts.c1.reward).toBe(100)
    expect(s.contracts.c1.conflicts).toHaveLength(1)
  })

  it('identical log write is a no-op', () => {
    const s = withObjective()
    const again = run(s, { type: 'field.edit', origin: 'log', contractId: 'c1', objectiveId: 'c1:0', field: 'scuTotal', value: 64 })
    expect(again).toBe(s)
  })

  it('rejects invalid edits and leaves state untouched', () => {
    const s = deepFreeze(withObjective())
    const snapshot = structuredClone(s)
    const bad: Command[] = [
      { type: 'field.edit', origin: 'user', contractId: 'c1', objectiveId: 'c1:0', field: 'scuTotal', value: -1 },
      { type: 'field.edit', origin: 'user', contractId: 'c1', objectiveId: 'c1:0', field: 'scuTotal', value: 0 },
      { type: 'field.edit', origin: 'user', contractId: 'c1', objectiveId: null, field: 'maxBoxSize', value: 3 },
      { type: 'field.edit', origin: 'user', contractId: 'c1', objectiveId: null, field: 'reward', value: -5 },
      { type: 'field.edit', origin: 'user', contractId: 'c1', objectiveId: 'c1:0', field: 'destination', value: 'no-such-id' },
      { type: 'field.edit', origin: 'user', contractId: 'c1', objectiveId: null, field: 'scuTotal', value: 5 },
      { type: 'field.edit', origin: 'user', contractId: 'c1', objectiveId: 'c1:9', field: 'scuTotal', value: 5 },
      { type: 'field.edit', origin: 'user', contractId: 'nope', objectiveId: null, field: 'title', value: 'x' },
      { type: 'cargo.pickedUp', origin: 'user', objectiveId: 'c1:0', scu: 65 },
      { type: 'cargo.pickedUp', origin: 'user', objectiveId: 'c1:0', scu: 0 },
      { type: 'cargo.pickedUp', origin: 'user', objectiveId: 'nope', scu: 1 },
      { type: 'cargo.delivered', origin: 'user', objectiveId: 'c1:0', scu: 1 },
      { type: 'cargo.pickedUp', origin: 'user', objectiveId: 'c1:0', scu: 1.5 },
      { type: 'contract.ended', origin: 'log', id: 'nope', status: 'completed' },
      { type: 'location.setCurrent', origin: 'user', id: 'no-such-id' },
      { type: 'route.setManualOrder', origin: 'user', order: ['no-such-id'] },
      { type: 'ship.select', origin: 'user', name: 'No Such Ship' }
    ]
    for (const cmd of bad) {
      expect(applyCommand(s, cmd, ref, NOW).ok, JSON.stringify(cmd)).toBe(false)
    }
    expect(s).toEqual(snapshot)
  })

  it('edits location fields by id and keeps raw text', () => {
    const s = run(withObjective(), {
      type: 'field.edit', origin: 'user', contractId: 'c1', objectiveId: 'c1:0', field: 'pickup', value: ruinId
    })
    expect(objectivePickup(s.contracts.c1.objectives[0])).toBe(ruinId)
    expect(soleLeg(s.contracts.c1.objectives[0])?.rawLocation).toBe('Area 18')
  })

  it('tracks aboard and delivered cargo', () => {
    let s = run(withObjective(), { type: 'cargo.pickedUp', origin: 'user', objectiveId: 'c1:0', scu: 40 })
    expect(s.aboard['c1:0']).toBe(40)
    s = run(s, { type: 'cargo.delivered', origin: 'user', objectiveId: 'c1:0', scu: 15 })
    expect(s.aboard['c1:0']).toBe(25)
    expect(s.delivered['c1:0']).toBe(15)
    expect(applyCommand(s, { type: 'cargo.pickedUp', origin: 'user', objectiveId: 'c1:0', scu: 24 }, ref, NOW).ok).toBe(true)
    expect(applyCommand(s, { type: 'cargo.pickedUp', origin: 'user', objectiveId: 'c1:0', scu: 25 }, ref, NOW).ok).toBe(false)
    expect(applyCommand(s, { type: 'cargo.delivered', origin: 'user', objectiveId: 'c1:0', scu: 26 }, ref, NOW).ok).toBe(false)
  })

  it('contract.ended sets status and keeps data', () => {
    const s = run(withObjective(), { type: 'contract.ended', origin: 'log', id: 'c1', status: 'completed' })
    expect(s.contracts.c1.status).toBe('completed')
    expect(s.contracts.c1.objectives).toHaveLength(1)
  })

  it('adds a manual contract with user provenance', () => {
    const contract: ManualContract = {
      id: 'm1', title: 'Manual', status: 'active', origin: 'user', acceptedAt: NOW, reward: 10, maxBoxSize: 8,
      objectives: [{ id: 'm1:0', commodity: 'Gold', rawCommodity: 'Gold', scuTotal: 8, destination: ruinId, rawDestination: 'Ruin Station' }],
      provenance: {}, conflicts: []
    }
    const s = run(emptyState(), { type: 'contract.manual', origin: 'user', contract })
    expect(s.contracts.m1.provenance.title.origin).toBe('user')
    expect(s.contracts.m1.provenance['objectives.m1:0.scuTotal'].origin).toBe('user')
    expect(applyCommand(s, { type: 'contract.manual', origin: 'user', contract }, ref, NOW).ok).toBe(false)
  })

  it('elevator override sets and clears', () => {
    let s = run(emptyState(), { type: 'location.setElevatorOverride', origin: 'user', id: ruinId, value: true })
    expect(s.elevatorOverrides[ruinId]).toBe(true)
    s = run(s, { type: 'location.setElevatorOverride', origin: 'user', id: ruinId, value: null })
    expect(ruinId in s.elevatorOverrides).toBe(false)
  })

  it('sets location, route order and ship', () => {
    const ship = ref.ships[0].name
    let s = run(emptyState(), { type: 'location.setCurrent', origin: 'user', id: ruinId })
    s = run(s, { type: 'route.setManualOrder', origin: 'user', order: [ruinId] })
    s = run(s, { type: 'ship.select', origin: 'user', name: ship })
    expect([s.currentLocation, s.manualOrder, s.shipName]).toEqual([ruinId, [ruinId], ship])
    s = run(s, { type: 'route.setManualOrder', origin: 'user', order: null })
    expect(s.manualOrder).toBeNull()
  })

  it('does not record the same parse warning twice', () => {
    const warn: Command = { type: 'parse.warning', origin: 'log', line: 'l', at: NOW }
    expect(run(run(emptyState(), warn), warn).parseWarnings).toHaveLength(1)
  })

  it('DISMISS clears the parse warnings and keeps the same log lines from coming back on a resync', () => {
    const old: Command = { type: 'parse.warning', origin: 'log', line: 'old', at: '2026-11-26T09:00:00.000Z' }
    let s = run(emptyState(), old)
    s = run(s, { type: 'parse.warnings.dismiss', origin: 'user' })
    expect(s.parseWarnings).toEqual([])
    expect(s.parseWarningsDismissedAt).toBe(NOW)
    // a restart re-reads the whole Game.log
    expect(run(s, old).parseWarnings).toEqual([])
    expect(run(s, { ...old, at: NOW }).parseWarnings).toEqual([])
    const newer: Command = { type: 'parse.warning', origin: 'log', line: 'new', at: '2026-11-26T10:00:01.000Z' }
    expect(run(s, newer).parseWarnings).toEqual([{ line: 'new', at: '2026-11-26T10:00:01.000Z' }])
  })

  it('DISMISS covers a shown warning stamped after the server clock', () => {
    const ahead: Command = { type: 'parse.warning', origin: 'log', line: 'ahead', at: '2026-11-26T11:00:00.000Z' }
    const s = run(run(emptyState(), ahead), { type: 'parse.warnings.dismiss', origin: 'user' })
    expect(s.parseWarningsDismissedAt).toBe('2026-11-26T11:00:00.000Z')
    expect(run(s, ahead).parseWarnings).toEqual([])
  })

  it('DISMISS is user-only', () => {
    expect(applyCommand(emptyState(), { type: 'parse.warnings.dismiss', origin: 'log' } as unknown as Command, ref, NOW).ok).toBe(false)
  })

  it('keeps only the last 50 parse warnings', () => {
    let s = emptyState()
    for (let i = 0; i < 55; i++) s = run(s, { type: 'parse.warning', origin: 'log', line: `l${i}`, at: NOW })
    expect(s.parseWarnings).toHaveLength(50)
    expect(s.parseWarnings[0].line).toBe('l5')
  })

  it('inherited rawPickup resolves pickup and objective.added stamps provenance', () => {
    const s = run(run(emptyState(), { ...accept, rawPickup: 'Ruin Station' } as Command), addObj)
    const o = s.contracts.c1.objectives[0]
    expect(objectivePickup(o)).toBe(ruinId)
    expect(soleLeg(o)?.rawLocation).toBe('Ruin Station')
    for (const f of ['commodity', 'scuTotal', 'pickups.c1:0~p0.location', 'destination']) {
      expect(s.contracts.c1.provenance[`objectives.c1:0.${f}`]).toEqual({ origin: 'log', at: NOW })
    }
  })

  describe('marker positions', () => {
    const zOf = (name: string) => ref.locations.find((l) => l.name === name)!.pos!.z
    // marker x/y are in a body-local frame; only z joins the dataset
    const posAt = (name: string) => ({ x: 123.4, y: -567.8, z: zOf(name) })
    const gaslightId = ref.locations.find((l) => l.name === 'Gaslight')!.id
    const unmatched = { ...addObj, rawDestination: 'Pyro System' } as Command
    const noPickupText = run(emptyState(), { ...accept, rawPickup: null } as Command)

    it('fill a destination and pickup the text left null, with log provenance', () => {
      const s = run(noPickupText, { ...unmatched, destPos: posAt('Ruin Station'), pickupLegs: [{ index: 0, pos: posAt('Gaslight') }] } as Command)
      const o = s.contracts.c1.objectives[0]
      expect(o).toMatchObject({ destination: ruinId, rawDestination: 'Pyro System' })
      expect(soleLeg(o)).toMatchObject({ location: gaslightId, rawLocation: null })
      expect(s.contracts.c1.provenance['objectives.c1:0.destination']).toEqual({ origin: 'log', at: NOW })
      expect(s.contracts.c1.provenance['objectives.c1:0.pickups.c1:0~p0.location']).toEqual({ origin: 'log', at: NOW })
    })

    it('never override a text match', () => {
      const s = run(run(emptyState(), accept), { ...addObj, destPos: posAt('Gaslight'), pickupLegs: [{ index: 0, pos: posAt('Gaslight') }] } as Command)
      expect(s.contracts.c1.objectives[0]).toMatchObject({ destination: ruinId })
      expect(objectivePickup(s.contracts.c1.objectives[0])).toBe('area18')
    })

    it('leave the field null when the position matches no single location', () => {
      const s = run(noPickupText, { ...unmatched, destPos: { x: 0, y: 0, z: zOf('Ruin Station') + 500 } } as Command)
      expect(s.contracts.c1.objectives[0].destination).toBeNull()
      expect(s.contracts.c1.provenance['objectives.c1:0.destination']).toBeUndefined()
    })

    it('fill a still-null field when the objective is sent again, idempotently', () => {
      let s = run(noPickupText, unmatched)
      expect(s.contracts.c1.objectives[0].destination).toBeNull()
      const withPos = { ...unmatched, destPos: posAt('Ruin Station') } as Command
      s = run(s, withPos)
      expect(s.contracts.c1.objectives).toHaveLength(1)
      expect(s.contracts.c1.objectives[0].destination).toBe(ruinId)
      expect(run(s, withPos)).toBe(s)
    })

    it('never replace a user value', () => {
      let s = run(noPickupText, unmatched)
      s = run(s, { type: 'field.edit', origin: 'user', contractId: 'c1', objectiveId: 'c1:0', field: 'destination', value: gaslightId })
      const edited = s
      s = run(s, { ...unmatched, destPos: posAt('Ruin Station') } as Command)
      expect(s).toBe(edited)
      expect(s.contracts.c1.objectives[0].destination).toBe(gaslightId)
      expect(s.contracts.c1.conflicts).toEqual([])
    })
  })

  it('remembers every incoming value raised on a path, so none comes back after KEEP MINE', () => {
    const edit = (origin: 'user' | 'log', value: number): Command =>
      ({ type: 'field.edit', origin, contractId: 'c1', objectiveId: 'c1:0', field: 'scuTotal', value })
    let s = run(withObjective(), edit('user', 56))
    s = run(run(s, edit('log', 70)), edit('log', 80))
    s = run(s, edit('user', 56)) // KEEP MINE
    expect(s.contracts.c1.conflicts).toEqual([])
    const resolved = s
    s = run(run(s, edit('log', 70)), edit('log', 80))
    expect(s).toBe(resolved)
    expect(run(s, edit('log', 90)).contracts.c1.conflicts).toMatchObject([{ incoming: 90 }])
  })

  it('reads the single lastIncoming of an older state file as a seen value', () => {
    let s = run(withObjective(), { type: 'field.edit', origin: 'user', contractId: 'c1', objectiveId: 'c1:0', field: 'scuTotal', value: 56 })
    const path = 'objectives.c1:0.scuTotal'
    const c1 = s.contracts.c1
    s = { ...s, contracts: { c1: { ...c1, provenance: { ...c1.provenance, [path]: { origin: 'user', at: NOW, lastIncoming: 70 } } } } }
    const edit = (value: number): Command => ({ type: 'field.edit', origin: 'log', contractId: 'c1', objectiveId: 'c1:0', field: 'scuTotal', value })
    expect(run(s, edit(70))).toBe(s)
    expect(run(s, edit(80)).contracts.c1.provenance[path]).toEqual({ origin: 'user', at: NOW, seenIncoming: [70, 80] })
  })

  it('re-sent objective.added after a user commodity edit does not duplicate', () => {
    const s = run(withObjective(), { type: 'field.edit', origin: 'user', contractId: 'c1', objectiveId: 'c1:0', field: 'commodity', value: 'Gold' })
    const again = run(s, addObj)
    expect(again.contracts.c1.objectives).toHaveLength(1)
    expect(again.contracts.c1.objectives[0].commodity).toBe('Gold')
  })

  it('re-sent objective.added with a new scuTotal applies or conflicts', () => {
    const changed = { ...addObj, scuTotal: 70 } as Command
    expect(run(withObjective(), changed).contracts.c1.objectives[0].scuTotal).toBe(70)
    let s = run(withObjective(), { type: 'field.edit', origin: 'user', contractId: 'c1', objectiveId: 'c1:0', field: 'scuTotal', value: 56 })
    s = run(s, changed)
    expect(s.contracts.c1.objectives[0].scuTotal).toBe(56)
    expect(s.contracts.c1.conflicts).toHaveLength(1)
  })

  it('keeps one conflict per path and origin, dropped when the log agrees again', () => {
    const edit = (origin: 'user' | 'log', value: number): Command =>
      ({ type: 'field.edit', origin, contractId: 'c1', objectiveId: 'c1:0', field: 'scuTotal', value })
    let s = run(run(withObjective(), edit('user', 56)), edit('log', 70))
    s = run(run(s, edit('log', 70)), edit('log', 80))
    expect(s.contracts.c1.conflicts).toHaveLength(1)
    expect(s.contracts.c1.conflicts[0].incoming).toBe(80)
    s = run(s, edit('log', 56))
    expect(s.contracts.c1.conflicts).toEqual([])
  })

  it('a resolved conflict does not come back when the log repeats the same value', () => {
    const user = (value: number): Command =>
      ({ type: 'field.edit', origin: 'user', contractId: 'c1', objectiveId: 'c1:0', field: 'scuTotal', value })
    const resync = (scuTotal: number): Command => ({ ...addObj, scuTotal } as Command)
    let s = run(run(emptyState(), accept), resync(32))
    s = run(s, user(33))
    s = run(s, resync(32))
    expect(s.contracts.c1.conflicts).toMatchObject([{ path: 'objectives.c1:0.scuTotal', current: 33, incoming: 32 }])
    s = run(s, user(33)) // KEEP MINE
    expect(s.contracts.c1.conflicts).toEqual([])
    const resolved = s
    s = run(s, resync(32))
    expect(s).toBe(resolved)
    s = run(s, resync(34))
    expect(s.contracts.c1.conflicts).toMatchObject([{ path: 'objectives.c1:0.scuTotal', current: 33, incoming: 34 }])
  })

  it('a resolved reward conflict does not come back either', () => {
    const reward = (origin: 'user' | 'log', amount: number): Command =>
      origin === 'log'
        ? { type: 'contract.reward', origin, id: 'c1', amount }
        : { type: 'field.edit', origin, contractId: 'c1', objectiveId: null, field: 'reward', value: amount }
    let s = run(withObjective(), reward('log', 1000))
    s = run(run(s, reward('user', 1200)), reward('log', 1000))
    expect(s.contracts.c1.conflicts).toHaveLength(1)
    s = run(run(s, reward('user', 1200)), reward('log', 1000))
    expect(s.contracts.c1.conflicts).toEqual([])
    expect(s.contracts.c1.reward).toBe(1200)
  })

  it('a log total below moved cargo raises its conflict once', () => {
    let s = run(withObjective(), { type: 'cargo.pickedUp', origin: 'user', objectiveId: 'c1:0', scu: 40 })
    s = run(s, { ...addObj, scuTotal: 30 } as Command)
    expect(s.contracts.c1.conflicts).toHaveLength(1)
    s = run(s, { type: 'field.edit', origin: 'user', contractId: 'c1', objectiveId: 'c1:0', field: 'scuTotal', value: 64 })
    s = run(s, { ...addObj, scuTotal: 30 } as Command)
    expect(s.contracts.c1.conflicts).toEqual([])
  })

  it('rejects scuTotal below cargo already moved', () => {
    const s = run(withObjective(), { type: 'cargo.pickedUp', origin: 'user', objectiveId: 'c1:0', scu: 40 })
    const r = applyCommand(s, { type: 'field.edit', origin: 'user', contractId: 'c1', objectiveId: 'c1:0', field: 'scuTotal', value: 39 }, ref, NOW)
    expect(r.ok).toBe(false)
  })

  it('a user can end a contract; the end records user provenance', () => {
    const s = run(withObjective(), { type: 'contract.ended', origin: 'user', id: 'c1', status: 'abandoned' })
    expect(s.contracts.c1.status).toBe('abandoned')
    expect(s.contracts.c1.provenance.status).toMatchObject({ origin: 'user', at: NOW })
  })

  it('a log end never overrides a user end; a different log status is kept as a conflict', () => {
    let s = run(withObjective(), { type: 'contract.ended', origin: 'user', id: 'c1', status: 'completed' })
    s = run(s, { type: 'contract.ended', origin: 'log', id: 'c1', status: 'abandoned' })
    expect(s.contracts.c1.status).toBe('completed')
    expect(s.contracts.c1.conflicts).toMatchObject([{ path: 'status', current: 'completed', incoming: 'abandoned', origin: 'log' }])
  })

  it('contract.ended with unchanged status is an identity no-op', () => {
    const s = run(withObjective(), { type: 'contract.ended', origin: 'log', id: 'c1', status: 'completed' })
    const r = applyCommand(s, { type: 'contract.ended', origin: 'log', id: 'c1', status: 'completed' }, ref, NOW)
    expect(r.ok && r.state).toBe(s)
  })

  it('rejects invalid manual contracts', () => {
    const good: ManualContract = {
      id: 'm2', title: 'Manual', status: 'active', origin: 'user', acceptedAt: NOW, reward: 10, maxBoxSize: 8,
      objectives: [{ id: 'm2:0', commodity: 'Gold', rawCommodity: 'Gold', scuTotal: 8, destination: ruinId, rawDestination: null }],
      provenance: {}, conflicts: []
    }
    const o = good.objectives[0]
    const variants: ManualContract[] = [
      { ...good, title: ' ' },
      { ...good, reward: -1 },
      { ...good, maxBoxSize: 3 },
      { ...good, objectives: [{ ...o, commodity: '' }] },
      { ...good, objectives: [{ ...o, scuTotal: 0 }] },
      { ...good, objectives: [{ ...o, scuTotal: 1.5 }] },
      { ...good, objectives: [{ ...o, destination: 'nope' }] },
      { ...good, objectives: [{ ...o, pickups: [{ id: 'm2:0~p0', location: 'nope', rawLocation: null, scu: 8, source: 'single' }] }] },
      { ...good, objectives: [{ ...o, pickups: [] }] },
      { ...good, objectives: [{ ...o, pickups: [{ id: 'm2:0~p0', location: null, rawLocation: null, scu: 9, source: 'single' }] }] },
      { ...good, objectives: [o, { ...o }] }
    ]
    for (const contract of variants) {
      expect(applyCommand(emptyState(), { type: 'contract.manual', origin: 'user', contract }, ref, NOW).ok).toBe(false)
    }
    expect(applyCommand(emptyState(), { type: 'contract.manual', origin: 'user', contract: good }, ref, NOW).ok).toBe(true)
  })

  it('manual contract is normalized and does not alias caller arrays', () => {
    const contract: ManualContract = {
      id: 'm3', title: 'Manual', status: 'failed', origin: 'log', acceptedAt: NOW, reward: null, maxBoxSize: null,
      objectives: [{ id: 'm3:0', commodity: 'Gold', rawCommodity: 'Gold', scuTotal: 8, destination: null, rawDestination: null }],
      provenance: {}, conflicts: [{ path: 'title', current: 1, incoming: 2, origin: 'log', at: NOW }]
    }
    const stored = run(emptyState(), { type: 'contract.manual', origin: 'user', contract }).contracts.m3
    expect(stored.status).toBe('active')
    expect(stored.origin).toBe('user')
    expect(stored.conflicts).toEqual([])
    expect(stored.objectives).not.toBe(contract.objectives)
    expect(stored.objectives[0]).not.toBe(contract.objectives[0])
  })

  it('log total below moved cargo becomes a conflict, not a failure', () => {
    let s = run(withObjective(), { ...addObj, scuTotal: 60 } as Command)
    s = run(s, { type: 'cargo.pickedUp', origin: 'user', objectiveId: 'c1:0', scu: 40 })
    s = run(s, { ...addObj, scuTotal: 30 } as Command)
    expect(s.contracts.c1.objectives[0].scuTotal).toBe(60)
    expect(s.contracts.c1.conflicts).toEqual([
      { path: 'objectives.c1:0.scuTotal', current: 60, incoming: 30, origin: 'log', at: NOW }
    ])
  })
})
