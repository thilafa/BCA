// The flight view over the socket: sent after the view message and on every change; the telemetry setting is
// changed from this PC only.
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { networkInterfaces, tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import WebSocket from 'ws'
import { loadReferenceData } from '@core/data/load'
import { Store } from '@core/model/store'
import { emptyState } from '@core/model/types'
import { DEFAULT_COSTS } from '@core/plan/travel'
import { ACTION_PENDING, ACTION_UNKNOWN, FLIGHT_LOCAL_ONLY, PASSPHRASE_LOCAL_ONLY, type ClientMsg, type ServerMsg, type SettingsPatch } from '@shared/protocol'
import type { ActionLogEntry, FlightView, HudFrame } from '@shared/telemetry'
import { openTls } from '../../src/main/tls'
import type { ActionPress } from '../../src/main/telemetry/actionGate'
import { initialLogFlight } from '../../src/core/log/flightLog'
import { createDefaultSettings, type Settings } from '../../src/main/settings'
import { pickLanAddress, startServer, type ServerHandle } from '../../src/main/server'
import { createViewStore } from '../../src/main/viewStore'

const ref = loadReferenceData(resolve(__dirname, '../../data/reference'))
const TOKEN = 'tok-secret-123'
const lanIp = (): string | null => pickLanAddress(networkInterfaces())

let dir: string
let server: ServerHandle | null
let sockets: Client[]
let settings: Settings
let flight: FlightView
const onSettings = vi.fn<(patch: SettingsPatch) => Promise<void>>()
const onAction = vi.fn<(req: ActionPress) => string | null>()
const LOG: ActionLogEntry[] = [{ at: '2026-12-05T12:00:00.000Z', id: 'gear', action: 'v_deploy_landing_system', result: 'OK', from: 'pc' }]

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
  flights(): FlightView[] {
    return this.messages.flatMap((m) => (m.type === 'flight' ? [m.flight] : []))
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

const NO_ACTIONS = { allowed: false, available: [], pending: [] }
const OFF: FlightView = { telemetry: { state: 'off', port: null, build: null, changed: [], error: null }, passphrase: { source: 'profile' as const, profileMiss: null, unreadable: false }, log: initialLogFlight(), speeds: null, actions: NO_ACTIONS }

async function start(): Promise<ServerHandle> {
  const view = createViewStore({ file: join(dir, 'view.json'), onChange: () => {}, onError: () => {} })
  return startServer({
    store: new Store(emptyState(), ref, DEFAULT_COSTS),
    ref,
    settings: () => settings,
    staticDir: dir,
    onSettings,
    onResync: () => {},
    port: 0,
    view,
    flight: { view: () => flight, frame: () => null, action: (req) => onAction(req), actionLog: () => LOG }
  })
}

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'bca-server-flight-'))
  sockets = []
  settings = createDefaultSettings()
  settings.lan.token = TOKEN
  flight = OFF
  onSettings.mockReset()
  onAction.mockReset()
  onAction.mockReturnValue(null)
  onSettings.mockImplementation(async (patch) => {
    if (patch.flight?.skin !== undefined) settings = { ...settings, flight: { ...settings.flight, skin: patch.flight.skin } }
    if (patch.flight?.telemetry !== undefined) settings = { ...settings, flight: { ...settings.flight, telemetry: patch.flight.telemetry } }
    if (patch.flight?.allowActions !== undefined) settings = { ...settings, flight: { ...settings.flight, allowActions: patch.flight.allowActions } }
    if (patch.flight?.sounds !== undefined) settings = { ...settings, flight: { ...settings.flight, sounds: patch.flight.sounds } }
  })
  server = await start()
})
afterEach(async () => {
  for (const c of sockets) c.ws.terminate()
  await server?.close()
  rmSync(dir, { recursive: true, force: true })
})

describe('the flight view over the socket', () => {
  it('sends the flight view after the view message and on flightChanged', async () => {
    const a = await Client.open(server!.port)
    const b = await Client.open(server!.port)
    for (const c of [a, b]) {
      await until(() => c.flights().length === 1)
      expect(c.flights()[0]).toEqual({ telemetry: { state: 'off', port: null, build: null, changed: [], error: null }, passphrase: { source: 'profile' as const, profileMiss: null, unreadable: false }, log: initialLogFlight(), speeds: null, actions: NO_ACTIONS })
      const types = c.messages.map((m) => m.type)
      expect(types.indexOf('flight')).toBeGreaterThan(types.indexOf('view'))
    }
    flight = { telemetry: { state: 'connected', port: 2942, build: '5.0.1', changed: [], error: null }, passphrase: { source: 'profile' as const, profileMiss: null, unreadable: false }, log: { ...initialLogFlight(), armistice: true }, speeds: { className: 'DRAK_Ironclad', name: 'Ironclad', scm: 110, boost: 290, max: 900 }, actions: { allowed: true, available: ['gear'], pending: ['gear'] } }
    server!.flightChanged()
    for (const c of [a, b]) {
      await until(() => c.flights().length === 2)
      expect(c.flights().at(-1)).toEqual(flight)
    }
  })

  it('sends nothing without the flight option', async () => {
    await server!.close()
    server = await startServer({ store: new Store(emptyState(), ref, DEFAULT_COSTS), ref, settings: () => settings, staticDir: dir, onSettings, onResync: () => {}, port: 0 })
    const a = await Client.open(server.port)
    await until(() => a.messages.some((m) => m.type === 'status'))
    server.flightChanged()
    expect(a.flights()).toEqual([])
  })

  it('this PC changes the telemetry setting and every client sees it in the snapshot', async () => {
    const local = await Client.open(server!.port)
    local.send({ type: 'settings.update', requestId: 'f1', patch: { flight: { telemetry: true } } })
    expect(await local.ack('f1')).toMatchObject({ ok: true })
    expect(onSettings).toHaveBeenCalledWith({ flight: { telemetry: true } })
    await until(() => local.messages.some((m) => m.type === 'snapshot' && m.settings.flight.telemetry))
  })

  it('refuses a flight patch that is not an object', async () => {
    const local = await Client.open(server!.port)
    local.send({ type: 'settings.update', requestId: 'f2', patch: { flight: true as never } })
    expect(await local.ack('f2')).toMatchObject({ ok: false, error: 'flight must be an object' })
    expect(onSettings).not.toHaveBeenCalled()
  })
})

describe('the passphrase from this PC', () => {
  it('goes to onSettings alone, as a string; anything else is refused', async () => {
    const pc = await Client.open(server!.port)
    pc.send({ type: 'settings.update', requestId: 'a', patch: { setPassphrase: 'game-pass' } })
    expect(await pc.ack('a')).toMatchObject({ ok: true })
    expect(onSettings).toHaveBeenCalledWith({ setPassphrase: 'game-pass' })
    pc.send({ type: 'settings.update', requestId: 'b', patch: { setPassphrase: 'x', flight: { sounds: false } } })
    expect(await pc.ack('b')).toMatchObject({ ok: false, error: 'setPassphrase and clearPassphrase must be sent alone' })
    pc.send({ type: 'settings.update', requestId: 'c', patch: { setPassphrase: 42 } as never })
    expect(await pc.ack('c')).toMatchObject({ ok: false, error: 'setPassphrase must be a string' })
    pc.send({ type: 'settings.update', requestId: 'd', patch: { clearPassphrase: true } })
    expect(await pc.ack('d')).toMatchObject({ ok: true })
    expect(onSettings).toHaveBeenLastCalledWith({ clearPassphrase: true })
  })
})

describe('flight actions over the socket', () => {
  it('routes flight.action to the gate with local set, and acks its answer', async () => {
    const local = await Client.open(server!.port)
    local.send({ type: 'flight.action', requestId: 'a1', id: 'gear', half: 'on' })
    expect(await local.ack('a1')).toEqual({ type: 'ack', requestId: 'a1', ok: true })
    expect(onAction).toHaveBeenLastCalledWith({ id: 'gear', half: 'on', local: true })
    onAction.mockReturnValue(ACTION_PENDING)
    local.send({ type: 'flight.action', requestId: 'a2', id: 'ping', holdMs: 800 })
    expect(await local.ack('a2')).toEqual({ type: 'ack', requestId: 'a2', ok: false, error: ACTION_PENDING })
    expect(onAction).toHaveBeenLastCalledWith({ id: 'ping', holdMs: 800, local: true })
  })

  it('a repeated requestId gets the first ack: the press reaches the gate once', async () => {
    const local = await Client.open(server!.port)
    local.send({ type: 'flight.action', requestId: 'r1', id: 'gear' })
    await local.ack('r1')
    local.send({ type: 'flight.action', requestId: 'r1', id: 'gear' })
    await until(() => local.messages.filter((m) => m.type === 'ack' && m.requestId === 'r1').length === 2)
    expect(onAction).toHaveBeenCalledTimes(1)
  })

  it('refuses a malformed press without reaching the gate', async () => {
    const local = await Client.open(server!.port)
    local.send({ type: 'flight.action', requestId: 'm1', id: 5 as never })
    expect(await local.ack('m1')).toMatchObject({ ok: false, error: ACTION_UNKNOWN })
    local.send({ type: 'flight.action', requestId: 'm2', id: 'gear', half: 1 as never })
    expect(await local.ack('m2')).toMatchObject({ ok: false, error: ACTION_UNKNOWN })
    local.send({ type: 'flight.action', requestId: 'm3', id: 'ping', holdMs: '800' as never })
    expect(await local.ack('m3')).toMatchObject({ ok: false, error: ACTION_UNKNOWN })
    expect(onAction).not.toHaveBeenCalled()
  })

  it('answers flight.actionLog with the entries', async () => {
    const local = await Client.open(server!.port)
    local.send({ type: 'flight.actionLog', requestId: 'g1' })
    await until(() => local.messages.some((m) => m.type === 'flight.actionLog'))
    expect(local.messages.find((m) => m.type === 'flight.actionLog')).toEqual({ type: 'flight.actionLog', requestId: 'g1', entries: LOG })
  })

  it('without the flight option a press is refused', async () => {
    await server!.close()
    server = await startServer({ store: new Store(emptyState(), ref, DEFAULT_COSTS), ref, settings: () => settings, staticDir: dir, onSettings, onResync: () => {}, port: 0 })
    const local = await Client.open(server.port)
    local.send({ type: 'flight.action', requestId: 'n1', id: 'gear' })
    expect(await local.ack('n1')).toMatchObject({ ok: false })
    expect(onAction).not.toHaveBeenCalled()
  })
})

describe.skipIf(!lanIp())('the telemetry setting from the LAN', () => {
  const ip = lanIp()!
  beforeEach(async () => {
    await server!.close()
    settings = { ...settings, lan: { ...settings.lan, enabled: true, https: false } }
    server = await start()
  })

  it('only this PC sets or clears the passphrase, or shares telemetry with second screens', async () => {
    const lan = await Client.open(server!.port, `?token=${TOKEN}`, ip)
    await until(() => lan.flights().length === 1)
    lan.send({ type: 'settings.update', requestId: 'p1', patch: { setPassphrase: 'stolen' } })
    expect(await lan.ack('p1')).toEqual({ type: 'ack', requestId: 'p1', ok: false, error: PASSPHRASE_LOCAL_ONLY })
    lan.send({ type: 'settings.update', requestId: 'p2', patch: { clearPassphrase: true } })
    expect(await lan.ack('p2')).toEqual({ type: 'ack', requestId: 'p2', ok: false, error: PASSPHRASE_LOCAL_ONLY })
    lan.send({ type: 'settings.update', requestId: 'p3', patch: { flight: { lanTelemetry: true } } })
    expect(await lan.ack('p3')).toEqual({ type: 'ack', requestId: 'p3', ok: false, error: FLIGHT_LOCAL_ONLY })
    expect(onSettings).not.toHaveBeenCalled()
  })

  it('only this PC changes the telemetry setting', async () => {
    const lan = await Client.open(server!.port, `?token=${TOKEN}`, ip)
    await until(() => lan.flights().length === 1) // seen, read-only
    expect(FLIGHT_LOCAL_ONLY).toBe('FLIGHT SETTINGS CAN ONLY BE CHANGED ON THIS PC')
    lan.send({ type: 'settings.update', requestId: 'l1', patch: { flight: { telemetry: true } } })
    expect(await lan.ack('l1')).toEqual({ type: 'ack', requestId: 'l1', ok: false, error: FLIGHT_LOCAL_ONLY })
    expect(onSettings).not.toHaveBeenCalled()
    const local = await Client.open(server!.port)
    local.send({ type: 'settings.update', requestId: 'l2', patch: { flight: { telemetry: true } } })
    expect(await local.ack('l2')).toMatchObject({ ok: true })
    expect(onSettings).toHaveBeenCalledWith({ flight: { telemetry: true } })
    await until(() => local.messages.some((m) => m.type === 'snapshot' && m.settings.flight.telemetry === true))
  })

  it('a LAN device may change the skin', async () => {
    const lan = await Client.open(server!.port, `?token=${TOKEN}`, ip)
    lan.send({ type: 'settings.update', requestId: 's1', patch: { flight: { skin: 'tiles' } } })
    expect(await lan.ack('s1')).toMatchObject({ ok: true })
    expect(onSettings).toHaveBeenCalledWith({ flight: { skin: 'tiles' } })
    await until(() => lan.messages.some((m) => m.type === 'snapshot' && m.settings.flight.skin === 'tiles'))
  })

  it('a LAN device may not change telemetry', async () => {
    const lan = await Client.open(server!.port, `?token=${TOKEN}`, ip)
    lan.send({ type: 'settings.update', requestId: 's2', patch: { flight: { telemetry: true } } })
    expect(await lan.ack('s2')).toEqual({ type: 'ack', requestId: 's2', ok: false, error: FLIGHT_LOCAL_ONLY })
    expect(onSettings).not.toHaveBeenCalled()
  })

  it('a LAN patch with both fields is refused whole', async () => {
    const lan = await Client.open(server!.port, `?token=${TOKEN}`, ip)
    lan.send({ type: 'settings.update', requestId: 's3', patch: { flight: { telemetry: true, skin: 'tiles' } } })
    expect(await lan.ack('s3')).toEqual({ type: 'ack', requestId: 's3', ok: false, error: FLIGHT_LOCAL_ONLY })
    expect(onSettings).not.toHaveBeenCalled()
  })

  it('a LAN device may not change allowActions, may change sounds, and a patch with both is refused whole', async () => {
    const lan = await Client.open(server!.port, `?token=${TOKEN}`, ip)
    lan.send({ type: 'settings.update', requestId: 'x1', patch: { flight: { allowActions: true } } })
    expect(await lan.ack('x1')).toEqual({ type: 'ack', requestId: 'x1', ok: false, error: FLIGHT_LOCAL_ONLY })
    lan.send({ type: 'settings.update', requestId: 'x2', patch: { flight: { allowActions: true, sounds: false } } })
    expect(await lan.ack('x2')).toEqual({ type: 'ack', requestId: 'x2', ok: false, error: FLIGHT_LOCAL_ONLY })
    expect(onSettings).not.toHaveBeenCalled()
    lan.send({ type: 'settings.update', requestId: 'x3', patch: { flight: { sounds: false } } })
    expect(await lan.ack('x3')).toMatchObject({ ok: true })
    expect(onSettings).toHaveBeenCalledWith({ flight: { sounds: false } })
  })

  it('a LAN press reaches the gate with local false', async () => {
    const lan = await Client.open(server!.port, `?token=${TOKEN}`, ip)
    lan.send({ type: 'flight.action', requestId: 'y1', id: 'eject' })
    await lan.ack('y1')
    expect(onAction).toHaveBeenLastCalledWith({ id: 'eject', local: false })
  })

  it('flight.sound reaches this PC only', async () => {
    const lan = await Client.open(server!.port, `?token=${TOKEN}`, ip)
    const local = await Client.open(server!.port, '?window=1')
    await until(() => lan.flights().length === 1 && local.flights().length === 1)
    server!.flightSound('warning')
    await until(() => local.messages.some((m) => m.type === 'flight.sound'))
    expect(local.messages.filter((m) => m.type === 'flight.sound')).toEqual([{ type: 'flight.sound', sound: 'warning' }])
    // a later message to both proves the LAN device got nothing in between
    server!.flightChanged()
    await until(() => lan.flights().length === 2)
    expect(lan.messages.some((m) => m.type === 'flight.sound')).toBe(false)
  })
})

describe.skipIf(!lanIp())('HUD readings on a second screen (licence §5: the owner allows it, and only over HTTPS)', () => {
  const ip = lanIp()!
  const HUD: HudFrame = { ship: null, actor: null }
  let tlsDir: string
  const safeStorage = {
    isEncryptionAvailable: () => true,
    encryptString: (plain: string) => Buffer.from(Buffer.from(plain, 'utf8').map((b) => b ^ 0x5a)),
    decryptString: (enc: Buffer) => Buffer.from(enc.map((b) => b ^ 0x5a)).toString('utf8')
  }
  const startLan = async (https: boolean, lanTelemetry: boolean): Promise<ServerHandle> => {
    await server!.close()
    settings = { ...settings, lan: { ...settings.lan, enabled: true, https }, flight: { ...settings.flight, lanTelemetry } }
    const view = createViewStore({ file: join(dir, 'view.json'), onChange: () => {}, onError: () => {} })
    return startServer({
      store: new Store(emptyState(), ref, DEFAULT_COSTS),
      ref,
      settings: () => settings,
      staticDir: dir,
      onSettings,
      onResync: () => {},
      port: 0,
      view,
      flight: { view: () => flight, frame: () => HUD, action: (req) => onAction(req), actionLog: () => LOG },
      ...(https && { openTls: () => openTls({ dir: tlsDir, safeStorage, interfaces: networkInterfaces }), tlsCheckMs: 30 })
    })
  }
  /** subscribes and returns every telemetry frame it gets */
  const subscribe = async (ws: WebSocket): Promise<(HudFrame | null)[]> => {
    const frames: (HudFrame | null)[] = []
    ws.on('message', (d) => {
      const m = JSON.parse(d.toString()) as ServerMsg
      if (m.type === 'telemetry') frames.push(m.frame)
    })
    await new Promise<void>((res, rej) => {
      ws.once('open', () => res())
      ws.once('error', rej)
    })
    ws.send(JSON.stringify({ type: 'telemetry.subscribe', requestId: 't1' } satisfies ClientMsg))
    await until(() => frames.length >= 1)
    return frames
  }
  const local = (): WebSocket => {
    const ws = new WebSocket(`ws://127.0.0.1:${server!.port}/ws`)
    sockets.push({ ws } as Client)
    return ws
  }

  beforeEach(() => {
    tlsDir = mkdtempSync(join(tmpdir(), 'bca-flight-tls-'))
  })
  afterEach(() => rmSync(tlsDir, { recursive: true, force: true }))

  it('a second screen over plain HTTP gets null frames even when allowed; this PC gets the readings', async () => {
    server = await startLan(false, true)
    const lanWs = new WebSocket(`ws://${ip}:${server.port}/ws?token=${TOKEN}`)
    sockets.push({ ws: lanWs } as Client)
    expect(await subscribe(lanWs)).toEqual([null])
    expect(await subscribe(local())).toEqual([HUD])
  })

  it('a second screen over HTTPS gets the readings only while SHOW TELEMETRY ON SECOND SCREENS is on', async () => {
    server = await startLan(true, false)
    const ca = readFileSync(join(tlsDir, 'tls', 'ca.crt'), 'utf8')
    const lanWs = new WebSocket(`wss://${ip}:${server.port}/ws?token=${TOKEN}`, { ca })
    sockets.push({ ws: lanWs } as Client)
    const frames = await subscribe(lanWs)
    expect(frames).toEqual([null])
    settings = { ...settings, flight: { ...settings.flight, lanTelemetry: true } }
    server.telemetryFrame()
    await until(() => frames.length === 2)
    expect(frames[1]).toEqual(HUD)
  })
})

