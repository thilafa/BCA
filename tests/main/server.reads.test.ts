// LAN capture §4: applying a read links it to the contracts its batch wrote to, inside that batch (UNDO takes it back).
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import WebSocket from 'ws'
import { loadReferenceData } from '@core/data/load'
import type { Command } from '@core/model/commands'
import { Store } from '@core/model/store'
import { emptyState, type Contract } from '@core/model/types'
import { DEFAULT_COSTS } from '@core/plan/travel'
import type { ReadResult } from '@core/reader/types'
import type { ClientMsg, ServerMsg } from '@shared/protocol'
import { createDefaultSettings, type Settings } from '../../src/main/settings'
import { startServer, type ServerHandle } from '../../src/main/server'

const ref = loadReferenceData(resolve(__dirname, '../../data/reference'))
const AT = '2026-12-06T10:00:00.000Z'

const accept: Command = { type: 'contract.accepted', origin: 'user', id: 'c1', title: 'Haul', acceptedAt: '2026-12-06T09:00:00Z', rawPickup: 'Area 18' }
const editReward: Command = { type: 'field.edit', origin: 'user', contractId: 'c1', objectiveId: null, field: 'reward', value: 5000 }

let dir: string
let store: Store
let settings: Settings
let server: ServerHandle
let sockets: WebSocket[]
/** the result the next read gives */
let nextResult: ReadResult

const readResult = (over: Partial<ReadResult> = {}): ReadResult => ({
  id: 'r1',
  at: AT,
  engine: 'claude',
  model: null,
  ms: 40,
  fields: { title: 'Haul', reward: 5000, maxBoxSize: null, objectives: [], uncertain: [] },
  matchedContractId: null,
  ...over
})

async function until(cond: () => boolean, ms = 2000): Promise<void> {
  const end = Date.now() + ms
  while (!cond()) {
    if (Date.now() > end) throw new Error('timed out waiting for condition')
    await new Promise((r) => setTimeout(r, 5))
  }
}

/** one client: sends a message and waits for the ack naming its requestId */
async function open(): Promise<(msg: ClientMsg) => Promise<Extract<ServerMsg, { type: 'ack' }>>> {
  const ws = new WebSocket(`ws://127.0.0.1:${server.port}/ws`)
  sockets.push(ws)
  const messages: ServerMsg[] = []
  ws.on('message', (d) => messages.push(JSON.parse(d.toString()) as ServerMsg))
  await new Promise<void>((res, rej) => {
    ws.once('open', () => res())
    ws.once('error', rej)
  })
  await until(() => messages.some((m) => m.type === 'snapshot'))
  return async (msg) => {
    ws.send(JSON.stringify(msg))
    const ack = (): Extract<ServerMsg, { type: 'ack' }> | undefined =>
      messages.find((m): m is Extract<ServerMsg, { type: 'ack' }> => m.type === 'ack' && m.requestId === msg.requestId)
    await until(() => ack() !== undefined)
    return ack()!
  }
}

/** the server reads a screen (result `over`), as a CAPTURE does */
async function read(send: Awaited<ReturnType<typeof open>>, over: Partial<ReadResult> = {}): Promise<void> {
  nextResult = readResult(over)
  expect(await send({ type: 'read.request', requestId: `q-${nextResult.id}` })).toMatchObject({ ok: true, readId: nextResult.id })
}

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'bca-server-reads-'))
  writeFileSync(join(dir, 'index.html'), '<html>spa</html>')
  sockets = []
  store = new Store(emptyState(), ref, DEFAULT_COSTS)
  settings = createDefaultSettings()
  nextResult = readResult()
  server = await startServer({
    store,
    ref,
    settings: () => settings,
    staticDir: dir,
    onSettings: async () => {},
    onResync: () => {},
    port: 0,
    onCapture: async () => ({ shot: 'png' }),
    onReadShot: async () => ({ result: nextResult })
  })
})
afterEach(async () => {
  for (const ws of sockets) ws.terminate()
  await server.close()
  rmSync(dir, { recursive: true, force: true })
})

describe('applying a read links it to its contracts', () => {
  it('a Quick Fix APPLY with readId links the read to the contract it edits, with engine and ms', async () => {
    store.dispatchAll([accept])
    const send = await open()
    await read(send)
    expect(await send({ type: 'batch', requestId: 'b1', commands: [editReward], readId: 'r1' })).toEqual({ type: 'ack', requestId: 'b1', ok: true })
    const c = store.state.contracts.c1!
    expect(c.reward).toBe(5000)
    expect(c.reads).toEqual([{ id: 'r1', engine: 'claude', readAt: AT, ms: 40, appliedAt: c.provenance.reward!.at }])
  })

  it('an auto-added clean read (contract.manual) links to the new contract', async () => {
    const send = await open()
    await read(send, { id: 'auto-1', engine: 'paddle', ms: 900 })
    const contract: Contract = {
      id: 'read-auto-1', title: 'Haul', status: 'active', origin: 'reader', acceptedAt: AT, reward: 5000, maxBoxSize: null,
      objectives: [], provenance: {}, conflicts: []
    }
    const ack = await send({ type: 'batch', requestId: 'b1', commands: [{ type: 'contract.manual', origin: 'user', contract }], readId: 'auto-1', auto: true })
    expect(ack).toEqual({ type: 'ack', requestId: 'b1', ok: true })
    expect(store.state.contracts['read-auto-1']!.reads).toEqual([{ id: 'auto-1', engine: 'paddle', readAt: AT, ms: 900, appliedAt: expect.any(String) }])
  })

  it('a fill APPLY links to its target', async () => {
    store.dispatchAll([accept])
    const send = await open()
    await read(send, { id: 'fill-1', target: { contractId: 'c1', mode: 'fill' } })
    const fill: Command[] = [
      { type: 'objective.added', origin: 'user', contractId: 'c1', commodity: 'Agricium', scuTotal: 8, rawDestination: 'Area 18' },
      { type: 'field.edit', origin: 'user', contractId: 'c1', objectiveId: 'c1:0', field: 'destination', value: ref.locations.find((l) => l.name === 'Area18')!.id }
    ]
    const ack = await send({ type: 'batch', requestId: 'b1', commands: fill, readId: 'fill-1' })
    expect(ack).toMatchObject({ ok: true })
    expect(store.state.contracts.c1!.reads?.map((r) => r.id)).toEqual(['fill-1'])
  })

  it("a freight read's batch links nothing", async () => {
    store.dispatchAll([accept])
    const send = await open()
    await read(send, { id: 'fr-1', freight: { tiles: [] } as never })
    expect(await send({ type: 'batch', requestId: 'b1', commands: [editReward], readId: 'fr-1' })).toMatchObject({ ok: true })
    expect(store.state.contracts.c1!.reward).toBe(5000)
    expect(store.state.contracts.c1!.reads).toBeUndefined()
  })

  it('UNDO of the apply removes the link', async () => {
    store.dispatchAll([accept])
    const send = await open()
    await read(send)
    await send({ type: 'batch', requestId: 'b1', commands: [editReward], readId: 'r1' })
    expect(store.state.contracts.c1!.reads).toHaveLength(1)
    expect(await send({ type: 'undo', requestId: 'u1' })).toMatchObject({ ok: true })
    expect(store.state.contracts.c1!.reads).toBeUndefined()
    expect(store.state.contracts.c1!.reward).not.toBe(5000)
  })

  it('undo(readId) then a second apply links once', async () => {
    store.dispatchAll([accept])
    const send = await open()
    await read(send)
    await send({ type: 'batch', requestId: 'b1', commands: [editReward], readId: 'r1' })
    expect(await send({ type: 'undo', requestId: 'u1', readId: 'r1' })).toMatchObject({ ok: true })
    expect(store.state.contracts.c1!.reads).toBeUndefined()
    expect(await send({ type: 'batch', requestId: 'b2', commands: [editReward], readId: 'r1' })).toMatchObject({ ok: true })
    expect(store.state.contracts.c1!.reads?.map((r) => r.id)).toEqual(['r1'])
  })

  it('a readId the server never saw links with id only', async () => {
    store.dispatchAll([accept])
    const send = await open()
    expect(await send({ type: 'batch', requestId: 'b1', commands: [editReward], readId: 'old-read-7' })).toMatchObject({ ok: true })
    expect(store.state.contracts.c1!.reads).toEqual([{ id: 'old-read-7', appliedAt: expect.any(String) }])
  })

  it('a readId with a slash is refused', async () => {
    store.dispatchAll([accept])
    const send = await open()
    expect(await send({ type: 'batch', requestId: 'b1', commands: [editReward], readId: '../r1' })).toEqual({
      type: 'ack',
      requestId: 'b1',
      ok: false,
      error: 'readId must be letters, digits and dashes'
    })
    expect(store.state.contracts.c1!.reward).not.toBe(5000)
    expect(store.state.contracts.c1!.reads).toBeUndefined()
  })
})
