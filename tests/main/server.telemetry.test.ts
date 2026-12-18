// Telemetry frames over the socket: only to clients that subscribed, never in the snapshot.
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import WebSocket from 'ws'
import { loadReferenceData } from '@core/data/load'
import { Store } from '@core/model/store'
import { emptyState } from '@core/model/types'
import { DEFAULT_COSTS } from '@core/plan/travel'
import type { ClientMsg, ServerMsg } from '@shared/protocol'
import type { FlightView, HudFrame } from '@shared/telemetry'
import { initialLogFlight } from '../../src/core/log/flightLog'
import { createDefaultSettings } from '../../src/main/settings'
import { startServer, type ServerHandle } from '../../src/main/server'
import { createViewStore } from '../../src/main/viewStore'

const ref = loadReferenceData(resolve(__dirname, '../../data/reference'))
const TOKEN = 'tok-secret-123'

let dir: string
let server: ServerHandle | null
let sockets: Client[]
let current: HudFrame | null

class Client {
  readonly messages: ServerMsg[] = []
  private constructor(readonly ws: WebSocket) {
    ws.on('message', (d) => this.messages.push(JSON.parse(d.toString()) as ServerMsg))
  }
  static async open(port: number): Promise<Client> {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`)
    const c = new Client(ws)
    sockets.push(c)
    await new Promise<void>((res, rej) => {
      ws.once('open', () => res())
      ws.once('error', rej)
    })
    await until(() => c.messages.some((m) => m.type === 'flight'))
    return c
  }
  send(msg: ClientMsg): void {
    this.ws.send(JSON.stringify(msg))
  }
  frames(): (HudFrame | null)[] {
    return this.messages.flatMap((m) => (m.type === 'telemetry' ? [m.frame] : []))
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
const settle = (ms = 60) => new Promise((r) => setTimeout(r, ms))

const VIEW: FlightView = { telemetry: { state: 'connected', port: 2942, build: '5.0.1', changed: [], error: null }, passphrase: { source: 'profile' as const, profileMiss: null, unreadable: false }, log: initialLogFlight(), speeds: null, actions: { allowed: false, available: [], pending: [] } }
const SHIP: HudFrame = {
  actor: null,
  ship: {
    name: null, className: null, speed: 100, heading: 10, altitude: 5, radarAltitude: null, verticalSpeed: null,
    g: null, gMax: null, hydrogen: null, quantumFuel: null, boost: null, landed: false, gear: 'retracted',
    vtol: 'retracted', doorsOpen: false, doorsLocked: false, lights: false,
    power: { all: true, shields: true, thrusters: true, weapons: false },
    assists: { decoupled: false, gSafe: true, proximity: false, esp: false },
    warnings: null, shields: null, hull: null, masterMode: 'scm', quantum: null
  }
}
const withGear = (gear: 'deployed'): HudFrame => ({ ...SHIP, ship: { ...SHIP.ship!, gear } })

async function start(): Promise<ServerHandle> {
  const settings = createDefaultSettings()
  settings.lan.token = TOKEN
  const view = createViewStore({ file: join(dir, 'view.json'), onChange: () => {}, onError: () => {} })
  return startServer({
    store: new Store(emptyState(), ref, DEFAULT_COSTS),
    ref,
    settings: () => settings,
    staticDir: dir,
    onSettings: async () => {},
    onResync: () => {},
    port: 0,
    view,
    flight: { view: () => VIEW, frame: () => current }
  })
}

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'bca-server-telemetry-'))
  sockets = []
  current = SHIP
  server = await start()
})
afterEach(async () => {
  for (const c of sockets) c.ws.terminate()
  await server?.close()
  rmSync(dir, { recursive: true, force: true })
})

describe('telemetry frames over the socket', () => {
  it('a client gets no telemetry until it subscribes, then the current frame at once', async () => {
    const a = await Client.open(server!.port)
    server!.telemetryFrame()
    await settle()
    expect(a.frames()).toEqual([])
    a.send({ type: 'telemetry.subscribe', requestId: 's1' })
    expect(await a.ack('s1')).toMatchObject({ ok: true })
    await until(() => a.frames().length === 1)
    expect(a.frames()[0]).toEqual(SHIP)
  })

  it('subscribing while the frame is null sends null', async () => {
    current = null
    const a = await Client.open(server!.port)
    a.send({ type: 'telemetry.subscribe', requestId: 's1' })
    await until(() => a.frames().length === 1)
    expect(a.frames()[0]).toBeNull()
  })

  it('a discrete change reaches a subscriber at once', async () => {
    const a = await Client.open(server!.port)
    a.send({ type: 'telemetry.subscribe', requestId: 's1' })
    await until(() => a.frames().length === 1)
    current = withGear('deployed')
    server!.telemetryFrame()
    await until(() => a.frames().length === 2)
    expect(a.frames()[1]).toEqual(current)
  })

  it('unsubscribe stops frames', async () => {
    const a = await Client.open(server!.port)
    a.send({ type: 'telemetry.subscribe', requestId: 's1' })
    await until(() => a.frames().length === 1)
    a.send({ type: 'telemetry.unsubscribe', requestId: 'u1' })
    expect(await a.ack('u1')).toMatchObject({ ok: true })
    current = withGear('deployed')
    server!.telemetryFrame()
    await settle()
    expect(a.frames()).toHaveLength(1)
  })

  it('a closed socket is dropped from subscribers', async () => {
    const a = await Client.open(server!.port)
    a.send({ type: 'telemetry.subscribe', requestId: 's1' })
    await until(() => a.frames().length === 1)
    a.ws.close()
    await until(() => server!.telemetrySubscribers() === 0)
    current = withGear('deployed')
    expect(() => server!.telemetryFrame()).not.toThrow()
    expect(server!.telemetrySubscribers()).toBe(0)
  })

  it('two clients subscribe independently', async () => {
    const a = await Client.open(server!.port)
    const b = await Client.open(server!.port)
    a.send({ type: 'telemetry.subscribe', requestId: 's1' })
    await until(() => a.frames().length === 1)
    current = withGear('deployed')
    server!.telemetryFrame()
    await until(() => a.frames().length === 2)
    await settle()
    expect(b.frames()).toEqual([])
  })

  it('subscribing again restarts the stream with the current frame', async () => {
    const a = await Client.open(server!.port)
    a.send({ type: 'telemetry.subscribe', requestId: 's1' })
    a.send({ type: 'telemetry.subscribe', requestId: 's2' })
    await until(() => a.frames().length === 2)
  })

  it('frames are not in the snapshot', async () => {
    const a = await Client.open(server!.port)
    const snapshot = a.messages.find((m) => m.type === 'snapshot')!
    expect(Object.keys(snapshot)).not.toContain('frame')
    expect(Object.keys(snapshot)).not.toContain('telemetry')
  })

  it('status leaving connected sends null to subscribers', async () => {
    const a = await Client.open(server!.port)
    a.send({ type: 'telemetry.subscribe', requestId: 's1' })
    await until(() => a.frames().length === 1)
    current = null
    server!.telemetryFrame()
    await until(() => a.frames().length === 2)
    expect(a.frames()[1]).toBeNull()
  })

  it('a restart drops the subscriptions', async () => {
    const a = await Client.open(server!.port)
    a.send({ type: 'telemetry.subscribe', requestId: 's1' })
    await until(() => a.frames().length === 1)
    await server!.restart()
    current = withGear('deployed')
    server!.telemetryFrame()
    await settle()
    expect(a.frames()).toHaveLength(1)
  })
})
