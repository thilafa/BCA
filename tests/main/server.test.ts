import * as http from 'node:http'
import * as https from 'node:https'
import * as net from 'node:net'
import * as tls from 'node:tls'
import { networkInterfaces } from 'node:os'
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest'
import WebSocket from 'ws'
import { loadReferenceData } from '@core/data/load'
import type { Command } from '@core/model/commands'
import { Store } from '@core/model/store'
import { emptyState } from '@core/model/types'
import { DEFAULT_COSTS } from '@core/plan/travel'
import type { ReadResult } from '@core/reader/types'
import QRCode from 'qrcode'
import { CAPTURE_SETTINGS_LOCAL_ONLY, FIREWALL_LOCAL_ONLY, OVERLAY_SETTINGS_LOCAL_ONLY, LAN_HTTPS_LOCAL_ONLY, PAIRING_CODE_LOCAL_ONLY, UNPAIR_LOCAL_ONLY, LAN_PORT_LOCAL_ONLY, LOG_LOCAL_ONLY, MAX_QUEUED_CAPTURES, READ_QUEUE_FULL, READER_LOCAL_ONLY, TOO_LATE_TO_UNDO, type ClientMsg, type ServerMsg, type SettingsPatch } from '@shared/protocol'
import { createDefaultSettings, type Settings } from '../../src/main/settings'
import { HTTPS_NOT_SET_UP, isAuthorized, pairingCookies, pairingCookieValues, pickLanAddress, READ_ALREADY_APPLIED, READ_TARGET_UNKNOWN, startServer, type InterfaceMap, type ReadOutcome, type ServerHandle } from '../../src/main/server'
import { createCa, openTls, TLS_FAILED, TLS_NO_ENCRYPTION, TlsUnavailableError, type Tls } from '../../src/main/tls'
import { entryPage, entryPageCsp, HTTP_CHOICE_COOKIE, PROBE_PATH, USE_HTTP_PATH } from '../../src/main/entryPage'

const ref = loadReferenceData(resolve(__dirname, '../../data/reference'))
const TOKEN = 'tok-secret-123'
const CODE = '482913'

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
  static async open(port: number, query = '', o: { host?: string; headers?: Record<string, string> } = {}): Promise<Client> {
    const ws = new WebSocket(`ws://${o.host ?? '127.0.0.1'}:${port}/ws${query}`, { headers: o.headers })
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
  writeFileSync(join(dir, 'manifest.webmanifest'), '{}')
  mkdirSync(join(dir, 'sounds'))
  writeFileSync(join(dir, 'sounds', 'click1.wav'), 'RIFF')
  writeFileSync(join(dir, 'secret.txt'), 'outside')
  sockets = []
  store = new Store(emptyState(), ref, DEFAULT_COSTS)
  settings = createDefaultSettings()
  settings.lan.token = TOKEN
  settings.lan.code = CODE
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

describe('pairing cookies', () => {
  it('over HTTPS: a __Host- cookie (Secure, Path=/, no Domain) and the plain-HTTP name expired in the same response', () => {
    const [secure, expired, ...rest] = pairingCookies(true, 'a b')
    expect(rest).toEqual([])
    expect(secure).toBe('__Host-bca_token=a%20b; Secure; HttpOnly; SameSite=Strict; Path=/')
    expect(secure).not.toMatch(/Domain=/i)
    expect(expired).toBe('bca_token=; Max-Age=0; HttpOnly; SameSite=Strict; Path=/')
  })

  it('over plain HTTP: bca_token without Secure, a different name from the HTTPS one', () => {
    expect(pairingCookies(false, 'tok')).toEqual(['bca_token=tok; HttpOnly; SameSite=Strict; Path=/'])
    // a browser keeps a Secure cookie from being replaced over plain HTTP only when the names match (RFC 6265bis 5.7)
    const name = (c: string) => c.slice(0, c.indexOf('='))
    expect(name(pairingCookies(true, 'tok')[0]!)).not.toBe(name(pairingCookies(false, 'tok')[0]!))
  })

  it('reads the token from either name, decoded', () => {
    expect(pairingCookieValues('bca_token=a%20b')).toEqual(['a b'])
    expect(pairingCookieValues('x=1; __Host-bca_token=tok')).toEqual(['tok'])
    expect(pairingCookieValues('__Host-bca_token=one; bca_token=two')).toEqual(['one', 'two'])
    expect(pairingCookieValues('other_bca_token=x; bca_token=%E0%A4%A')).toEqual([])
    expect(pairingCookieValues(undefined)).toEqual([])
  })
})

describe('capture.preview', () => {
  let capturing: ServerHandle
  let result: { dataUrl: string } | { error: string }
  beforeEach(async () => {
    result = { dataUrl: 'data:image/png;base64,AAAA' }
    capturing = await startServer({
      store, ref, settings: () => settings, staticDir: dir, onSettings, onResync, port: 0,
      onCapturePreview: async () => result,
      getHotkeyError: () => 'HOTKEY F9 NOT REGISTERED'
    })
  })
  afterEach(() => capturing.close())

  it('acks and sends the frame, capturing anew for a repeated requestId', async () => {
    const c = await Client.open(capturing.port)
    await c.waitFor('snapshot')
    c.send({ type: 'capture.preview', requestId: 'p1' })
    expect(await c.waitFor('capture.preview')).toEqual({ type: 'capture.preview', requestId: 'p1', dataUrl: 'data:image/png;base64,AAAA' })
    expect(c.of('ack')).toEqual([{ type: 'ack', requestId: 'p1', ok: true }])
    result = { dataUrl: 'data:image/png;base64,BBBB' }
    c.send({ type: 'capture.preview', requestId: 'p1' })
    expect((await c.waitFor('capture.preview', 2)).dataUrl).toBe('data:image/png;base64,BBBB')
  })

  it('reports a capture error in both the ack and the preview message', async () => {
    result = { error: 'SET THE GAME TO BORDERLESS WINDOWED' }
    const c = await Client.open(capturing.port)
    await c.waitFor('snapshot')
    c.send({ type: 'capture.preview', requestId: 'p2' })
    expect(await c.waitFor('capture.preview')).toEqual({ type: 'capture.preview', requestId: 'p2', dataUrl: null, error: 'SET THE GAME TO BORDERLESS WINDOWED' })
    expect(c.of('ack')).toEqual([{ type: 'ack', requestId: 'p2', ok: false, error: 'SET THE GAME TO BORDERLESS WINDOWED' }])
  })

  it('a throwing capture becomes an error, not a hang', async () => {
    const bad = await startServer({ store, ref, settings: () => settings, staticDir: dir, onSettings, onResync, port: 0, onCapturePreview: async () => Promise.reject(new Error('boom')) })
    try {
      const c2 = await Client.open(bad.port)
      await c2.waitFor('snapshot')
      c2.send({ type: 'capture.preview', requestId: 'p3' })
      expect((await c2.waitFor('capture.preview')).error).toBe('boom')
    } finally {
      await bad.close()
    }
  })

  it('concurrent preview requests share one capture', async () => {
    let release!: () => void
    const grab = vi.fn(() => new Promise<{ dataUrl: string }>((r) => (release = () => r({ dataUrl: 'data:image/jpeg;base64,AA' }))))
    const shared = await startServer({ store, ref, settings: () => settings, staticDir: dir, onSettings, onResync, port: 0, onCapturePreview: grab })
    try {
      const c = await Client.open(shared.port)
      await c.waitFor('snapshot')
      c.send({ type: 'capture.preview', requestId: 'a' })
      c.send({ type: 'capture.preview', requestId: 'b' })
      await settle()
      release()
      await c.waitFor('capture.preview', 2)
      expect(grab).toHaveBeenCalledTimes(1)
      expect(c.of('capture.preview').map((m) => m.requestId).sort()).toEqual(['a', 'b'])
    } finally {
      await shared.close()
    }
  })

  it('status carries the hotkey error', async () => {
    const c = await Client.open(capturing.port)
    expect((await c.waitFor('status')).hotkeyError).toBe('HOTKEY F9 NOT REGISTERED')
  })
})

describe('freight.teach', () => {
  let teaching: ServerHandle
  let onFreightTeach: Mock<(readId: string, tile: number, size: number) => Promise<string | null>>
  beforeEach(async () => {
    onFreightTeach = vi.fn(async () => null)
    teaching = await startServer({ store, ref, settings: () => settings, staticDir: dir, onSettings, onResync, port: 0, onFreightTeach })
  })
  afterEach(() => teaching.close())

  it('status carries the taught box sizes per size', async () => {
    await teaching.close()
    teaching = await startServer({ store, ref, settings: () => settings, staticDir: dir, onSettings, onResync, port: 0, onFreightTeach, getTaughtSizes: () => ({ 16: 2, 32: 1 }) })
    const c = await Client.open(teaching.port)
    expect((await c.waitFor('status')).taughtSizes).toEqual({ 16: 2, 32: 1 })
  })

  it('stores the taught size and acks; a refusal is the ack error', async () => {
    const c = await Client.open(teaching.port)
    await c.waitFor('snapshot')
    c.send({ type: 'freight.teach', requestId: 't1', readId: 'r1', tile: 2, size: 16 })
    expect(await c.waitFor('ack')).toEqual({ type: 'ack', requestId: 't1', ok: true })
    expect(onFreightTeach).toHaveBeenCalledWith('r1', 2, 16)
    onFreightTeach.mockResolvedValue('NO BOX WAS FOUND IN THAT TILE')
    c.send({ type: 'freight.teach', requestId: 't2', readId: 'r1', tile: 3, size: 16 })
    expect(await c.waitFor('ack', 2)).toEqual({ type: 'ack', requestId: 't2', ok: false, error: 'NO BOX WAS FOUND IN THAT TILE' })
  })

  it('refuses a malformed request without storing anything', async () => {
    const c = await Client.open(teaching.port)
    await c.waitFor('snapshot')
    c.send({ type: 'freight.teach', requestId: 't3', readId: '', tile: -1, size: 1.5 } as never)
    expect(await c.waitFor('ack')).toMatchObject({ requestId: 't3', ok: false })
    expect(onFreightTeach).not.toHaveBeenCalled()
  })
})

describe('read.request', () => {
  const readResult = (over: Partial<ReadResult> = {}): ReadResult => ({
    id: 'r1',
    at: '2026-11-26T10:00:00.000Z',
    engine: 'paddle',
    model: null,
    ms: 40,
    fields: { title: 'Haul', reward: 1000, maxBoxSize: null, objectives: [], uncertain: ['maxBoxSize'] },
    matchedContractId: null,
    ...over
  })
  type Capture = () => Promise<{ shot: unknown } | { error: string }>
  let reading: ServerHandle | null
  let onReadShot: Mock<(shot: unknown) => Promise<ReadOutcome>>
  /** a server whose reader takes a shot ('png' unless `capture` says otherwise) and reads it with `read` */
  const reader = async (read: (shot: unknown) => Promise<ReadOutcome>, capture: Capture = async () => ({ shot: 'png' })): Promise<ServerHandle> => {
    await reading?.close()
    onReadShot = vi.fn(read)
    reading = await startServer({ store, ref, settings: () => settings, staticDir: dir, onSettings, onResync, port: 0, onCapture: capture, onReadShot })
    return reading
  }
  /** reads that wait until released, in the order they started */
  const held = (): { read: (shot: unknown) => Promise<ReadOutcome>; release: (result: ReadResult) => void; started: () => number } => {
    const waiting: ((o: ReadOutcome) => void)[] = []
    return {
      read: () => new Promise((r) => waiting.push(r)),
      release: (result) => waiting.shift()!({ result }),
      started: () => waiting.length
    }
  }
  beforeEach(async () => {
    reading = null
    await reader(async () => ({ result: readResult() }))
  })
  afterEach(() => reading?.close())

  it('acks the requester and broadcasts the result to every client; the requester copy names its request', async () => {
    const a = await Client.open(reading!.port)
    const b = await Client.open(reading!.port)
    await a.waitFor('snapshot')
    await b.waitFor('snapshot')
    a.send({ type: 'read.request', requestId: 'q1' })
    expect(await a.waitFor('read.result')).toEqual({ type: 'read.result', result: readResult(), requestId: 'q1' })
    expect(await b.waitFor('read.result')).toEqual({ type: 'read.result', result: readResult() })
    expect(a.of('ack')).toEqual([{ type: 'ack', requestId: 'q1', ok: true, readId: 'r1' }])
    expect(b.of('ack')).toEqual([])
    expect(onReadShot).toHaveBeenCalledWith('png')
  })

  it('a capture error fails the ack and still reaches every client as a result', async () => {
    const s = await reader(async () => ({ result: readResult() }), async () => ({ error: 'SET THE GAME TO BORDERLESS WINDOWED' }))
    const a = await Client.open(s.port)
    const b = await Client.open(s.port)
    await b.waitFor('snapshot')
    a.send({ type: 'read.request', requestId: 'q2' })
    const ack = await a.waitFor('ack')
    expect(ack).toEqual({ type: 'ack', requestId: 'q2', ok: false, error: 'SET THE GAME TO BORDERLESS WINDOWED', readId: expect.any(String) })
    const failed = (await b.waitFor('read.result')).result
    expect(failed.error).toBe('SET THE GAME TO BORDERLESS WINDOWED')
    // the requester's ack names its own read, so it is bound by identity, never by arrival order
    expect(ack.readId).toBe(failed.id)
    expect(onReadShot).not.toHaveBeenCalled()
  })

  it('a hotkey press during a read takes its own capture and gets its own result', async () => {
    const reads = held()
    let shots = 0
    const s = await reader(reads.read, async () => ({ shot: `png${++shots}` }))
    const a = await Client.open(s.port)
    await a.waitFor('snapshot')
    a.send({ type: 'read.request', requestId: 'q3' })
    await until(() => reads.started() === 1)
    const hotkey = s.requestRead()
    await until(() => shots === 2)
    // the second shot waits for the first read: reads run one at a time, in capture order
    expect(onReadShot.mock.calls).toEqual([['png1']])
    reads.release(readResult({ id: 'first' }))
    await until(() => reads.started() === 1)
    reads.release(readResult({ id: 'second' }))
    expect((await hotkey).result.id).toBe('second')
    expect(await a.waitFor('ack')).toEqual({ type: 'ack', requestId: 'q3', ok: true, readId: 'first' })
    await a.waitFor('read.result', 2)
    expect(a.of('read.result').map((m) => m.result.id)).toEqual(['first', 'second'])
    expect(onReadShot.mock.calls).toEqual([['png1'], ['png2']])
  })

  it('the hotkey path broadcasts without an ack; a throwing read becomes a failed result with a fixed message', async () => {
    const s = await reader(async () => {
      throw new Error('boom C:\Users\someone\secret.txt')
    })
    const a = await Client.open(s.port)
    await a.waitFor('snapshot')
    const outcome = await s.requestRead()
    expect(outcome).toMatchObject({ error: 'READ FAILED', result: { error: 'READ FAILED' } })
    expect((await a.waitFor('read.result')).result.error).toBe('READ FAILED')
    expect(JSON.stringify(a.messages)).not.toContain('boom')
    expect(a.of('ack')).toEqual([])
  })

  it('a thrown read fails the requester ack with the fixed message', async () => {
    const s = await reader(async () => {
      throw new Error('boom')
    })
    const a = await Client.open(s.port)
    await a.waitFor('snapshot')
    a.send({ type: 'read.request', requestId: 'q7' })
    expect(await a.waitFor('ack')).toEqual({ type: 'ack', requestId: 'q7', ok: false, error: 'READ FAILED', readId: expect.any(String) })
  })

  it('an outcome without a result is never broadcast as is: it becomes READ FAILED', async () => {
    const s = await reader(async () => ({}) as ReadOutcome)
    const a = await Client.open(s.port)
    await a.waitFor('snapshot')
    a.send({ type: 'read.request', requestId: 'q10' })
    expect(await a.waitFor('ack')).toEqual({ type: 'ack', requestId: 'q10', ok: false, error: 'READ FAILED', readId: expect.any(String) })
    expect((await a.waitFor('read.result')).result).toMatchObject({ error: 'READ FAILED', fields: { objectives: [] } })
  })

  it('a read that fails (a stalled OCR worker) does not jam the queue: the next SCAN reads anew', async () => {
    let first = true
    const s = await reader(async () => {
      if (first) {
        first = false
        throw new Error('OcrTimeout')
      }
      return { result: readResult() }
    })
    const a = await Client.open(s.port)
    await a.waitFor('snapshot')
    a.send({ type: 'read.request', requestId: 'q8' })
    expect((await a.waitFor('ack')).ok).toBe(false)
    a.send({ type: 'read.request', requestId: 'q9' })
    expect(await a.waitFor('ack', 2)).toEqual({ type: 'ack', requestId: 'q9', ok: true, readId: 'r1' })
    expect(onReadShot).toHaveBeenCalledTimes(2)
  })

  it('a capture error is broadcast at once, before the running read ends', async () => {
    const reads = held()
    let shots = 0
    const s = await reader(reads.read, async () => (++shots === 1 ? { shot: 'png' } : { error: 'STAR CITIZEN WINDOW NOT FOUND' }))
    const a = await Client.open(s.port)
    await a.waitFor('snapshot')
    a.send({ type: 'read.request', requestId: 'e1' })
    await until(() => reads.started() === 1)
    a.send({ type: 'read.request', requestId: 'e2' })
    expect(await a.waitFor('ack')).toEqual({ type: 'ack', requestId: 'e2', ok: false, error: 'STAR CITIZEN WINDOW NOT FOUND', readId: expect.any(String) })
    expect(a.of('read.result').map((m) => m.result.error)).toEqual(['STAR CITIZEN WINDOW NOT FOUND'])
    reads.release(readResult())
    expect(await a.waitFor('ack', 2)).toEqual({ type: 'ack', requestId: 'e1', ok: true, readId: 'r1' })
  })

  it('a full queue refuses the trigger with READ QUEUE FULL: no capture, no result', async () => {
    const reads = held()
    let shots = 0
    const s = await reader(reads.read, async () => ({ shot: `png${++shots}` }))
    const a = await Client.open(s.port)
    await a.waitFor('snapshot')
    // one being read and MAX_QUEUED_CAPTURES waiting
    a.send({ type: 'read.request', requestId: 'f0' })
    await until(() => reads.started() === 1)
    for (let n = 1; n <= MAX_QUEUED_CAPTURES; n++) a.send({ type: 'read.request', requestId: `f${n}` })
    await until(() => shots === MAX_QUEUED_CAPTURES + 1)
    a.send({ type: 'read.request', requestId: 'full' })
    expect(await a.waitFor('ack')).toEqual({ type: 'ack', requestId: 'full', ok: false, error: READ_QUEUE_FULL })
    await settle()
    expect(shots).toBe(MAX_QUEUED_CAPTURES + 1)
    expect(a.of('read.result')).toEqual([])
    expect(a.of('readQueue').at(-1)!.queue).toMatchObject({ reading: true, waiting: MAX_QUEUED_CAPTURES, fullAt: expect.any(String) })
    for (let n = 0; n <= MAX_QUEUED_CAPTURES; n++) {
      await until(() => reads.started() === 1)
      reads.release(readResult({ id: `r${n}` }))
    }
    await a.waitFor('ack', MAX_QUEUED_CAPTURES + 2)
    expect(a.of('read.result').map((m) => m.result.id)).toEqual(Array.from({ length: MAX_QUEUED_CAPTURES + 1 }, (_, n) => `r${n}`))
  })

  it('a new socket receives readQueue after session', async () => {
    const reads = held()
    const s = await reader(reads.read)
    const idle = await Client.open(s.port)
    await idle.waitFor('readQueue')
    const types = idle.messages.map((m) => m.type)
    expect(types.indexOf('readQueue')).toBeGreaterThan(types.indexOf('session'))
    expect(idle.of('readQueue')[0]!.queue).toEqual({ reading: false, waiting: 0, capturedAt: null, fullAt: null, failed: null })
    void s.requestRead()
    await until(() => reads.started() === 1)
    const late = await Client.open(s.port)
    expect((await late.waitFor('readQueue')).queue).toMatchObject({ reading: true, waiting: 0, capturedAt: expect.any(String) })
    reads.release(readResult())
  })

  describe('a targeted read (CAPTURE on one contract)', () => {
    const accept = (id: string): void => {
      expect(store.dispatch({ type: 'contract.accepted', origin: 'log', id, title: 'Haul', acceptedAt: '2026-11-30T10:00:00.000Z', rawPickup: null }).ok).toBe(true)
    }

    it('is bound to the contract it names: the result carries the target and is matched to it', async () => {
      accept('K1')
      const a = await Client.open(reading!.port)
      await a.waitFor('snapshot')
      a.send({ type: 'read.request', requestId: 't1', target: { contractId: 'K1', mode: 'apply' } })
      expect(await a.waitFor('ack')).toEqual({ type: 'ack', requestId: 't1', ok: true, readId: 'r1' })
      expect((await a.waitFor('read.result')).result).toEqual(readResult({ target: { contractId: 'K1', mode: 'apply' }, matchedContractId: 'K1' }))
    })

    it('a failed targeted read still carries its target (the READ FAILED banner shows it)', async () => {
      accept('K1')
      const s = await reader(async () => ({ result: readResult() }), async () => ({ error: 'STAR CITIZEN WINDOW NOT FOUND' }))
      const a = await Client.open(s.port)
      await a.waitFor('snapshot')
      a.send({ type: 'read.request', requestId: 't2', target: { contractId: 'K1', mode: 'fill' } })
      expect(await a.waitFor('ack')).toEqual({ type: 'ack', requestId: 't2', ok: false, error: 'STAR CITIZEN WINDOW NOT FOUND', readId: expect.any(String) })
      expect((await a.waitFor('read.result')).result).toMatchObject({ error: 'STAR CITIZEN WINDOW NOT FOUND', target: { contractId: 'K1', mode: 'fill' } })
    })

    it('refuses a contract that does not exist, or a malformed target, without reading', async () => {
      const a = await Client.open(reading!.port)
      await a.waitFor('snapshot')
      a.send({ type: 'read.request', requestId: 't3', target: { contractId: 'nope', mode: 'apply' } })
      expect(await a.waitFor('ack')).toEqual({ type: 'ack', requestId: 't3', ok: false, error: READ_TARGET_UNKNOWN })
      accept('K1')
      for (const [n, target] of [{ contractId: 'K1', mode: 'other' }, { contractId: '', mode: 'apply' }, 'K1', null].entries()) {
        a.send({ type: 'read.request', requestId: `bad${n}`, target } as never)
        expect(await a.waitFor('ack', n + 2)).toMatchObject({ requestId: `bad${n}`, ok: false, error: 'target must be { contractId, mode: apply | fill }' })
      }
      // an inherited property of the contracts object is no contract
      for (const [n, contractId] of ['__proto__', 'constructor', 'toString'].entries()) {
        a.send({ type: 'read.request', requestId: `proto${n}`, target: { contractId, mode: 'apply' } })
        expect(await a.waitFor('ack', n + 6)).toEqual({ type: 'ack', requestId: `proto${n}`, ok: false, error: READ_TARGET_UNKNOWN })
      }
      expect(onReadShot).not.toHaveBeenCalled()
    })

    it('a targeted CAPTURE during a free scan is queued, not refused; each result carries its own target', async () => {
      accept('K1')
      accept('K2')
      const reads = held()
      const s = await reader(reads.read)
      const a = await Client.open(s.port)
      await a.waitFor('snapshot')
      a.send({ type: 'read.request', requestId: 'j1' })
      await until(() => reads.started() === 1)
      a.send({ type: 'read.request', requestId: 'j2', target: { contractId: 'K1', mode: 'apply' } })
      a.send({ type: 'read.request', requestId: 'j3', target: { contractId: 'K2', mode: 'fill' } })
      a.send({ type: 'read.request', requestId: 'j4', target: { contractId: 'K1', mode: 'apply' } })
      await settle()
      expect(a.of('ack')).toEqual([])
      for (const id of ['free', 'k1', 'k2', 'k1again']) {
        await until(() => reads.started() === 1)
        reads.release(readResult({ id }))
      }
      await a.waitFor('ack', 4)
      expect(a.of('ack')).toEqual(['j1', 'j2', 'j3', 'j4'].map((requestId, n) => ({ type: 'ack', requestId, ok: true, readId: ['free', 'k1', 'k2', 'k1again'][n] })))
      expect(a.of('read.result').map((m) => [m.result.id, m.result.target ?? null, m.result.matchedContractId])).toEqual([
        ['free', null, null],
        ['k1', { contractId: 'K1', mode: 'apply' }, 'K1'],
        ['k2', { contractId: 'K2', mode: 'fill' }, 'K2'],
        ['k1again', { contractId: 'K1', mode: 'apply' }, 'K1']
      ])
      expect(onReadShot).toHaveBeenCalledTimes(4)
    })
  })

  it('without a reader the request is refused', async () => {
    const c = await Client.open(server.port)
    await c.waitFor('snapshot')
    c.send({ type: 'read.request', requestId: 'q6' })
    expect(await c.waitFor('ack')).toEqual({ type: 'ack', requestId: 'q6', ok: false, error: 'contract reading is not available' })
  })
})

describe('server websocket', () => {
  it('sends snapshot then status on connect', async () => {
    const c = await Client.open(server.port)
    const snap = await c.waitFor('snapshot')
    await c.waitFor('status')
    expect(c.messages.map((m) => m.type)).toEqual(['snapshot', 'session', 'readQueue', 'connections', 'status'])
    expect(c.of('session')[0]).toEqual({ type: 'session', local: true })
    expect(snap.state).toEqual(store.state)
    expect(snap.ships.length).toBe(ref.ships.length)
    expect(snap.locations.length).toBe(ref.locations.length)
    // the 3D route map's star, planets, moons and jump points
    expect(snap.bodies.length).toBe(ref.bodies.length)
    expect(snap.bodies.length).toBeGreaterThan(0)
    expect(snap.settings.lanEnabled).toBe(false)
    expect(c.of('status')[0]).toEqual({
      type: 'status', log: { connected: false, path: null }, lanUrl: null, pairingCode: null, lanQr: null, codeRotation: null, lanError: null,
      lanHttps: { state: 'off', reason: null, setupUrl: null, setupQr: null, caName: null, caFingerprint: null, caReplaced: false, caExpiresSoon: false }, installs: [],
      hotkeyError: null, keys: { claude: 'none', openai: 'none' }, keysUnreadable: { claude: false, openai: false }, stateError: null, warnings: [],
      update: { state: 'disabled', version: null, error: null }, appVersion: 'unknown', taughtSizes: {}, qt: null, startedAt: expect.any(String), reportedReads: [], firewall: null
    })
  })

  it('status carries when BCA started, for the SINCE BCA OPENED earnings (Polish 4)', async () => {
    const opened = await startServer({ store, ref, settings: () => settings, staticDir: dir, onSettings, onResync, port: 0, startedAt: '2026-11-27T08:00:00.000Z' })
    try {
      const c = await Client.open(opened.port)
      expect((await c.waitFor('status')).startedAt).toBe('2026-11-27T08:00:00.000Z')
    } finally {
      await opened.close()
    }
  })

  it('status carries the quantum travel time estimates (Polish 3)', async () => {
    const qt = { defaults: { overheadS: 130, sPerGm: 2.9, gatewayS: 120 }, ships: { 'Drake Ironclad': { overheadS: 60, sPerGm: 1, samples: 7, speedLearned: true } } }
    const learned = await startServer({ store, ref, settings: () => settings, staticDir: dir, onSettings, onResync, port: 0, getQt: () => qt })
    try {
      const c = await Client.open(learned.port)
      expect((await c.waitFor('status')).qt).toEqual(qt)
    } finally {
      await learned.close()
    }
  })

  it('status carries the app version the server was given', async () => {
    const versioned = await startServer({ store, ref, settings: () => settings, staticDir: dir, onSettings, onResync, port: 0, appVersion: '1.2.3' })
    try {
      const c = await Client.open(versioned.port)
      expect((await c.waitFor('status')).appVersion).toBe('1.2.3')
    } finally {
      await versioned.close()
    }
  })

  it('status carries the firewall', async () => {
    let firewall: { state: 'allowed' | 'blocked' | 'fixing'; profile: 'Private' | 'Public' | 'Domain' } | null = null
    // FIX from this PC acks at once (the fix waits on UAC); the status follows
    const fix = vi.fn(() => new Promise<void>(() => {}))
    const watched = await startServer({ store, ref, settings: () => settings, staticDir: dir, onSettings, onResync, port: 0, getFirewall: () => firewall, onFirewallFix: fix })
    try {
      const c = await Client.open(watched.port)
      expect((await c.waitFor('status')).firewall).toBeNull()
      firewall = { state: 'blocked', profile: 'Public' }
      watched.broadcastStatus()
      expect((await c.waitFor('status', 2)).firewall).toEqual({ state: 'blocked', profile: 'Public' })
      c.send({ type: 'firewall.fix', requestId: 'fw1' })
      expect(await c.waitFor('ack')).toEqual({ type: 'ack', requestId: 'fw1', ok: true })
      expect(fix).toHaveBeenCalledTimes(1)
    } finally {
      await watched.close()
    }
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

  it('a batch that applies a read applies it once: every client hears the read is applied, a second APPLY is refused', async () => {
    const a = await Client.open(server.port)
    const b = await Client.open(server.port)
    await a.waitFor('snapshot')
    await b.waitFor('snapshot')
    a.send({ type: 'batch', requestId: 'ra1', commands: [accept], readId: 'R1' })
    expect(await a.waitFor('ack')).toEqual({ type: 'ack', requestId: 'ra1', ok: true })
    expect(await a.waitFor('read.applied')).toEqual({ type: 'read.applied', readId: 'R1' })
    expect(await b.waitFor('read.applied')).toEqual({ type: 'read.applied', readId: 'R1' })

    // the tablet that got the same read applies it too (another requestId, another contract id)
    b.send({ type: 'batch', requestId: 'rb1', commands: [{ ...accept, id: 'c2' }], readId: 'R1' })
    expect(await b.waitFor('ack')).toEqual({ type: 'ack', requestId: 'rb1', ok: false, error: READ_ALREADY_APPLIED })
    expect(Object.keys(store.state.contracts)).toEqual(['c1'])
    await settle()
    expect(a.of('read.applied')).toHaveLength(1)
  })

  it('undo of a read reverts only that apply, once, while nothing else was done since; snapshots say which read can be undone', async () => {
    const a = await Client.open(server.port)
    const b = await Client.open(server.port)
    await a.waitFor('snapshot')
    await b.waitFor('snapshot')
    a.send({ type: 'batch', requestId: 'ra1', commands: [accept], readId: 'R1' })
    await a.waitFor('ack')
    await b.waitFor('snapshot', 2)
    expect(b.of('snapshot')[1]).toMatchObject({ undoableRead: 'R1' })
    // PC and tablet both tap UNDO: one entry is reverted, the other is refused
    a.send({ type: 'undo', requestId: 'ua1', readId: 'R1' })
    b.send({ type: 'undo', requestId: 'ub1', readId: 'R1' })
    expect(await a.waitFor('ack', 2)).toEqual({ type: 'ack', requestId: 'ua1', ok: true })
    expect(await b.waitFor('ack')).toEqual({ type: 'ack', requestId: 'ub1', ok: false, error: TOO_LATE_TO_UNDO })
    expect(store.state.contracts.c1).toBeUndefined()
    await settle()
    expect(a.of('snapshot').at(-1)).toMatchObject({ undoableRead: null })
    // the undone read can be applied again from its review
    a.send({ type: 'batch', requestId: 'ra2', commands: [accept], readId: 'R1' })
    expect(await a.waitFor('ack', 3)).toEqual({ type: 'ack', requestId: 'ra2', ok: true })

    // another user action since: too late
    a.send({ type: 'command', requestId: 'rc1', command: { type: 'field.edit', origin: 'user', contractId: 'c1', objectiveId: null, field: 'title', value: 'Mine' } })
    await a.waitFor('ack', 4)
    a.send({ type: 'undo', requestId: 'ua2', readId: 'R1' })
    expect(await a.waitFor('ack', 5)).toEqual({ type: 'ack', requestId: 'ua2', ok: false, error: TOO_LATE_TO_UNDO })
    expect(store.state.contracts.c1?.title).toBe('Mine')
  })

  it('a read whose batch fails stays unapplied', async () => {
    const c = await Client.open(server.port)
    await c.waitFor('snapshot')
    c.send({ type: 'batch', requestId: 'rf1', commands: [bad], readId: 'R2' })
    expect(await c.waitFor('ack')).toMatchObject({ ok: false })
    c.send({ type: 'batch', requestId: 'rf2', commands: [accept], readId: 'R2' })
    expect(await c.waitFor('ack', 2)).toEqual({ type: 'ack', requestId: 'rf2', ok: true })
    await c.waitFor('read.applied')
  })

  it('a readId that is not a non-empty string is refused', async () => {
    const c = await Client.open(server.port)
    await c.waitFor('snapshot')
    c.send(JSON.stringify({ type: 'batch', requestId: 'rx', commands: [accept], readId: 42 }))
    expect(await c.waitFor('ack')).toMatchObject({ requestId: 'rx', ok: false })
    expect(store.state.contracts.c1).toBeUndefined()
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
    const spy = vi.spyOn(store, 'dispatchAll')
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

  it('treats every client command as a user command', async () => {
    const c = await Client.open(server.port)
    await c.waitFor('snapshot')
    c.send({ type: 'command', requestId: 'r1', command: { ...accept, origin: 'log' } as Command })
    expect(await c.waitFor('ack')).toEqual({ type: 'ack', requestId: 'r1', ok: true })
    expect(store.state.contracts.c1).toMatchObject({ origin: 'user', provenance: { title: { origin: 'user' } } })
  })

  it('rejects a malformed command envelope without touching state', async () => {
    const c = await Client.open(server.port)
    await c.waitFor('snapshot')
    const spy = vi.spyOn(store, 'dispatchAll')
    c.send(JSON.stringify({ type: 'command', requestId: 'r1', command: { type: 'cargo.pickedUp', objectiveId: 'o', scu: '4' } }))
    expect((await c.waitFor('ack')).error).toMatch(/scu/)
    c.send(JSON.stringify({ type: 'batch', requestId: 'r2', commands: [accept, { type: 'parse.warning', line: 'x', at: 'y' }] }))
    expect((await c.waitFor('ack', 2)).error).toMatch(/1: invalid command: unknown command/)
    c.send(JSON.stringify({ type: 'batch', requestId: 'r3', commands: 'nope' }))
    expect((await c.waitFor('ack', 3)).error).toMatch(/commands/)
    c.send(JSON.stringify({ type: 'preview', requestId: 'r4', commands: [{ type: 'ship.select', name: 3 }] }))
    expect(await c.waitFor('ack', 4)).toMatchObject({ requestId: 'r4', ok: false })
    expect(spy).not.toHaveBeenCalled()
    expect(store.state).toEqual(emptyState())
  })

  it('undo acks with whether something was undone', async () => {
    const c = await Client.open(server.port)
    await c.waitFor('snapshot')
    c.send({ type: 'undo', requestId: 'u1' })
    expect(await c.waitFor('ack')).toEqual({ type: 'ack', requestId: 'u1', ok: false, error: 'NOTHING TO UNDO' })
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

  it('status carries detected installs and the last LAN error', async () => {
    await server.close()
    const installs = [{ channel: 'LIVE', logPath: 'C:\\SC\\LIVE\\Game.log' }]
    let lanError: string | null = null
    server = await startServer({
      store, ref, settings: () => settings, staticDir: dir, onSettings, onResync, port: 0,
      getInstalls: () => installs,
      getLanError: () => lanError
    })
    const c = await Client.open(server.port)
    expect((await c.waitFor('status')).installs).toEqual(installs)
    lanError = 'LAN enable failed: boom'
    server.broadcastStatus()
    expect((await c.waitFor('status', 2)).lanError).toBe('LAN enable failed: boom')
  })

  it('status carries the state save error and startup warnings', async () => {
    await server.close()
    let notices = { stateError: null as string | null, warnings: ['STATE RESET: x'] }
    server = await startServer({
      store, ref, settings: () => settings, staticDir: dir, onSettings, onResync, port: 0,
      getNotices: () => notices
    })
    const c = await Client.open(server.port)
    expect(await c.waitFor('status')).toMatchObject({ stateError: null, warnings: ['STATE RESET: x'] })
    notices = { stateError: 'STATE NOT SAVED: EACCES', warnings: [] }
    server.broadcastStatus()
    expect(await c.waitFor('status', 2)).toMatchObject({ stateError: 'STATE NOT SAVED: EACCES', warnings: [] })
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

  it('serves the web app manifest as application/manifest+json', async () => {
    const res = await fetch(url('/manifest.webmanifest'))
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toContain('application/manifest+json')
  })

  it('serves the FLIGHT key press sample as audio/wav', async () => {
    const res = await fetch(url('/sounds/click1.wav'))
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toBe('audio/wav')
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
    for (const p of ['/..%2fsecret.txt', '/%2e%2e/secret.txt', '/..%5csecret.txt', '/C:%5cWindows%5cwin.ini']) {
      const r = await fetch(url(p))
      expect([403, 404]).toContain(r.status)
      expect(await r.text()).not.toBe('outside')
    }
  })

  it('returns 404 when staticDir does not exist', async () => {
    await server.close()
    server = await startServer({ store, ref, settings: () => settings, staticDir: join(dir, 'nope'), onSettings, onResync, port: 0 })
    expect((await fetch(url('/'))).status).toBe(404)
  })
})

describe('GET /notices', () => {
  const withNotices = async (readNotices?: () => Promise<string>): Promise<ServerHandle> =>
    startServer({ store, ref, settings: () => settings, staticDir: dir, onSettings, onResync, port: 0, readNotices })

  it('serves the notices text as uncached text/plain, not the client page', async () => {
    const s = await withNotices(async () => 'NOTICES - LICENSE - PACKAGES')
    try {
      const r = await rawGet('127.0.0.1', s.port, '/notices')
      expect(r.status).toBe(200)
      expect(r.headers['content-type']).toBe('text/plain; charset=utf-8')
      expect(r.headers['cache-control']).toBe('no-cache')
      expect(r.headers['x-content-type-options']).toBe('nosniff')
      expect(r.body).toBe('NOTICES - LICENSE - PACKAGES')
    } finally {
      await s.close()
    }
  })

  it('answers HEAD without a body, refuses other methods and a failing reader without leaking its text', async () => {
    const s = await withNotices(async () => 'text')
    const bad = await withNotices(async () => Promise.reject(new Error('C:\secret\path')))
    try {
      const head = await new Promise<http.IncomingMessage>((res, rej) => http.request({ host: '127.0.0.1', port: s.port, path: '/notices', method: 'HEAD' }, res).on('error', rej).end())
      expect(head.statusCode).toBe(200)
      const post = await new Promise<http.IncomingMessage>((res, rej) => http.request({ host: '127.0.0.1', port: s.port, path: '/notices', method: 'POST' }, res).on('error', rej).end())
      expect(post.statusCode).toBe(405)
      const failed = await rawGet('127.0.0.1', bad.port, '/notices')
      expect(failed.status).toBe(500)
      expect(failed.body).not.toContain('secret')
    } finally {
      await s.close()
      await bad.close()
    }
  })

  it('is 404 when the server was given no notices source', async () => {
    const s = await withNotices()
    try {
      expect((await rawGet('127.0.0.1', s.port, '/notices')).status).toBe(404)
    } finally {
      await s.close()
    }
  })
})

describe('/holo/ (ship hologram)', () => {
  it('hands every /holo/ request to the hologram routes, marked as from this PC on loopback', async () => {
    await server.close()
    const holo = vi.fn((_req: http.IncomingMessage, res: http.ServerResponse, url: URL, _local: boolean) => void res.writeHead(200).end(url.pathname))
    server = await startServer({ store, ref, settings: () => settings, staticDir: dir, onSettings, onResync, port: 0, holo })
    const r = await rawGet('127.0.0.1', server.port, '/holo/drak-ironclad.glb')
    expect(r.body).toBe('/holo/drak-ironclad.glb')
    expect(holo.mock.calls[0]![3]).toBe(true)
  })

  it('is 404 when the server was given no hologram routes (never the client page)', async () => {
    expect((await rawGet('127.0.0.1', server.port, '/holo/calibration.json')).status).toBe(404)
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
      expect(lan).toMatch(new RegExp(`^http://(10|172|192)\\.[\\d.]+:${server.port}/$`))
      expect((await server.qrDataUrl())!.startsWith('data:image/png;base64,')).toBe(true)
    } else {
      expect(await server.qrDataUrl()).toBeNull()
    }
    const again = await Client.open(server.port)
    await again.waitFor('snapshot')
    expect((await again.waitFor('snapshot')).settings.lanEnabled).toBe(true)
    const status = await again.waitFor('status')
    expect(status.lanUrl).toBe(lan)
    expect(status.lanQr).toBe(await server.qrDataUrl())
    // this PC's window gets the code while LAN is on
    expect(status.pairingCode).toBe(CODE)
  })
})

function rawGet(
  host: string, port: number, path: string, headers: Record<string, string> = {}
): Promise<{ status: number; headers: http.IncomingHttpHeaders; body: string }> {
  return new Promise((resolve, reject) => {
    http.get({ host, port, path, headers }, (res) => {
      let body = ''
      res.on('data', (d) => (body += d))
      res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body }))
    }).on('error', reject)
  })
}

const lanIp = (): string | null => pickLanAddress(networkInterfaces())

/** Raw TCP exchange: sends `data`, resolves with everything received until the peer closes or `ms` passes. */
function rawExchange(host: string, port: number, data: string, ms = 300): Promise<string> {
  return new Promise((resolve) => {
    const sock = net.connect(port, host, () => sock.write(data))
    let out = ''
    sock.on('data', (d) => (out += d.toString('latin1')))
    sock.on('error', () => {})
    sock.on('close', () => resolve(out))
    setTimeout(() => {
      sock.destroy()
      resolve(out)
    }, ms)
  })
}

const iface = (address: string, internal = false) =>
  [{ address, family: 'IPv4', internal, netmask: '', mac: '', cidr: null }] as unknown as InterfaceMap[string]

describe('pickLanAddress', () => {
  it('prefers a real adapter over a virtual one listed first', () => {
    const map: InterfaceMap = {
      'vEthernet (WSL)': iface('172.23.240.1'),
      'Wi-Fi': iface('192.168.40.195'),
      Loopback: iface('127.0.0.1', true)
    }
    expect(pickLanAddress(map)).toBe('192.168.40.195')
  })
  it('orders 192.168 before 10 before 172.16/12', () => {
    expect(pickLanAddress({ a: iface('172.20.0.2'), b: iface('10.0.0.5'), c: iface('192.168.1.9') })).toBe('192.168.1.9')
    expect(pickLanAddress({ a: iface('172.20.0.2'), b: iface('10.0.0.5') })).toBe('10.0.0.5')
  })
  it('falls back to a virtual adapter when it is the only one, and ignores public or internal addresses', () => {
    expect(pickLanAddress({ 'vEthernet (WSL)': iface('172.23.240.1') })).toBe('172.23.240.1')
    expect(pickLanAddress({ eth: iface('8.8.8.8'), lo: iface('10.1.1.1', true) })).toBeNull()
  })
})

describe('hardening', () => {
  it('invalid request targets get 400 and the server keeps answering', async () => {
    for (const target of ['//', '//[', '//a:99999/x']) {
      const out = await rawExchange('127.0.0.1', server.port, `GET ${target} HTTP/1.1\r\nHost: 127.0.0.1:${server.port}\r\nConnection: close\r\n\r\n`)
      expect(out.startsWith('HTTP/1.1 400')).toBe(true)
      const up = await rawExchange(
        '127.0.0.1', server.port,
        `GET ${target} HTTP/1.1\r\nHost: 127.0.0.1:${server.port}\r\nConnection: Upgrade\r\nUpgrade: websocket\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\n\r\n`
      )
      expect(up).not.toContain('101')
    }
    expect((await fetch(url('/'))).status).toBe(200)
  })

  it('rejects foreign Origin and Host on HTTP and websocket; accepts matching ones', async () => {
    expect((await rawGet('127.0.0.1', server.port, '/', { Origin: 'http://evil.example' })).status).toBe(403)
    expect((await rawGet('127.0.0.1', server.port, '/', { Host: 'evil.example' })).status).toBe(403)
    expect((await rawGet('127.0.0.1', server.port, '/', { Origin: `http://127.0.0.1:${server.port}` })).status).toBe(200)
    expect((await rawGet('127.0.0.1', server.port, '/', { Origin: `http://localhost:${server.port}`, Host: `localhost:${server.port}` })).status).toBe(200)

    const evil = await Client.open(server.port, '', { headers: { Origin: 'http://evil.example' } })
    await until(() => evil.closeCode !== null)
    expect(evil.closeCode).toBe(4403)
    expect(evil.messages).toHaveLength(0)
    const rebind = await Client.open(server.port, '', { headers: { Host: 'evil.example' } })
    await until(() => rebind.closeCode !== null)
    expect(rebind.closeCode).toBe(4403)
    const good = await Client.open(server.port, '', { headers: { Origin: `http://127.0.0.1:${server.port}` } })
    await good.waitFor('snapshot')
  })

  it('honours allowedOrigins', async () => {
    await server.close()
    server = await startServer({
      store, ref, settings: () => settings, staticDir: dir, onSettings, onResync, port: 0,
      allowedOrigins: ['http://localhost:5173']
    })
    expect((await rawGet('127.0.0.1', server.port, '/', { Origin: 'http://localhost:5173' })).status).toBe(200)
    expect((await rawGet('127.0.0.1', server.port, '/', { Origin: 'http://localhost:5174' })).status).toBe(403)
    const c = await Client.open(server.port, '', { headers: { Origin: 'http://localhost:5173' } })
    await c.waitFor('snapshot')
  })

  it('settings.update whitelists and validates the patch', async () => {
    const c = await Client.open(server.port)
    await c.waitFor('snapshot')
    const bads: unknown[] = [
      { lan: { token: 'x' } },
      { channel: 'LIVE', lan: { enabled: true } },
      { channel: '' },
      { channel: 5 },
      { logPath: 3 },
      { costs: [] },
      { costs: null },
      { lanEnabled: 'yes' },
      { lanHttps: 'no' },
      { rotateToken: false },
      { rotateToken: 'yes' },
      { capture: 'x' },
      { capture: [] },
      { reader: 'x' },
      { reader: [] },
      { setKey: 'sk-x' },
      { setKey: { provider: 'gemini', key: 'k' } },
      { setKey: { provider: 'claude', key: '' } },
      { setKey: { provider: 'claude', key: 'has space' } },
      { setKey: { provider: 'claude', key: 'k'.repeat(501) } },
      { setKey: { provider: 'claude', key: 5 } },
      { setKey: { provider: 'claude', key: 'k', extra: 1 } },
      { clearKey: 'gemini' },
      { clearKey: true },
      { setKey: { provider: 'claude', key: 'k' }, channel: 'PTU' },
      { clearKey: 'claude', reader: { provider: 'ocr' } },
      { setKey: { provider: 'claude', key: 'k' }, clearKey: 'openai' },
      { logConfirm: 'yes' },
      { logConfirm: true },
      'nope',
      null
    ]
    for (let i = 0; i < bads.length; i++) {
      c.send(JSON.stringify({ type: 'settings.update', requestId: `s${i}`, patch: bads[i] }))
    }
    await c.waitFor('ack', bads.length)
    expect(c.of('ack').every((a) => !a.ok)).toBe(true)
    expect(onSettings).not.toHaveBeenCalled()
    const good = { logPath: null, channel: 'PTU', costs: { a: 1 } as never, lanEnabled: true, lanHttps: false, rotateToken: true as const, logConfirm: 'automatic' as const }
    c.send({ type: 'settings.update', requestId: 'good', patch: good })
    await c.waitFor('ack', bads.length + 1)
    expect(onSettings).toHaveBeenCalledWith(good)
    const keyed = { setKey: { provider: 'openai' as const, key: 'sk-ok' } }
    c.send({ type: 'settings.update', requestId: 'keyed', patch: keyed })
    c.send({ type: 'settings.update', requestId: 'cleared', patch: { clearKey: 'claude' } })
    await c.waitFor('ack', bads.length + 3)
    expect(c.of('ack').slice(bads.length + 1).every((a) => a.ok)).toBe(true)
    expect(onSettings).toHaveBeenCalledWith(keyed)
    expect(onSettings).toHaveBeenCalledWith({ clearKey: 'claude' })
  })

  it('never sends a stored key: no message at all carries it, even when onSettings rejects', async () => {
    const SECRET = 'sk-ant-SECRET-never-leaves-main'
    const stored = new Set<string>()
    let reject = false
    const leaky = await startServer({
      store, ref, settings: () => settings, staticDir: dir, onResync, port: 0, getKeyStatus: () => ({ claude: stored.size ? 'app' : 'none', openai: 'env' }),
      onSettings: async (patch) => {
        if (reject) throw new Error('KEY NOT SAVED: encryption unavailable')
        if (patch.setKey) stored.add(patch.setKey.key)
      }
    })
    try {
      const c = await Client.open(leaky.port)
      c.send({ type: 'settings.update', requestId: 'k1', patch: { setKey: { provider: 'claude', key: SECRET } } })
      await c.waitFor('ack')
      leaky.broadcastStatus()
      await c.waitFor('status', 2)
      reject = true
      c.send({ type: 'settings.update', requestId: 'k2', patch: { setKey: { provider: 'openai', key: SECRET } } })
      await c.waitFor('ack', 2)
      c.send({ type: 'settings.update', requestId: 'k3', patch: { setKey: { provider: 'openai', key: `${SECRET} with space` } } })
      await c.waitFor('ack', 3)
      expect(c.of('ack').map((a) => a.ok)).toEqual([true, false, false])
      expect(stored.has(SECRET)).toBe(true)
      expect(c.of('status').at(-1)?.keys).toEqual({ claude: 'app', openai: 'env' })
      expect(c.of('snapshot').at(-1)?.settings.reader).toEqual({ provider: 'claude', claudeModel: 'claude-opus-5-5', claudeWorkspaceIdSet: false, openaiModel: null })
      expect(JSON.stringify(c.messages)).not.toContain('sk-ant-SECRET')
    } finally {
      await leaky.close()
    }
  })

  it('an in-flight requestId is applied once and the repeat gets the same ack', async () => {
    const c = await Client.open(server.port)
    await c.waitFor('snapshot')
    let release!: () => void
    onSettings.mockImplementationOnce(() => new Promise<void>((r) => (release = r)))
    c.send({ type: 'settings.update', requestId: 'slow', patch: { channel: 'PTU' } })
    await until(() => onSettings.mock.calls.length === 1)
    c.send({ type: 'settings.update', requestId: 'slow', patch: { channel: 'PTU' } })
    await settle()
    release()
    await c.waitFor('ack', 2)
    expect(onSettings).toHaveBeenCalledTimes(1)
    expect(c.of('ack')[0]).toEqual(c.of('ack')[1])
  })

})

describe('a busy or reserved port never stops the server (I2)', () => {
  let blockers: net.Server[]
  let busy: number
  const start = () => startServer({ store, ref, settings: () => settings, staticDir: dir, onSettings, onResync })
  const hold = (port: number, host: string): Promise<net.Server | null> =>
    new Promise((resolve) => {
      const b = net.createServer()
      b.once('error', () => resolve(null))
      b.listen(port, host, () => resolve(b))
    })
  beforeEach(async () => {
    // held on every address and on loopback, as another app or a Windows reserved range would (Windows lets a
    // loopback bind share a port held on 0.0.0.0, Linux does not)
    const any = (await hold(0, '0.0.0.0'))!
    busy = (any.address() as net.AddressInfo).port
    blockers = [any, ...[await hold(busy, '127.0.0.1')].filter((b): b is net.Server => b !== null)]
    await server.close()
  })
  afterEach(async () => {
    for (const b of blockers) await new Promise<void>((r) => b.close(() => r()))
  })

  it('LAN off: starts on a free loopback port instead, with no error to show', async () => {
    settings = { ...settings, lan: { ...settings.lan, port: busy } }
    server = await start()
    expect(server.port).not.toBe(busy)
    expect((await rawGet('127.0.0.1', server.port, '/')).status).toBe(200)
    const c = await Client.open(server.port)
    expect((await c.waitFor('status')).lanError).toBeNull()
  })

  it('LAN on: starts loopback-only on a free port and says in plain words that the port is in use', async () => {
    settings = { ...settings, lan: { ...settings.lan, enabled: true, port: busy } }
    server = await start()
    expect(server.port).not.toBe(busy)
    expect(server.lanUrl()).toBeNull()
    const c = await Client.open(server.port)
    await c.waitFor('snapshot')
    expect((await c.waitFor('status')).lanError).toBe(`PORT ${busy} IS IN USE — CHOOSE ANOTHER`)
    const ip = lanIp()
    if (ip) await expect(rawGet(ip, server.port, `/?token=${TOKEN}`)).rejects.toThrow()
    // a port that is free: the LAN is bound again and the error is gone
    settings = { ...settings, lan: { ...settings.lan, port: 0 } }
    await server.restart()
    const again = await Client.open(server.port)
    expect((await again.waitFor('status')).lanError).toBeNull()
    expect(server.lanUrl() === null).toBe(ip === null)
  })

  it('a restart onto a busy port keeps serving on the port this PC already uses', async () => {
    settings = { ...settings, lan: { ...settings.lan, port: 0 } }
    server = await start()
    const before = server.port
    settings = { ...settings, lan: { ...settings.lan, enabled: true, port: busy } }
    await server.restart()
    expect(server.port).toBe(before)
    expect((await rawGet('127.0.0.1', server.port, '/')).status).toBe(200)
    const c = await Client.open(server.port)
    expect((await c.waitFor('status')).lanError).toBe(`PORT ${busy} IS IN USE — CHOOSE ANOTHER`)
  })
})

describe.skipIf(!lanIp())('LAN pairing (socket level)', () => {
  const ip = lanIp()!
  const upgrade = (query: string) =>
    `GET /ws${query} HTTP/1.1\r\nHost: ${ip}:PORT\r\nConnection: Upgrade\r\nUpgrade: websocket\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\n\r\n`

  beforeEach(async () => {
    await server.close()
    settings = { ...settings, lan: { ...settings.lan, enabled: true } }
    server = await startServer({ store, ref, settings: () => settings, staticDir: dir, onSettings, onResync, port: 0 })
  })

  it('HTTP: 401 without token, cookie on first token request, cookie alone then works', async () => {
    expect((await rawGet(ip, server.port, '/')).status).toBe(401)
    expect((await rawGet(ip, server.port, '/?token=wrong')).status).toBe(401)
    const first = await rawGet(ip, server.port, `/?token=${TOKEN}`)
    expect(first.status).toBe(200)
    const cookie = String(first.headers['set-cookie']?.[0])
    expect(cookie).toContain(`bca_token=${TOKEN}`)
    expect(cookie).toMatch(/HttpOnly/)
    expect(cookie).toMatch(/SameSite=Strict/)
    expect((await rawGet(ip, server.port, '/assets/app.js', { Cookie: `bca_token=${TOKEN}` })).status).toBe(200)
    expect((await rawGet(ip, server.port, '/', { Cookie: 'bca_token=nope' })).status).toBe(401)
    // the manifest is fetched with the page cookie (crossorigin="use-credentials"); without it the gate holds
    expect((await rawGet(ip, server.port, '/manifest.webmanifest')).status).toBe(401)
    expect((await rawGet(ip, server.port, '/manifest.webmanifest', { Cookie: `bca_token=${TOKEN}` })).status).toBe(200)
    expect((await rawGet(ip, server.port, '/', { Host: 'evil.example', Cookie: `bca_token=${TOKEN}` })).status).toBe(403)
  })

  it('GET /notices follows the same pairing rules: 401 without a token, 200 with the token or the cookie', async () => {
    await server.close()
    server = await startServer({ store, ref, settings: () => settings, staticDir: dir, onSettings, onResync, port: 0, readNotices: async () => 'notices text' })
    expect((await rawGet(ip, server.port, '/notices')).status).toBe(401)
    expect((await rawGet(ip, server.port, '/notices?token=wrong')).status).toBe(401)
    expect((await rawGet(ip, server.port, '/notices', { Cookie: 'bca_token=nope' })).status).toBe(401)
    const ok = await rawGet(ip, server.port, `/notices?token=${TOKEN}`)
    expect(ok.status).toBe(200)
    expect(ok.body).toBe('notices text')
    expect((await rawGet(ip, server.port, '/notices', { Cookie: `bca_token=${TOKEN}` })).status).toBe(200)
  })

  it('firewall.fix from a tablet is refused', async () => {
    await server.close()
    const fix = vi.fn(async () => {})
    server = await startServer({ store, ref, settings: () => settings, staticDir: dir, onSettings, onResync, port: 0, getFirewall: () => ({ state: 'blocked', profile: 'Private' }), onFirewallFix: fix })
    const lan = await Client.open(server.port, `?token=${TOKEN}`, { host: ip })
    expect((await lan.waitFor('status')).firewall).toEqual({ state: 'blocked', profile: 'Private' })
    lan.send({ type: 'firewall.fix', requestId: 'fw1' })
    expect(await lan.waitFor('ack')).toEqual({ type: 'ack', requestId: 'fw1', ok: false, error: FIREWALL_LOCAL_ONLY })
    expect(FIREWALL_LOCAL_ONLY).toBe('THE FIREWALL CAN ONLY BE FIXED ON THIS PC')
    expect(fix).not.toHaveBeenCalled()
  })

  it('/holo/ follows the same pairing rules, and tells the hologram routes the request is not from this PC', async () => {
    await server.close()
    const holo = vi.fn((_req: http.IncomingMessage, res: http.ServerResponse, _url: URL, _local: boolean) => void res.writeHead(200).end('holo'))
    server = await startServer({ store, ref, settings: () => settings, staticDir: dir, onSettings, onResync, port: 0, holo })
    expect((await rawGet(ip, server.port, '/holo/calibration.json')).status).toBe(401)
    expect((await rawGet(ip, server.port, '/holo/drak-ironclad.glb')).status).toBe(401)
    expect(holo).not.toHaveBeenCalled()
    expect((await rawGet(ip, server.port, '/holo/calibration.json', { Cookie: `bca_token=${TOKEN}` })).body).toBe('holo')
    expect(holo.mock.calls[0]![3]).toBe(false)
  })

  it('accepts every local IPv4 as Host, not just the advertised one', async () => {
    for (const addrs of Object.values(networkInterfaces())) {
      for (const a of addrs ?? []) {
        if (a.family !== 'IPv4' || a.internal) continue
        const r = await rawGet(a.address, server.port, `/?token=${TOKEN}`)
        expect(r.status).toBe(200)
      }
    }
  })

  it('lanUrl is the private address with no secret in it; the QR code carries the pairing code', async () => {
    expect(server.lanUrl()).toBe(`http://${ip}:${server.port}/`)
    expect(await server.qrDataUrl()).toBe(await QRCode.toDataURL(`http://${ip}:${server.port}/?code=${CODE}`))
  })

  it('WS: closes 4401 without a token, accepts token or cookie', async () => {
    const no = await Client.open(server.port, '', { host: ip })
    await until(() => no.closeCode !== null)
    expect(no.closeCode).toBe(4401)
    expect(no.messages).toHaveLength(0)
    const viaQuery = await Client.open(server.port, `?token=${TOKEN}`, { host: ip })
    await viaQuery.waitFor('snapshot')
    const viaCookie = await Client.open(server.port, '', { host: ip, headers: { Cookie: `bca_token=${TOKEN}` } })
    await viaCookie.waitFor('snapshot')
  })

  it('capture.preview is refused for a paired LAN device and never captures', async () => {
    await server.close()
    const grab = vi.fn(async () => ({ dataUrl: 'data:image/jpeg;base64,AA' }))
    server = await startServer({ store, ref, settings: () => settings, staticDir: dir, onSettings, onResync, port: 0, onCapturePreview: grab })
    const lan = await Client.open(server.port, `?token=${TOKEN}`, { host: ip })
    await lan.waitFor('snapshot')
    lan.send({ type: 'capture.preview', requestId: 'lan1' })
    expect((await lan.waitFor('ack')).error).toBe('CAPTURE PREVIEW IS ONLY AVAILABLE ON THIS PC')
    expect(lan.of('capture.preview')).toEqual([])
    expect(grab).not.toHaveBeenCalled()
    const local = await Client.open(server.port)
    await local.waitFor('snapshot')
    local.send({ type: 'capture.preview', requestId: 'loc1' })
    await local.waitFor('capture.preview')
    expect(grab).toHaveBeenCalledTimes(1)
  })

  it('read.request works from a paired LAN device (the tablet SCAN button)', async () => {
    await server.close()
    const onReadShot = vi.fn(async () => ({ result: { id: 'r', at: '2026-11-26T10:00:00.000Z', engine: 'paddle' as const, model: null, ms: 1, fields: { title: null, reward: null, maxBoxSize: null, objectives: [], uncertain: [] }, matchedContractId: null } }))
    server = await startServer({ store, ref, settings: () => settings, staticDir: dir, onSettings, onResync, port: 0, onCapture: async () => ({ shot: 'png' }), onReadShot })
    const lan = await Client.open(server.port, `?token=${TOKEN}`, { host: ip })
    await lan.waitFor('snapshot')
    lan.send({ type: 'read.request', requestId: 'lr1' })
    expect((await lan.waitFor('ack')).ok).toBe(true)
    expect((await lan.waitFor('read.result')).result.id).toBe('r')
    expect(onReadShot).toHaveBeenCalledTimes(1)
    // a targeted CAPTURE (the tablet's Manifest banner or contract editor) is gated like SCAN
    expect(store.dispatch({ type: 'contract.accepted', origin: 'log', id: 'K1', title: 'Haul', acceptedAt: '2026-11-30T10:00:00.000Z', rawPickup: null }).ok).toBe(true)
    lan.send({ type: 'read.request', requestId: 'lr2', target: { contractId: 'K1', mode: 'apply' } })
    expect(await lan.waitFor('ack', 2)).toEqual({ type: 'ack', requestId: 'lr2', ok: true, readId: 'r' })
    expect((await lan.waitFor('read.result', 2)).result.target).toEqual({ contractId: 'K1', mode: 'apply' })
  })

  it('capture.taken goes to this PC when the shot is taken, before the read finishes; never to a LAN device', async () => {
    await server.close()
    let finish!: () => void
    const result = { id: 'r', at: '2026-11-26T10:00:00.000Z', engine: 'paddle' as const, model: null, ms: 1, fields: { title: null, reward: null, maxBoxSize: null, objectives: [], uncertain: [] }, matchedContractId: null }
    const onReadShot = vi.fn((): Promise<ReadOutcome> => new Promise((r) => (finish = () => r({ result }))))
    server = await startServer({ store, ref, settings: () => settings, staticDir: dir, onSettings, onResync, port: 0, onCapture: async () => ({ shot: 'png' }), onReadShot })
    const lan = await Client.open(server.port, `?token=${TOKEN}`, { host: ip })
    // the main window: only it plays the shutter
    const local = await Client.open(server.port, '?window=1')
    await lan.waitFor('snapshot')
    await local.waitFor('snapshot')
    lan.send({ type: 'read.request', requestId: 'ct1' })
    expect(await local.waitFor('capture.taken')).toEqual({ type: 'capture.taken' })
    expect(local.of('read.result')).toEqual([])
    finish()
    await lan.waitFor('read.result')
    await local.waitFor('read.result')
    expect(lan.of('capture.taken')).toEqual([])
  })

  it('readQueue is broadcast to LAN sockets too', async () => {
    await server.close()
    let finish!: () => void
    const result = { id: 'r', at: '2026-11-26T10:00:00.000Z', engine: 'paddle' as const, model: null, ms: 1, fields: { title: null, reward: null, maxBoxSize: null, objectives: [], uncertain: [] }, matchedContractId: null }
    const onReadShot = vi.fn((): Promise<ReadOutcome> => new Promise((r) => (finish = () => r({ result }))))
    server = await startServer({ store, ref, settings: () => settings, staticDir: dir, onSettings, onResync, port: 0, onCapture: async () => ({ shot: 'png' }), onReadShot })
    const lan = await Client.open(server.port, `?token=${TOKEN}`, { host: ip })
    await lan.waitFor('readQueue')
    void server.requestRead()
    await until(() => lan.of('readQueue').some((m) => m.queue.reading))
    expect(lan.of('readQueue').at(-1)!.queue).toMatchObject({ reading: true, capturedAt: expect.any(String) })
    finish()
    await until(() => lan.of('readQueue').at(-1)!.queue.reading === false)
  })

  it('freight.forget drops taught box sizes from this PC only; teaching stays open to a paired device', async () => {
    await server.close()
    const onFreightForget = vi.fn(async () => undefined)
    const onFreightTeach = vi.fn(async () => null)
    server = await startServer({ store, ref, settings: () => settings, staticDir: dir, onSettings, onResync, port: 0, onFreightForget, onFreightTeach })
    const lan = await Client.open(server.port, `?token=${TOKEN}`, { host: ip })
    await lan.waitFor('snapshot')
    lan.send({ type: 'freight.forget', requestId: 'ff1', size: 16 })
    expect(await lan.waitFor('ack')).toEqual({ type: 'ack', requestId: 'ff1', ok: false, error: 'TAUGHT BOX SIZES CAN ONLY BE FORGOTTEN ON THIS PC' })
    expect(onFreightForget).not.toHaveBeenCalled()
    lan.send({ type: 'freight.teach', requestId: 'ft1', readId: 'r', tile: 0, size: 16 })
    expect((await lan.waitFor('ack', 2)).ok).toBe(true)
    const local = await Client.open(server.port)
    await local.waitFor('snapshot')
    local.send({ type: 'freight.forget', requestId: 'ff2', size: null })
    expect(await local.waitFor('ack')).toEqual({ type: 'ack', requestId: 'ff2', ok: true })
    expect(onFreightForget).toHaveBeenCalledWith(null)
  })

  it('update.install restarts into the update from this PC only, and only when it is ready', async () => {
    await server.close()
    const onUpdateInstall = vi.fn(() => true)
    server = await startServer({ store, ref, settings: () => settings, staticDir: dir, onSettings, onResync, port: 0, onUpdateInstall })
    const lan = await Client.open(server.port, `?token=${TOKEN}`, { host: ip })
    await lan.waitFor('snapshot')
    lan.send({ type: 'update.install', requestId: 'ui1' })
    expect(await lan.waitFor('ack')).toEqual({ type: 'ack', requestId: 'ui1', ok: false, error: 'UPDATES CAN ONLY BE INSTALLED ON THIS PC' })
    expect(onUpdateInstall).not.toHaveBeenCalled()
    const local = await Client.open(server.port)
    await local.waitFor('snapshot')
    local.send({ type: 'update.install', requestId: 'ui2' })
    expect(await local.waitFor('ack')).toEqual({ type: 'ack', requestId: 'ui2', ok: true })
    expect(onUpdateInstall).toHaveBeenCalledTimes(1)
  })

  it('update.install fails with an ack when no update is ready, or when updating is not wired', async () => {
    await server.close()
    const notReady = vi.fn(() => false)
    server = await startServer({ store, ref, settings: () => settings, staticDir: dir, onSettings, onResync, port: 0, onUpdateInstall: notReady })
    const local = await Client.open(server.port)
    await local.waitFor('snapshot')
    local.send({ type: 'update.install', requestId: 'ui3' })
    expect(await local.waitFor('ack')).toEqual({ type: 'ack', requestId: 'ui3', ok: false, error: 'NO UPDATE IS READY' })
    await server.close()
    server = await startServer({ store, ref, settings: () => settings, staticDir: dir, onSettings, onResync, port: 0 })
    const bare = await Client.open(server.port)
    await bare.waitFor('snapshot')
    bare.send({ type: 'update.install', requestId: 'ui4' })
    expect(await bare.waitFor('ack')).toMatchObject({ ok: false, error: 'NO UPDATE IS READY' })
  })

  it('update.check starts a check from this PC only', async () => {
    await server.close()
    const onUpdateCheck = vi.fn(() => true)
    server = await startServer({ store, ref, settings: () => settings, staticDir: dir, onSettings, onResync, port: 0, onUpdateCheck, getUpdateStatus: () => ({ state: 'none', version: null, error: null }) })
    const lan = await Client.open(server.port, `?token=${TOKEN}`, { host: ip })
    await lan.waitFor('snapshot')
    lan.send({ type: 'update.check', requestId: 'uc1' })
    expect(await lan.waitFor('ack')).toEqual({ type: 'ack', requestId: 'uc1', ok: false, error: 'UPDATES CAN ONLY BE CHECKED ON THIS PC' })
    expect(onUpdateCheck).not.toHaveBeenCalled()
    const local = await Client.open(server.port)
    await local.waitFor('snapshot')
    local.send({ type: 'update.check', requestId: 'uc2' })
    expect(await local.waitFor('ack')).toEqual({ type: 'ack', requestId: 'uc2', ok: true })
    expect(onUpdateCheck).toHaveBeenCalledTimes(1)
    // not cached: the same requestId asks the updater again
    local.send({ type: 'update.check', requestId: 'uc2' })
    expect(await local.waitFor('ack', 2)).toMatchObject({ ok: true })
    expect(onUpdateCheck).toHaveBeenCalledTimes(2)
  })

  it('a tablet cannot start update.check inside a batch or as a command either', async () => {
    await server.close()
    const onUpdateCheck = vi.fn(() => true)
    server = await startServer({ store, ref, settings: () => settings, staticDir: dir, onSettings, onResync, port: 0, onUpdateCheck, getUpdateStatus: () => ({ state: 'none', version: null, error: null }) })
    const lan = await Client.open(server.port, `?token=${TOKEN}`, { host: ip })
    await lan.waitFor('snapshot')
    lan.send({ type: 'batch', requestId: 'ucb1', commands: [{ type: 'update.check' }] } as never) // not a Command: the type system already keeps it out
    expect(await lan.waitFor('ack')).toMatchObject({ requestId: 'ucb1', ok: false })
    lan.send({ type: 'command', requestId: 'ucb2', command: { type: 'update.check' } } as never)
    expect(await lan.waitFor('ack', 2)).toMatchObject({ requestId: 'ucb2', ok: false })
    expect(onUpdateCheck).not.toHaveBeenCalled()
  })

  it.each([
    ['disabled', 'UPDATES ARE OFF'],
    ['checking', 'ALREADY CHECKING'],
    ['downloading', 'AN UPDATE IS ALREADY DOWNLOADING'],
    ['ready', 'UPDATE ALREADY DOWNLOADED — RESTART TO APPLY'],
    ['none', 'CANNOT CHECK FOR UPDATES YET']
  ] as const)('a refused update.check while %s says %s', async (state, error) => {
    await server.close()
    const onUpdateCheck = vi.fn(() => false)
    server = await startServer({ store, ref, settings: () => settings, staticDir: dir, onSettings, onResync, port: 0, onUpdateCheck, getUpdateStatus: () => ({ state, version: null, error: null }) })
    const local = await Client.open(server.port)
    await local.waitFor('snapshot')
    local.send({ type: 'update.check', requestId: `uc-${state}` })
    expect(await local.waitFor('ack')).toEqual({ type: 'ack', requestId: `uc-${state}`, ok: false, error })
  })

  it('update.check without an updater says updates are off', async () => {
    await server.close()
    server = await startServer({ store, ref, settings: () => settings, staticDir: dir, onSettings, onResync, port: 0 })
    const bare = await Client.open(server.port)
    await bare.waitFor('snapshot')
    bare.send({ type: 'update.check', requestId: 'uc3' })
    expect(await bare.waitFor('ack')).toMatchObject({ ok: false, error: 'UPDATES ARE OFF' })
  })

  it('status carries the update status', async () => {
    await server.close()
    server = await startServer({ store, ref, settings: () => settings, staticDir: dir, onSettings, onResync, port: 0, getUpdateStatus: () => ({ state: 'ready', version: '1.2.0', error: null }) })
    const c = await Client.open(server.port)
    expect((await c.waitFor('status')).update).toEqual({ state: 'ready', version: '1.2.0', error: null })
  })

  it('setKey and clearKey are refused for a paired LAN device without touching onSettings; the local PC may', async () => {
    const lan = await Client.open(server.port, `?token=${TOKEN}`, { host: ip })
    await lan.waitFor('snapshot')
    expect(await lan.waitFor('session')).toEqual({ type: 'session', local: false })
    lan.send({ type: 'settings.update', requestId: 'lk1', patch: { setKey: { provider: 'claude', key: 'sk-lan-secret' } } })
    lan.send({ type: 'settings.update', requestId: 'lk2', patch: { clearKey: 'claude' } })
    await lan.waitFor('ack', 2)
    expect(lan.of('ack').map((a) => a.error)).toEqual(['API KEYS CAN ONLY BE CHANGED ON THIS PC', 'API KEYS CAN ONLY BE CHANGED ON THIS PC'])
    expect(JSON.stringify(lan.messages)).not.toContain('sk-lan-secret')
    expect(onSettings).not.toHaveBeenCalled()
    lan.send({ type: 'settings.update', requestId: 'lk3', patch: { costs: { stopCostGm: 1 } as never } }) // other settings still work from the LAN
    expect((await lan.waitFor('ack', 3)).ok).toBe(true)
    // so does the game log confirmation mode: it is a play preference, not this PC's
    lan.send({ type: 'settings.update', requestId: 'lk3b', patch: { logConfirm: 'automatic' } })
    expect((await lan.waitFor('ack', 4)).ok).toBe(true)
    const local = await Client.open(server.port)
    await local.waitFor('snapshot')
    local.send({ type: 'settings.update', requestId: 'lk4', patch: { clearKey: 'claude' } })
    expect((await local.waitFor('ack')).ok).toBe(true)
    expect(onSettings).toHaveBeenCalledWith({ clearKey: 'claude' })
  })

  it('a LAN second screen may mark the first-run guide as shown, with true only', async () => {
    const lan = await Client.open(server.port, `?token=${TOKEN}`, { host: ip })
    expect((await lan.waitFor('snapshot')).settings.guideShown).toBe(false)
    lan.send({ type: 'settings.update', requestId: 'g1', patch: { guideShown: false as never } })
    lan.send({ type: 'settings.update', requestId: 'g2', patch: { guideShown: 'yes' as never } })
    await lan.waitFor('ack', 2)
    expect(lan.of('ack').map((a) => [a.ok, a.error])).toEqual([
      [false, 'guideShown must be true'],
      [false, 'guideShown must be true']
    ])
    expect(onSettings).not.toHaveBeenCalled()
    onSettings.mockImplementationOnce(async () => {
      settings = { ...settings, guide: { shown: true } }
    })
    lan.send({ type: 'settings.update', requestId: 'g3', patch: { guideShown: true } })
    expect((await lan.waitFor('ack', 3)).ok).toBe(true)
    expect(onSettings).toHaveBeenCalledWith({ guideShown: true })
    expect((await lan.waitFor('snapshot', 2)).settings.guideShown).toBe(true)
  })

  it('the Claude workspace id is changed only on this PC, and no snapshot carries it', async () => {
    settings = { ...settings, reader: { ...settings.reader, claudeWorkspaceId: 'wrkspc_01KeepHere' } }
    const lan = await Client.open(server.port, `?token=${TOKEN}`, { host: ip })
    expect((await lan.waitFor('snapshot')).settings.reader).toEqual({ provider: 'claude', claudeModel: 'claude-opus-5-5', claudeWorkspaceIdSet: true, openaiModel: null })
    lan.send({ type: 'settings.update', requestId: 'w1', patch: { reader: { claudeWorkspaceId: 'wrkspc_01FromLan' } } })
    lan.send({ type: 'settings.update', requestId: 'w2', patch: { reader: { provider: 'ocr', claudeWorkspaceId: null } } })
    await lan.waitFor('ack', 2)
    expect(lan.of('ack').map((a) => a.error)).toEqual(['THE CLAUDE WORKSPACE ID CAN ONLY BE CHANGED ON THIS PC', 'THE CLAUDE WORKSPACE ID CAN ONLY BE CHANGED ON THIS PC'])
    expect(onSettings).not.toHaveBeenCalled()
    const local = await Client.open(server.port)
    await local.waitFor('snapshot')
    local.send({ type: 'settings.update', requestId: 'w4', patch: { reader: { claudeWorkspaceId: 'wrkspc_01Local' } } })
    expect((await local.waitFor('ack')).ok).toBe(true)
    expect(onSettings).toHaveBeenCalledWith({ reader: { claudeWorkspaceId: 'wrkspc_01Local' } })
    expect(JSON.stringify([...lan.messages, ...local.messages])).not.toContain('wrkspc_01KeepHere')
  })

  it('capture, reader, log and LAN port settings are changed only on this PC: a paired tablet is refused (M2)', async () => {
    const lan = await Client.open(server.port, `?token=${TOKEN}`, { host: ip })
    const shown = (await lan.waitFor('snapshot')).settings
    expect(shown.capture.hotkey).toBe('Ctrl+Shift+F9') // still seen, read-only
    const refused: [SettingsPatch, string][] = [
      [{ capture: { hotkey: 'W' } }, CAPTURE_SETTINGS_LOCAL_ONLY],
      [{ capture: { crop: { x: 0, y: 0, w: 1, h: 1 }, storeCaptures: true } }, CAPTURE_SETTINGS_LOCAL_ONLY],
      [{ capture: { autoAddClean: false } }, CAPTURE_SETTINGS_LOCAL_ONLY],
      [{ capture: { autoScanOnAccept: false } }, CAPTURE_SETTINGS_LOCAL_ONLY],
      [{ capture: { shutterSound: false } }, CAPTURE_SETTINGS_LOCAL_ONLY],
      [{ reader: { provider: 'ocr' } }, READER_LOCAL_ONLY],
      [{ reader: { claudeModel: 'claude-other' } }, READER_LOCAL_ONLY],
      [{ reader: { openaiModel: 'gpt-x' } }, READER_LOCAL_ONLY],
      [{ logPath: 'C:\Windows\win.ini' }, LOG_LOCAL_ONLY],
      [{ logPath: null, channel: 'PTU' }, LOG_LOCAL_ONLY],
      [{ lanPort: 4790 }, LAN_PORT_LOCAL_ONLY],
      // mixed with an allowed setting: the whole patch is refused
      [{ costs: { stopCostGm: 1 } as never, capture: { storeCaptures: false } }, CAPTURE_SETTINGS_LOCAL_ONLY]
    ]
    refused.forEach(([patch], i) => lan.send({ type: 'settings.update', requestId: `m${i}`, patch }))
    await lan.waitFor('ack', refused.length)
    expect(lan.of('ack').map((a) => [a.ok, a.error])).toEqual(refused.map(([, error]) => [false, error]))
    expect(onSettings).not.toHaveBeenCalled()
    // the same patches from this PC go through
    const local = await Client.open(server.port)
    await local.waitFor('snapshot')
    local.send({ type: 'settings.update', requestId: 'm0', patch: { reader: { provider: 'ocr' } } })
    local.send({ type: 'settings.update', requestId: 'p1', patch: { lanPort: 4790 } })
    await local.waitFor('ack', 2)
    expect(local.of('ack').every((a) => a.ok)).toBe(true)
    expect(onSettings.mock.calls.map(([p]) => p)).toEqual([{ reader: { provider: 'ocr' } }, { lanPort: 4790 }])
  })

  it('a LAN client cannot patch overlay; this PC can, and every client sees it', async () => {
    const lan = await Client.open(server.port, `?token=${TOKEN}`, { host: ip })
    expect((await lan.waitFor('snapshot')).settings.overlay).toEqual(createDefaultSettings().overlay) // seen, read-only
    lan.send({ type: 'settings.update', requestId: 'o1', patch: { overlay: { enabled: true } } })
    lan.send({ type: 'settings.update', requestId: 'o2', patch: { costs: { stopCostGm: 1 } as never, overlay: { hotkeys: { next: 'F10' } } } })
    await lan.waitFor('ack', 2)
    expect(lan.of('ack').map((a) => [a.ok, a.error])).toEqual([
      [false, OVERLAY_SETTINGS_LOCAL_ONLY],
      [false, OVERLAY_SETTINGS_LOCAL_ONLY]
    ])
    expect(OVERLAY_SETTINGS_LOCAL_ONLY).toBe('OVERLAY SETTINGS CAN ONLY BE CHANGED ON THIS PC')
    expect(onSettings).not.toHaveBeenCalled()
    const local = await Client.open(server.port)
    await local.waitFor('snapshot')
    local.send({ type: 'settings.update', requestId: 'o3', patch: { overlay: { enabled: true } } })
    expect((await local.waitFor('ack')).ok).toBe(true)
    expect(onSettings).toHaveBeenCalledWith({ overlay: { enabled: true } })
  })

  it('LAN HTTPS is turned on or off only on this PC: a paired tablet sees it but cannot change it', async () => {
    const lan = await Client.open(server.port, `?token=${TOKEN}`, { host: ip })
    expect((await lan.waitFor('snapshot')).settings.lanHttps).toBe(true)
    lan.send({ type: 'settings.update', requestId: 'h1', patch: { lanHttps: false } })
    lan.send({ type: 'settings.update', requestId: 'h2', patch: { channel: 'PTU', lanHttps: true } })
    await lan.waitFor('ack', 2)
    expect(lan.of('ack').map((a) => a.error)).toEqual([LAN_HTTPS_LOCAL_ONLY, LAN_HTTPS_LOCAL_ONLY])
    expect(LAN_HTTPS_LOCAL_ONLY).toBe('HTTPS CAN ONLY BE TURNED ON OR OFF ON THIS PC')
    expect(onSettings).not.toHaveBeenCalled()
    const local = await Client.open(server.port)
    await local.waitFor('snapshot')
    local.send({ type: 'settings.update', requestId: 'h3', patch: { lanHttps: false } })
    expect((await local.waitFor('ack')).ok).toBe(true)
    expect(onSettings).toHaveBeenCalledWith({ lanHttps: false })
  })

  it('survives an invalid frame sent after the upgrade, authorized or not', async () => {
    for (const query of ['', `?token=${TOKEN}`]) {
      const sock = net.connect(server.port, ip)
      sock.on('error', () => {})
      await new Promise<void>((r) => sock.once('connect', () => r()))
      sock.write(upgrade(query).replace('PORT', String(server.port)))
      await new Promise<void>((r) => sock.once('data', () => r()))
      sock.write(Buffer.from([0x81, 0x02, 0x68, 0x69]))
      await settle()
      sock.destroy()
      expect((await rawGet(ip, server.port, `/?token=${TOKEN}`)).status).toBe(200)
    }
  })
})

/** One HTTP(S) request with a body; `ca` makes it HTTPS. */
function request(
  host: string, port: number, path: string, o: { method?: string; body?: string; headers?: Record<string, string>; ca?: string } = {}
): Promise<{ status: number; headers: http.IncomingHttpHeaders; body: string }> {
  return new Promise((resolve, reject) => {
    const headers = { ...(o.body !== undefined && { 'Content-Type': 'application/x-www-form-urlencoded', 'Content-Length': String(Buffer.byteLength(o.body)) }), ...o.headers }
    const done = (res: http.IncomingMessage) => {
      let body = ''
      res.on('data', (d) => (body += d))
      res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body }))
    }
    const req = o.ca
      ? https.request({ host, port, path, method: o.method ?? 'POST', headers, ca: o.ca, agent: false, checkServerIdentity: (_n, cert) => tls.checkServerIdentity(host, cert) }, done)
      : http.request({ host, port, path, method: o.method ?? 'POST', headers }, done)
    req.on('error', reject)
    req.end(o.body)
  })
}
const postCode = (host: string, port: number, code: string, o: { headers?: Record<string, string>; ca?: string } = {}) =>
  request(host, port, '/pair', { body: `code=${encodeURIComponent(code)}`, ...o })

describe.skipIf(!lanIp())('LAN pairing code', () => {
  const ip = lanIp()!
  let clock: number
  const start = (o: Partial<Parameters<typeof startServer>[0]> = {}) =>
    startServer({ store, ref, settings: () => settings, staticDir: dir, onSettings, onResync, port: 0, now: () => clock, ...o })

  beforeEach(async () => {
    clock = 1_000_000
    await server.close()
    settings = { ...settings, lan: { ...settings.lan, enabled: true, https: false } }
    server = await start()
  })

  it('an unpaired device gets the ENTER PAIRING CODE page for the app, never the code; assets stay 401', async () => {
    for (const path of ['/', `/?code=${CODE}`, '/route']) {
      const r = await rawGet(ip, server.port, path)
      expect(r.status).toBe(401)
      expect(r.headers['content-type']).toBe('text/html; charset=utf-8')
      expect(r.headers['content-security-policy']).toContain("default-src 'none'")
      expect(r.headers['cache-control']).toBe('no-store')
      expect(r.body).toContain('ENTER PAIRING CODE')
      expect(r.body).not.toContain(CODE)
      expect(r.body).not.toContain(TOKEN)
      expect(r.headers['set-cookie']).toBeUndefined()
    }
    const asset = await rawGet(ip, server.port, '/assets/app.js')
    expect([asset.status, asset.body]).toEqual([401, 'Unauthorized'])
  })

  it('the right code sets the long-lived pairing cookie (the token) and redirects to /; the cookie then works', async () => {
    const r = await postCode(ip, server.port, '482 913')
    expect(r.status).toBe(303)
    expect(r.headers.location).toBe('/')
    expect(r.headers['set-cookie']).toEqual(pairingCookies(false, TOKEN))
    expect(r.body).not.toContain(CODE)
    expect((await rawGet(ip, server.port, '/', { Cookie: `bca_token=${TOKEN}` })).status).toBe(200)
    const c = await Client.open(server.port, '', { host: ip, headers: { Cookie: `bca_token=${TOKEN}` } })
    await c.waitFor('snapshot')
  })

  it('a wrong code is counted and says so; 5 wrong in 60 s refuse that address, even the right code, until the minute is over', async () => {
    for (let i = 0; i < 5; i++) {
      const r = await postCode(ip, server.port, '000000')
      expect(r.status).toBe(401)
      expect(r.body).toContain('WRONG CODE — TRY AGAIN')
      expect(r.headers['set-cookie']).toBeUndefined()
    }
    const refused = await postCode(ip, server.port, CODE)
    expect(refused.status).toBe(429)
    expect(refused.headers['retry-after']).toBe('60')
    expect(refused.body).toContain('TOO MANY TRIES — WAIT A MINUTE')
    expect(refused.headers['set-cookie']).toBeUndefined()
    // the QR link's page submits through the same POST: still refused
    const viaQr = await rawGet(ip, server.port, `/?code=${CODE}`)
    expect([viaQr.status, viaQr.headers['set-cookie']]).toEqual([401, undefined])
    expect((await postCode(ip, server.port, CODE)).status).toBe(429)
    clock += 60_000
    expect((await postCode(ip, server.port, CODE)).status).toBe(303)
  })

  /** 20 wrong codes from this test's one address: 5 per minute, the clock moved a minute between groups */
  const twentyWrong = async (): Promise<void> => {
    for (let i = 0; i < 20; i++) {
      if (i > 0 && i % 5 === 0) clock += 60_000
      expect((await postCode(ip, server.port, '000000')).status).toBe(401)
    }
  }
  /** the controller's rotateCode, as settingsController does it: a new code saved, then status */
  const savingRotation = (next: string) =>
    onSettings.mockImplementation(async (patch) => {
      if (patch.rotateCode) settings = { ...settings, lan: { ...settings.lan, code: next } }
      server.broadcastStatus()
    })

  it('20 wrong codes in 10 minutes rotate the code; the PC shows the notice with the cooldown end once it is saved', async () => {
    savingRotation('135790')
    const local = await Client.open(server.port)
    expect((await local.waitFor('status')).codeRotation).toBeNull()
    const lan = await Client.open(server.port, `?token=${TOKEN}`, { host: ip })
    await lan.waitFor('status')
    await twentyWrong()
    expect(onSettings).toHaveBeenCalledWith({ rotateCode: true })
    expect(onSettings).toHaveBeenCalledTimes(1)
    const until_ = new Date(clock + 5 * 60_000).toISOString()
    await until(() => local.of('status').some((m) => m.codeRotation !== null))
    const st = local.of('status').at(-1)!
    expect(st.codeRotation).toEqual({ cooldownUntil: until_, notSaved: null })
    expect(st.pairingCode).toBe('135790')
    // the notice is for the PC
    await until(() => lan.of('status').length >= 2)
    expect(lan.of('status').every((m) => m.codeRotation === null)).toBe(true)
  })

  it('during the 5-minute cooldown every code is refused, even the new one; paired devices are unaffected', async () => {
    savingRotation('135790')
    await twentyWrong()
    const refused = await postCode(ip, server.port, '135790')
    expect([refused.status, refused.body.includes('TOO MANY TRIES — WAIT A MINUTE'), refused.headers['set-cookie']]).toEqual([429, true, undefined])
    clock += 4 * 60_000
    expect((await postCode(ip, server.port, '135790')).status).toBe(429)
    // a paired tablet keeps working: its cookie, its page, its socket
    expect((await rawGet(ip, server.port, '/', { Cookie: `bca_token=${TOKEN}` })).status).toBe(200)
    expect((await postCode(ip, server.port, '135790', { headers: { Cookie: `bca_token=${TOKEN}` } })).status).toBe(303)
    await (await Client.open(server.port, '', { host: ip, headers: { Cookie: `bca_token=${TOKEN}` } })).waitFor('snapshot')
    clock += 60_000
    const local = await Client.open(server.port)
    await local.waitFor('status')
    expect((await postCode(ip, server.port, '135790')).status).toBe(303)
    // a device paired with the new code: the notice is done
    await until(() => local.of('status').at(-1)!.codeRotation === null)
  })

  it('a rotation whose save fails still changes the code in memory and says NOT SAVED with the reason', async () => {
    onSettings.mockRejectedValue(new Error('SETTINGS NOT SAVED: EACCES'))
    const local = await Client.open(server.port)
    await local.waitFor('status')
    await twentyWrong()
    await until(() => local.of('status').some((m) => m.codeRotation !== null))
    const st = local.of('status').at(-1)!
    expect(st.codeRotation).toEqual({ cooldownUntil: new Date(clock + 5 * 60_000).toISOString(), notSaved: 'SETTINGS NOT SAVED: EACCES' })
    const memory = st.pairingCode!
    expect(memory).toMatch(/^\d{6}$/)
    expect(memory).not.toBe(CODE)
    expect(settings.lan.code).toBe(CODE) // nothing was saved
    clock += 5 * 60_000
    // the old code no longer pairs; the one in memory does
    expect((await postCode(ip, server.port, CODE)).status).toBe(401)
    expect((await postCode(ip, server.port, memory)).status).toBe(303)
    expect(await server.qrDataUrl()).toBe(await QRCode.toDataURL(`http://${ip}:${server.port}/?code=${memory}`))
  })

  it('a manual ROTATE CODE clears the NOT SAVED note once it succeeds, and the notice after the cooldown; a failed one clears nothing', async () => {
    onSettings.mockRejectedValueOnce(new Error('SETTINGS NOT SAVED: EACCES'))
    await twentyWrong()
    const local = await Client.open(server.port)
    await until(() => local.of('status').some((m) => m.codeRotation?.notSaved != null))
    // a manual rotation that fails keeps everything as it was (M3)
    onSettings.mockRejectedValueOnce(new Error('disk full'))
    local.send({ type: 'settings.update', requestId: 'rc-f', patch: { rotateCode: true } })
    expect((await local.waitFor('ack')).ok).toBe(false)
    server.broadcastStatus()
    await local.waitFor('status', local.of('status').length + 1)
    expect(local.of('status').at(-1)!.codeRotation?.notSaved).toBe('SETTINGS NOT SAVED: EACCES')
    // one that saves: the saved code is used again, the cooldown time stays
    savingRotation('246801')
    local.send({ type: 'settings.update', requestId: 'rc-ok', patch: { rotateCode: true } })
    expect((await local.waitFor('ack', 2)).ok).toBe(true)
    await until(() => local.of('status').at(-1)!.pairingCode === '246801')
    expect(local.of('status').at(-1)!.codeRotation).toEqual({ cooldownUntil: expect.any(String), notSaved: null })
    // after the cooldown a manual rotation ends the notice
    clock += 5 * 60_000
    local.send({ type: 'settings.update', requestId: 'rc-2', patch: { rotateCode: true } })
    expect((await local.waitFor('ack', 3)).ok).toBe(true)
    await until(() => local.of('status').at(-1)!.codeRotation === null)
  })

  it('the pairing page sends its own Origin on the form POST (Referrer-Policy same-origin, never no-referrer)', async () => {
    // with no-referrer a browser posts the form with `Origin: null`, which the Origin check refuses (C1)
    const page = await rawGet(ip, server.port, '/')
    expect(page.headers['referrer-policy']).toBe('same-origin')
    for (const r of [await postCode(ip, server.port, '000000'), await postCode(ip, server.port, '000000', { headers: { Origin: `http://${ip}:${server.port}` } })]) {
      expect(r.headers['referrer-policy']).toBe('same-origin')
    }
  })

  it('a POST /pair as a browser sends it (same-origin Origin) pairs; Origin null and a foreign Origin are refused, uncounted', async () => {
    const same = await postCode(ip, server.port, CODE, { headers: { Origin: `http://${ip}:${server.port}` } })
    expect(same.status).toBe(303)
    expect(same.headers.location).toBe('/')
    expect(same.headers['set-cookie']).toEqual(pairingCookies(false, TOKEN))
    for (const Origin of ['null', 'http://evil.example', `https://${ip}:${server.port}`]) {
      for (let i = 0; i < 6; i++) {
        const r = await postCode(ip, server.port, CODE, { headers: { Origin } })
        expect([Origin, r.status, r.headers['set-cookie']]).toEqual([Origin, 403, undefined])
      }
    }
    // none of the refused posts counted: five wrong codes are still allowed
    for (let i = 0; i < 5; i++) expect((await postCode(ip, server.port, '000000', { headers: { Origin: `http://${ip}:${server.port}` } })).status).toBe(401)
  })

  it('the code reaches this PC only: LAN devices get no code, no pairing QR and never the token', async () => {
    const local = await Client.open(server.port)
    const mine = await local.waitFor('status')
    expect(mine.pairingCode).toBe(CODE)
    expect(mine.lanUrl).toBe(`http://${ip}:${server.port}/`)
    expect(mine.lanQr).toBe(await QRCode.toDataURL(`http://${ip}:${server.port}/?code=${CODE}`))
    const lan = await Client.open(server.port, `?token=${TOKEN}`, { host: ip })
    await lan.waitFor('snapshot')
    const theirs = await lan.waitFor('status')
    expect([theirs.pairingCode, theirs.lanQr, theirs.lanUrl]).toEqual([null, null, `http://${ip}:${server.port}/`])
    // a broadcast status keeps them apart too
    server.broadcastStatus()
    await lan.waitFor('status', 2)
    await local.waitFor('status', 2)
    expect(local.of('status')[1]!.pairingCode).toBe(CODE)
    lan.send({ type: 'command', requestId: 'cx', command: accept })
    await lan.waitFor('snapshot', 2)
    const seen = JSON.stringify(lan.messages)
    expect(seen).not.toContain(CODE)
    expect(seen).not.toContain(TOKEN)
  })

  it('ROTATE CODE is this PC only: a paired tablet is refused', async () => {
    const lan = await Client.open(server.port, `?token=${TOKEN}`, { host: ip })
    await lan.waitFor('snapshot')
    lan.send({ type: 'settings.update', requestId: 'rc1', patch: { rotateCode: true } })
    expect(await lan.waitFor('ack')).toEqual({ type: 'ack', requestId: 'rc1', ok: false, error: PAIRING_CODE_LOCAL_ONLY })
    expect(PAIRING_CODE_LOCAL_ONLY).toBe('THE PAIRING CODE CAN ONLY BE CHANGED ON THIS PC')
    expect(onSettings).not.toHaveBeenCalled()
    const local = await Client.open(server.port)
    await local.waitFor('snapshot')
    local.send({ type: 'settings.update', requestId: 'rc2', patch: { rotateCode: true } })
    expect((await local.waitFor('ack')).ok).toBe(true)
    expect(onSettings).toHaveBeenCalledWith({ rotateCode: true })
  })

  it('UNPAIR ALL DEVICES is this PC only: a paired tablet is refused (M1)', async () => {
    const lan = await Client.open(server.port, `?token=${TOKEN}`, { host: ip })
    await lan.waitFor('snapshot')
    lan.send({ type: 'settings.update', requestId: 'ut1', patch: { rotateToken: true } })
    expect(await lan.waitFor('ack')).toEqual({ type: 'ack', requestId: 'ut1', ok: false, error: UNPAIR_LOCAL_ONLY })
    expect(UNPAIR_LOCAL_ONLY).toBe('DEVICES CAN ONLY BE UNPAIRED ON THIS PC')
    expect(onSettings).not.toHaveBeenCalled()
    const local = await Client.open(server.port)
    await local.waitFor('snapshot')
    local.send({ type: 'settings.update', requestId: 'ut2', patch: { rotateToken: true } })
    expect((await local.waitFor('ack')).ok).toBe(true)
    expect(onSettings).toHaveBeenCalledWith({ rotateToken: true })
  })

  it('the code is never logged', async () => {
    const spies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((m) => vi.spyOn(console, m).mockImplementation(() => {}))
    try {
      // the rotation's save fails too: the code made in memory is not logged either
      onSettings.mockRejectedValue(new Error('SETTINGS NOT SAVED: EACCES'))
      await rawGet(ip, server.port, `/?code=${CODE}`)
      for (let i = 0; i < 20; i++) {
        if (i > 0 && i % 5 === 0) clock += 60_000
        await postCode(ip, server.port, '000000')
      }
      clock += 5 * 60_000
      await postCode(ip, server.port, CODE)
      await postCode(ip, server.port, 'x'.repeat(5000))
      const local = await Client.open(server.port)
      await until(() => local.of('status').some((m) => m.codeRotation !== null))
      const memory = local.of('status').at(-1)!.pairingCode!
      await postCode(ip, server.port, memory)
      for (const spy of spies) {
        expect(JSON.stringify(spy.mock.calls)).not.toContain(CODE)
        expect(JSON.stringify(spy.mock.calls)).not.toContain(memory)
      }
    } finally {
      for (const spy of spies) spy.mockRestore()
    }
  })

  it('a paired device or this PC is sent on to / without trying a code; an oversized or foreign-origin post is refused', async () => {
    const paired = await postCode(ip, server.port, '000000', { headers: { Cookie: `bca_token=${TOKEN}` } })
    expect([paired.status, paired.headers.location]).toEqual([303, '/'])
    expect((await postCode('127.0.0.1', server.port, '000000')).status).toBe(303)
    expect((await request(ip, server.port, '/pair', { body: `code=${'1'.repeat(2000)}` })).status).toBe(413)
    expect((await postCode(ip, server.port, CODE, { headers: { Origin: 'http://evil.example' } })).status).toBe(403)
    // none of them counted: five wrong codes are still allowed
    for (let i = 0; i < 5; i++) expect((await postCode(ip, server.port, '000000')).status).toBe(401)
  })

  it('a code never pairs while the settings could not be read (no token, no code)', async () => {
    settings = { ...settings, lan: { ...settings.lan, token: '', code: '' } }
    expect((await postCode(ip, server.port, '')).status).toBe(401)
    expect((await postCode(ip, server.port, '000000')).status).toBe(401)
  })
})

/** reversible, never the plain text (see tests/main/tls.test.ts) */
const fakeSafeStorage = (available = true) => ({
  isEncryptionAvailable: () => available,
  encryptString: (plain: string) => Buffer.from(Buffer.from(plain, 'utf8').map((b) => b ^ 0x5a)),
  decryptString: (enc: Buffer) => Buffer.from(enc.map((b) => b ^ 0x5a)).toString('utf8')
})

function httpsGet(
  host: string, port: number, path: string, o: { ca: string; headers?: Record<string, string> }
): Promise<{ status: number; headers: http.IncomingHttpHeaders; body: string }> {
  return new Promise((resolve, reject) => {
    // the certificate is checked against the address connected to, also when a test sends another Host
    const checkServerIdentity = (_name: string, cert: tls.PeerCertificate) => tls.checkServerIdentity(host, cert)
    https.get({ host, port, path, headers: o.headers, ca: o.ca, checkServerIdentity, agent: false }, (res) => {
      let body = ''
      res.on('data', (d) => (body += d))
      res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body }))
    }).on('error', reject)
  })
}

/**
 * One host's browser cookie jar, as much of RFC 6265bis as pairing needs: a Secure cookie is set only from HTTPS and
 * sent only over HTTPS; plain HTTP cannot replace a Secure cookie of the same name ("leave secure cookies alone",
 * 5.7); a __Host- cookie must be Secure with Path=/ and no Domain; Max-Age=0 deletes.
 */
class CookieJar {
  private readonly cookies = new Map<string, { value: string; secure: boolean }>()
  store(setCookie: string[] | undefined, secureOrigin: boolean): void {
    for (const line of setCookie ?? []) {
      const [pair, ...attrs] = line.split(';').map((a) => a.trim())
      const name = pair!.slice(0, pair!.indexOf('='))
      const value = pair!.slice(pair!.indexOf('=') + 1)
      const has = (re: RegExp) => attrs.some((a) => re.test(a))
      const secure = has(/^secure$/i)
      if (secure && !secureOrigin) continue
      if (name.startsWith('__Host-') && (!secure || !has(/^path=\/$/i) || has(/^domain=/i))) continue
      if (!secureOrigin && this.cookies.get(name)?.secure) continue
      if (has(/^max-age=0$/i)) this.cookies.delete(name)
      else this.cookies.set(name, { value, secure })
    }
  }
  header(secureOrigin: boolean): string {
    return [...this.cookies].filter(([, c]) => secureOrigin || !c.secure).map(([n, c]) => `${n}=${c.value}`).join('; ')
  }
  names(): string[] {
    return [...this.cookies.keys()]
  }
}

/** A TLS handshake trusting only `ca`; resolves with the server certificate's SANs, rejects when it is not trusted. */
function handshake(port: number, ca: string, o: { host?: string; servername?: string } = {}): Promise<string> {
  return new Promise((resolve, reject) => {
    const sock = tls.connect({ host: o.host ?? '127.0.0.1', port, ca, servername: o.servername }, () => {
      const san = sock.getPeerCertificate().subjectaltname ?? ''
      sock.destroy()
      resolve(san)
    })
    sock.on('error', reject)
  })
}

describe('LAN HTTPS', () => {
  let tlsDir: string
  let extraIps: string[]
  let opened: Tls[]
  const withExtra = (): InterfaceMap => ({
    ...networkInterfaces(),
    extra: extraIps.map((address) => ({ address, family: 'IPv4', internal: false, netmask: '', mac: '', cidr: null })) as unknown as InterfaceMap[string]
  })
  const open = (safeStorage = fakeSafeStorage()) => async (): Promise<Tls> => {
    const t = await openTls({ dir: tlsDir, safeStorage, interfaces: withExtra })
    opened.push(t)
    return t
  }
  const start = (o: Partial<Parameters<typeof startServer>[0]> = {}) =>
    startServer({ store, ref, settings: () => settings, staticDir: dir, onSettings, onResync, port: 0, openTls: open(), tlsCheckMs: 30, ...o })
  const caPem = (): string => readFileSync(join(tlsDir, 'tls', 'ca.crt'), 'utf8')
  const status = async (port: number): Promise<Extract<ServerMsg, { type: 'status' }>> => (await Client.open(port)).waitFor('status')

  beforeEach(async () => {
    tlsDir = mkdtempSync(join(tmpdir(), 'bca-server-tls-'))
    extraIps = []
    opened = []
    await server.close()
    settings = { ...settings, lan: { ...settings.lan, enabled: true, https: true } }
    server = await start()
  })
  afterEach(() => {
    vi.restoreAllMocks()
    rmSync(tlsDir, { recursive: true, force: true })
  })

  it('answers TLS and plain HTTP on the same port; the certificate verifies against the CA for localhost and 127.0.0.1', async () => {
    const ca = caPem()
    expect(await handshake(server.port, ca, { servername: 'localhost' })).toContain('DNS:localhost')
    expect(await handshake(server.port, ca)).toContain('IP Address:127.0.0.1')
    const secure = await httpsGet('127.0.0.1', server.port, '/assets/app.js', { ca })
    expect([secure.status, secure.body]).toEqual([200, 'console.log(1)'])
    // the PC's own window stays on plain HTTP: loopback is never redirected
    const plain = await rawGet('127.0.0.1', server.port, '/assets/app.js')
    expect([plain.status, plain.body]).toEqual([200, 'console.log(1)'])
    await (await Client.open(server.port)).waitFor('snapshot')
  })

  it('a CA with a different id is not trusted', async () => {
    const other = await createCa()
    await expect(handshake(server.port, other.certPem, { servername: 'localhost' })).rejects.toThrow()
  })

  it('status says on, with an https pairing URL and the plain-HTTP setup page; the snapshot carries the setting', async () => {
    const c = await Client.open(server.port)
    expect((await c.waitFor('snapshot')).settings.lanHttps).toBe(true)
    const st = await c.waitFor('status')
    expect(st.lanHttps.state).toBe('on')
    expect(st.lanHttps.reason).toBeNull()
    const ip = lanIp()
    if (ip) {
      expect(st.lanUrl).toBe(`https://${ip}:${server.port}/`)
      expect(st.lanQr).toBe(await QRCode.toDataURL(`https://${ip}:${server.port}/?code=${CODE}`))
      expect(st.lanHttps.setupUrl).toBe(`http://${ip}:${server.port}/setup`)
      expect(st.lanHttps.setupQr!.startsWith('data:image/png;base64,')).toBe(true)
      expect(await server.qrDataUrl()).toBe(st.lanQr)
    } else {
      expect(st.lanHttps.setupUrl).toBeNull()
    }
  })

  it('re-issues the certificate when an address appears, without a restart or a dropped connection', async () => {
    const ca = caPem()
    expect(await handshake(server.port, ca)).not.toContain('10.123.45.67')
    const c = await Client.open(server.port)
    await c.waitFor('snapshot')
    extraIps = ['10.123.45.67']
    let san = ''
    const end = Date.now() + 3000
    while (!san.includes('10.123.45.67') && Date.now() < end) {
      await new Promise((r) => setTimeout(r, 20))
      san = await handshake(server.port, ca)
    }
    expect(san).toContain('IP Address:10.123.45.67')
    expect(c.ws.readyState).toBe(WebSocket.OPEN)
  })

  it('falls back to HTTP with a visible reason when HTTPS cannot start, never closing the LAN', async () => {
    const someCa = (await createCa()).certPem
    for (const [failure, reason] of [
      [new TlsUnavailableError(TLS_NO_ENCRYPTION), TLS_NO_ENCRYPTION],
      [new Error('EPERM: C:\\Users\\someone\\AppData\\Roaming\\BCA\\tls'), TLS_FAILED]
    ] as const) {
      await server.close()
      server = await start({ openTls: async () => Promise.reject(failure) })
      const st = await status(server.port)
      expect(st.lanHttps).toEqual({ state: 'unavailable', reason, setupUrl: null, setupQr: null, caName: null, caFingerprint: null, caReplaced: false, caExpiresSoon: false })
      if (st.lanUrl) expect(st.lanUrl.startsWith('http://')).toBe(true)
      expect((await rawGet('127.0.0.1', server.port, '/assets/app.js')).status).toBe(200)
      expect((await rawGet('127.0.0.1', server.port, '/ca.crt')).status).toBe(404)
      await expect(handshake(server.port, someCa, { servername: 'localhost' })).rejects.toThrow()
    }
    await server.close()
    server = await start({ openTls: undefined })
    expect((await status(server.port)).lanHttps).toEqual({ state: 'unavailable', reason: HTTPS_NOT_SET_UP, setupUrl: null, setupQr: null, caName: null, caFingerprint: null, caReplaced: false, caExpiresSoon: false })
  })

  it('without OS encryption: unavailable, and no key file is written', async () => {
    await server.close()
    rmSync(join(tlsDir, 'tls'), { recursive: true, force: true })
    server = await start({ openTls: open(fakeSafeStorage(false)) })
    expect((await status(server.port)).lanHttps).toMatchObject({ state: 'unavailable', reason: TLS_NO_ENCRYPTION })
    expect(existsSync(join(tlsDir, 'tls', 'ca.key.enc'))).toBe(false)
  })

  it('turned off (or LAN off): plain HTTP only, as before', async () => {
    for (const lan of [{ enabled: true, https: false }, { enabled: false, https: true }]) {
      await server.close()
      settings = { ...settings, lan: { ...settings.lan, ...lan } }
      const openSpy = vi.fn(open())
      server = await start({ openTls: openSpy })
      expect((await status(server.port)).lanHttps).toEqual({ state: 'off', reason: null, setupUrl: null, setupQr: null, caName: null, caFingerprint: null, caReplaced: false, caExpiresSoon: false })
      expect(openSpy).not.toHaveBeenCalled()
      expect((await rawGet('127.0.0.1', server.port, '/assets/app.js')).status).toBe(200)
    }
  })

  it('never puts a private key in a response, the status message or the console', async () => {
    const spies = (['log', 'error', 'warn', 'info', 'debug'] as const).map((m) => vi.spyOn(console, m).mockImplementation(() => {}))
    const caKey = fakeSafeStorage().decryptString(Buffer.from(readFileSync(join(tlsDir, 'tls', 'ca.key.enc'), 'utf8'), 'base64'))
    const keyLines = [caKey, opened[0]!.credentials().key].map((k) => k.split('\n')[1]!)
    const bodies = [
      (await rawGet('127.0.0.1', server.port, '/ca.crt')).body,
      (await rawGet('127.0.0.1', server.port, '/setup')).body,
      (await httpsGet('127.0.0.1', server.port, '/ca.crt', { ca: caPem() })).body,
      JSON.stringify(await status(server.port))
    ]
    const printed = spies.flatMap((sp) => sp.mock.calls.flat().map(String))
    for (const text of [...bodies, ...printed]) {
      expect(text).not.toContain('PRIVATE KEY')
      for (const line of keyLines) expect(text).not.toContain(line)
    }
  })

  it('status and /setup carry the CA name and the start of its fingerprint, for comparing with the tablet', async () => {
    const st = await status(server.port)
    const t = opened[0]!
    expect(st.lanHttps).toMatchObject({ caName: t.caName, caFingerprint: t.caFingerprint, caReplaced: false, caExpiresSoon: false })
    expect(st.lanHttps.caFingerprint).toMatch(/^([0-9A-F]{2}:){7}[0-9A-F]{2}$/)
    const setup = await rawGet('127.0.0.1', server.port, '/setup')
    expect(setup.body).toContain(t.caName)
    expect(setup.body).toContain(t.caFingerprint)
  })

  it('/ca.crt?download saves the same certificate as a plain download; both name the file BCA-Local-CA.crt', async () => {
    const open_ = await rawGet('127.0.0.1', server.port, '/ca.crt')
    expect(open_.headers['content-disposition']).toBe('attachment; filename="BCA-Local-CA.crt"')
    const saved = await rawGet('127.0.0.1', server.port, '/ca.crt?download')
    expect(saved.status).toBe(200)
    expect(saved.headers['content-type']).toBe('application/octet-stream')
    expect(saved.headers['content-disposition']).toBe('attachment; filename="BCA-Local-CA.crt"')
    expect(saved.body).toBe(caPem())
    const setup = (await rawGet('127.0.0.1', server.port, '/setup')).body
    expect(setup).toContain('href="/ca.crt?download"')
    expect(setup).toContain('href="/ca.crt"')
  })

  it('a replaced CA is shown until acknowledged; the acknowledgement is not a settings change', async () => {
    const real = await open()()
    let replaced = true
    const acknowledgeReplaced = vi.fn(async () => void (replaced = false))
    const fake: Tls = {
      caPem: real.caPem, caName: real.caName, caFingerprint: real.caFingerprint, caExpiresSoon: () => false,
      get caReplaced() { return replaced }, acknowledgeReplaced, credentials: () => real.credentials(), ips: () => real.ips(), refresh: () => real.refresh()
    }
    await server.close()
    server = await start({ openTls: async () => fake })
    const c = await Client.open(server.port)
    expect((await c.waitFor('status')).lanHttps.caReplaced).toBe(true)
    c.send({ type: 'settings.update', requestId: 'n0', patch: { dismissCaNotice: true, channel: 'PTU' } as SettingsPatch })
    expect((await c.waitFor('ack')).ok).toBe(false)
    c.send({ type: 'settings.update', requestId: 'n1', patch: { dismissCaNotice: true } })
    expect((await c.waitFor('ack', 2)).ok).toBe(true)
    expect(acknowledgeReplaced).toHaveBeenCalledTimes(1)
    expect(onSettings).not.toHaveBeenCalled()
    await until(() => c.of('status').some((m) => !m.lanHttps.caReplaced))
  })

  it('certificates the HTTPS server refuses fall back to HTTP instead of closing the server', async () => {
    const real = await open()()
    const broken: Tls = { ...real, caReplaced: false, acknowledgeReplaced: async () => {}, caExpiresSoon: () => false, credentials: () => ({ key: 'not a key', cert: 'not a cert' }), refresh: async () => false }
    await server.close()
    server = await start({ openTls: async () => broken })
    expect((await status(server.port)).lanHttps).toMatchObject({ state: 'unavailable', reason: TLS_FAILED })
    expect((await rawGet('127.0.0.1', server.port, '/assets/app.js')).status).toBe(200)
    await server.restart()
    expect((await rawGet('127.0.0.1', server.port, '/assets/app.js')).status).toBe(200)
  })

  it('pushes a new status when the advertised address changes', async () => {
    let interfaces: InterfaceMap = networkInterfaces()
    const one = (address: string): InterfaceMap => ({ Ethernet: [{ address, family: 'IPv4', internal: false, netmask: '', mac: '', cidr: null }] as unknown as InterfaceMap[string] })
    interfaces = one('192.168.77.5')
    await server.close()
    server = await start({
      networkInterfaces: () => interfaces,
      openTls: async () => openTls({ dir: tlsDir, safeStorage: fakeSafeStorage(), interfaces: () => interfaces })
    })
    const c = await Client.open(server.port)
    expect((await c.waitFor('status')).lanUrl).toBe(`https://192.168.77.5:${server.port}/`)
    interfaces = one('192.168.77.6')
    await until(() => c.of('status').some((m) => m.lanHttps.setupUrl === `http://192.168.77.6:${server.port}/setup`))
    expect(c.of('status').at(-1)!.lanUrl).toBe(`https://192.168.77.6:${server.port}/`)
  })

  describe.skipIf(!lanIp())('from a LAN device', () => {
    const ip = lanIp()!

    it('HTTPS moves a pairing cookie set before HTTPS to the __Host- cookie and expires the plain one', async () => {
      const ca = caPem()
      const r = await httpsGet(ip, server.port, '/assets/app.js', { ca, headers: { Cookie: `bca_token=${TOKEN}` } })
      expect(r.status).toBe(200)
      expect(r.headers['set-cookie']).toEqual(pairingCookies(true, TOKEN))
      // the __Host- cookie alone pairs, and is not set again
      const again = await httpsGet(ip, server.port, '/assets/app.js', { ca, headers: { Cookie: `__Host-bca_token=${TOKEN}` } })
      expect(again.status).toBe(200)
      expect(again.headers['set-cookie']).toBeUndefined()
      expect((await httpsGet(ip, server.port, '/assets/app.js', { ca, headers: { Cookie: '__Host-bca_token=nope' } })).status).toBe(401)
      // loopback never gets a cookie: it needs none
      expect((await httpsGet('127.0.0.1', server.port, '/assets/app.js', { ca })).headers['set-cookie']).toBeUndefined()
    })

    it('a tablet paired over HTTPS still loads over plain HTTP after HTTPS is turned off', async () => {
      const ca = caPem()
      const jar = new CookieJar()
      // paired over plain HTTP before HTTPS, then over HTTPS
      jar.store(pairingCookies(false, TOKEN), false)
      const secure = await httpsGet(ip, server.port, '/assets/app.js', { ca, headers: { Cookie: jar.header(true) } })
      expect(secure.status).toBe(200)
      jar.store(secure.headers['set-cookie'], true)
      expect(jar.names()).toEqual(['__Host-bca_token'])
      settings = { ...settings, lan: { ...settings.lan, https: false } }
      await server.restart()
      // the Secure cookie is not sent over HTTP: the tablet pairs again with the QR code's ?token=
      expect(jar.header(false)).toBe('')
      const paired = await rawGet(ip, server.port, `/?token=${TOKEN}`)
      expect(paired.status).toBe(200)
      jar.store(paired.headers['set-cookie'], false)
      const asset = await rawGet(ip, server.port, '/assets/app.js', { Cookie: jar.header(false) })
      expect(asset.status).toBe(200)
      // with one name for both, the browser would have kept the Secure cookie and dropped the new one
      const sameName = new CookieJar()
      sameName.store([`bca_token=${TOKEN}; Secure; HttpOnly; SameSite=Strict; Path=/`], true)
      sameName.store(pairingCookies(false, TOKEN), false)
      expect(sameName.header(false)).toBe('')
    })

    it('plain HTTP: /ca.crt and /setup are served without pairing, pages get the entry check, the rest is 308 to HTTPS with the token kept', async () => {
      const ca = await rawGet(ip, server.port, '/ca.crt')
      expect(ca.status).toBe(200)
      expect(ca.headers['content-type']).toBe('application/x-x509-ca-cert')
      expect(ca.body).toBe(caPem())
      const setup = await rawGet(ip, server.port, '/setup')
      expect(setup.status).toBe(200)
      expect(setup.headers['content-type']).toBe('text/html; charset=utf-8')
      expect(setup.body).toContain('href="/ca.crt"')
      expect(setup.body).toContain(`href="https://${ip}:${server.port}/"`)
      expect(setup.body).not.toContain(TOKEN)
      expect(setup.headers['set-cookie']).toBeUndefined()
      for (const path of ['/assets/app.js?x=1', '/notices']) {
        const r = await rawGet(ip, server.port, path)
        expect(r.status).toBe(308)
        expect(r.headers.location).toBe(`https://${ip}:${server.port}${path}`)
        expect(r.headers['set-cookie']).toBeUndefined()
      }
      for (const path of ['/', `/?token=${TOKEN}`]) {
        const r = await rawGet(ip, server.port, path)
        expect(r.status).toBe(200)
        expect(r.body).toBe(entryPage())
        expect(r.headers['set-cookie']).toBeUndefined()
      }
      for (const r of [ca, setup, await rawGet(ip, server.port, '/')]) expect(r.headers['strict-transport-security']).toBeUndefined()
      // the DNS-rebinding guard holds on the open routes too
      expect((await rawGet(ip, server.port, '/ca.crt', { Host: 'evil.example' })).status).toBe(403)
      expect((await rawGet(ip, server.port, '/setup', { Host: 'evil.example' })).status).toBe(403)
    })

    it('plain HTTP to an address the certificate cannot cover (not a private range) is served as before, not sent to HTTPS', async () => {
      // e.g. a Tailscale or CGNAT address (100.64/10): an https:// address there could never validate
      const outside = '100.64.1.2'
      await server.close()
      server = await start({ networkInterfaces: () => ({ ...networkInterfaces(), tailscale: iface(outside) }) })
      expect(opened.at(-1)!.ips()).not.toContain(outside)
      const r = await rawGet(ip, server.port, `/?token=${TOKEN}`, { Host: `${outside}:${server.port}` })
      expect(r.status).toBe(200)
      expect(r.headers['set-cookie']).toEqual(pairingCookies(false, TOKEN))
      expect((await rawGet(ip, server.port, '/assets/app.js', { Host: `${outside}:${server.port}`, Cookie: `bca_token=${TOKEN}` })).status).toBe(200)
      const c = await Client.open(server.port, `?token=${TOKEN}`, { host: ip, headers: { Host: `${outside}:${server.port}` } })
      await c.waitFor('snapshot')
      // an address the certificate covers still goes to HTTPS (a page through the entry check first)
      const covered = await rawGet(ip, server.port, `/?token=${TOKEN}`)
      expect([covered.status, covered.body]).toEqual([200, entryPage()])
      expect((await rawGet(ip, server.port, '/assets/app.js', { Cookie: `bca_token=${TOKEN}` })).status).toBe(308)
    })

    it('HTTPS: the pairing page and the code work over HTTPS and set the Secure cookie; plain HTTP is sent to HTTPS first', async () => {
      const ca = caPem()
      const page = await httpsGet(ip, server.port, `/?code=${CODE}`, { ca })
      expect([page.status, page.body.includes('ENTER PAIRING CODE'), page.body.includes(CODE)]).toEqual([401, true, false])
      const plain = await postCode(ip, server.port, CODE)
      expect([plain.status, plain.headers.location, plain.headers['set-cookie']]).toEqual([308, `https://${ip}:${server.port}/pair`, undefined])
      // as the browser posts it: with the page's own https Origin
      const paired = await postCode(ip, server.port, CODE, { ca, headers: { Origin: `https://${ip}:${server.port}` } })
      expect(paired.status).toBe(303)
      expect(paired.headers['set-cookie']).toEqual(pairingCookies(true, TOKEN))
      expect((await postCode(ip, server.port, CODE, { ca, headers: { Origin: 'null' } })).status).toBe(403)
      expect((await postCode(ip, server.port, CODE, { ca, headers: { Origin: `http://${ip}:${server.port}` } })).status).toBe(403)
    })

    it('plain HTTP WebSockets from the LAN are refused without the HTTP choice', async () => {
      const c = await Client.open(server.port, `?token=${TOKEN}`, { host: ip })
      await until(() => c.closeCode !== null)
      expect(c.closeCode).toBe(4403)
      expect(c.messages).toHaveLength(0)
    })

    it('a page request over LAN HTTP gets the entry page, not a 308; it carries no token, code or LAN address', async () => {
      for (const path of ['/', `/?token=${TOKEN}`, `/?code=${CODE}`, '/route']) {
        const r = await rawGet(ip, server.port, path)
        expect(r.status).toBe(200)
        expect(r.headers.location).toBeUndefined()
        expect(r.headers['content-type']).toBe('text/html; charset=utf-8')
        expect(r.headers['cache-control']).toBe('no-store')
        expect(r.headers['content-security-policy']).toBe(entryPageCsp(`${ip}:${server.port}`))
        expect(r.headers['x-frame-options']).toBe('DENY')
        expect(r.headers['referrer-policy']).toBe('no-referrer')
        expect(r.headers['set-cookie']).toBeUndefined()
        expect(r.headers['strict-transport-security']).toBeUndefined()
        expect(r.body).toBe(entryPage())
        for (const secret of [TOKEN, CODE, ip]) expect(r.body).not.toContain(secret)
      }
      const head = await request(ip, server.port, '/', { method: 'HEAD' })
      expect([head.status, head.body]).toEqual([200, ''])
    })

    it('assets and POST /pair over LAN HTTP still 308, never cached (a cached 308 would outlive the HTTP choice)', async () => {
      for (const path of ['/assets/app.js', '/manifest.webmanifest', '/notices']) {
        const r = await rawGet(ip, server.port, path, { Cookie: `bca_token=${TOKEN}` })
        expect([r.status, r.headers.location, r.headers['cache-control']]).toEqual([308, `https://${ip}:${server.port}${path}`, 'no-store'])
      }
      const pair = await postCode(ip, server.port, CODE)
      expect([pair.status, pair.headers.location, pair.headers['set-cookie']]).toEqual([308, `https://${ip}:${server.port}/pair`, undefined])
    })

    it('/use-http sets bca_http and 303s to the path with its token query', async () => {
      const to = `/route?token=${TOKEN}`
      const r = await rawGet(ip, server.port, `${USE_HTTP_PATH}?to=${encodeURIComponent(to)}`)
      expect(r.status).toBe(303)
      expect(r.headers.location).toBe(to)
      expect(r.headers['set-cookie']).toEqual([`${HTTP_CHOICE_COOKIE}=1; Max-Age=31536000; SameSite=Lax; Path=/`])
      expect(r.headers['cache-control']).toBe('no-store')
      // no `to`: the app
      expect((await rawGet(ip, server.port, USE_HTTP_PATH)).headers.location).toBe('/')
    })

    it('/use-http?to=//evil.example goes to /', async () => {
      for (const to of ['//evil.example', '//evil.example/x', '/\\evil.example', 'https://evil.example/', 'evil.example', '/%0d%0aSet-Cookie:x=1', '\\\\evil.example', '/.//evil.example', '/a/..//evil.example', '/%2e//evil.example', '/%2f%2fevil.example', '/\\\\evil.example', '/./\\evil.example']) {
        const r = await rawGet(ip, server.port, `${USE_HTTP_PATH}?to=${encodeURIComponent(to)}`)
        expect(r.status).toBe(303)
        const location = r.headers.location!
        expect(location.startsWith('/')).toBe(true)
        expect(location.startsWith('//')).toBe(false)
        expect(location).not.toMatch(/[\\\r\n]/)
        expect(new URL(location, `http://${ip}:${server.port}`).host).toBe(`${ip}:${server.port}`)
        expect(r.headers['set-cookie']).toHaveLength(1)
      }
      for (const to of ['//evil.example', '/.//evil.example', '/a/..//evil.example', '/%2e//evil.example', '/./\\evil.example']) {
        expect((await rawGet(ip, server.port, `${USE_HTTP_PATH}?to=${encodeURIComponent(to)}`)).headers.location).toBe('/')
      }
      // an encoded slash stays a path segment on this server
      expect((await rawGet(ip, server.port, `${USE_HTTP_PATH}?to=${encodeURIComponent('/%2f%2fevil.example')}`)).headers.location).toBe('/%2f%2fevil.example')
      // the Host check still runs first
      expect((await rawGet(ip, server.port, USE_HTTP_PATH, { Host: 'evil.example' })).status).toBe(403)
    })

    it('with bca_http the app, pairing and /ws work over HTTP', async () => {
      const choice = `${HTTP_CHOICE_COOKIE}=1`
      // unpaired: the code form, then the code pairs over HTTP with the plain cookie
      const unpaired = await rawGet(ip, server.port, '/', { Cookie: choice })
      expect([unpaired.status, unpaired.body.includes('ENTER PAIRING CODE')]).toEqual([401, true])
      const paired = await postCode(ip, server.port, CODE, { headers: { Cookie: choice } })
      expect(paired.status).toBe(303)
      expect(paired.headers['set-cookie']).toEqual(pairingCookies(false, TOKEN))
      const both = `${choice}; bca_token=${TOKEN}`
      const page = await rawGet(ip, server.port, '/', { Cookie: both })
      expect([page.status, page.body]).toEqual([200, '<html>spa</html>'])
      expect((await rawGet(ip, server.port, '/assets/app.js', { Cookie: both })).status).toBe(200)
      // the query token pairs too
      expect((await rawGet(ip, server.port, `/?token=${TOKEN}`, { Cookie: choice })).headers['set-cookie']).toEqual(pairingCookies(false, TOKEN))
      // the choice is a preference, not a credential
      expect((await rawGet(ip, server.port, '/assets/app.js', { Cookie: choice })).status).toBe(401)
      const c = await Client.open(server.port, '', { host: ip, headers: { Cookie: both } })
      await c.waitFor('snapshot')
      const noAuth = await Client.open(server.port, '', { host: ip, headers: { Cookie: choice } })
      await until(() => noAuth.closeCode !== null)
      expect(noAuth.closeCode).toBe(4401)
    })

    it('without it /ws over LAN HTTP is still 4403', async () => {
      const c = await Client.open(server.port, '', { host: ip, headers: { Cookie: `bca_token=${TOKEN}; bca_httpx=1` } })
      await until(() => c.closeCode !== null)
      expect(c.closeCode).toBe(4403)
      expect(c.messages).toHaveLength(0)
    })

    it('/https-probe is 204 over HTTPS without pairing, and 403 with a foreign Host', async () => {
      const ca = caPem()
      const r = await httpsGet(ip, server.port, PROBE_PATH, { ca })
      expect([r.status, r.body, r.headers['cache-control'], r.headers['set-cookie']]).toEqual([204, '', 'no-store', undefined])
      const head = await request(ip, server.port, PROBE_PATH, { method: 'HEAD', ca })
      expect(head.status).toBe(204)
      // over plain HTTP too, and never a redirect
      expect((await rawGet(ip, server.port, PROBE_PATH)).status).toBe(204)
      expect((await httpsGet(ip, server.port, PROBE_PATH, { ca, headers: { Host: 'evil.example' } })).status).toBe(403)
      expect((await rawGet(ip, server.port, PROBE_PATH, { Host: 'evil.example' })).status).toBe(403)
    })

    it('a tablet holding only bca_token reaches the app over HTTPS and gets the __Host- cookie', async () => {
      // it chose HTTP and paired there; now its certificate is installed and the probe moves it to HTTPS
      const ca = caPem()
      const jar = new CookieJar()
      jar.store((await rawGet(ip, server.port, `${USE_HTTP_PATH}?to=/`)).headers['set-cookie'], false)
      jar.store((await rawGet(ip, server.port, `/?token=${TOKEN}`, { Cookie: jar.header(false) })).headers['set-cookie'], false)
      expect(jar.names().sort()).toEqual(['bca_http', 'bca_token'])
      const page = await httpsGet(ip, server.port, '/', { ca, headers: { Cookie: jar.header(true) } })
      expect([page.status, page.body]).toEqual([200, '<html>spa</html>'])
      expect(page.headers['set-cookie']).toEqual(pairingCookies(true, TOKEN))
      jar.store(page.headers['set-cookie'], true)
      expect(jar.names().sort()).toEqual(['__Host-bca_token', 'bca_http'])
      expect((await httpsGet(ip, server.port, '/assets/app.js', { ca, headers: { Cookie: jar.header(true) } })).status).toBe(200)
      const ws = new WebSocket(`wss://${ip}:${server.port}/ws`, { ca, headers: { Cookie: jar.header(true) } })
      const first = await new Promise<string>((res, rej) => {
        ws.once('message', (d) => res((JSON.parse(d.toString()) as ServerMsg).type))
        ws.once('error', rej)
      })
      ws.terminate()
      expect(first).toBe('snapshot')
    })

    it('loopback HTTP is served as before: no entry page, no redirect', async () => {
      const page = await rawGet('127.0.0.1', server.port, '/')
      expect([page.status, page.body]).toEqual([200, '<html>spa</html>'])
      expect((await rawGet('127.0.0.1', server.port, '/assets/app.js')).status).toBe(200)
      await (await Client.open(server.port)).waitFor('snapshot')
    })

    it('HTTPS: pairing works as before, the cookie is Secure, and WebSockets run over wss', async () => {
      const ca = caPem()
      expect(await handshake(server.port, ca, { host: ip })).toContain(`IP Address:${ip}`)
      expect((await httpsGet(ip, server.port, '/', { ca })).status).toBe(401)
      const first = await httpsGet(ip, server.port, `/?token=${TOKEN}`, { ca })
      expect(first.status).toBe(200)
      expect(first.headers['set-cookie']).toEqual(pairingCookies(true, TOKEN))
      const paired = { Cookie: `__Host-bca_token=${TOKEN}` }
      expect((await httpsGet(ip, server.port, '/assets/app.js', { ca, headers: paired })).status).toBe(200)
      expect((await httpsGet(ip, server.port, '/', { ca, headers: { ...paired, Host: 'evil.example' } })).status).toBe(403)
      expect((await httpsGet(ip, server.port, '/', { ca, headers: { ...paired, Origin: `http://${ip}:${server.port}` } })).status).toBe(403)
      expect((await httpsGet(ip, server.port, '/', { ca, headers: { ...paired, Origin: `https://${ip}:${server.port}` } })).status).toBe(200)
      const ws = new WebSocket(`wss://${ip}:${server.port}/ws?token=${TOKEN}`, { ca })
      const first_ = await new Promise<string>((res, rej) => {
        ws.once('message', (d) => res((JSON.parse(d.toString()) as ServerMsg).type))
        ws.once('error', rej)
      })
      ws.terminate()
      expect(first_).toBe('snapshot')
      const noToken = new WebSocket(`wss://${ip}:${server.port}/ws`, { ca })
      expect(await new Promise<number>((res) => noToken.once('close', (code) => res(code)))).toBe(4401)
    })
  })
})
