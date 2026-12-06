// Connections (spec §9): every screen says what it shows, the server lists them to every screen with the one it was
// sent to marked `you` and this PC's marked `host`; NEW WINDOW opens another window on this PC only.
import { mkdtempSync, rmSync } from 'node:fs'
import { hostname, networkInterfaces, tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import WebSocket from 'ws'
import { loadReferenceData } from '@core/data/load'
import { Store } from '@core/model/store'
import { emptyState } from '@core/model/types'
import { DEFAULT_COSTS } from '@core/plan/travel'
import { WINDOW_LOCAL_ONLY, type ClientMsg, type ScreenInfo, type ServerMsg } from '@shared/protocol'
import { createDefaultSettings, type Settings } from '../../src/main/settings'
import { pickLanAddress, startServer, type ServerHandle } from '../../src/main/server'

const ref = loadReferenceData(resolve(__dirname, '../../data/reference'))
const TOKEN = 'tok-secret-123'
const lanIp = (): string | null => pickLanAddress(networkInterfaces())

let dir: string
let server: ServerHandle | null
let sockets: Client[]
let settings: Settings
const onOpenWindow = vi.fn<() => void>()

type Connections = Extract<ServerMsg, { type: 'connections' }>

class Client {
  readonly messages: ServerMsg[] = []
  private constructor(readonly ws: WebSocket) {
    ws.on('message', (d) => this.messages.push(JSON.parse(d.toString()) as ServerMsg))
  }
  static async open(port: number, query = '', host = '127.0.0.1'): Promise<Client> {
    const ws = new WebSocket(`ws://${host}:${port}/ws${query}`)
    const c = new Client(ws)
    sockets.push(c)
    await new Promise<void>((res, rej) => {
      ws.once('open', () => res())
      ws.once('error', rej)
    })
    return c
  }
  send(msg: ClientMsg): void {
    this.ws.send(JSON.stringify(msg))
  }
  lists(): Connections[] {
    return this.messages.filter((m): m is Connections => m.type === 'connections')
  }
  /** the last list received, once one passes `cond` */
  async list(cond: (s: ScreenInfo[]) => boolean = () => true): Promise<ScreenInfo[]> {
    await until(() => this.lists().some((l) => cond(l.screens)))
    return this.lists().filter((l) => cond(l.screens)).at(-1)!.screens
  }
  async ack(requestId: string): Promise<Extract<ServerMsg, { type: 'ack' }>> {
    const find = () => this.messages.find((m): m is Extract<ServerMsg, { type: 'ack' }> => m.type === 'ack' && m.requestId === requestId)
    await until(() => find() !== undefined)
    return find()!
  }
}

async function until(cond: () => boolean, ms = 2000): Promise<void> {
  const end = Date.now() + ms
  while (!cond()) {
    if (Date.now() > end) throw new Error('timed out waiting for condition')
    await new Promise((r) => setTimeout(r, 5))
  }
}

async function start(): Promise<ServerHandle> {
  return startServer({
    store: new Store(emptyState(), ref, DEFAULT_COSTS),
    ref,
    settings: () => settings,
    staticDir: dir,
    onSettings: async () => {},
    onResync: () => {},
    port: 0,
    onOpenWindow
  })
}

let n = 0
const view = (c: Client, v: string, over: Partial<Extract<ClientMsg, { type: 'screen.view' }>> = {}): void =>
  c.send({ type: 'screen.view', requestId: `v${++n}`, kind: 'window', view: v, ...over } as ClientMsg)

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'bca-server-connections-'))
  sockets = []
  settings = createDefaultSettings()
  settings.lan.token = TOKEN
  onOpenWindow.mockReset()
  server = await start()
})
afterEach(async () => {
  for (const c of sockets) c.ws.terminate()
  await server?.close()
  rmSync(dir, { recursive: true, force: true })
})

describe('the connections list', () => {
  it('sends the list on connect, with only the screens that said what they show', async () => {
    const a = await Client.open(server!.port)
    const first = await a.list()
    expect(first).toEqual([])
    expect(a.lists()[0]!.hostName).toBe(hostname())
  })

  it('lists two screens with their views, marks this PC as host and the recipient as you', async () => {
    const a = await Client.open(server!.port)
    const b = await Client.open(server!.port)
    view(a, 'cargo/route')
    await a.list((s) => s.length === 1)
    view(b, 'hud', { hud: 'ship' })
    const seenByA = await a.list((s) => s.length === 2)
    const seenByB = await b.list((s) => s.length === 2)
    expect(seenByA.map(({ id: _id, ...s }) => s)).toEqual([
      { host: true, kind: 'window', view: 'cargo/route', hud: null, you: true },
      { host: true, kind: 'window', view: 'hud', hud: 'ship', you: false }
    ])
    expect(seenByB.map((s) => s.you)).toEqual([false, true])
    expect(seenByA.map((s) => s.id)).toEqual(seenByB.map((s) => s.id))
    expect(new Set(seenByA.map((s) => s.id)).size).toBe(2)
  })

  it('updates every screen when one changes its view, keeping its place in the list', async () => {
    const a = await Client.open(server!.port)
    const b = await Client.open(server!.port)
    view(a, 'home')
    view(b, 'cargo/hold')
    await a.list((s) => s.length === 2)
    view(a, 'settings')
    const after = await b.list((s) => s[0]?.view === 'settings')
    expect(after.map((s) => s.view)).toEqual(['settings', 'cargo/hold'])
  })

  it('drops a screen when its socket closes', async () => {
    const a = await Client.open(server!.port)
    const b = await Client.open(server!.port)
    view(a, 'home')
    view(b, 'connections')
    await a.list((s) => s.length === 2)
    b.ws.close()
    const left = await a.list((s) => s.length === 1)
    expect(left).toEqual([expect.objectContaining({ view: 'home', you: true })])
  })

  it('refuses a view that is not a view, and changes nothing', async () => {
    const a = await Client.open(server!.port)
    view(a, 'home')
    await a.list((s) => s.length === 1)
    a.send({ type: 'screen.view', requestId: 'bad1', kind: 'window', view: 'nowhere' } as unknown as ClientMsg)
    expect(await a.ack('bad1')).toMatchObject({ ok: false })
    a.send({ type: 'screen.view', requestId: 'bad2', kind: 'toaster', view: 'home' } as unknown as ClientMsg)
    expect(await a.ack('bad2')).toMatchObject({ ok: false })
    a.send({ type: 'screen.view', requestId: 'bad3', kind: 'window', view: 'hud', hud: 'moon' } as unknown as ClientMsg)
    expect(await a.ack('bad3')).toMatchObject({ ok: false })
    expect(a.lists().at(-1)!.screens.map((s) => s.view)).toEqual(['home'])
  })

  it('a screen from this PC is a window whatever it says', async () => {
    const a = await Client.open(server!.port)
    view(a, 'home', { kind: 'tablet' })
    expect((await a.list((s) => s.length === 1))[0]).toMatchObject({ host: true, kind: 'window' })
  })

  it('opens a new window from this PC', async () => {
    const a = await Client.open(server!.port)
    a.send({ type: 'window.open', requestId: 'w1' })
    expect(await a.ack('w1')).toEqual({ type: 'ack', requestId: 'w1', ok: true })
    expect(onOpenWindow).toHaveBeenCalledTimes(1)
  })
})

describe.skipIf(!lanIp())('connections from the LAN', () => {
  const ip = lanIp()!
  beforeEach(async () => {
    await server!.close()
    settings = { ...settings, lan: { ...settings.lan, enabled: true, https: false } }
    server = await start()
  })

  it('a LAN screen is not the host, keeps its kind, and may not claim to be a window', async () => {
    const pc = await Client.open(server!.port)
    const tablet = await Client.open(server!.port, `?token=${TOKEN}`, ip)
    const other = await Client.open(server!.port, `?token=${TOKEN}`, ip)
    view(pc, 'cargo/route')
    await pc.list((s) => s.length === 1)
    view(tablet, 'hud', { kind: 'tablet', hud: 'foot' })
    await pc.list((s) => s.length === 2)
    view(other, 'home', { kind: 'window' })
    const seen = await tablet.list((s) => s.length === 3)
    expect(seen.map(({ id: _id, ...s }) => s)).toEqual([
      { host: true, kind: 'window', view: 'cargo/route', hud: null, you: false },
      { host: false, kind: 'tablet', view: 'hud', hud: 'foot', you: true },
      { host: false, kind: 'browser', view: 'home', hud: null, you: false }
    ])
  })

  it('refuses NEW WINDOW from a LAN device', async () => {
    const tablet = await Client.open(server!.port, `?token=${TOKEN}`, ip)
    tablet.send({ type: 'window.open', requestId: 'w2' })
    expect(await tablet.ack('w2')).toEqual({ type: 'ack', requestId: 'w2', ok: false, error: WINDOW_LOCAL_ONLY })
    expect(WINDOW_LOCAL_ONLY).toBe('NEW WINDOWS CAN ONLY BE OPENED ON THIS PC')
    expect(onOpenWindow).not.toHaveBeenCalled()
  })
})
