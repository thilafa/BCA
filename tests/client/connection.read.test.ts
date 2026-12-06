import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { BcaConnection } from '../../src/client/connection'
import type { ClientMsg, ServerMsg } from '@shared/protocol'

class MockSocket {
  static all: MockSocket[] = []
  readyState = 0
  sent: ClientMsg[] = []
  onopen: (() => void) | null = null
  onclose: (() => void) | null = null
  onmessage: ((e: { data: string }) => void) | null = null
  constructor(public url: string) {
    MockSocket.all.push(this)
  }
  send(data: string): void {
    this.sent.push(JSON.parse(data))
  }
  close(): void {
    this.readyState = 3
    this.onclose?.()
  }
  receive(msg: ServerMsg): void {
    this.onmessage?.({ data: JSON.stringify(msg) })
  }
}

function open(): { c: BcaConnection; sock: MockSocket } {
  const c = new BcaConnection({ pageUrl: 'http://localhost:5173/', WebSocketImpl: MockSocket as unknown as typeof WebSocket })
  c.connect()
  const sock = MockSocket.all.at(-1)!
  sock.readyState = 1
  sock.onopen?.()
  return { c, sock }
}

const result = { id: 'R1', engine: 'paddle', fields: { title: null, reward: null, maxBoxSize: null, objectives: [], uncertain: [] } }

beforeEach(() => {
  MockSocket.all = []
  vi.useFakeTimers()
})
afterEach(() => vi.useRealTimers())

describe('BcaConnection screen reading', () => {
  it('keeps the latest read.result (from any client or the hotkey) until dismissed', () => {
    const { c, sock } = open()
    sock.receive({ type: 'read.result', result } as unknown as ServerMsg)
    expect(c.getSnapshot().read).toMatchObject({ id: 'R1' })
    c.dismissRead()
    expect(c.getSnapshot().read).toBeNull()
  })

  it('counts the captures the PC took (capture.taken), for the shutter sound', () => {
    const { c, sock } = open()
    expect(c.getSnapshot().captures).toBe(0)
    sock.receive({ type: 'capture.taken' })
    sock.receive({ type: 'capture.taken' })
    expect(c.getSnapshot().captures).toBe(2)
  })

  it('keeps which read can still be undone, undoes by read id, and can bring an undone read back', () => {
    const { c, sock } = open()
    sock.receive({ type: 'snapshot', state: {}, plan: {}, settings: {}, ships: [], locations: [], bodies: [], undoableRead: 'R1' } as unknown as ServerMsg)
    expect(c.getSnapshot().undoableRead).toBe('R1')
    void c.undo('R1').catch(() => undefined)
    expect(sock.sent.at(-1)).toMatchObject({ type: 'undo', readId: 'R1' })
    void c.undo().catch(() => undefined)
    expect(sock.sent.at(-1)).not.toHaveProperty('readId')
    c.restoreRead(result as never)
    expect(c.getSnapshot().read).toMatchObject({ id: 'R1' })
  })

  it('read.applied (from any client) clears that read, not a newer one', () => {
    const { c, sock } = open()
    sock.receive({ type: 'read.result', result } as unknown as ServerMsg)
    sock.receive({ type: 'read.applied', readId: 'OTHER' })
    expect(c.getSnapshot().read).toMatchObject({ id: 'R1' })
    sock.receive({ type: 'read.applied', readId: 'R1' })
    expect(c.getSnapshot().read).toBeNull()
  })

  it('sendBatch names the read it applies', async () => {
    const { c, sock } = open()
    const p = c.sendBatch([], 'R1')
    expect(sock.sent[0]).toMatchObject({ type: 'batch', commands: [], readId: 'R1' })
    sock.receive({ type: 'ack', requestId: sock.sent[0]!.requestId, ok: true })
    await expect(p).resolves.toEqual({ ok: true })
    // (an empty batch without a read is never sent: connection.test.ts)
    void c.sendBatch([{ type: 'undo' } as never])
    expect(sock.sent[1]).not.toHaveProperty('readId')
  })

  it('readNow sends read.request and resolves with the ack, also a refusal', async () => {
    const { c, sock } = open()
    const p = c.readNow()
    expect(sock.sent[0]).toMatchObject({ type: 'read.request' })
    sock.receive({ type: 'ack', requestId: sock.sent[0]!.requestId, ok: false, error: 'READ FAILED' })
    await expect(p).resolves.toEqual({ ok: false, error: 'READ FAILED' })
    expect(sock.sent[0]).not.toHaveProperty('target')
  })

  it('readNow with a target sends it: a CAPTURE for one contract', () => {
    const { c, sock } = open()
    void c.readNow({ contractId: 'C1', mode: 'fill' })
    expect(sock.sent[0]).toMatchObject({ type: 'read.request', target: { contractId: 'C1', mode: 'fill' } })
  })

  it('a fill read comes back to the readNow that asked for it only, never as the shared read (CF-R15)', async () => {
    const { c, sock } = open()
    sock.receive({ type: 'read.result', result } as unknown as ServerMsg)
    const p = c.readNow({ contractId: 'C1', mode: 'fill' })
    const fill = { ...result, id: 'R2', target: { contractId: 'C1', mode: 'fill' } }
    sock.receive({ type: 'read.result', result: fill } as unknown as ServerMsg)
    sock.receive({ type: 'ack', requestId: sock.sent[0]!.requestId, ok: true, readId: 'R2' })
    await expect(p).resolves.toEqual({ ok: true, read: fill })
    // the read under review stays
    expect(c.getSnapshot().read).toMatchObject({ id: 'R1' })
    expect(c.getSnapshot().ownRead).toBeNull()
  })

  it('a client with no CAPTURE pending ignores a fill read (another device asked for it)', () => {
    const { c, sock } = open()
    sock.receive({ type: 'read.result', result } as unknown as ServerMsg)
    const listener = vi.fn()
    c.subscribe(listener)
    sock.receive({ type: 'read.result', result: { ...result, id: 'R2', target: { contractId: 'C1', mode: 'fill' } } } as unknown as ServerMsg)
    expect(c.getSnapshot().read).toMatchObject({ id: 'R1' })
    expect(listener).not.toHaveBeenCalled()
    // a fill pending for another contract does not take it either
    void c.readNow({ contractId: 'C2', mode: 'fill' })
    sock.receive({ type: 'read.result', result: { ...result, id: 'R3', target: { contractId: 'C1', mode: 'fill' } } } as unknown as ServerMsg)
    expect(c.getSnapshot().read).toMatchObject({ id: 'R1' })
  })

  it('an apply read this client asked for is its own (it auto-applies it); one another device asked for is not (CF-R16)', async () => {
    const { c, sock } = open()
    const p = c.readNow({ contractId: 'C1', mode: 'apply' })
    const mine = { ...result, id: 'R2', target: { contractId: 'C1', mode: 'apply' } }
    // the server's copy for the requester names the request: the read is known as this client's when it arrives
    sock.receive({ type: 'read.result', result: mine, requestId: sock.sent[0]!.requestId } as unknown as ServerMsg)
    expect(c.getSnapshot()).toMatchObject({ read: { id: 'R2' }, ownRead: 'R2' })
    sock.receive({ type: 'ack', requestId: sock.sent[0]!.requestId, ok: true, readId: 'R2' })
    await expect(p).resolves.toEqual({ ok: true, read: mine })
    // the request is answered: a later read for the same target came from another device (it waits behind R2)
    sock.receive({ type: 'read.result', result: { ...mine, id: 'R3' } } as unknown as ServerMsg)
    expect(c.getSnapshot()).toMatchObject({ reads: [{ id: 'R2' }, { id: 'R3' }], read: { id: 'R2' }, ownRead: 'R2' })
  })

  it('each CAPTURE resolves with the read its ack names, whatever order the reads arrive in', async () => {
    const { c, sock } = open()
    const p1 = c.readNow({ contractId: 'C1', mode: 'fill' })
    const p2 = c.readNow({ contractId: 'C1', mode: 'fill' })
    const ok = { ...result, id: 'R1', target: { contractId: 'C1', mode: 'fill' } }
    const failed = { ...ok, id: 'F2', error: 'STAR CITIZEN WINDOW NOT FOUND' }
    // request 2's capture failed at once, while request 1's shot was still being read
    sock.receive({ type: 'read.result', result: failed } as unknown as ServerMsg)
    sock.receive({ type: 'ack', requestId: sock.sent[1]!.requestId, ok: false, error: 'STAR CITIZEN WINDOW NOT FOUND', readId: 'F2' })
    await expect(p2).resolves.toEqual({ ok: false, error: 'STAR CITIZEN WINDOW NOT FOUND', read: failed })
    sock.receive({ type: 'read.result', result: ok } as unknown as ServerMsg)
    sock.receive({ type: 'ack', requestId: sock.sent[0]!.requestId, ok: true, readId: 'R1' })
    await expect(p1).resolves.toEqual({ ok: true, read: ok })
  })

  it("another device's read for the same contract never answers this device's CAPTURE", async () => {
    const { c, sock } = open()
    const p = c.readNow({ contractId: 'C1', mode: 'apply' })
    const theirs = { ...result, id: 'T1', target: { contractId: 'C1', mode: 'apply' } }
    const mine = { ...theirs, id: 'M1' }
    sock.receive({ type: 'read.result', result: theirs } as unknown as ServerMsg)
    expect(c.getSnapshot().ownRead).toBeNull()
    sock.receive({ type: 'read.result', result: mine, requestId: sock.sent[0]!.requestId } as unknown as ServerMsg)
    sock.receive({ type: 'ack', requestId: sock.sent[0]!.requestId, ok: true, readId: 'M1' })
    await expect(p).resolves.toEqual({ ok: true, read: mine })
    expect(c.getSnapshot().ownRead).toBe('M1')
  })

  it('keeps the PC reader queue status (readQueue); null until the PC sends it', () => {
    const { c, sock } = open()
    expect(c.getSnapshot().readQueue).toBeNull()
    const queue = { reading: true, waiting: 2, capturedAt: '2026-12-06T10:00:00.000Z', fullAt: null, failed: null }
    sock.receive({ type: 'readQueue', queue })
    expect(c.getSnapshot().readQueue).toEqual(queue)
  })

  it('an ack that arrives before its apply read still makes that read this client own when it arrives', async () => {
    const { c, sock } = open()
    const p = c.readNow({ contractId: 'C1', mode: 'apply' })
    sock.receive({ type: 'ack', requestId: sock.sent[0]!.requestId, ok: true, readId: 'M1' })
    await expect(p).resolves.toEqual({ ok: true })
    sock.receive({ type: 'read.result', result: { ...result, id: 'O1', target: { contractId: 'C1', mode: 'apply' } } } as unknown as ServerMsg)
    expect(c.getSnapshot().ownRead).toBeNull()
    sock.receive({ type: 'read.result', result: { ...result, id: 'M1', target: { contractId: 'C1', mode: 'apply' } } } as unknown as ServerMsg)
    expect(c.getSnapshot()).toMatchObject({ read: { id: 'O1' }, ownRead: 'M1' })
  })

  it('installUpdate sends update.install and resolves with the ack, also a refusal', async () => {
    const { c, sock } = open()
    const p = c.installUpdate()
    expect(sock.sent[0]).toMatchObject({ type: 'update.install' })
    sock.receive({ type: 'ack', requestId: sock.sent[0]!.requestId, ok: false, error: 'NO UPDATE IS READY' })
    await expect(p).resolves.toEqual({ ok: false, error: 'NO UPDATE IS READY' })
  })

  it('checkForUpdate sends update.check and resolves with the ack, also a refusal', async () => {
    const { c, sock } = open()
    const p = c.checkForUpdate()
    expect(sock.sent[0]).toMatchObject({ type: 'update.check' })
    sock.receive({ type: 'ack', requestId: sock.sent[0]!.requestId, ok: false, error: 'ALREADY CHECKING' })
    await expect(p).resolves.toEqual({ ok: false, error: 'ALREADY CHECKING' })
  })

  it('a read waits longer than the usual 15 s', async () => {
    const { c, sock } = open()
    const p = c.readNow()
    vi.advanceTimersByTime(60000)
    sock.receive({ type: 'ack', requestId: sock.sent[0]!.requestId, ok: true })
    await expect(p).resolves.toMatchObject({ ok: true })
  })

  it('capturePreview skips the ok ack and resolves with the data url', async () => {
    const { c, sock } = open()
    const p = c.capturePreview()
    const requestId = sock.sent[0]!.requestId
    sock.receive({ type: 'ack', requestId, ok: true })
    sock.receive({ type: 'capture.preview', requestId, dataUrl: 'data:image/png;base64,AAA' })
    await expect(p).resolves.toBe('data:image/png;base64,AAA')
  })

  it('capturePreview rejects with the refusal a LAN device gets (an ack alone) and with a failed capture', async () => {
    const { c, sock } = open()
    const lan = c.capturePreview()
    sock.receive({ type: 'ack', requestId: sock.sent[0]!.requestId, ok: false, error: 'CAPTURE PREVIEW IS ONLY AVAILABLE ON THIS PC' })
    await expect(lan).rejects.toThrow('ONLY AVAILABLE ON THIS PC')
    const failed = c.capturePreview()
    const requestId = sock.sent[1]!.requestId
    sock.receive({ type: 'ack', requestId, ok: false, error: 'STAR CITIZEN WINDOW NOT FOUND' })
    sock.receive({ type: 'capture.preview', requestId, dataUrl: null, error: 'STAR CITIZEN WINDOW NOT FOUND' })
    await expect(failed).rejects.toThrow('WINDOW NOT FOUND')
  })
})
