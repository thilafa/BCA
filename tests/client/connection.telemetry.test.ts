import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { BcaConnection } from '../../src/client/connection'
import type { ClientMsg, ServerMsg } from '@shared/protocol'
import type { HudFrame } from '@shared/telemetry'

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
  open(): void {
    this.readyState = 1
    this.onopen?.()
  }
  receive(msg: ServerMsg): void {
    this.onmessage?.({ data: JSON.stringify(msg) })
  }
}

const frame = (speed: number): HudFrame => ({ ship: { speed } as unknown as HudFrame['ship'], actor: null })
const types = (s: MockSocket): string[] => s.sent.map((m) => m.type)

function open(): { c: BcaConnection; s: MockSocket } {
  const c = new BcaConnection({ pageUrl: 'http://localhost:5173/', WebSocketImpl: MockSocket as unknown as typeof WebSocket })
  c.connect()
  const s = MockSocket.all[MockSocket.all.length - 1]
  s.open()
  return { c, s }
}

beforeEach(() => {
  MockSocket.all = []
  vi.useFakeTimers()
})
afterEach(() => vi.useRealTimers())

describe('BcaConnection telemetry', () => {
  it('a telemetry message does not notify snapshot listeners but notifies onTelemetry listeners', () => {
    const { c, s } = open()
    const snapshotListener = vi.fn()
    const frames: (HudFrame | null)[] = []
    c.subscribe(snapshotListener)
    c.onTelemetry((f) => frames.push(f))
    c.subscribeTelemetry()
    for (let i = 1; i <= 5; i++) s.receive({ type: 'telemetry', frame: frame(i) })
    expect(snapshotListener).not.toHaveBeenCalled()
    expect(frames).toHaveLength(5)
    expect(c.telemetryFrame).toEqual(frame(5))
  })

  it('two holders send one subscribe and one unsubscribe', () => {
    const { c, s } = open()
    const a = c.subscribeTelemetry()
    const b = c.subscribeTelemetry()
    expect(types(s)).toEqual(['telemetry.subscribe'])
    expect(s.sent[0].requestId).toEqual(expect.any(String))
    a()
    a() // releasing twice counts once
    expect(types(s)).toEqual(['telemetry.subscribe'])
    b()
    expect(types(s)).toEqual(['telemetry.subscribe', 'telemetry.unsubscribe'])
  })

  it('a reconnect re-sends subscribe while held, and not after release', () => {
    const { c, s } = open()
    const release = c.subscribeTelemetry()
    s.close()
    vi.advanceTimersByTime(500)
    const s2 = MockSocket.all[1]
    s2.open()
    expect(types(s2)).toEqual(['telemetry.subscribe'])

    release()
    expect(types(s2)).toEqual(['telemetry.subscribe', 'telemetry.unsubscribe'])
    s2.close()
    vi.advanceTimersByTime(1000)
    const s3 = MockSocket.all[2]
    s3.open()
    expect(types(s3)).toEqual([])
  })

  it('subscribing before the socket opens sends once, on open', () => {
    const c = new BcaConnection({ pageUrl: 'http://localhost:5173/', WebSocketImpl: MockSocket as unknown as typeof WebSocket })
    c.connect()
    const s = MockSocket.all[0]
    c.subscribeTelemetry()
    s.open()
    expect(types(s)).toEqual(['telemetry.subscribe'])
  })

  it('ignores telemetry messages while nothing holds a subscription', () => {
    const { c, s } = open()
    const frames: (HudFrame | null)[] = []
    c.onTelemetry((f) => frames.push(f))
    s.receive({ type: 'telemetry', frame: frame(1) })
    expect(c.telemetryFrame).toBeNull()
    const release = c.subscribeTelemetry()
    s.receive({ type: 'telemetry', frame: frame(2) })
    release()
    s.receive({ type: 'telemetry', frame: frame(3) }) // in flight after the release
    expect(c.telemetryFrame).toBeNull()
    c.subscribeTelemetry()
    expect(c.telemetryFrame).toBeNull()
    expect(frames).toEqual([frame(2), null])
  })

  it('releasing the last holder clears the frame; releasing one of two does not', () => {
    const { c, s } = open()
    const a = c.subscribeTelemetry()
    const b = c.subscribeTelemetry()
    s.receive({ type: 'telemetry', frame: frame(1) })
    a()
    expect(c.telemetryFrame).toEqual(frame(1))
    b()
    expect(c.telemetryFrame).toBeNull()
  })

  it('dispose clears the frame', () => {
    const { c, s } = open()
    c.subscribeTelemetry()
    s.receive({ type: 'telemetry', frame: frame(1) })
    c.dispose()
    expect(c.telemetryFrame).toBeNull()
  })

  it('consecutive nulls notify once', () => {
    const { c, s } = open()
    c.subscribeTelemetry()
    const frames: (HudFrame | null)[] = []
    c.onTelemetry((f) => frames.push(f))
    s.receive({ type: 'telemetry', frame: frame(1) })
    s.receive({ type: 'telemetry', frame: null })
    s.receive({ type: 'telemetry', frame: null })
    s.close()
    expect(frames).toEqual([frame(1), null])
  })

  it('socket close clears the frame and tells the listeners', () => {
    const { c, s } = open()
    const frames: (HudFrame | null)[] = []
    c.subscribeTelemetry()
    c.onTelemetry((f) => frames.push(f))
    s.receive({ type: 'telemetry', frame: frame(3) })
    s.close()
    expect(c.telemetryFrame).toBeNull()
    expect(frames).toEqual([frame(3), null])
  })

  it('actionLog() asks main for the log and resolves its entries', async () => {
    const { c, s } = open()
    const p = c.actionLog()
    const sent = s.sent[s.sent.length - 1]
    expect(sent.type).toBe('flight.actionLog')
    const entries = [{ at: '2026-12-05T14:32:07.000Z', id: 'gear', action: 'v_deploy_landing_system', result: 'OK', from: 'pc' as const }]
    s.receive({ type: 'flight.actionLog', requestId: sent.requestId as string, entries })
    expect(await p).toEqual(entries)
  })
})
