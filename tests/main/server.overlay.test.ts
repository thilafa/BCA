// The overlay's runtime over the socket: sent on connect and on every change, and the overlay control messages
// (mode, step, hover) routed to the main process from this PC only.
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import WebSocket from 'ws'
import { loadReferenceData } from '@core/data/load'
import { Store } from '@core/model/store'
import { emptyState } from '@core/model/types'
import { DEFAULT_COSTS } from '@core/plan/travel'
import { OVERLAY_LOCAL_ONLY, type ClientMsg, type OverlayRuntime, type ServerMsg } from '@shared/protocol'
import { createDefaultSettings } from '../../src/main/settings'
import { startServer, type ServerHandle, type ServerOptions } from '../../src/main/server'

const ref = loadReferenceData(resolve(__dirname, '../../data/reference'))

let dir: string
let server: ServerHandle | null
let sockets: Client[]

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
    return c
  }
  send(msg: ClientMsg): void {
    this.ws.send(JSON.stringify(msg))
  }
  overlays(): OverlayRuntime[] {
    return this.messages.flatMap((m) => (m.type === 'overlay' ? [m.overlay] : []))
  }
  async ack(requestId: string): Promise<Extract<ServerMsg, { type: 'ack' }>> {
    const find = () => this.messages.find((m): m is Extract<ServerMsg, { type: 'ack' }> => m.type === 'ack' && m.requestId === requestId)
    await until(() => find() !== undefined)
    return find()!
  }
  /** the status message arrives last in the connect sequence */
  async connected(): Promise<void> {
    await until(() => this.messages.some((m) => m.type === 'status'))
  }
}

async function until(cond: () => boolean, ms = 2000): Promise<void> {
  const end = Date.now() + ms
  while (!cond()) {
    if (Date.now() > end) throw new Error('timed out waiting for condition')
    await new Promise((r) => setTimeout(r, 5))
  }
}

const start = (over: Partial<ServerOptions> = {}): Promise<ServerHandle> =>
  startServer({
    store: new Store(emptyState(), ref, DEFAULT_COSTS),
    ref,
    settings: () => createDefaultSettings(),
    staticDir: dir,
    onSettings: async () => {},
    onResync: () => {},
    port: 0,
    ...over
  })

let runtime: OverlayRuntime
const overlay = { runtime: () => runtime, event: vi.fn(), hover: vi.fn() }

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'bca-server-overlay-'))
  sockets = []
  server = null
  runtime = { mode: 'playing', hidden: false, ticks: 0 }
  overlay.event.mockReset()
  overlay.hover.mockReset()
})
afterEach(async () => {
  for (const c of sockets) c.ws.terminate()
  await server?.close()
  rmSync(dir, { recursive: true, force: true })
})

describe('the overlay over the socket', () => {
  it('sends overlay on connect', async () => {
    runtime = { mode: 'editing', hidden: false, ticks: 2 }
    server = await start({ overlay })
    const a = await Client.open(server.port)
    await until(() => a.overlays().length > 0)
    expect(a.overlays()).toEqual([{ mode: 'editing', hidden: false, ticks: 2 }])
    // after the session message, as part of the connect sequence
    const types = a.messages.map((m) => m.type)
    expect(types.indexOf('overlay')).toBeGreaterThan(types.indexOf('session'))
  })

  it('sends no overlay message without an overlay option', async () => {
    server = await start()
    const a = await Client.open(server.port)
    await a.connected()
    expect(a.overlays()).toEqual([])
  })

  it('routes overlay.mode / overlay.step / overlay.hover from this PC', async () => {
    server = await start({ overlay })
    const a = await Client.open(server.port)
    a.send({ type: 'overlay.mode', requestId: 'm-1', mode: 'editing' })
    expect(await a.ack('m-1')).toEqual({ type: 'ack', requestId: 'm-1', ok: true })
    expect(overlay.event).toHaveBeenLastCalledWith({ type: 'mode', mode: 'editing' })
    a.send({ type: 'overlay.step', requestId: 's-1', delta: 1 })
    expect(await a.ack('s-1')).toMatchObject({ ok: true })
    expect(overlay.event).toHaveBeenLastCalledWith({ type: 'step', delta: 1 })
    a.send({ type: 'overlay.step', requestId: 's-2', delta: -1 })
    expect(await a.ack('s-2')).toMatchObject({ ok: true })
    expect(overlay.event).toHaveBeenLastCalledWith({ type: 'step', delta: -1 })
    a.send({ type: 'overlay.hover', requestId: 'h-1', over: true })
    expect(await a.ack('h-1')).toMatchObject({ ok: true })
    expect(overlay.hover).toHaveBeenLastCalledWith(true)
    a.send({ type: 'overlay.hover', requestId: 'h-2', over: false })
    expect(await a.ack('h-2')).toMatchObject({ ok: true })
    expect(overlay.hover).toHaveBeenLastCalledWith(false)
    expect(overlay.event).toHaveBeenCalledTimes(3)
    expect(overlay.hover).toHaveBeenCalledTimes(2)
  })

  it('refuses malformed overlay messages', async () => {
    server = await start({ overlay })
    const a = await Client.open(server.port)
    a.send({ type: 'overlay.mode', requestId: 'bad-m', mode: 'flying' } as unknown as ClientMsg)
    a.send({ type: 'overlay.step', requestId: 'bad-s', delta: 2 } as unknown as ClientMsg)
    a.send({ type: 'overlay.hover', requestId: 'bad-h', over: 'yes' } as unknown as ClientMsg)
    for (const id of ['bad-m', 'bad-s', 'bad-h']) expect(await a.ack(id)).toMatchObject({ ok: false })
    expect(overlay.event).not.toHaveBeenCalled()
    expect(overlay.hover).not.toHaveBeenCalled()
  })

  it('refuses them without an overlay option', async () => {
    server = await start()
    const a = await Client.open(server.port)
    a.send({ type: 'overlay.mode', requestId: 'm-1', mode: 'editing' })
    a.send({ type: 'overlay.step', requestId: 's-1', delta: 1 })
    a.send({ type: 'overlay.hover', requestId: 'h-1', over: true })
    for (const id of ['m-1', 's-1', 'h-1']) expect(await a.ack(id)).toEqual({ type: 'ack', requestId: id, ok: false, error: OVERLAY_LOCAL_ONLY })
  })

  it('broadcastOverlay reaches every client', async () => {
    server = await start({ overlay })
    const a = await Client.open(server.port)
    const b = await Client.open(server.port)
    for (const c of [a, b]) await until(() => c.overlays().length === 1)
    runtime = { mode: 'playing', hidden: true, ticks: -1 }
    server.broadcastOverlay()
    for (const c of [a, b]) {
      await until(() => c.overlays().length === 2)
      expect(c.overlays().at(-1)).toEqual({ mode: 'playing', hidden: true, ticks: -1 })
    }
  })
})
