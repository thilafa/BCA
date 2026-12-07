// LAN capture §4: captures served by read id from the authenticated route, REPORT READ from any paired device, and the
// captures folder opened from this PC only. PNG bytes are made here; no real screenshot is ever used.
import * as http from 'node:http'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { networkInterfaces, tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import WebSocket from 'ws'
import { loadReferenceData } from '@core/data/load'
import type { Command } from '@core/model/commands'
import { Store } from '@core/model/store'
import { emptyState } from '@core/model/types'
import { DEFAULT_COSTS } from '@core/plan/travel'
import type { ReadResult } from '@core/reader/types'
import { CAPTURE_NOT_KEPT, CAPTURES_FOLDER_LOCAL_ONLY, READ_TARGET_UNKNOWN, type ClientMsg, type ServerMsg } from '@shared/protocol'
import { createCaptureStore, type CaptureStore } from '../../src/main/reader/captureStore'
import { createDefaultSettings, type Settings } from '../../src/main/settings'
import { pickLanAddress, startServer, type ServerHandle, type ServerOptions } from '../../src/main/server'

const ref = loadReferenceData(resolve(__dirname, '../../data/reference'))
const TOKEN = 'tok-captures-1'
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3])
const accept: Command = { type: 'contract.accepted', origin: 'user', id: 'c1', title: 'Haul', acceptedAt: '2026-12-06T09:00:00Z', rawPickup: 'Area 18' }

const readResult = (id: string): ReadResult => ({
  id,
  at: '2026-12-06T10:00:00.000Z',
  engine: 'paddle',
  model: null,
  ms: 12,
  fields: { title: 'Haul', reward: 5000, maxBoxSize: null, objectives: [], uncertain: [] },
  matchedContractId: null
})

let dir: string
/** outside the static folder, as userData/captures is */
let capDir: string
let store: Store
let settings: Settings
let captures: CaptureStore
let server: ServerHandle
let sockets: Client[]
let openFolder: ReturnType<typeof vi.fn<() => Promise<void>>>

class Client {
  readonly messages: ServerMsg[] = []
  private constructor(readonly ws: WebSocket) {
    ws.on('message', (d) => this.messages.push(JSON.parse(d.toString()) as ServerMsg))
  }
  static async open(port: number, o: { host?: string; query?: string } = {}): Promise<Client> {
    const ws = new WebSocket(`ws://${o.host ?? '127.0.0.1'}:${port}/ws${o.query ?? ''}`)
    const c = new Client(ws)
    sockets.push(c)
    await new Promise<void>((res, rej) => {
      ws.once('open', () => res())
      ws.once('error', rej)
    })
    await until(() => c.messages.some((m) => m.type === 'status'))
    return c
  }
  async ack(msg: ClientMsg): Promise<Extract<ServerMsg, { type: 'ack' }>> {
    this.ws.send(JSON.stringify(msg))
    const find = () => this.messages.find((m): m is Extract<ServerMsg, { type: 'ack' }> => m.type === 'ack' && m.requestId === msg.requestId)
    await until(() => find() !== undefined)
    return find()!
  }
  statuses(): Extract<ServerMsg, { type: 'status' }>[] {
    return this.messages.filter((m): m is Extract<ServerMsg, { type: 'status' }> => m.type === 'status')
  }
}

async function until(cond: () => boolean, ms = 2000): Promise<void> {
  const end = Date.now() + ms
  while (!cond()) {
    if (Date.now() > end) throw new Error('timed out waiting for condition')
    await new Promise((r) => setTimeout(r, 5))
  }
}

function rawGet(host: string, port: number, path: string, headers: Record<string, string> = {}, method = 'GET'): Promise<{ status: number; headers: http.IncomingHttpHeaders; body: Buffer }> {
  return new Promise((res, rej) => {
    http
      .request({ host, port, path, headers, method }, (r) => {
        const chunks: Buffer[] = []
        r.on('data', (d: Buffer) => chunks.push(d))
        r.on('end', () => res({ status: r.statusCode ?? 0, headers: r.headers, body: Buffer.concat(chunks) }))
      })
      .on('error', rej)
      .end()
  })
}

const lanIp = (): string | null => pickLanAddress(networkInterfaces())

async function start(over: Partial<ServerOptions> = {}): Promise<void> {
  server = await startServer({
    store,
    ref,
    settings: () => settings,
    staticDir: dir,
    onSettings: async () => {},
    onResync: () => {},
    port: 0,
    captureFile: (id) => captures.file(id),
    onReadReport: (readId, contractId) => captures.report(readId, contractId, '2026-12-06T12:00:00.000Z'),
    getReportedReads: () => captures.reported(),
    onOpenCapturesFolder: openFolder,
    ...over
  })
}

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'bca-server-captures-'))
  writeFileSync(join(dir, 'index.html'), '<html>spa</html>')
  writeFileSync(join(dir, 'secret.png'), 'outside the captures folder')
  sockets = []
  store = new Store(emptyState(), ref, DEFAULT_COSTS)
  settings = createDefaultSettings()
  settings.lan.token = TOKEN
  capDir = mkdtempSync(join(tmpdir(), 'bca-captures-'))
  captures = createCaptureStore({ dir: capDir, enabled: () => true })
  await captures.save(PNG, readResult('r-1'))
  openFolder = vi.fn<() => Promise<void>>(async () => {})
  await start()
})
afterEach(async () => {
  for (const c of sockets) c.ws.terminate()
  await server.close()
  rmSync(dir, { recursive: true, force: true })
  rmSync(capDir, { recursive: true, force: true })
})

describe('GET /captures/<id>.png', () => {
  it('serves the capture to this PC, cached for good and never sniffed', async () => {
    const r = await rawGet('127.0.0.1', server.port, '/captures/r-1.png')
    expect(r.status).toBe(200)
    expect(new Uint8Array(r.body)).toEqual(PNG)
    expect(r.headers['content-type']).toBe('image/png')
    expect(r.headers['cache-control']).toBe('private, max-age=31536000, immutable')
    expect(r.headers['x-content-type-options']).toBe('nosniff')
    const head = await rawGet('127.0.0.1', server.port, '/captures/r-1.png', {}, 'HEAD')
    expect(head.status).toBe(200)
    expect(head.body.length).toBe(0)
    expect((await rawGet('127.0.0.1', server.port, '/captures/r-1.png', {}, 'POST')).status).toBe(405)
  })

  it('../ and %2e%2e ids are 404', async () => {
    for (const path of [
      '/captures/%2e%2e.png',
      '/captures/%2e%2e%2fsecret.png',
      '/captures/..%2fsecret.png',
      '/captures/..%5csecret.png',
      '/captures/%2E%2E%2F%2E%2E%2Fsecret.png',
      '/captures/r-1.read.json',
      '/captures/r-1',
      '/captures/sub/r-1.png'
    ]) {
      const r = await rawGet('127.0.0.1', server.port, path)
      expect(r.status, path).toBe(404)
      expect(r.body.toString(), path).not.toContain('outside')
    }
  })

  it('a missing capture is 404', async () => {
    expect((await rawGet('127.0.0.1', server.port, '/captures/never-taken.png')).status).toBe(404)
  })

  it('is 404 without a capture store', async () => {
    await server.close()
    await start({ captureFile: undefined })
    expect((await rawGet('127.0.0.1', server.port, '/captures/r-1.png')).status).toBe(404)
  })
})

describe('REPORT READ and the captures folder', () => {
  it('read.report of a contract that is gone acks READ_TARGET_UNKNOWN and writes nothing', async () => {
    const pc = await Client.open(server.port)
    expect(await pc.ack({ type: 'read.report', requestId: 'rr-1', readId: 'r-1', contractId: 'c1' })).toEqual({ type: 'ack', requestId: 'rr-1', ok: false, error: READ_TARGET_UNKNOWN })
    expect(captures.reported()).toEqual([])
  })

  it('read.report of a pruned capture acks CAPTURE NOT KEPT', async () => {
    store.dispatchAll([accept])
    const pc = await Client.open(server.port)
    expect(await pc.ack({ type: 'read.report', requestId: 'rr-1', readId: 'pruned-1', contractId: 'c1' })).toEqual({ type: 'ack', requestId: 'rr-1', ok: false, error: CAPTURE_NOT_KEPT })
    expect(CAPTURE_NOT_KEPT).toBe('CAPTURE NOT KEPT')
  })

  it('read.report refuses a malformed message', async () => {
    store.dispatchAll([accept])
    const pc = await Client.open(server.port)
    const ack = await pc.ack({ type: 'read.report', requestId: 'rr-1', readId: 7, contractId: 'c1' } as unknown as ClientMsg)
    expect(ack).toMatchObject({ ok: false })
    expect(captures.reported()).toEqual([])
  })

  it('captures.openFolder from this PC opens the folder', async () => {
    const pc = await Client.open(server.port)
    expect(await pc.ack({ type: 'captures.openFolder', requestId: 'of-1' })).toEqual({ type: 'ack', requestId: 'of-1', ok: true })
    expect(openFolder).toHaveBeenCalledTimes(1)
  })
})

describe.skipIf(!lanIp())('captures from a tablet', () => {
  const ip = lanIp()!
  beforeEach(async () => {
    await server.close()
    settings = { ...settings, lan: { ...settings.lan, enabled: true, https: false } }
    await start()
  })

  it('a paired tablet gets /captures/<id>.png', async () => {
    const r = await rawGet(ip, server.port, '/captures/r-1.png', { Cookie: `bca_token=${TOKEN}` })
    expect(r.status).toBe(200)
    expect(new Uint8Array(r.body)).toEqual(PNG)
    expect(r.headers['content-type']).toBe('image/png')
  })

  it('unpaired gets 401', async () => {
    for (const headers of [{}, { Cookie: 'bca_token=nope' }] as Record<string, string>[]) {
      const r = await rawGet(ip, server.port, '/captures/r-1.png', headers)
      expect(r.status).toBe(401)
      expect(r.body.toString()).toBe('Unauthorized')
    }
  })

  it('read.report from a tablet works and the status lists the id', async () => {
    store.dispatchAll([accept])
    const tablet = await Client.open(server.port, { host: ip, query: `?token=${TOKEN}` })
    expect(tablet.statuses().at(-1)!.reportedReads).toEqual([])
    const before = tablet.statuses().length
    expect(await tablet.ack({ type: 'read.report', requestId: 'rr-1', readId: 'r-1', contractId: 'c1' })).toEqual({ type: 'ack', requestId: 'rr-1', ok: true })
    await until(() => tablet.statuses().length > before)
    expect(tablet.statuses().at(-1)!.reportedReads).toEqual(['r-1'])
    expect(captures.reported()).toEqual(['r-1'])
  })

  it('captures.openFolder from a tablet is refused', async () => {
    const tablet = await Client.open(server.port, { host: ip, query: `?token=${TOKEN}` })
    expect(await tablet.ack({ type: 'captures.openFolder', requestId: 'of-1' })).toEqual({ type: 'ack', requestId: 'of-1', ok: false, error: CAPTURES_FOLDER_LOCAL_ONLY })
    expect(openFolder).not.toHaveBeenCalled()
    expect(CAPTURES_FOLDER_LOCAL_ONLY).toBe('THE CAPTURES FOLDER CAN ONLY BE OPENED ON THIS PC')
  })
})
