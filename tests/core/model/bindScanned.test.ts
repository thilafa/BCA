// Polish 3 fix round 1 (I4): the log's newly accepted contract binds to the contract a scan already added.
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { loadReferenceData } from '@core/data/load'
import { applyCommand, MAY_DUPLICATE_SCAN, type Command, type ManualContract } from '@core/model/commands'
import { emptyState, type AppState } from '@core/model/types'

const ref = loadReferenceData(resolve(__dirname, '../../../data/reference'))
const NOW = '2026-11-27T12:00:00.000Z'
const idOf = (name: string): string => ref.locations.find((l) => l.name === name)!.id

const run = (state: AppState, ...cmds: Command[]): AppState =>
  cmds.reduce((s, c) => {
    const r = applyCommand(s, c, ref, NOW)
    if (!r.ok) throw new Error(r.error)
    return r.state
  }, state)

/** what auto-add (or the review's APPLY) sends for a scanned offer */
const scanned = (id: string, over: Partial<ManualContract> = {}): Command => ({
  type: 'contract.manual',
  origin: 'user',
  contract: {
    id,
    title: 'Endgame, Gaslight > Ruin Station | Senior - L',
    status: 'active',
    origin: 'user',
    acceptedAt: '2026-11-27T11:00:00.000Z',
    reward: 1268250,
    maxBoxSize: 32,
    objectives: [
      {
        id: `${id}:0`,
        commodity: 'Carbon',
        rawCommodity: 'Carbon',
        scuTotal: 556,
        pickups: [
          { id: `${id}:0~p0`, location: idOf('Endgame'), rawLocation: 'Endgame', scu: null, source: 'reader' },
          { id: `${id}:0~p1`, location: idOf('Gaslight'), rawLocation: 'Gaslight', scu: null, source: 'reader' }
        ],
        destination: idOf('Ruin Station'),
        rawDestination: 'Ruin Station'
      }
    ],
    rawPickup: 'Endgame',
    provenance: {},
    conflicts: [],
    ...over
  }
})
const accepted = (over: Partial<Extract<Command, { type: 'contract.accepted' }>> = {}): Command => ({
  type: 'contract.accepted',
  origin: 'log',
  id: 'm1',
  title: 'Endgame, Gaslight > Ruin Station',
  acceptedAt: '2026-11-27T11:30:00.000Z',
  rawPickup: 'Endgame',
  ...over
})
const objectiveFromLog = (scuTotal: number): Command => ({
  type: 'objective.added',
  origin: 'log',
  contractId: 'm1',
  commodity: 'Carbon',
  scuTotal,
  rawDestination: 'Ruin Station above Pyro VI',
  logIndex: 0
})

describe('contract.accepted binds a scanned contract', () => {
  it('scan, then accept: one contract, now the mission, keeping the read values', () => {
    const s = run(emptyState(), scanned('read-R1'), accepted(), objectiveFromLog(556))
    expect(Object.keys(s.contracts)).toEqual(['m1'])
    const c = s.contracts.m1!
    expect(c).toMatchObject({ id: 'm1', origin: 'log', boundFrom: 'read-R1', title: 'Endgame, Gaslight > Ruin Station | Senior - L', reward: 1268250, maxBoxSize: 32 })
    // the log's objective is the scanned one, not a second
    expect(c.objectives).toHaveLength(1)
    expect(c.objectives[0]).toMatchObject({ id: 'read-R1:0', commodity: 'Carbon', scuTotal: 556, logIndex: 0 })
    expect(c.objectives[0]!.pickups.map((l) => l.location)).toEqual([idOf('Endgame'), idOf('Gaslight')])
    expect(c.conflicts).toEqual([])
    // later log events reach it
    const ended = run(s, { type: 'contract.ended', origin: 'log', id: 'm1', status: 'completed' })
    expect(ended.contracts.m1!.status).toBe('completed')
  })

  it('a log value that contradicts the read is a conflict, the read value stays', () => {
    const s = run(emptyState(), scanned('read-R1'), accepted(), objectiveFromLog(600))
    const c = s.contracts.m1!
    expect(c.objectives).toHaveLength(1)
    expect(c.objectives[0]!.scuTotal).toBe(556)
    expect(c.conflicts).toEqual([expect.objectContaining({ path: 'objectives.read-R1:0.scuTotal', current: 556, incoming: 600, origin: 'log' })])
  })

  it('two scanned candidates: a new contract with a note, nothing bound', () => {
    const s = run(emptyState(), scanned('read-R1'), scanned('read-R2'), accepted())
    expect(Object.keys(s.contracts).sort()).toEqual(['m1', 'read-R1', 'read-R2'])
    expect(s.contracts.m1).toMatchObject({ origin: 'log', notes: [MAY_DUPLICATE_SCAN] })
    expect(s.contracts.m1!.boundFrom).toBeUndefined()
  })

  it('the same title with another reward is not the same contract', () => {
    const s = run(emptyState(), scanned('read-R1'), accepted({ reward: 999 }))
    expect(Object.keys(s.contracts).sort()).toEqual(['m1', 'read-R1'])
    expect(s.contracts.m1!.notes).toBeUndefined()
    // with no reward on either side the title decides
    expect(Object.keys(run(emptyState(), scanned('read-R1', { reward: null }), accepted({ reward: 999 })).contracts)).toEqual(['m1'])
  })

  it('never binds an old, ended, log-made or already bound contract', () => {
    const old = run(emptyState(), scanned('read-R1', { acceptedAt: '2026-11-26T10:00:00.000Z' }), accepted())
    expect(Object.keys(old.contracts).sort()).toEqual(['m1', 'read-R1'])
    const ended = run(emptyState(), scanned('read-R1'), { type: 'contract.ended', origin: 'user', id: 'read-R1', status: 'abandoned' }, accepted())
    expect(Object.keys(ended.contracts).sort()).toEqual(['m1', 'read-R1'])
    const bound = run(emptyState(), scanned('read-R1'), accepted(), accepted({ id: 'm2' }))
    expect(Object.keys(bound.contracts).sort()).toEqual(['m1', 'm2'])
    // a replayed accept of a known mission changes nothing
    const once = run(emptyState(), scanned('read-R1'), accepted())
    expect(run(once, accepted())).toBe(once)
  })
})
