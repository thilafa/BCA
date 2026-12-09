import { describe, expect, it } from 'vitest'
import type { Command, ManualContract } from '@core/model/commands'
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

const manual: ManualContract = {
  id: 'm1', title: 'Manual', status: 'active', origin: 'user', acceptedAt: '2026-11-26T10:00:00.000Z', reward: 10, maxBoxSize: 8,
  objectives: [
    { id: 'm1:0', commodity: 'Gold', rawCommodity: 'Gold', scuTotal: 8, pickups: [{ id: 'm1:0~p0', location: 'p', rawLocation: 'P', scu: 8, source: 'single' }], destination: 'x', rawDestination: 'X' }
  ],
  rawPickup: null, provenance: {}, conflicts: []
}

describe('parseClientCommand', () => {
  it('forces origin user whatever the client claims', () => {
    expect(ok({ type: 'cargo.pickedUp', origin: 'log', objectiveId: 'o', scu: 4 })).toEqual({ type: 'cargo.pickedUp', origin: 'user', objectiveId: 'o', scu: 4 })
    expect(ok({ type: 'contract.ended', id: 'c', status: 'completed' })).toMatchObject({ origin: 'user' })
  })

  it('accepts contract.remove and contract.restore with origin user', () => {
    expect(ok({ type: 'contract.remove', id: 'c1', origin: 'log' })).toEqual({ type: 'contract.remove', origin: 'user', id: 'c1' })
    expect(ok({ type: 'contract.restore', id: 'c1', origin: 'log' })).toEqual({ type: 'contract.restore', origin: 'user', id: 'c1' })
    expect(err({ type: 'contract.remove' })).toBe('id must be a string')
    expect(err({ type: 'contract.restore' })).toBe('id must be a string')
  })

  it('contract.readLinked from a client is refused', () => {
    expect(err({ type: 'contract.readLinked', contractId: 'c1', read: { id: 'r1' } })).toMatch(/unknown command type/)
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

  it('a manual objective may leave its pickups to the default', () => {
    const { pickups: _p, ...bare } = manual.objectives[0]!
    expect(ok({ type: 'contract.manual', contract: { ...manual, objectives: [bare] } })).toEqual({ type: 'contract.manual', origin: 'user', contract: { ...manual, objectives: [bare] } })
    expect(err({ type: 'contract.manual', contract: { ...manual, objectives: [{ ...bare, pickups: [{ id: 'a', location: null, rawLocation: null, scu: null, source: 'hack' }] }] } })).toMatch(/source/)
  })

  it('holds manual legs to the id scheme and the single-leg rule', () => {
    const o = manual.objectives[0]!
    const withLegs = (pickups: unknown[]) => ({ type: 'contract.manual', contract: { ...manual, objectives: [{ ...o, pickups }] } })
    const leg = (id: string, over: object = {}) => ({ id, location: null, rawLocation: null, scu: null, source: 'user', ...over })
    expect(ok(withLegs([leg('m1:0~p0'), leg('m1:0~u2')]))).toMatchObject({ type: 'contract.manual' })
    expect(err(withLegs([leg('m1:0~p0#0')]))).toMatch(/pickup id/)
    expect(err(withLegs([leg('other:0~p0')]))).toMatch(/pickup id/)
    expect(err(withLegs([leg('m1:0~p0'), leg('m1:0~p0')]))).toMatch(/pickup id/)
    expect(err(withLegs([leg('m1:0~p0', { scu: 1.5 })]))).toMatch(/scu/)
    expect(err(withLegs([leg('m1:0~p0', { scu: 7, source: 'single' })]))).toMatch(/single/)
    expect(err(withLegs([leg('m1:0~p0', { scu: 8, source: 'single' }), leg('m1:0~u0')]))).toMatch(/single/)
  })

  it('rebuilds the pickup leg and off-grid commands with origin user', () => {
    expect(ok({ type: 'leg.setScu', origin: 'reader', objectiveId: 'o', legId: 'o~p1', scu: 150, x: 1 })).toEqual({ type: 'leg.setScu', origin: 'user', objectiveId: 'o', legId: 'o~p1', scu: 150 })
    expect(ok({ type: 'leg.setScu', objectiveId: 'o', legId: 'o~p1', scu: null })).toMatchObject({ scu: null })
    expect(ok({ type: 'leg.setLocation', objectiveId: 'o', legId: 'o~p1', location: 'a', rawLocation: 'A' })).toEqual({ type: 'leg.setLocation', origin: 'user', objectiveId: 'o', legId: 'o~p1', location: 'a' })
    expect(ok({ type: 'leg.add', objectiveId: 'o', location: null })).toEqual({ type: 'leg.add', origin: 'user', objectiveId: 'o', location: null })
    // the only read text a client may send with a pickup: the game's location placeholder it stands for
    expect(ok({ type: 'leg.add', objectiveId: 'o', location: 'a', rawLocation: 'location.' })).toEqual({ type: 'leg.add', origin: 'user', objectiveId: 'o', location: 'a', rawLocation: 'location.' })
    expect(ok({ type: 'leg.setLocation', objectiveId: 'o', legId: 'o~p1', location: 'a', rawLocation: 'LocationAddress' })).toMatchObject({ rawLocation: 'LocationAddress' })
    expect(ok({ type: 'leg.add', objectiveId: 'o', location: 'a', rawLocation: 'Location Seven' })).toEqual({ type: 'leg.add', origin: 'user', objectiveId: 'o', location: 'a' })
    const edit = { type: 'field.edit', contractId: 'c', objectiveId: 'o', field: 'destination', value: 'a' }
    expect(ok({ ...edit, rawText: 'Locationname' })).toEqual({ ...edit, origin: 'user', rawText: 'Locationname' })
    expect(ok({ ...edit, rawText: 'Ruin Station' })).toEqual({ ...edit, origin: 'user' })
    expect(ok({ type: 'leg.remove', objectiveId: 'o', legId: 'o~u0' })).toEqual({ type: 'leg.remove', origin: 'user', objectiveId: 'o', legId: 'o~u0' })
    expect(ok({ type: 'box.setOffGrid', boxIds: ['o#0'], offGrid: true })).toEqual({ type: 'box.setOffGrid', origin: 'user', boxIds: ['o#0'], offGrid: true })
    expect(ok({ type: 'cargo.pickedUp', objectiveId: 'o', scu: 4, legId: 'o~p1' })).toEqual({ type: 'cargo.pickedUp', origin: 'user', objectiveId: 'o', scu: 4, legId: 'o~p1' })
    expect(err({ type: 'leg.setScu', objectiveId: 'o', legId: 'o~p1', scu: '1' })).toMatch(/scu/)
    expect(err({ type: 'box.setOffGrid', boxIds: ['o#0'], offGrid: 'yes' })).toMatch(/offGrid/)
  })

  describe('placement commands', () => {
    const p = { boxId: 'o:0#0', bayId: 'bay', x: 0, y: 0, z: 0, w: 2, l: 2, h: 2, rotated: false }
    it('rebuilds them with origin user', () => {
      expect(ok({ type: 'box.placeConfirmed', origin: 'log', placements: [{ ...p, extra: 1 }] })).toEqual({ type: 'box.placeConfirmed', origin: 'user', placements: [p] })
      expect(ok({ type: 'box.move', placement: p })).toEqual({ type: 'box.move', origin: 'user', placement: p })
      expect(ok({ type: 'box.release', boxIds: ['a#0'] })).toEqual({ type: 'box.release', origin: 'user', boxIds: ['a#0'] })
      expect(ok({ type: 'cargo.setAboard', objectiveId: 'o', scu: 3 })).toEqual({ type: 'cargo.setAboard', origin: 'user', objectiveId: 'o', scu: 3 })
      expect(ok({ type: 'cargo.setDelivered', objectiveId: 'o', scu: 3 })).toEqual({ type: 'cargo.setDelivered', origin: 'user', objectiveId: 'o', scu: 3 })
    })
    it('rejects malformed fields', () => {
      expect(err({ type: 'box.move', placement: { ...p, x: 'a' } })).toMatch(/x must be/)
      expect(err({ type: 'box.move', placement: { ...p, rotated: 1 } })).toMatch(/rotated/)
      expect(err({ type: 'box.move', placement: null })).toMatch(/placement/)
      expect(err({ type: 'box.placeConfirmed', placements: 'x' })).toMatch(/array/)
      expect(err({ type: 'box.release', boxIds: [1] })).toMatch(/boxIds/)
      expect(err({ type: 'cargo.setAboard', objectiveId: 'o', scu: '3' })).toMatch(/scu/)
    })
    it('keeps the optional box hints of cargo commands, validated', () => {
      expect(ok({ type: 'cargo.delivered', objectiveId: 'o', scu: 8, boxIds: ['o#1'], placements: [p] })).toEqual({
        type: 'cargo.delivered', origin: 'user', objectiveId: 'o', scu: 8, boxIds: ['o#1']
      })
      expect(ok({ type: 'cargo.pickedUp', objectiveId: 'o', scu: 8, boxIds: ['o:0#0'], placements: [{ ...p, extra: 1 }] })).toEqual({
        type: 'cargo.pickedUp', origin: 'user', objectiveId: 'o', scu: 8, boxIds: ['o:0#0'], placements: [p]
      })
      // without hints the command stays as before
      expect(ok({ type: 'cargo.delivered', objectiveId: 'o', scu: 8 })).toEqual({ type: 'cargo.delivered', origin: 'user', objectiveId: 'o', scu: 8 })
      expect(err({ type: 'cargo.delivered', objectiveId: 'o', scu: 8, boxIds: 'o#1' })).toMatch(/boxIds/)
      expect(err({ type: 'cargo.pickedUp', objectiveId: 'o', scu: 8, boxIds: [2] })).toMatch(/boxIds/)
      expect(err({ type: 'cargo.pickedUp', objectiveId: 'o', scu: 8, placements: {} })).toMatch(/placements/)
      expect(err({ type: 'cargo.pickedUp', objectiveId: 'o', scu: 8, placements: [{ ...p, y: 'up' }] })).toMatch(/y must be/)
    })
  })
})

describe('parseClientCommand: game log commands (Polish 2)', () => {
  it('lets a client confirm a log completion, as the user', () => {
    expect(ok({ type: 'log.completionHandled', origin: 'log', key: 'c/pickup/0', extra: 1 })).toEqual({ type: 'log.completionHandled', origin: 'user', key: 'c/pickup/0' })
    expect(err({ type: 'log.completionHandled', key: 3 })).toMatch(/key/)
    expect(ok({ type: 'log.completionHandled', key: 'c/pickup/0', quiet: true })).toEqual({ type: 'log.completionHandled', origin: 'user', key: 'c/pickup/0', quiet: true })
    expect(err({ type: 'log.completionHandled', key: 'c/pickup/0', quiet: 'yes' })).toMatch(/quiet/)
  })

  it('never lets a client pose as the log', () => {
    expect(err({ type: 'log.objectiveCompleted', missionId: 'c', side: 'pickup', index: 0, at: 'x' })).toMatch(/unknown command/)
    expect(err({ type: 'location.fromLog', at: 'x', code: 'RR_P6_LEO' })).toMatch(/unknown command/)
  })
})

describe('parseClientCommand: ARCHIVE RUN (Polish 4)', () => {
  it('archives as the user, with nothing else carried', () => {
    expect(ok({ type: 'run.archive', origin: 'log', extra: 1 })).toEqual({ type: 'run.archive', origin: 'user' })
  })

  it('DISMISS of the log warnings is a user command whose time the server sets', () => {
    expect(ok({ type: 'parse.warnings.dismiss', origin: 'log', at: '2099-01-01T00:00:00.000Z' })).toEqual({ type: 'parse.warnings.dismiss', origin: 'user' })
  })

  it('a client cannot claim a payment time for the log', () => {
    expect(ok({ type: 'contract.reward', id: 'c', amount: 5, at: '2026-11-27T00:00:00.000Z' })).toEqual({ type: 'contract.reward', origin: 'user', id: 'c', amount: 5 })
  })
})

describe('parseClientCommand: stop visits (stop advance)', () => {
  it('keeps a stop batch’s visit, work time and run, so the server can refuse a batch of an archived run (SA-R29)', () => {
    const stop = { id: 'Port Tressler#1', at: '2026-12-08T20:00:00.000Z', run: 'run-1' }
    expect(parseClientCommand({ type: 'cargo.pickedUp', origin: 'log', objectiveId: 'K:0', scu: 16, stop })).toEqual({ command: { type: 'cargo.pickedUp', origin: 'user', objectiveId: 'K:0', scu: 16, stop } })
    expect(parseClientCommand({ type: 'stop.done', id: 'Port Tressler#1', place: 'Port Tressler', start: true, run: 'run-1' })).toEqual({
      command: { type: 'stop.done', origin: 'user', id: 'Port Tressler#1', place: 'Port Tressler', start: true, run: 'run-1' }
    })
    expect(parseClientCommand({ type: 'stop.run', origin: 'log', run: 'run-1' })).toEqual({ command: { type: 'stop.run', origin: 'user', run: 'run-1' } })
    expect('error' in parseClientCommand({ type: 'stop.run' })).toBe(true)
    expect('error' in parseClientCommand({ type: 'stop.left', place: 'Port Tressler', at: '2026-12-08T20:00:00.000Z', scu: 1 })).toBe(true)
  })
})