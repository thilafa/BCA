// LAN capture §4: contracts record the reads applied to them (contract.readLinked) and readLinkTargets names the
// contracts a batch wrote to.
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { loadReferenceData } from '@core/data/load'
import { applyCommand, type Command } from '@core/model/commands'
import { readLinkTargets } from '@core/model/readLinks'
import { emptyState, MAX_CONTRACT_READS, type AppState, type Contract } from '@core/model/types'
import { objective } from '../../builders'

const ref = loadReferenceData(resolve(__dirname, '../../../data/reference'))
const NOW = '2026-12-06T12:00:00.000Z'

const contract = (id: string, over: Partial<Contract> = {}): Contract => ({
  id, title: id, status: 'active', origin: 'user', acceptedAt: '2026-12-06T10:00:00.000Z', reward: 100, maxBoxSize: 8,
  objectives: [objective({ id: `${id}:0`, scuTotal: 8 })], provenance: {}, conflicts: [], ...over
})
const stateWith = (...cs: Contract[]): AppState => ({ ...emptyState(), contracts: Object.fromEntries(cs.map((c) => [c.id, c])) })
const link = (contractId: string, id: string, extra: object = {}): Command => ({ type: 'contract.readLinked', origin: 'reader', contractId, read: { id, ...extra } })
const apply = (s: AppState, c: Command): AppState => {
  const r = applyCommand(s, c, ref, NOW)
  if (!r.ok) throw new Error(r.error)
  return r.state
}

describe('contract.readLinked', () => {
  it('appends the read with appliedAt = now, newest last', () => {
    const s = apply(stateWith(contract('c1')), link('c1', 'r1', { engine: 'claude', readAt: '2026-12-06T11:59:00.000Z', ms: 4800 }))
    expect(s.contracts.c1!.reads).toEqual([{ id: 'r1', appliedAt: NOW, engine: 'claude', readAt: '2026-12-06T11:59:00.000Z', ms: 4800 }])
  })

  it('the same read id again moves it to the end without a duplicate', () => {
    let s = stateWith(contract('c1'))
    for (const id of ['r1', 'r2', 'r1']) s = apply(s, link('c1', id))
    expect(s.contracts.c1!.reads!.map((r) => r.id)).toEqual(['r2', 'r1'])
  })

  it('keeps at most MAX_CONTRACT_READS (10), dropping the oldest', () => {
    let s = stateWith(contract('c1'))
    for (let i = 0; i < MAX_CONTRACT_READS + 3; i++) s = apply(s, link('c1', `r${i}`))
    const ids = s.contracts.c1!.reads!.map((r) => r.id)
    expect(ids).toHaveLength(10)
    expect(ids[0]).toBe('r3')
    expect(ids[9]).toBe('r12')
  })

  it('an unknown contract fails', () => {
    const r = applyCommand(stateWith(), link('x', 'r1'), ref, NOW)
    expect(r).toEqual({ ok: false, error: 'unknown contract x' })
  })

  it('a contract bound by contract.accepted keeps its reads', () => {
    const scanned = contract('read-R1', { title: 'Endgame > Ruin Station', reward: 5, acceptedAt: '2026-12-06T11:00:00.000Z' })
    let s = apply(stateWith(scanned), link('read-R1', 'r1'))
    s = apply(s, { type: 'contract.accepted', origin: 'log', id: 'm1', title: 'Endgame > Ruin Station', acceptedAt: '2026-12-06T11:30:00.000Z', rawPickup: null, reward: 5 })
    expect(Object.keys(s.contracts)).toEqual(['m1'])
    expect(s.contracts.m1!.boundFrom).toBe('read-R1')
    expect(s.contracts.m1!.reads).toEqual([{ id: 'r1', appliedAt: NOW }])
  })
})

describe('readLinkTargets', () => {
  const state = stateWith(contract('A'), contract('B'))
  const targets = (...cmds: Command[]): string[] => readLinkTargets(cmds, state)

  it('names the contract each writing command touches', () => {
    expect(targets({ type: 'contract.manual', origin: 'user', contract: { ...contract('N'), objectives: [] } })).toEqual(['N'])
    expect(targets({ type: 'field.edit', origin: 'user', contractId: 'A', objectiveId: null, field: 'reward', value: 1 })).toEqual(['A'])
    expect(targets({ type: 'contract.restore', origin: 'user', id: 'B' })).toEqual(['B'])
    expect(targets({ type: 'leg.add', origin: 'user', objectiveId: 'B:0', location: null })).toEqual(['B'])
    expect(targets({ type: 'leg.setLocation', origin: 'user', objectiveId: 'A:0', legId: 'A:0~p0', location: null })).toEqual(['A'])
    expect(targets({ type: 'leg.setScu', origin: 'user', objectiveId: 'B:0', legId: 'B:0~p0', scu: 4 })).toEqual(['B'])
  })

  it('names nothing for cargo and end commands, nor for an unknown objective', () => {
    expect(targets({ type: 'cargo.pickedUp', origin: 'user', objectiveId: 'A:0', scu: 4 })).toEqual([])
    expect(targets({ type: 'cargo.delivered', origin: 'user', objectiveId: 'A:0', scu: 4 })).toEqual([])
    expect(targets({ type: 'contract.ended', origin: 'user', id: 'A', status: 'completed' })).toEqual([])
    expect(targets({ type: 'leg.setScu', origin: 'user', objectiveId: 'nope:0', legId: 'l', scu: 4 })).toEqual([])
  })

  it('collapses duplicates and keeps the order of first mention', () => {
    expect(
      targets(
        { type: 'contract.restore', origin: 'user', id: 'B' },
        { type: 'field.edit', origin: 'user', contractId: 'A', objectiveId: null, field: 'reward', value: 1 },
        { type: 'leg.setScu', origin: 'user', objectiveId: 'B:0', legId: 'B:0~p0', scu: 4 },
        { type: 'field.edit', origin: 'user', contractId: 'A', objectiveId: null, field: 'title', value: 'x' }
      )
    ).toEqual(['B', 'A'])
  })
})
