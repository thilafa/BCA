import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest'
import WebSocket from 'ws'
import { loadReferenceData } from '@core/data/load'
import type { Command } from '@core/model/commands'
import { Store } from '@core/model/store'
import { emptyState } from '@core/model/types'
import { DEFAULT_COSTS } from '@core/plan/travel'
import type { ClientMsg, ServerMsg, SettingsPatch } from '@shared/protocol'
import { createDefaultSettings, type Settings } from '../../src/main/settings'
import { isAuthorized, startServer, type ServerHandle } from '../../src/main/server'

const ref = loadReferenceData(resolve(__dirname, '../../data/reference'))
const TOKEN = 'tok-secret-123'

const accept: Command = {
  type: 'contract.accepted', origin: 'user', id: 'c1', title: 'Haul', acceptedAt: '2026-11-26T09:00:00Z', rawPickup: 'Area 18'
}
const bad: Command = { type: 'contract.ended', origin: 'user', id: 'nope', status: 'failed' }

let dir: string
let store: Store
let settings: Settings
let server: ServerHandle
let sockets: Client[]
let onSettings: Mock<(patch: SettingsPatch) => Promise<void>>
let onResync: Mock<() => void>

class Client {
  readonly messages: ServerMsg[] = []
  closeCode: number | null = null
  private constructor(readonly ws: WebSocket) {
    ws.on('message', (d) => this.messages.push(JSON.parse(d.toString()) as ServerMsg))
    ws.on('close', (code) => (this.closeCode = code))
  }
  static async open(port: number, query = ''): Promise<Client> {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws${query}`)
    const c = new Client(ws)
    sockets.push(c)
    await new Promise<void>((res, rej) => {
      ws.once('open', () => res())
      ws.once('error', rej)
    })
    return c
  }
  send(msg: ClientMsg | string): void {
    this.ws.send(typeof msg === 'string' ? msg : JSON.stringify(msg))
  }
  async waitFor<T extends ServerMsg['type']>(type: T, count = 1): Promise<Extract<ServerMsg, { type: T }>> {
    await until(() => this.messages.filter((m) => m.type === type).length >= count)
    return this.messages.filter((m) => m.type === type)[count - 1] as Extract<ServerMsg, { type: T }>
  }
  of<T extends ServerMsg['type']>(type: T): Extract<ServerMsg, { type: T }>[] {
    return this.messages.filter((m) => m.type === type) as Extract<ServerMsg, { type: T }>[]
  }
}

async function until(cond: () => boolean, ms = 2000): Promise<void> {
  const end = Date.now() + ms
  while (!cond()) {
    if (Date.now() > end) throw new Error('timed out waiting for condition')
    await new Promise((r) => setTimeout(r, 5))
  }
}
const settle = () => new Promise((r) => setTimeout(r, 60))

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'bca-server-'))
  mkdirSync(join(dir, 'assets'))
  writeFileSync(join(dir, 'index.html'), '<html>spa</html>')
  writeFileSync(join(dir, 'assets', 'app.js'), 'console.log(1)')
  writeFileSync(join(dir, 'secret.txt'), 'outside')
  sockets = []
  store = new Store(emptyState(), ref, DEFAULT_COSTS)
  settings = createDefaultSettings()
  settings.lan.token = TOKEN
  onSettings = vi.fn<(patch: SettingsPatch) => Promise<void>>(async () => {})
  onResync = vi.fn<() => void>()
  server = await startServer({
    store,
    ref,
    settings: () => settings,
    staticDir: dir,
    onSettings,
    onResync,
    port: 0
  })
})
afterEach(async () => {
  for (const c of sockets) c.ws.terminate()
  await server.close()
  rmSync(dir, { recursive: true, force: true })
})

const url = (path: string) => `http://127.0.0.1:${server.port}${path}`

describe('isAuthorized', () => {
  it('always allows loopback addresses', () => {
    for (const a of ['127.0.0.1', '::1', '::ffff:127.0.0.1']) expect(isAuthorized(a, null, 'x')).toBe(true)
  })
  it('requires an exact token from non-loopback addresses', () => {
    expect(isAuthorized('192.168.1.20', null, 'tok')).toBe(false)
    expect(isAuthorized('192.168.1.20', 'wrong', 'tok')).toBe(false)
    expect(isAuthorized('192.168.1.20', 'to', 'tok')).toBe(false)
    expect(isAuthorized('192.168.1.20', 'tok', 'tok')).toBe(true)
    expect(isAuthorized(undefined, 'tok', 'tok')).toBe(true)
    expect(isAuthorized('192.168.1.20', '', '')).toBe(false)
  })
})

describe('server websocket', () => {
  it('sends snapshot then status on connect', async () => {
    const c = await Client.open(server.port)
    const snap = await c.waitFor('snapshot')
    await c.waitFor('status')
    expect(c.messages.map((m) => m.type)).toEqual(['snapshot', 'status'])
    expect(snap.state).toEqual(store.state)
    expect(snap.ships.length).toBe(ref.ships.length)
    expect(snap.locations.length).toBe(ref.locations.length)
    expect(snap.settings.lanEnabled).toBe(false)
    expect(c.of('status')[0]).toEqual({ type: 'status', log: { connected: false, path: null }, lanUrl: null })
  })

  it('snapshot never contains the token', async () => {
    const c = await Client.open(server.port)
    await c.waitFor('snapshot')
    await c.waitFor('status')
    c.send({ type: 'command', requestId: 'r1', command: accept })
    await c.waitFor('snapshot', 2)
    expect(JSON.stringify(c.messages)).not.toContain(TOKEN)
  })

  it('command: acks ok and broadcasts a snapshot to every client', async () => {
    const a = await Client.open(server.port)
    const b = await Client.open(server.port)
    await a.waitFor('snapshot')
    await b.waitFor('snapshot')
    a.send({ type: 'command', requestId: 'r1', command: accept })
    expect(await a.waitFor('ack')).toEqual({ type: 'ack', requestId: 'r1', ok: true })
    const snapA = await a.waitFor('snapshot', 2)
    const snapB = await b.waitFor('snapshot', 2)
    expect(snapA.state.contracts.c1).toBeDefined()
    expect(snapB.state.contracts.c1).toBeDefined()
    expect(b.of('ack')).toHaveLength(0)
  })

  it('batch: applies atomically with one ack and one broadcast', async () => {
    const c = await Client.open(server.port)
    await c.waitFor('snapshot')
    c.send({ type: 'batch', requestId: 'b1', commands: [accept, bad] })
    expect(await c.waitFor('ack')).toMatchObject({ requestId: 'b1', ok: false })
    await settle()
    expect(c.of('snapshot')).toHaveLength(1)
    expect(store.state.contracts.c1).toBeUndefined()

    c.send({ type: 'batch', requestId: 'b2', commands: [accept, { ...accept, id: 'c2' }] })
    await c.waitFor('ack', 2)
    await settle()
    expect(c.of('snapshot')).toHaveLength(2)
    expect(Object.keys(store.state.contracts)).toEqual(['c1', 'c2'])
    store.undo()
    expect(Object.keys(store.state.contracts)).toEqual([])
  })

  it('invalid command: ack ok:false with error and no broadcast', async () => {
    const c = await Client.open(server.port)
    await c.waitFor('snapshot')
    c.send({ type: 'command', requestId: 'r1', command: bad })
    const ack = await c.waitFor('ack')
    expect(ack.ok).toBe(false)
    expect(ack.error).toBeTruthy()
    await settle()
    expect(c.of('snapshot')).toHaveLength(1)
  })

  it('deduplicates requestId across connections: applied once, repeat gets the same ack', async () => {
    const a = await Client.open(server.port)
    await a.waitFor('snapshot')
    const spy = vi.spyOn(store, 'dispatch')
    a.send({ type: 'command', requestId: 'dup', command: accept })
    const first = await a.waitFor('ack')
    const b = await Client.open(server.port)
    await b.waitFor('snapshot')
    b.send({ type: 'command', requestId: 'dup', command: accept })
    const second = await b.waitFor('ack')
    expect(second).toEqual(first)
    expect(second.ok).toBe(true)
    expect(spy).toHaveBeenCalledTimes(1)
  })

  it('preview returns plan and diff and leaves state unchanged', async () => {
    const c = await Client.open(server.port)
    await c.waitFor('snapshot')
    const before = store.state
    c.send({ type: 'preview', requestId: 'p1', commands: [accept] })
    const p = await c.waitFor('preview')
    expect(p.requestId).toBe('p1')
    expect(p.plan).toBeDefined()
    expect(p.diff).toBeDefined()
    expect(store.state).toBe(before)
    await settle()
    expect(c.of('snapshot')).toHaveLength(1)
  })

  it('preview of an invalid batch acks ok:false', async () => {
    const c = await Client.open(server.port)
    await c.waitFor('snapshot')
    c.send({ type: 'preview', requestId: 'p1', commands: [bad] })
    expect(await c.waitFor('ack')).toMatchObject({ requestId: 'p1', ok: false })
  })

  it('undo acks with whether something was undone', async () => {
    const c = await Client.open(server.port)
    await c.waitFor('snapshot')
    c.send({ type: 'undo', requestId: 'u1' })
    expect(await c.waitFor('ack')).toMatchObject({ requestId: 'u1', ok: false })
    c.send({ type: 'command', requestId: 'r1', command: accept })
    await c.waitFor('ack', 2)
    c.send({ type: 'undo', requestId: 'u2' })
    await c.waitFor('ack', 3)
    expect(c.of('ack')[2]).toEqual({ type: 'ack', requestId: 'u2', ok: true })
    expect(store.state.contracts.c1).toBeUndefined()
  })

  it('settings.update awaits onSettings, acks, then broadcasts a fresh snapshot', async () => {
    const c = await Client.open(server.port)
    await c.waitFor('snapshot')
    onSettings.mockImplementationOnce(async (patch: { channel?: string }) => {
      settings = { ...settings, channel: patch.channel ?? settings.channel }
    })
    c.send({ type: 'settings.update', requestId: 's1', patch: { channel: 'PTU' } })
    expect(await c.waitFor('ack')).toEqual({ type: 'ack', requestId: 's1', ok: true })
    const snap = await c.waitFor('snapshot', 2)
    expect(onSettings).toHaveBeenCalledWith({ channel: 'PTU' })
    expect(snap.settings.channel).toBe('PTU')
  })

  it('settings.update failure acks ok:false', async () => {
    const c = await Client.open(server.port)
    await c.waitFor('snapshot')
    onSettings.mockRejectedValueOnce(new Error('disk full'))
    c.send({ type: 'settings.update', requestId: 's1', patch: {} })
    expect(await c.waitFor('ack')).toEqual({ type: 'ack', requestId: 's1', ok: false, error: 'disk full' })
  })

  it('log.resync calls onResync and acks', async () => {
    const c = await Client.open(server.port)
    await c.waitFor('snapshot')
    c.send({ type: 'log.resync', requestId: 'l1' })
    expect(await c.waitFor('ack')).toEqual({ type: 'ack', requestId: 'l1', ok: true })
    expect(onResync).toHaveBeenCalledTimes(1)
  })

  it('survives malformed JSON, unknown types and malformed commands', async () => {
    const c = await Client.open(server.port)
    await c.waitFor('snapshot')
    c.send('{not json')
    c.send('42')
    c.send('null')
    c.send(JSON.stringify({ type: 'bogus', requestId: 'x1' }))
    c.send(JSON.stringify({ type: 'bogus' }))
    c.send(JSON.stringify({ type: 'command', requestId: 'x2' }))
    c.send(JSON.stringify({ type: 'batch', requestId: 'x3', commands: 'nope' }))
    await c.waitFor('ack', 3)
    expect(c.of('ack').map((a) => [a.requestId, a.ok])).toEqual([['x1', false], ['x2', false], ['x3', false]])
    c.send({ type: 'command', requestId: 'ok', command: accept })
    expect((await c.waitFor('ack', 4)).ok).toBe(true)
  })

  it('broadcastStatus pushes status using getLogStatus', async () => {
    await server.close()
    server = await startServer({
      store, ref, settings: () => settings, staticDir: dir, onSettings, onResync, port: 0,
      getLogStatus: () => ({ connected: true, path: 'C:\\Game.log' })
    })
    const c = await Client.open(server.port)
    await c.waitFor('status')
    server.broadcastStatus()
    const s = await c.waitFor('status', 2)
    expect(s.log).toEqual({ connected: true, path: 'C:\\Game.log' })
  })

  it('rejects a websocket path other than /ws', async () => {
    const ws = new WebSocket(`ws://127.0.0.1:${server.port}/other`)
    await new Promise<void>((res) => ws.once('error', () => res()))
  })
})

describe('server http', () => {
  it('serves static files with content types and SPA fallback', async () => {
    const js = await fetch(url('/assets/app.js'))
    expect(js.status).toBe(200)
    expect(js.headers.get('content-type')).toContain('text/javascript')
    expect(await js.text()).toBe('console.log(1)')
    const spa = await fetch(url('/some/route'))
    expect(spa.status).toBe(200)
    expect(spa.headers.get('content-type')).toContain('text/html')
    expect(await spa.text()).toBe('<html>spa</html>')
    expect((await fetch(url('/assets/missing.js'))).status).toBe(404)
  })

  it('answers HEAD without a body and refuses other methods', async () => {
    const head = await fetch(url('/'), { method: 'HEAD' })
    expect(head.status).toBe(200)
    expect(await head.text()).toBe('')
    expect((await fetch(url('/'), { method: 'POST' })).status).toBe(405)
  })

  it('rejects path traversal', async () => {
    const inner = join(dir, 'assets')
    await server.close()
    server = await startServer({ store, ref, settings: () => settings, staticDir: inner, onSettings, onResync, port: 0 })
    for (const p of ['/..%2fsecret.txt', '/%2e%2e/secret.txt', '/..%5csecret.txt']) {
      const r = await fetch(url(p))
      expect(r.status).not.toBe(200)
      expect(await r.text()).not.toBe('outside')
    }
  })

  it('returns 404 when staticDir does not exist', async () => {
    await server.close()
    server = await startServer({ store, ref, settings: () => settings, staticDir: join(dir, 'nope'), onSettings, onResync, port: 0 })
    expect((await fetch(url('/'))).status).toBe(404)
  })
})

describe('lifecycle and LAN', () => {
  it('lanUrl and qrDataUrl are null while LAN is off', async () => {
    expect(server.lanUrl()).toBeNull()
    expect(await server.qrDataUrl()).toBeNull()
  })

  it('restart rebinds with current settings and keeps serving', async () => {
    const c = await Client.open(server.port)
    await c.waitFor('snapshot')
    settings = { ...settings, lan: { ...settings.lan, enabled: true } }
    await server.restart()
    await until(() => c.ws.readyState === WebSocket.CLOSED)
    const lan = server.lanUrl()
    if (lan) {
      expect(lan).toMatch(new RegExp(`^http://(10|172|192)\\.[\\d.]+:${server.port}/\\?token=${TOKEN}$`))
      expect((await server.qrDataUrl())!.startsWith('data:image/png;base64,')).toBe(true)
    } else {
      expect(await server.qrDataUrl()).toBeNull()
    }
    const again = await Client.open(server.port)
    await again.waitFor('snapshot')
    expect((await again.waitFor('snapshot')).settings.lanEnabled).toBe(true)
  })
})
