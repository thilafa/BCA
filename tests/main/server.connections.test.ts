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
import type { ReadOutcome } from '../../src/main/server'
import { DEVICE_FORGET_LOCAL_ONLY, WINDOW_LOCAL_ONLY, type AwayDevice, type ClientMsg, type ScreenInfo, type ServerMsg } from '@shared/protocol'
import { createDeviceStore, type DeviceStore } from '../../src/main/deviceStore'
import { createDefaultSettings, type Settings } from '../../src/main/settings'
import { pickLanAddress, startServer, type ServerHandle } from '../../src/main/server'

const ref = loadReferenceData(resolve(__dirname, '../../data/reference'))
const TOKEN = 'tok-secret-123'
const lanIp = (): string | null => pickLanAddress(networkInterfaces())

let dir: string
let server: ServerHandle | null
let sockets: Client[]
let settings: Settings
/** the remembered devices, in this test's userData */
let devices: DeviceStore
const devicesFile = (): string => join(dir, 'devices.json')
const onOpenWindow = vi.fn<() => void>()
/** the read's capture callback: the test takes the shot when it wants */
let captured: (() => void) | null = null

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
  /** the away rows of the last list received, once one passes `cond` */
  async away(cond: (a: AwayDevice[]) => boolean = () => true): Promise<AwayDevice[]> {
    await until(() => this.lists().some((l) => cond(l.away)))
    return this.lists().filter((l) => cond(l.away)).at(-1)!.away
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
    onOpenWindow,
    devices,
    // the shot is taken when the test calls captured(); its read never ends
    onCapture: () => new Promise<{ shot: unknown }>((r) => (captured = () => r({ shot: 'png' }))),
    onReadShot: () => new Promise<ReadOutcome>(() => {})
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
  captured = null
  devices = createDeviceStore({ file: devicesFile(), debounceMs: 5, onError: () => {} })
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
      { host: true, kind: 'window', slot: null, view: 'cargo/route', hud: null, you: true },
      { host: true, kind: 'window', slot: null, view: 'hud', hud: 'ship', you: false }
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

  it('lists a PC window by the storage slot its page was opened with', async () => {
    const main = await Client.open(server!.port, '?window=1')
    const extra = await Client.open(server!.port, '?window=3')
    view(main, 'home')
    view(extra, 'hud')
    const seen = await main.list((s) => s.length === 2)
    expect(seen.map((s) => s.slot)).toEqual([1, 3])
  })

  it('sends FLIGHT sounds and the capture shutter to the main window only', async () => {
    const main = await Client.open(server!.port, '?window=1')
    const extra = await Client.open(server!.port, '?window=2')
    const plain = await Client.open(server!.port)
    server!.flightSound('press')
    await until(() => main.messages.some((m) => m.type === 'flight.sound'))
    extra.send({ type: 'read.request', requestId: 'r1' })
    await until(() => captured !== null)
    captured!()
    await until(() => main.messages.some((m) => m.type === 'capture.taken'))
    // a later message to all proves the others got nothing in between
    view(main, 'home')
    for (const c of [extra, plain]) {
      await c.list((s) => s.length === 1)
      expect(c.messages.some((m) => m.type === 'flight.sound' || m.type === 'capture.taken')).toBe(false)
    }
  })

  it('with the main window gone, nobody plays', async () => {
    const main = await Client.open(server!.port, '?window=1')
    const extra = await Client.open(server!.port, '?window=2')
    view(extra, 'home')
    await extra.list((s) => s.length === 1)
    main.ws.close()
    await until(() => main.ws.readyState === WebSocket.CLOSED)
    server!.flightSound('warning')
    view(extra, 'settings')
    await extra.list((s) => s[0]?.view === 'settings')
    expect(extra.messages.some((m) => m.type === 'flight.sound')).toBe(false)
  })

  it('refuses NEW WINDOW when this PC opens no windows, or opening one fails', async () => {
    await server!.close()
    server = await startServer({ store: new Store(emptyState(), ref, DEFAULT_COSTS), ref, settings: () => settings, staticDir: dir, onSettings: async () => {}, onResync: () => {}, port: 0 })
    const a = await Client.open(server.port)
    a.send({ type: 'window.open', requestId: 'u1' })
    expect(await a.ack('u1')).toEqual({ type: 'ack', requestId: 'u1', ok: false, error: 'NEW WINDOWS ARE NOT AVAILABLE' })
    await server.close()
    onOpenWindow.mockImplementation(() => {
      throw new Error('NO WINDOW FOR YOU')
    })
    server = await start()
    const b = await Client.open(server.port)
    b.send({ type: 'window.open', requestId: 'u2' })
    expect(await b.ack('u2')).toEqual({ type: 'ack', requestId: 'u2', ok: false, error: 'NO WINDOW FOR YOU' })
  })

  it('never remembers a PC window as a device', async () => {
    const a = await Client.open(server!.port, '?window=1')
    view(a, 'hud', { device: 'pc-window-device-id' })
    await a.list((s) => s.length === 1)
    a.ws.close()
    const b = await Client.open(server!.port)
    expect(b.lists()[0]!.away).toEqual([])
    await devices.flush()
    expect(devices.away(new Set())).toEqual([])
  })

  it('refuses a device id that is not one, and changes nothing', async () => {
    const a = await Client.open(server!.port)
    for (const [i, device] of ['short', 'x'.repeat(65), 'has spaces in it', 42].entries()) {
      a.send({ type: 'screen.view', requestId: `bad-device-${i}`, kind: 'tablet', view: 'home', device } as unknown as ClientMsg)
      expect(await a.ack(`bad-device-${i}`)).toMatchObject({ ok: false })
    }
    expect(a.lists().at(-1)!.screens).toEqual([])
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
      { host: true, kind: 'window', slot: null, view: 'cargo/route', hud: null, you: false },
      { host: false, kind: 'tablet', slot: null, view: 'hud', hud: 'foot', you: true },
      { host: false, kind: 'browser', slot: null, view: 'home', hud: null, you: false }
    ])
  })

  it('a LAN device that claims to be the main window gets no sound and no slot', async () => {
    const lan = await Client.open(server!.port, `?token=${TOKEN}&window=1`, ip)
    view(lan, 'home', { kind: 'tablet' })
    expect((await lan.list((s) => s.length === 1))[0]).toMatchObject({ host: false, slot: null })
    server!.flightSound('press')
    lan.send({ type: 'read.request', requestId: 'r2' })
    await until(() => captured !== null)
    captured!()
    view(lan, 'settings')
    await lan.list((s) => s[0]?.view === 'settings')
    expect(lan.messages.some((m) => m.type === 'flight.sound' || m.type === 'capture.taken')).toBe(false)
  })

  it('remembers a LAN device: once it goes, the PC lists it away with its last view, also after a restart', async () => {
    const pc = await Client.open(server!.port)
    const phone = await Client.open(server!.port, `?token=${TOKEN}`, ip)
    view(phone, 'cargo/route', { kind: 'phone', device: 'phone-device-0001' })
    await pc.list((s) => s.length === 1)
    view(phone, 'hud', { kind: 'phone', hud: 'foot', device: 'phone-device-0001' })
    await pc.list((s) => s[0]?.view === 'hud')
    // connected: a screen row, no away row
    expect(pc.lists().at(-1)!.away).toEqual([])
    phone.ws.close()
    const away = await pc.away((a) => a.length === 1)
    expect(away[0]).toMatchObject({ kind: 'phone', view: 'hud', hud: 'foot' })
    expect(away[0]!.id).not.toBe('phone-device-0001')
    await server!.close()
    await devices.flush()
    devices = createDeviceStore({ file: devicesFile(), debounceMs: 5, onError: () => {} })
    server = await start()
    const again = await Client.open(server.port)
    expect(again.lists()[0]!.away).toEqual([expect.objectContaining({ kind: 'phone', view: 'hud', hud: 'foot' })])
  })

  it('the same device back is a screen again, not an away row', async () => {
    const pc = await Client.open(server!.port)
    const t1 = await Client.open(server!.port, `?token=${TOKEN}`, ip)
    view(t1, 'home', { kind: 'tablet', device: 'tablet-device-01' })
    await pc.list((s) => s.length === 1)
    t1.ws.close()
    await pc.away((a) => a.length === 1)
    const t2 = await Client.open(server!.port, `?token=${TOKEN}`, ip)
    view(t2, 'cargo/hold', { kind: 'tablet', device: 'tablet-device-01' })
    await pc.list((s) => s.length === 1 && s[0]!.view === 'cargo/hold')
    expect(pc.lists().at(-1)!.away).toEqual([])
  })

  it('FORGET: the PC forgets an away device; a LAN device may not', async () => {
    const pc = await Client.open(server!.port)
    const phone = await Client.open(server!.port, `?token=${TOKEN}`, ip)
    const tablet = await Client.open(server!.port, `?token=${TOKEN}`, ip)
    view(phone, 'hud', { kind: 'phone', device: 'phone-device-0002' })
    view(tablet, 'home', { kind: 'tablet', device: 'tablet-device-02' })
    await pc.list((s) => s.length === 2)
    phone.ws.close()
    const [gone] = await pc.away((a) => a.length === 1)
    tablet.send({ type: 'device.forget', requestId: 'f1', id: gone!.id })
    expect(await tablet.ack('f1')).toEqual({ type: 'ack', requestId: 'f1', ok: false, error: DEVICE_FORGET_LOCAL_ONLY })
    expect(DEVICE_FORGET_LOCAL_ONLY).toBe('DEVICES CAN ONLY BE FORGOTTEN ON THIS PC')
    pc.send({ type: 'device.forget', requestId: 'f2', id: gone!.id })
    expect(await pc.ack('f2')).toEqual({ type: 'ack', requestId: 'f2', ok: true })
    await tablet.away((a) => a.length === 0)
    pc.send({ type: 'device.forget', requestId: 'f3', id: gone!.id })
    expect(await pc.ack('f3')).toMatchObject({ ok: false })
    // the tablet, still connected, is still remembered
    expect(devices.away(new Set()).map((d) => d.kind)).toEqual(['tablet'])
  })

  it('refuses NEW WINDOW from a LAN device', async () => {
    const tablet = await Client.open(server!.port, `?token=${TOKEN}`, ip)
    tablet.send({ type: 'window.open', requestId: 'w2' })
    expect(await tablet.ack('w2')).toEqual({ type: 'ack', requestId: 'w2', ok: false, error: WINDOW_LOCAL_ONLY })
    expect(WINDOW_LOCAL_ONLY).toBe('NEW WINDOWS CAN ONLY BE OPENED ON THIS PC')
    expect(onOpenWindow).not.toHaveBeenCalled()
  })
})
