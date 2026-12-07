import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { App } from '../../src/client/App'
import { DEFAULT_COSTS } from '@core/plan/travel'
import type { ReadResult } from '@core/reader/types'
import { CAPTURE_WINDOW_NOT_FOUND, type ClientMsg, type ServerMsg } from '@shared/protocol'
import { bcaApi, FLIGHT_SETTINGS, OVERLAY_SETTINGS, LOCATIONS, planView } from './bcaFixtures'
import { read } from './readFixtures'

// App with the real BcaProvider and connection over a fake socket: what one client does when a read.result arrives
vi.mock('../../src/client/screens/ManifestScreen', () => ({ ManifestScreen: () => <div>MANIFEST SCREEN</div> }))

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
    act(() => this.onmessage?.({ data: JSON.stringify(msg) }))
  }
}

const SETTINGS = {
  logPath: null,
  channel: 'LIVE',
  costs: { ...DEFAULT_COSTS },
  lanEnabled: false,
  lanHttps: true,
  lanPort: 4787,
  capture: { displayId: null, crop: null, freightCrop: null, hotkey: 'Ctrl+Shift+F9', storeCaptures: true, autoAddClean: false, autoScanOnAccept: true, shutterSound: true },
  reader: { provider: 'ocr' as const, claudeModel: 'm', claudeWorkspaceIdSet: false, openaiModel: null },
  logConfirm: 'ask' as const,
  guideShown: true, overlay: OVERLAY_SETTINGS, flight: FLIGHT_SETTINGS
}

/** the read under review: the fixture contract C1 with another reward */
const R1 = read({ id: 'R1', fields: { ...read().fields, reward: 250000 } })
/** a CAPTURE FROM SCREEN of C1 */
const R2 = (over: Partial<ReadResult> = {}): ReadResult => read({ id: 'R2', target: { contractId: 'C1', mode: 'fill' }, fields: { ...read().fields, reward: 300000 }, ...over })
const FAILED = R2({ fields: { title: null, reward: null, maxBoxSize: null, objectives: [], uncertain: [] }, error: CAPTURE_WINDOW_NOT_FOUND })

function connect(): MockSocket {
  render(<App />)
  const sock = MockSocket.all.at(-1)!
  act(() => {
    sock.readyState = 1
    sock.onopen?.()
  })
  const api = bcaApi()
  sock.receive({ type: 'session', local: true } as ServerMsg)
  sock.receive({ type: 'snapshot', state: api.state, plan: planView(), settings: SETTINGS, ships: [], locations: LOCATIONS, bodies: [] } as unknown as ServerMsg)
  return sock
}

/** R1 arrives and the owner opens its review, then changes the reward by hand */
function reviewR1(sock: MockSocket): void {
  sock.receive({ type: 'read.result', result: R1 })
  fireEvent.click(screen.getByRole('button', { name: 'REVIEW' }))
  expect(screen.getByText(/FROM SCREEN READ/)).toBeInTheDocument()
  fireEvent.change(screen.getByLabelText('Reward'), { target: { value: '777' } })
}

const sentOf = <T extends ClientMsg['type']>(sock: MockSocket, type: T): Extract<ClientMsg, { type: T }>[] =>
  sock.sent.filter((m): m is Extract<ClientMsg, { type: T }> => m.type === type)

beforeEach(() => {
  MockSocket.all = []
  vi.stubGlobal('WebSocket', MockSocket)
})
afterEach(() => vi.unstubAllGlobals())

describe('CAPTURE FROM SCREEN inside a read review (CF-R15)', () => {
  it('the capture fills the open review; the review is not replaced, and APPLY settles the read under review', async () => {
    const sock = connect()
    reviewR1(sock)
    fireEvent.click(screen.getByRole('button', { name: 'CAPTURE FROM SCREEN' }))
    const [request] = sentOf(sock, 'read.request')
    expect(request).toMatchObject({ target: { contractId: 'C1', mode: 'fill' } })
    // the server broadcasts the result, then acks the request naming it
    sock.receive({ type: 'read.result', result: R2() })
    sock.receive({ type: 'ack', requestId: request!.requestId, ok: true, readId: 'R2' })
    expect(await screen.findByText(/FROM SCREEN CAPTURE/)).toBeInTheDocument()
    expect(screen.getByRole('dialog', { name: 'Fix contract CX-2291' })).toBeInTheDocument()
    expect(screen.getByLabelText('Reward')).toHaveValue('300000')
    // R1's banner is still R1's (it waits for its review on every device)
    expect(screen.getByRole('status', { name: 'Screen read' })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'APPLY & RECALCULATE' }))
    await waitFor(() => expect(sentOf(sock, 'batch')).toHaveLength(1))
    expect(sentOf(sock, 'batch')[0]).toMatchObject({ readId: 'R1' })
  })

  it('a failed capture is said in the editor; the review stays open with the owner edits', async () => {
    const sock = connect()
    reviewR1(sock)
    fireEvent.click(screen.getByRole('button', { name: 'CAPTURE FROM SCREEN' }))
    const [request] = sentOf(sock, 'read.request')
    sock.receive({ type: 'read.result', result: FAILED })
    sock.receive({ type: 'ack', requestId: request!.requestId, ok: false, error: CAPTURE_WINDOW_NOT_FOUND, readId: FAILED.id })
    const dialog = await screen.findByRole('dialog', { name: 'Fix contract CX-2291' })
    await waitFor(() => expect(dialog).toHaveTextContent(`READ FAILED · ${CAPTURE_WINDOW_NOT_FOUND}`))
    expect(screen.getByText(/FROM SCREEN READ/)).toBeInTheDocument()
    expect(screen.getByLabelText('Reward')).toHaveValue('777')
    expect(screen.queryByRole('alert', { name: 'Screen read failed' })).toBeNull()
    expect(screen.getByRole('button', { name: 'CAPTURE FROM SCREEN' })).toBeEnabled()
  })

  it('a client that did not ask ignores another device fill read: its review stays on its read', () => {
    const sock = connect()
    reviewR1(sock)
    sock.receive({ type: 'read.result', result: R2() })
    expect(screen.getByRole('dialog', { name: 'Fix contract CX-2291' })).toBeInTheDocument()
    expect(screen.getByText(/FROM SCREEN READ/)).toBeInTheDocument()
    expect(screen.queryByText(/FROM SCREEN CAPTURE/)).toBeNull()
    expect(screen.getByLabelText('Reward')).toHaveValue('777')
    // a failed fill read of another device shows nothing here either
    sock.receive({ type: 'read.result', result: { ...FAILED, id: 'R3' } })
    expect(screen.queryByRole('alert', { name: 'Screen read failed' })).toBeNull()
    expect(screen.getByRole('dialog', { name: 'Fix contract CX-2291' })).toBeInTheDocument()
  })
})
