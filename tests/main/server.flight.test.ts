// The flight view over the socket: sent after the view message and on every change; the telemetry setting is
// changed from this PC only.
import { mkdtempSync, rmSync } from 'node:fs'
import { networkInterfaces, tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import WebSocket from 'ws'
import { loadReferenceData } from '@core/data/load'
import { Store } from '@core/model/store'
import { emptyState } from '@core/model/types'
import { DEFAULT_COSTS } from '@core/plan/travel'
import { FLIGHT_LOCAL_ONLY, type ClientMsg, type ServerMsg, type SettingsPatch } from '@shared/protocol'
import type { FlightView } from '@shared/telemetry'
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

const OFF: FlightView = { telemetry: { state: 'off', port: null, build: null, changed: [], error: null }, log: initialLogFlight(), speeds: null }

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
    flight: { view: () => flight, frame: () => null }
  })
}

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'bca-server-flight-'))
  sockets = []
  settings = createDefaultSettings()
  settings.lan.token = TOKEN
  flight = OFF
  onSettings.mockReset()
  onSettings.mockImplementation(async (patch) => {
    if (patch.flight?.skin !== undefined) settings = { ...settings, flight: { ...settings.flight, skin: patch.flight.skin } }
    if (patch.flight?.telemetry !== undefined) settings = { ...settings, flight: { ...settings.flight, telemetry: patch.flight.telemetry } }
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
      expect(c.flights()[0]).toEqual({ telemetry: { state: 'off', port: null, build: null, changed: [], error: null }, log: initialLogFlight(), speeds: null })
      const types = c.messages.map((m) => m.type)
      expect(types.indexOf('flight')).toBeGreaterThan(types.indexOf('view'))
    }
    flight = { telemetry: { state: 'connected', port: 2942, build: '5.0.1', changed: [], error: null }, log: { ...initialLogFlight(), armistice: true }, speeds: { className: 'DRAK_Ironclad', name: 'Ironclad', scm: 110, boost: 290, max: 900 } }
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

describe.skipIf(!lanIp())('the telemetry setting from the LAN', () => {
  const ip = lanIp()!
  beforeEach(async () => {
    await server!.close()
    settings = { ...settings, lan: { ...settings.lan, enabled: true, https: false } }
    server = await start()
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
})
