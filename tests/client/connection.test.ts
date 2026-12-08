import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { BcaConnection, NOTHING_TO_RECORD } from '../../src/client/connection'
import type { ClientMsg, ServerMsg } from '@shared/protocol'

class MockSocket {
  static all: MockSocket[] = []
  readyState = 0
  sent: ClientMsg[] = []
  onopen: (() => void) | null = null
  onclose: ((e: { code: number; reason: string }) => void) | null = null
  onmessage: ((e: { data: string }) => void) | null = null
  constructor(public url: string) {
    MockSocket.all.push(this)
  }
  send(data: string): void {
    this.sent.push(JSON.parse(data))
  }
  close(code = 1006, reason = ''): void {
    this.readyState = 3
    this.onclose?.({ code, reason })
  }
  open(): void {
    this.readyState = 1
    this.onopen?.()
  }
  receive(msg: ServerMsg): void {
    this.onmessage?.({ data: JSON.stringify(msg) })
  }
}

const snap = (tag: string): ServerMsg =>
  ({
    type: 'snapshot',
    state: { tag },
    plan: { tag },
    settings: { lanEnabled: false },
    ships: [],
    locations: [],
    bodies: [{ tag }]
  }) as unknown as ServerMsg

const tagOf = (c: BcaConnection): string => (c.getSnapshot().state as unknown as { tag: string }).tag

function make(url = 'http://localhost:5173/'): BcaConnection {
  return new BcaConnection({ pageUrl: url, WebSocketImpl: MockSocket as unknown as typeof WebSocket })
}

beforeEach(() => {
  MockSocket.all = []
  vi.useFakeTimers()
})
afterEach(() => vi.useRealTimers())

describe('BcaConnection', () => {
  it('builds the ws url from the page origin and passes the token through', () => {
    make('https://10.0.0.5:8080/?token=abc').connect()
    expect(MockSocket.all[0].url).toBe('wss://10.0.0.5:8080/ws?token=abc')
    make('http://localhost:1/').connect()
    expect(MockSocket.all[1].url).toBe('ws://localhost:1/ws')
  })

  it('reconnects with doubling backoff and replaces state with the new snapshot', () => {
    const c = make()
    c.connect()
    const s1 = MockSocket.all[0]
    s1.open()
    s1.receive(snap('one'))
    expect(c.getSnapshot().connected).toBe(true)
    expect(tagOf(c)).toBe('one')

    s1.close()
    expect(c.getSnapshot().connected).toBe(false)
    vi.advanceTimersByTime(499)
    expect(MockSocket.all).toHaveLength(1)
    vi.advanceTimersByTime(1)
    expect(MockSocket.all).toHaveLength(2)

    MockSocket.all[1].close() // failed attempt, never opened: next delay is 1000
    vi.advanceTimersByTime(999)
    expect(MockSocket.all).toHaveLength(2)
    vi.advanceTimersByTime(1)
    expect(MockSocket.all).toHaveLength(3)

    const s3 = MockSocket.all[2]
    s3.open()
    s3.receive(snap('two'))
    expect(tagOf(c)).toBe('two')
    // the map's bodies come with the snapshot, like the locations
    expect(c.getSnapshot().bodies).toEqual([{ tag: 'two' }])
    expect(c.getSnapshot().connected).toBe(true)
  })

  it('caps backoff at 5 s and resets after a successful open', () => {
    const c = make()
    c.connect()
    for (let i = 0; i < 8; i++) {
      MockSocket.all[i].close()
      vi.advanceTimersByTime(5000)
    }
    const n = MockSocket.all.length
    MockSocket.all[n - 1].close()
    vi.advanceTimersByTime(4999)
    expect(MockSocket.all).toHaveLength(n)
    vi.advanceTimersByTime(1)
    expect(MockSocket.all).toHaveLength(n + 1)
    MockSocket.all[n].open()
    MockSocket.all[n].receive(snap('back'))
    MockSocket.all[n].close()
    vi.advanceTimersByTime(500)
    expect(MockSocket.all).toHaveLength(n + 2)
  })

  // CC-R6: the server accepts the upgrade and then closes a socket it refuses; an open alone is not a link to BCA
  it('counts as connected only once the first snapshot arrives, and an open alone does not reset the backoff', () => {
    const c = make()
    c.connect()
    MockSocket.all[0].open()
    expect(c.getSnapshot().connected).toBe(false)
    MockSocket.all[0].close(4401, 'Unauthorized')
    vi.advanceTimersByTime(500)
    MockSocket.all[1].open()
    MockSocket.all[1].close(4401, 'Unauthorized')
    // the delay kept doubling: no new attempt after 500 ms
    vi.advanceTimersByTime(999)
    expect(MockSocket.all).toHaveLength(2)
    vi.advanceTimersByTime(1)
    expect(MockSocket.all).toHaveLength(3)
    expect(c.getSnapshot().connected).toBe(false)
    MockSocket.all[2].open()
    MockSocket.all[2].receive(snap('in'))
    expect(c.getSnapshot().connected).toBe(true)
  })

  it('remembers why the server refused the socket until a snapshot arrives', () => {
    const c = make()
    c.connect()
    expect(c.getSnapshot().refused).toBeNull()
    MockSocket.all[0].open()
    MockSocket.all[0].close(4401, 'Unauthorized')
    expect(c.getSnapshot().refused).toBe('unpaired')
    vi.advanceTimersByTime(1000)
    MockSocket.all[1].close(4403, 'HTTPS required')
    expect(c.getSnapshot().refused).toBe('https')
    vi.advanceTimersByTime(2000)
    MockSocket.all[2].close(4403, 'Forbidden')
    expect(c.getSnapshot().refused).toBe('forbidden')
    vi.advanceTimersByTime(4000)
    // a plain drop (BCA closed) says nothing about a refusal
    MockSocket.all[3].close(1006, '')
    expect(c.getSnapshot().refused).toBeNull()
    vi.advanceTimersByTime(5000)
    MockSocket.all[4].close(4401, 'Unauthorized')
    vi.advanceTimersByTime(5000)
    MockSocket.all[5].open()
    MockSocket.all[5].receive(snap('in'))
    expect(c.getSnapshot().refused).toBeNull()
  })

  it('resolves send() and sendBatch() on the matching ack using unique request ids', async () => {
    const c = make()
    c.connect()
    const s = MockSocket.all[0]
    s.open()
    const p1 = c.send({ type: 'x' } as never)
    const p2 = c.sendBatch([{ type: 'y' } as never])
    expect(s.sent[0].type).toBe('command')
    expect(s.sent[1].type).toBe('batch')
    const [a, b] = s.sent.map((m) => (m as { requestId: string }).requestId)
    expect(a).not.toBe(b)
    s.receive({ type: 'ack', requestId: b, ok: false, error: 'nope' })
    s.receive({ type: 'ack', requestId: a, ok: true })
    expect(await p1).toEqual({ ok: true, error: undefined })
    expect(await p2).toEqual({ ok: false, error: 'nope' })
  })

  it('never sends an empty batch: it resolves at once as an error (owner bug: CONFIRM STOP sent commands: [])', async () => {
    const c = make()
    c.connect()
    const s = MockSocket.all[0]
    s.open()
    expect(await c.sendBatch([])).toEqual({ ok: false, error: NOTHING_TO_RECORD })
    expect(s.sent).toHaveLength(0)
  })

  it('flightAction sends the control id, and the half and hold time only when given; the ack is its answer', async () => {
    const c = make()
    c.connect()
    const s = MockSocket.all[0]
    s.open()
    const gear = c.flightAction('gear', 'on')
    void c.flightAction('ping', undefined, 800)
    void c.flightAction('atc')
    expect(s.sent.map(({ requestId: _, ...m }) => m)).toEqual([
      { type: 'flight.action', id: 'gear', half: 'on' },
      { type: 'flight.action', id: 'ping', holdMs: 800 },
      { type: 'flight.action', id: 'atc' }
    ])
    s.receive({ type: 'ack', requestId: s.sent[0].requestId, ok: false, error: 'WAITING FOR THE GAME' })
    expect(await gear).toEqual({ ok: false, error: 'WAITING FOR THE GAME' })
  })

  it('marks an auto batch, keeps the shared view, and sends the camera and the release', async () => {
    const c = make()
    c.connect()
    const s = MockSocket.all[0]
    s.open()
    expect(c.getSnapshot().view).toBeNull()
    void c.sendBatch([{ type: 'y' } as never], 'R1', { auto: true })
    void c.sendBatch([{ type: 'y' } as never], 'R2')
    void c.setCamera([0, 0, 1])
    const release = c.releaseHeld()
    expect(s.sent.map(({ requestId: _, ...m }) => m)).toEqual([
      { type: 'batch', commands: [{ type: 'y' }], readId: 'R1', auto: true },
      { type: 'batch', commands: [{ type: 'y' }], readId: 'R2' },
      { type: 'view.camera', direction: [0, 0, 1] },
      { type: 'view.release' }
    ])
    s.receive({ type: 'ack', requestId: s.sent[3].requestId, ok: true })
    expect(await release).toEqual({ ok: true, error: undefined })
    const view = { camera: [0, 0, 1] as [number, number, number], held: null, arrivedSince: true }
    s.receive({ type: 'view', view })
    expect(c.getSnapshot().view).toEqual(view)
  })

  it('resolves preview() with plan and diff', async () => {
    const c = make()
    c.connect()
    const s = MockSocket.all[0]
    s.open()
    const p = c.preview([])
    const id = (s.sent[0] as { requestId: string }).requestId
    s.receive({ type: 'preview', requestId: id, plan: { p: 1 }, diff: { d: 1 } } as never)
    expect(await p).toEqual({ plan: { p: 1 }, diff: { d: 1 } })
  })

  it('rejects pending calls on disconnect and calls made while disconnected', async () => {
    const c = make()
    c.connect()
    const s = MockSocket.all[0]
    s.open()
    const caught = expect(c.undo()).rejects.toThrow('disconnected')
    s.close()
    await caught
    await expect(c.resync()).rejects.toThrow('disconnected')
    await expect(c.updateSettings({ lanEnabled: true })).rejects.toThrow('disconnected')
  })

  it('rejects undo/settings/resync/preview with the server error when ack is not ok', async () => {
    const c = make()
    c.connect()
    const s = MockSocket.all[0]
    s.open()
    const fail = (i: number, error?: string): void =>
      s.receive({ type: 'ack', requestId: (s.sent[i] as { requestId: string }).requestId, ok: false, error })
    const calls = [c.undo(), c.updateSettings({ lanEnabled: true }), c.resync(), c.preview([])]
    const checks = [
      expect(calls[0]).rejects.toThrow('nothing to undo'),
      expect(calls[1]).rejects.toThrow('bad patch'),
      expect(calls[2]).rejects.toThrow('request failed'),
      expect(calls[3]).rejects.toThrow('invalid command')
    ]
    fail(0, 'nothing to undo')
    fail(1, 'bad patch')
    fail(2)
    fail(3, 'invalid command')
    await Promise.all(checks)
  })

  it('ignores malformed frames', () => {
    const c = make()
    c.connect()
    const s = MockSocket.all[0]
    s.open()
    s.receive(snap('in'))
    expect(() => s.onmessage?.({ data: 'not json' })).not.toThrow()
    expect(c.getSnapshot().connected).toBe(true)
  })

  it('rejects a request that gets no response within 15 s', async () => {
    const c = make()
    c.connect()
    MockSocket.all[0].open()
    const caught = expect(c.undo()).rejects.toThrow('timeout')
    vi.advanceTimersByTime(15000)
    await caught
  })

  it('notifies subscribers and exposes status messages', () => {
    const c = make()
    const cb = vi.fn()
    c.subscribe(cb)
    c.connect()
    MockSocket.all[0].open()
    MockSocket.all[0].receive({ type: 'status', log: { connected: true, path: 'p' }, lanUrl: null, pairingCode: null, lanQr: null, codeRotation: null, lanError: null, lanHttps: { state: 'off', reason: null, setupUrl: null, setupQr: null, caName: null, caFingerprint: null, caReplaced: false, caExpiresSoon: false }, installs: [], hotkeyError: null, keys: { claude: 'none', openai: 'none' }, keysUnreadable: { claude: false, openai: false }, stateError: null, warnings: [], update: { state: 'none', version: null, error: null }, appVersion: '0.1.0' })
    expect(cb).toHaveBeenCalled()
    expect(c.getSnapshot().status?.log.connected).toBe(true)
  })

  it('keeps the flight view the PC sends, and starts without one', () => {
    const c = make()
    c.connect()
    const sock = MockSocket.all[0]!
    sock.open()
    expect(c.getSnapshot().flight).toBeNull()
    const flight = {
      telemetry: { state: 'waiting', port: 2942, build: null, changed: [], error: null },
      log: { armistice: true, jurisdiction: null, monitored: null, shipClass: 'DRAK_Ironclad', quantum: { destination: null, calibrating: false, arrivedAt: null }, hangarGrantedAt: null, crimeStatRaisedAt: null },
      speeds: { className: 'DRAK_Ironclad', name: 'Ironclad', scm: 110, boost: 290, max: 900 }
    }
    sock.receive({ type: 'flight', flight } as unknown as ServerMsg)
    expect(c.getSnapshot().flight).toEqual(flight)
    const next = { ...flight, telemetry: { ...flight.telemetry, state: 'connected' } }
    sock.receive({ type: 'flight', flight: next } as unknown as ServerMsg)
    expect(c.getSnapshot().flight).toEqual(next)
  })

  it('does not reconnect after dispose', () => {
    const c = make()
    c.connect()
    c.dispose()
    vi.advanceTimersByTime(10000)
    expect(MockSocket.all).toHaveLength(1)
  })
})
