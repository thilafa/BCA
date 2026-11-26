import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { loadReferenceData } from '@core/data/load'
import { applyCommand, type Command } from '@core/model/commands'
import { emptyState, type AppState, type Contract } from '@core/model/types'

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
    expect(again).toEqual(s)
  })

  it('rejects invalid edits and leaves state untouched', () => {
    const s = deepFreeze(withObjective())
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
      { type: 'contract.ended', origin: 'log', id: 'nope', status: 'completed' },
      { type: 'location.setCurrent', origin: 'user', id: 'no-such-id' },
      { type: 'route.setManualOrder', origin: 'user', order: ['no-such-id'] },
      { type: 'ship.select', origin: 'user', name: 'No Such Ship' }
    ]
    for (const cmd of bad) {
      expect(applyCommand(s, cmd, ref, NOW).ok, JSON.stringify(cmd)).toBe(false)
    }
  })

  it('edits location fields by id and keeps raw text', () => {
    const s = run(withObjective(), {
      type: 'field.edit', origin: 'user', contractId: 'c1', objectiveId: 'c1:0', field: 'pickup', value: ruinId
    })
    expect(s.contracts.c1.objectives[0].pickup).toBe(ruinId)
    expect(s.contracts.c1.objectives[0].rawPickup).toBe('Area 18')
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
    const contract: Contract = {
      id: 'm1', title: 'Manual', status: 'active', origin: 'user', acceptedAt: NOW, reward: 10, maxBoxSize: 8,
      objectives: [{ id: 'm1:0', commodity: 'Gold', scuTotal: 8, pickup: null, rawPickup: null, destination: ruinId, rawDestination: 'Ruin Station' }],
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

  it('keeps only the last 50 parse warnings', () => {
    let s = emptyState()
    for (let i = 0; i < 55; i++) s = run(s, { type: 'parse.warning', origin: 'log', line: `l${i}`, at: NOW })
    expect(s.parseWarnings).toHaveLength(50)
    expect(s.parseWarnings[0].line).toBe('l5')
  })
})
