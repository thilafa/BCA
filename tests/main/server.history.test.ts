// Polish 4 fix round 1 (I5, I3): what snapshots carry of the history (a summary of every run, recent runs in full),
// the history.run request for one run's detail, and whether the archive is still what UNDO reverts.
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import WebSocket from 'ws'
import { loadReferenceData } from '@core/data/load'
import { runSummary } from '@core/model/run'
import { Store } from '@core/model/store'
import { emptyState, type ArchivedRun } from '@core/model/types'
import { DEFAULT_COSTS } from '@core/plan/travel'
import type { ClientMsg, ServerMsg } from '@shared/protocol'
import { createDefaultSettings } from '../../src/main/settings'
import { startServer, type ServerHandle } from '../../src/main/server'

const ref = loadReferenceData(resolve(__dirname, '../../data/reference'))
const NOW = Date.parse('2026-11-27T12:00:00.000Z')
const DAY = 86_400_000

/** a heavy archived run (30 stops, 15 contracts) that ended `daysAgo` days before NOW */
function heavyRun(i: number, daysAgo: number): ArchivedRun {
  const end = new Date(NOW - daysAgo * DAY).toISOString()
  const start = new Date(NOW - daysAgo * DAY - 3_600_000).toISOString()
  return {
    id: `run-${i}`, startedAt: start, endedAt: end, systems: ['stanton', 'pyro'],
    stops: Array.from({ length: 30 }, (_, k) => ({ place: `place-${k}`, at: start, cargo: [{ contractId: `c-${i}-${k}`, side: 'drop' as const, scu: 32, boxes: 2 }], leg: { jumpsGm: [12.3456, 7.89], gateways: 1 } })),
    contracts: Array.from({ length: 15 }, (_, k) => ({
      id: `c-${i}-${k}-0123456789abcdef`, title: 'A long hauling contract title with several words', status: 'completed' as const, reward: 123_456, awarded: { amount: 123_456, at: end },
      acceptedAt: start, endedAt: end, objectives: [{ commodity: 'Agricium', scu: 64, delivered: 64, pickups: ['a', 'b'], destination: 'c' }]
    })),
    totals: { earned: 1_851_840, earnedEstimated: 0, scu: 960, boxes: 60, ms: 3_600_000, gm: 606, stops: 30, contracts: 15 }
  }
}

let dir = ''
let server: ServerHandle | null = null
const sockets: WebSocket[] = []
afterEach(async () => {
  for (const ws of sockets.splice(0)) ws.terminate()
  await server?.close()
  server = null
  if (dir) rmSync(dir, { recursive: true, force: true })
})

async function open(store: Store, startedAt = new Date(NOW - 3_600_000).toISOString()): Promise<{ messages: ServerMsg[]; send: (m: ClientMsg) => void; waitFor: <T extends ServerMsg['type']>(t: T, n?: number) => Promise<Extract<ServerMsg, { type: T }>> }> {
  dir = mkdtempSync(join(tmpdir(), 'bca-server-history-'))
  writeFileSync(join(dir, 'index.html'), '<html></html>')
  server = await startServer({ store, ref, settings: () => createDefaultSettings(), staticDir: dir, onSettings: async () => {}, onResync: () => {}, port: 0, now: () => NOW, startedAt })
  const ws = new WebSocket(`ws://127.0.0.1:${server.port}/ws`)
  sockets.push(ws)
  const messages: ServerMsg[] = []
  ws.on('message', (d) => messages.push(JSON.parse(d.toString()) as ServerMsg))
  await new Promise<void>((res, rej) => (ws.once('open', () => res()), ws.once('error', rej)))
  const waitFor = async <T extends ServerMsg['type']>(type: T, n = 1): Promise<Extract<ServerMsg, { type: T }>> => {
    const end = Date.now() + 2000
    while (messages.filter((m) => m.type === type).length < n) {
      if (Date.now() > end) throw new Error(`timed out waiting for ${type}`)
      await new Promise((r) => setTimeout(r, 5))
    }
    return messages.filter((m) => m.type === type)[n - 1] as Extract<ServerMsg, { type: T }>
  }
  return { messages, send: (m) => ws.send(JSON.stringify(m)), waitFor }
}

describe('snapshots and the history', () => {
  it('carry a summary of every run and only the recent runs in full; stay bounded with 100 heavy runs', async () => {
    const history = Array.from({ length: 100 }, (_, i) => heavyRun(i, 99 - i))
    const store = new Store({ ...emptyState(), history }, ref, DEFAULT_COSTS)
    const c = await open(store)
    const snap = await c.waitFor('snapshot')
    expect(snap.historyIndex).toEqual(history.map(runSummary))
    // ended within the last 36 h: the runs of today and yesterday
    expect(snap.state.history.map((r) => r.id)).toEqual(['run-98', 'run-99'])
    const historyBytes = JSON.stringify({ h: snap.state.history, i: snap.historyIndex }).length
    expect(historyBytes).toBeLessThan(60_000)
    expect(historyBytes).toBeLessThan(JSON.stringify(history).length / 10)
  })

  it('history.run answers one run in full; an unknown id gets null', async () => {
    const history = [heavyRun(0, 30), heavyRun(1, 20)]
    const store = new Store({ ...emptyState(), history }, ref, DEFAULT_COSTS)
    const c = await open(store)
    await c.waitFor('snapshot')
    c.send({ type: 'history.run', requestId: 'h1', id: 'run-0' })
    expect(await c.waitFor('history.run')).toEqual({ type: 'history.run', requestId: 'h1', run: history[0] })
    c.send({ type: 'history.run', requestId: 'h2', id: 'nope' })
    expect(await c.waitFor('history.run', 2)).toEqual({ type: 'history.run', requestId: 'h2', run: null })
  })

  it('the planned-route snapshots (Run.plans, reader-asks §6) stay on the PC: neither a snapshot nor history.run carries them', async () => {
    const plans = [{ at: new Date(NOW).toISOString(), start: 'a', stops: [{ place: 'p', pick: [], drop: [{ contractId: 'X', scu: 8 }] }] }]
    const recent = { ...heavyRun(0, 0), plans }
    const run = { id: 'r', startedAt: new Date(NOW).toISOString(), stops: [], contractIds: [], origin: null, plans }
    const store = new Store({ ...emptyState(), history: [recent], run }, ref, DEFAULT_COSTS)
    const c = await open(store)
    const snap = await c.waitFor('snapshot')
    expect(snap.state.run).toEqual({ id: 'r', startedAt: run.startedAt, stops: [], contractIds: [], origin: null })
    expect(snap.state.history).toEqual([heavyRun(0, 0)])
    c.send({ type: 'history.run', requestId: 'h1', id: 'run-0' })
    expect(await c.waitFor('history.run')).toEqual({ type: 'history.run', requestId: 'h1', run: heavyRun(0, 0) })
    // the store keeps them
    expect(store.state.run!.plans).toEqual(plans)
    expect(store.state.history[0]!.plans).toEqual(plans)
  })

  it('says whether the archive is still the latest user command (its banner UNDO)', async () => {
    const store = new Store(emptyState(), ref, DEFAULT_COSTS)
    const a = ref.locations[0]!.id
    store.dispatchAll([
      { type: 'contract.manual', origin: 'user', contract: { id: 'K', title: 'K', status: 'active', origin: 'user', acceptedAt: new Date(NOW).toISOString(), reward: 1, maxBoxSize: null, objectives: [{ id: 'K:0', commodity: 'Iron', rawCommodity: 'Iron', scuTotal: 8, destination: a, rawDestination: null }], provenance: {}, conflicts: [] } },
      { type: 'contract.ended', origin: 'user', id: 'K', status: 'completed' }
    ])
    const c = await open(store)
    expect((await c.waitFor('snapshot')).undoableArchive).toBe(false)
    c.send({ type: 'command', requestId: 'a1', command: { type: 'run.archive', origin: 'user' } })
    expect((await c.waitFor('snapshot', 2)).undoableArchive).toBe(true)
    c.send({ type: 'command', requestId: 'a2', command: { type: 'location.setCurrent', origin: 'user', id: a } })
    expect((await c.waitFor('snapshot', 3)).undoableArchive).toBe(false)
  })
})
