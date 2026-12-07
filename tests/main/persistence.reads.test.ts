// LAN capture §4: Contract.reads survive a load; malformed entries are dropped.
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { emptyState, MAX_CONTRACT_READS, type Contract } from '@core/model/types'
import { loadState } from '../../src/main/persistence'
import { objective } from '../builders'

const ISO = '2026-12-06T12:00:00.000Z'
let dir = ''
let file = ''
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'bca-persist-reads-'))
  file = join(dir, 'state.json')
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

const contract = (id: string, extra: Record<string, unknown> = {}): Contract =>
  ({ id, title: id, status: 'active', origin: 'user', acceptedAt: ISO, reward: 1, maxBoxSize: null, objectives: [objective({ id: `${id}:0`, scuTotal: 8 })], provenance: {}, conflicts: [], ...extra }) as Contract

describe('loadState: Contract.reads', () => {
  it('drops malformed entries and keeps the good ones', () => {
    const reads = [{ id: 'ok', appliedAt: ISO, engine: 'paddle', ms: 3, junk: 1 }, { id: 5 }, 'x', { id: 'bad id!', appliedAt: ISO }, { id: 'late', appliedAt: 'nope' }]
    writeFileSync(file, JSON.stringify({ ...emptyState(), contracts: { c1: contract('c1', { reads }) } }))
    expect(loadState(file, ISO).contracts.c1!.reads).toEqual([{ id: 'ok', appliedAt: ISO, engine: 'paddle', ms: 3 }])
  })

  it('a contract with no surviving reads, or none, loads without the key', () => {
    writeFileSync(file, JSON.stringify({ ...emptyState(), contracts: { c1: contract('c1', { reads: [{ id: 5 }] }), c2: contract('c2') } }))
    const loaded = loadState(file, ISO)
    expect('reads' in loaded.contracts.c1!).toBe(false)
    expect('reads' in loaded.contracts.c2!).toBe(false)
  })

  it('keeps at most MAX_CONTRACT_READS, the newest (the reducer appends, so the last ones)', () => {
    const reads = Array.from({ length: MAX_CONTRACT_READS + 3 }, (_, i) => ({ id: `r${i}`, appliedAt: ISO }))
    writeFileSync(file, JSON.stringify({ ...emptyState(), contracts: { c1: contract('c1', { reads }) } }))
    const kept = loadState(file, ISO).contracts.c1!.reads!
    expect(kept).toHaveLength(MAX_CONTRACT_READS)
    expect(kept[0]!.id).toBe('r3')
    expect(kept.at(-1)!.id).toBe(`r${MAX_CONTRACT_READS + 2}`)
  })
})
