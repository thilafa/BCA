import { describe, expect, it } from 'vitest'
import type { Command } from '@core/model/commands'
import type { Contract } from '@core/model/types'
import { parseClientCommand } from '../../src/main/clientCommand'

const ok = (raw: unknown): Command => {
  const r = parseClientCommand(raw)
  if ('error' in r) throw new Error(r.error)
  return r.command
}
const err = (raw: unknown): string => {
  const r = parseClientCommand(raw)
  if (!('error' in r)) throw new Error('expected an error')
  return r.error
}

const manual: Contract = {
  id: 'm1', title: 'Manual', status: 'active', origin: 'user', acceptedAt: '2026-11-26T10:00:00.000Z', reward: 10, maxBoxSize: 8,
  objectives: [
    { id: 'm1:0', commodity: 'Gold', rawCommodity: 'Gold', scuTotal: 8, pickup: null, rawPickup: null, destination: 'x', rawDestination: 'X' }
  ],
  rawPickup: null, provenance: {}, conflicts: []
}

describe('parseClientCommand', () => {
  it('forces origin user whatever the client claims', () => {
    expect(ok({ type: 'cargo.pickedUp', origin: 'log', objectiveId: 'o', scu: 4 })).toEqual({ type: 'cargo.pickedUp', origin: 'user', objectiveId: 'o', scu: 4 })
    expect(ok({ type: 'contract.ended', id: 'c', status: 'completed' })).toMatchObject({ origin: 'user' })
  })

  it('keeps only the known fields of each command type', () => {
    expect(ok({ type: 'location.setCurrent', origin: 'user', id: 'a', extra: 1 })).toEqual({ type: 'location.setCurrent', origin: 'user', id: 'a' })
    expect(ok({ type: 'field.edit', contractId: 'c', objectiveId: null, field: 'reward', value: 5 })).toEqual({
      type: 'field.edit', origin: 'user', contractId: 'c', objectiveId: null, field: 'reward', value: 5
    })
    expect(ok({ type: 'route.setManualOrder', order: ['a', 'b'] })).toEqual({ type: 'route.setManualOrder', origin: 'user', order: ['a', 'b'] })
    expect(ok({ type: 'location.setElevatorOverride', id: 'a', value: null })).toMatchObject({ value: null })
    expect(ok({ type: 'ship.select', name: null })).toMatchObject({ name: null })
  })

  it('rebuilds a manual contract from its known fields only', () => {
    const cmd = ok({ type: 'contract.manual', contract: { ...manual, provenance: { title: 'x' }, conflicts: [1], status: 'failed', hack: true } })
    expect(cmd).toEqual({ type: 'contract.manual', origin: 'user', contract: { ...manual } })
    expect(ok({ type: 'contract.manual', contract: { ...manual, objectives: [{ ...manual.objectives[0], junk: 1 }] } })).toEqual({
      type: 'contract.manual', origin: 'user', contract: manual
    })
  })

  it('rejects unknown types, log-only commands and wrong field types', () => {
    expect(err(null)).toMatch(/object/)
    expect(err({ type: 'nope' })).toMatch(/unknown command/)
    expect(err({ type: 'parse.warning', line: 'x', at: 'y' })).toMatch(/unknown command/)
    expect(err({ type: 'cargo.pickedUp', objectiveId: 'o', scu: '4' })).toMatch(/scu/)
    expect(err({ type: 'cargo.delivered', scu: 4 })).toMatch(/objectiveId/)
    expect(err({ type: 'contract.ended', id: 'c', status: 7 })).toMatch(/status/)
    expect(err({ type: 'field.edit', contractId: 'c', objectiveId: 3, field: 'reward', value: 1 })).toMatch(/objectiveId/)
    expect(err({ type: 'field.edit', contractId: 'c', objectiveId: null, field: 'status', value: 1 })).toMatch(/field/)
    expect(err({ type: 'route.setManualOrder', order: ['a', 1] })).toMatch(/order/)
    expect(err({ type: 'contract.manual', contract: { ...manual, objectives: 'x' } })).toMatch(/objectives/)
    expect(err({ type: 'contract.manual', contract: { ...manual, reward: '10' } })).toMatch(/reward/)
  })
})
