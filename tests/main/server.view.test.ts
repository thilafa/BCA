// The shared view (camera direction, held stop, arrived-since) over the socket: sent on connect and on every change,
// the hold decided by whether a batch was applied by BCA on its own (`auto`) or by a tap.
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import WebSocket from 'ws'
import { loadReferenceData } from '@core/data/load'
import type { Command } from '@core/model/commands'
import { Store } from '@core/model/store'
import { emptyState, type PickupLeg } from '@core/model/types'
import { nextStopIndex } from '@core/plan/buildPlan'
import { confirmLegCommands } from '@core/plan/stopCommands'
import { DEFAULT_COSTS } from '@core/plan/travel'
import { VIEW_CAMERA_INVALID, type ClientMsg, type ServerMsg, type ViewState } from '@shared/protocol'
import { createDefaultSettings } from '../../src/main/settings'
import { startServer, type ServerHandle } from '../../src/main/server'
import { createViewStore } from '../../src/main/viewStore'

const ref = loadReferenceData(resolve(__dirname, '../../data/reference'))
const locId = (name: string): string => ref.locations.find((l) => l.name === name)!.id
const A = locId('Port Tressler')
const B = locId('Everus Harbor')
const D = locId('Seraphim Station')
const SHIP = 'Crusader C2 Hercules Starlifter'

let dir: string
let store: Store
let server: ServerHandle | null
let sockets: Client[]
let errors: unknown[]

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
  views(): ViewState[] {
    return this.messages.flatMap((m) => (m.type === 'view' ? [m.view] : []))
  }
  /** the last view received, once one passes `cond` */
  async view(cond: (v: ViewState) => boolean = () => true): Promise<ViewState> {
    await until(() => this.views().some(cond))
    return this.views().filter(cond).at(-1)!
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

const leg = (id: string, location: string, scu: number): PickupLeg => ({ id, location, rawLocation: null, scu, source: 'user' })

/** At Everus with one contract: 32 Gold to pick up at Port Tressler (the next stop) for Seraphim. */
function seeded(): Store {
  const s = new Store(emptyState(), ref, DEFAULT_COSTS)
  const r = s.dispatchAll([
    { type: 'ship.select', origin: 'user', name: SHIP },
    { type: 'location.setCurrent', origin: 'user', id: B },
    {
      type: 'contract.manual',
      origin: 'user',
      contract: {
        id: 'M', title: 'M-TITLE', status: 'active', origin: 'user', acceptedAt: '2026-12-03T09:00:00.000Z', reward: 90_000, maxBoxSize: 16,
        objectives: [{ id: 'M:0', commodity: 'Gold', rawCommodity: 'Gold', scuTotal: 32, destination: D, rawDestination: null, pickups: [leg('M:0~p0', A, 32)] }],
        provenance: {}, conflicts: []
      }
    }
  ])
  expect(r.ok, r.ok ? '' : r.error).toBe(true)
  expect(s.plan.nextStop?.locationId).toBe(A)
  return s
}

/** SCU HERE? CONFIRM of the whole pickup at Tressler: the stop's only work, so it completes the stop */
function confirmPickup(): Command[] {
  const plan = store.plan
  const step = plan.hold.steps[nextStopIndex(plan)]
  return confirmLegCommands(step, { objectiveId: 'M:0', legId: 'M:0~p0' }, 32, { state: store.state, hold: plan.hold, stop: plan.nextStop! })
}

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'bca-server-view-'))
  sockets = []
  errors = []
  store = seeded()
  server = null
  const view = createViewStore({ file: join(dir, 'view.json'), onChange: () => server?.broadcastView(), onError: (e) => errors.push(e) })
  server = await startServer({
    store,
    ref,
    settings: () => createDefaultSettings(),
    staticDir: dir,
    onSettings: async () => {},
    onResync: () => {},
    port: 0,
    view
  })
})
afterEach(async () => {
  for (const c of sockets) c.ws.terminate()
  await server?.close()
  rmSync(dir, { recursive: true, force: true })
  expect(errors).toEqual([])
})

describe('the shared view over the socket', () => {
  it('sends view on connect and after a camera change', async () => {
    const a = await Client.open(server!.port)
    const b = await Client.open(server!.port)
    expect(await b.view()).toEqual({ camera: null, held: null, arrivedSince: false })
    // after the session message, as part of the connect sequence
    const types = b.messages.map((m) => m.type)
    expect(types.indexOf('view')).toBeGreaterThan(types.indexOf('session'))
    a.send({ type: 'view.camera', requestId: 'cam-1', direction: [0, 0, 2] })
    expect(await a.ack('cam-1')).toMatchObject({ ok: true })
    expect(await b.view((v) => v.camera !== null)).toEqual({ camera: [0, 0, 1], held: null, arrivedSince: false })
  })

  it('acks a bad direction with VIEW_CAMERA_INVALID', async () => {
    const a = await Client.open(server!.port)
    await a.view()
    a.send({ type: 'view.camera', requestId: 'cam-bad', direction: [0, 0, 0] })
    expect(await a.ack('cam-bad')).toEqual({ type: 'ack', requestId: 'cam-bad', ok: false, error: VIEW_CAMERA_INVALID })
    a.send({ type: 'view.camera', requestId: 'cam-junk', direction: 'up' } as unknown as ClientMsg)
    expect(await a.ack('cam-junk')).toMatchObject({ ok: false, error: VIEW_CAMERA_INVALID })
    expect(a.views()).toHaveLength(1)
  })

  it('an auto batch that completes a pickup holds the stop; the same batch without auto does not', async () => {
    const a = await Client.open(server!.port)
    await a.view()
    const snapshots = () => a.messages.filter((m) => m.type === 'snapshot').length

    // without auto (a tap): the stop is done, nothing is held
    a.send({ type: 'batch', requestId: 'tap-1', commands: confirmPickup() })
    expect(await a.ack('tap-1')).toMatchObject({ ok: true })
    expect(store.plan.nextStop?.locationId).toBe(D)
    // the batch's view change (if any) is sent before its ack: none arrived
    expect(a.views().every((v) => v.held === null)).toBe(true)

    // undone (a tap leaves no hold for undo to restore: the view does not change), the same batch applied by BCA on
    // its own holds the stop
    a.send({ type: 'undo', requestId: 'undo-1' })
    expect(await a.ack('undo-1')).toMatchObject({ ok: true })
    await until(() => snapshots() >= 3)
    expect(store.plan.nextStop?.locationId).toBe(A)
    expect(a.views()).toHaveLength(1)

    a.send({ type: 'batch', requestId: 'auto-1', commands: confirmPickup(), auto: true })
    expect(await a.ack('auto-1')).toMatchObject({ ok: true })
    const held = (await a.view((v) => v.held !== null)).held!
    expect(held.locationId).toBe(A)
    expect(held.work.load.length).toBeGreaterThan(0)
    expect(held.work.load.every((b) => b.objectiveId === 'M:0')).toBe(true)
  })

  it('a failed batch changes nothing', async () => {
    const a = await Client.open(server!.port)
    await a.view()
    const bad: Command = { type: 'contract.ended', origin: 'user', id: 'nope', status: 'failed' }
    a.send({ type: 'batch', requestId: 'bad-1', commands: [...confirmPickup(), bad], auto: true })
    expect(await a.ack('bad-1')).toMatchObject({ ok: false })
    expect(a.views()).toHaveLength(1)
  })

  it('a manual cargo batch releases a held stop', async () => {
    const a = await Client.open(server!.port)
    await a.view()
    a.send({ type: 'batch', requestId: 'auto-2', commands: confirmPickup(), auto: true })
    await a.view((v) => v.held !== null)
    a.send({ type: 'command', requestId: 'tap-2', command: { type: 'cargo.setAboard', origin: 'user', objectiveId: 'M:0', scu: 32 } })
    expect(await a.ack('tap-2')).toMatchObject({ ok: true })
    await until(() => a.views().at(-1)!.held === null)
  })

  it('undo right after an automatic batch lets the stop go: the hold is as before the batch', async () => {
    const a = await Client.open(server!.port)
    await a.view()
    a.send({ type: 'batch', requestId: 'auto-u', commands: confirmPickup(), auto: true })
    await a.view((v) => v.held !== null)
    a.send({ type: 'undo', requestId: 'undo-u' })
    expect(await a.ack('undo-u')).toMatchObject({ ok: true })
    expect(store.plan.nextStop?.locationId).toBe(A)
    await until(() => a.views().at(-1)!.held === null)
    expect(a.views().at(-1)).toEqual({ camera: null, held: null, arrivedSince: false })
  })

  it('undoing an automatic read lets the stop go too', async () => {
    const a = await Client.open(server!.port)
    await a.view()
    a.send({ type: 'batch', requestId: 'auto-r', commands: confirmPickup(), auto: true, readId: 'read-1' })
    await a.view((v) => v.held !== null)
    a.send({ type: 'undo', requestId: 'undo-r', readId: 'read-1' })
    expect(await a.ack('undo-r')).toMatchObject({ ok: true })
    await until(() => a.views().at(-1)!.held === null)
  })

  it('a failing view update after an applied batch is logged and the batch still acks ok', async () => {
    await server!.close()
    const logged: [string, unknown][] = []
    const boom = new Error('view broke')
    const view = createViewStore({ file: join(dir, 'view2.json'), onChange: () => {}, onError: (e) => errors.push(e) })
    const fail = (): never => {
      throw boom
    }
    const throwing: typeof view = { ...view, afterAuto: fail, afterManual: fail }
    server = await startServer({
      store,
      ref,
      settings: () => createDefaultSettings(),
      staticDir: dir,
      onSettings: async () => {},
      onResync: () => {},
      port: 0,
      view: throwing,
      logError: (what, e) => logged.push([what, e])
    })
    const a = await Client.open(server.port)
    a.send({ type: 'batch', requestId: 'auto-x', commands: confirmPickup(), auto: true })
    expect(await a.ack('auto-x')).toEqual({ type: 'ack', requestId: 'auto-x', ok: true })
    expect(store.plan.nextStop?.locationId).toBe(D)
    expect(logged).toHaveLength(1)
    expect(logged[0]![1]).toBe(boom)
    // the owner's own batch too
    a.send({ type: 'command', requestId: 'tap-x', command: { type: 'location.setCurrent', origin: 'user', id: A } })
    expect(await a.ack('tap-x')).toEqual({ type: 'ack', requestId: 'tap-x', ok: true })
    expect(logged).toHaveLength(2)
  })

  it('view.release clears the hold for every client', async () => {
    const a = await Client.open(server!.port)
    const b = await Client.open(server!.port)
    await b.view()
    a.send({ type: 'batch', requestId: 'auto-3', commands: confirmPickup(), auto: true })
    await b.view((v) => v.held !== null)
    b.send({ type: 'view.release', requestId: 'rel-1' })
    expect(await b.ack('rel-1')).toMatchObject({ ok: true })
    for (const c of [a, b]) await until(() => c.views().at(-1)!.held === null)
  })
})
