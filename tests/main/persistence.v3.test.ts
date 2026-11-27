import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { withLocationColors } from '../../src/core/model/locationColors'
import { emptyState, type AppState } from '../../src/core/model/types'
import { loadState, saveState } from '../../src/main/persistence'
import { objective } from '../builders'

/** a Plan 2/3 state file written mid-run (aboard, delivered, a confirmed spot, a pin, a pickup conflict) */
const V2_FIXTURE = resolve(__dirname, '../fixtures/state/v2-mid-run.json')

let dir = ''
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'bca-persist-v3-'))
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

describe('state v2 → v3 (and on to v4)', () => {
  it('loads a v2 file as v3 with one single leg per objective and the cargo untouched', () => {
    const v2 = JSON.parse(readFileSync(V2_FIXTURE, 'utf8'))
    const file = join(dir, 'state.json')
    writeFileSync(file, JSON.stringify(v2))
    const s = loadState(file)
    expect(existsSync(file + '.bad')).toBe(false)
    expect(s.version).toBe(4)
    expect(s.aboard).toEqual(v2.aboard)
    expect(s.delivered).toEqual(v2.delivered)
    expect(s.boxPlacements).toEqual(v2.boxPlacements)
    expect(s.boxPins).toEqual(v2.boxPins)
    expect(Object.keys(s.boxPlacements).length).toBeGreaterThan(0)
    expect(Object.keys(s.boxPins).length).toBeGreaterThan(0)
    expect(s.boxOffGrid).toEqual([])
    for (const [cid, c] of Object.entries(s.contracts)) {
      c.objectives.forEach((o, i) => {
        const old = v2.contracts[cid].objectives[i]
        expect(o).not.toHaveProperty('pickup')
        expect(o).not.toHaveProperty('rawPickup')
        expect(o.pickups).toEqual([{ id: `${o.id}~p0`, location: old.pickup, rawLocation: old.rawPickup, scu: o.scuTotal, source: 'single' }])
        const moved = (v2.aboard[o.id] ?? 0) + (v2.delivered[o.id] ?? 0)
        expect(s.collected[`${o.id}~p0`] ?? 0).toBe(moved)
      })
    }
    expect(Object.values(s.collected).some((n) => n > 0)).toBe(true)
  })

  it('moves pickup provenance and conflicts onto the leg location path', () => {
    const v2 = JSON.parse(readFileSync(V2_FIXTURE, 'utf8'))
    const file = join(dir, 'state.json')
    writeFileSync(file, JSON.stringify(v2))
    const b = loadState(file).contracts.B!
    expect(b.provenance['objectives.B:0.pickup']).toBeUndefined()
    expect(b.provenance['objectives.B:0.pickups.B:0~p0.location']).toEqual(v2.contracts.B.provenance['objectives.B:0.pickup'])
    expect(b.conflicts.map((c) => c.path)).toEqual(['objectives.B:0.pickups.B:0~p0.location'])
  })

  it('a v1 file goes straight to v4', () => {
    const file = join(dir, 'state.json')
    const { boxPlacements: _p, boxPins: _q, collected: _c, boxOffGrid: _o, ...v1 } = { ...emptyState(), aboard: { o1: 4 }, shipName: 'X' }
    writeFileSync(file, JSON.stringify({ ...v1, version: 1 }))
    const now = '2026-11-27T10:00:00.000Z'
    const run = { id: `run-${now}`, startedAt: now, stops: [], contractIds: [], origin: null }
    expect(loadState(file, now)).toEqual({ ...emptyState(), aboard: { o1: 4 }, shipName: 'X', run })
  })
})

describe('state v3', () => {
  it('round-trips unknown legs, collected and off-grid toggles losslessly', async () => {
    const file = join(dir, 'state.json')
    const o = objective({
      id: 'c:0',
      scuTotal: 300,
      destination: 'ruin',
      pickups: [
        { id: 'c:0~p0', location: 'a', rawLocation: 'A', scu: 150, source: 'log' },
        { id: 'c:0~p1', location: null, rawLocation: null, scu: null, source: 'log' },
        { id: 'c:0~u0', location: 'b', rawLocation: null, scu: null, source: 'user' }
      ]
    })
    const s: AppState = withLocationColors({
      ...emptyState(),
      contracts: {
        c: {
          id: 'c', title: 'Three pickups', status: 'active', origin: 'log', acceptedAt: '2026-11-26T09:00:00Z', reward: null, maxBoxSize: null,
          objectives: [o], provenance: { 'objectives.c:0.pickups.c:0~p0.scu': { origin: 'user', at: '2026-11-26T09:10:00Z' } }, conflicts: []
        }
      },
      aboard: { 'c:0': 150 },
      collected: { 'c:0~p0': 150 },
      boxOffGrid: ['c:0#0', 'c:0#3']
    })
    await saveState(file, s)
    expect(loadState(file)).toEqual(s)
  })

  it('an unknown later version is still treated as corrupt', () => {
    const file = join(dir, 'state.json')
    writeFileSync(file, JSON.stringify({ ...emptyState(), version: 5 }))
    expect(loadState(file)).toEqual(emptyState())
    expect(existsSync(file + '.bad')).toBe(true)
  })
})
