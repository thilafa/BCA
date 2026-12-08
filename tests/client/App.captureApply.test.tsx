import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { App } from '../../src/client/App'
import { DEFAULT_COSTS } from '@core/plan/travel'
import type { ReadResult } from '@core/reader/types'
import type { ClientMsg, ServerMsg } from '@shared/protocol'
import { bcaApi, FLIGHT_SETTINGS, OVERLAY_SETTINGS, contract, LOCATIONS, planView } from './bcaFixtures'
import { read } from './readFixtures'

// App with the real BcaProvider and connection over a fake socket: the banner's CAPTURE (an `apply` read) is applied
// once by the device that asked for it, whatever order its read and its ack arrive in, and never by another device
// (CF-R7, CF-R16, LCC-R1)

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
  // AUTO-ADD CLEAN SCANS off: a CAPTURE on one contract is applied anyway (CF-R7)
  capture: { displayId: null, crop: null, freightCrop: null, hotkey: 'Ctrl+Shift+F9', storeCaptures: true, autoAddClean: false, autoScanOnAccept: true, shutterSound: true },
  reader: { provider: 'ocr' as const, claudeModel: 'm', claudeWorkspaceIdSet: false, openaiModel: null },
  logConfirm: 'ask' as const,
  guideShown: true,
  overlay: OVERLAY_SETTINGS,
  flight: FLIGHT_SETTINGS
}

/** the log's contract with no objectives, and a clean read of it */
const BARE = contract({ id: 'M-1', title: 'Rookie Hauler Needed', reward: null, maxBoxSize: null, objectives: [], rawPickup: null })
const clean = (id: string): ReadResult =>
  read({ id, matchedContractId: 'M-1', target: { contractId: 'M-1', mode: 'apply' }, fields: { ...read().fields, title: 'Rookie Hauler Needed' } })

function connect(): MockSocket {
  render(<App />)
  const sock = MockSocket.all.at(-1)!
  act(() => {
    sock.readyState = 1
    sock.onopen?.()
  })
  const { state } = bcaApi({}, { contracts: { C1: contract(), [BARE.id]: BARE } })
  sock.receive({ type: 'session', local: true } as ServerMsg)
  sock.receive({ type: 'snapshot', state, plan: planView(), settings: SETTINGS, ships: [], locations: LOCATIONS, bodies: [] } as unknown as ServerMsg)
  return sock
}

const sentOf = <T extends ClientMsg['type']>(sock: MockSocket, type: T): Extract<ClientMsg, { type: T }>[] =>
  sock.sent.filter((m): m is Extract<ClientMsg, { type: T }> => m.type === type)

/** presses CAPTURE on the NO OBJECTIVES PARSED banner; the read.request it sent */
async function capture(sock: MockSocket): Promise<Extract<ClientMsg, { type: 'read.request' }>> {
  fireEvent.click(within(await screen.findByRole('group', { name: /NO OBJECTIVES PARSED/ })).getByRole('button', { name: 'CAPTURE' }))
  await waitFor(() => expect(sentOf(sock, 'read.request')).toHaveLength(1))
  const request = sentOf(sock, 'read.request')[0]!
  expect(request).toMatchObject({ target: { contractId: 'M-1', mode: 'apply' } })
  return request
}

beforeEach(() => {
  MockSocket.all = []
  vi.stubGlobal('WebSocket', MockSocket)
})
afterEach(() => vi.unstubAllGlobals())

describe("the banner's CAPTURE through the real connection", () => {
  it('its own clean read arriving before the ack is applied exactly once', async () => {
    const sock = connect()
    const request = await capture(sock)
    sock.receive({ type: 'read.result', result: clean('M1'), requestId: request.requestId })
    sock.receive({ type: 'ack', requestId: request.requestId, ok: true, readId: 'M1' })
    await waitFor(() => expect(sentOf(sock, 'batch')).toHaveLength(1))
    expect(sentOf(sock, 'batch')[0]).toMatchObject({ readId: 'M1' })
    await act(() => new Promise((r) => setTimeout(r, 50)))
    expect(sentOf(sock, 'batch')).toHaveLength(1)
    expect(screen.queryByRole('status', { name: 'Screen read' })).toBeNull()
  })

  it('its own clean read arriving after the ack is applied exactly once', async () => {
    const sock = connect()
    const request = await capture(sock)
    sock.receive({ type: 'ack', requestId: request.requestId, ok: true, readId: 'M1' })
    await act(() => new Promise((r) => setTimeout(r, 0)))
    sock.receive({ type: 'read.result', result: clean('M1') })
    await waitFor(() => expect(sentOf(sock, 'batch')).toHaveLength(1))
    expect(sentOf(sock, 'batch')[0]).toMatchObject({ readId: 'M1' })
    await act(() => new Promise((r) => setTimeout(r, 50)))
    expect(sentOf(sock, 'batch')).toHaveLength(1)
  })

  it("another device's clean read is never applied here, also while this device's own CAPTURE waits", async () => {
    const sock = connect()
    sock.receive({ type: 'read.result', result: clean('T1') })
    await act(() => new Promise((r) => setTimeout(r, 50)))
    expect(sentOf(sock, 'batch')).toHaveLength(0)
    const request = await capture(sock)
    sock.receive({ type: 'read.result', result: clean('T2') })
    await act(() => new Promise((r) => setTimeout(r, 50)))
    expect(sentOf(sock, 'batch')).toHaveLength(0)
    // its own read still applies, once
    sock.receive({ type: 'read.result', result: clean('M1'), requestId: request.requestId })
    sock.receive({ type: 'ack', requestId: request.requestId, ok: true, readId: 'M1' })
    await waitFor(() => expect(sentOf(sock, 'batch')).toHaveLength(1))
    expect(sentOf(sock, 'batch')[0]).toMatchObject({ readId: 'M1' })
  })
})

// Review fix RVF-R3: a banner CAPTURE whose read is another contract's goes there by the untargeted rules, the
// AUTO-ADD CLEAN SCANS setting included; only a read of the pressed contract itself bypasses the setting (CF-R7)
describe("a banner CAPTURE that read another contract", () => {
  const OTHER = contract({ id: 'B-1', title: 'Bulk Haul For Hire', reward: null })
  const elsewhere = (id: string): ReadResult =>
    read({ id, matchedContractId: 'M-1', target: { contractId: 'M-1', mode: 'apply' }, fields: { ...read().fields, title: 'Bulk Haul For Hire' } })
  const connectWith = (autoAddClean: boolean): MockSocket => {
    render(<App />)
    const sock = MockSocket.all.at(-1)!
    act(() => {
      sock.readyState = 1
      sock.onopen?.()
    })
    const { state } = bcaApi({}, { contracts: { [OTHER.id]: OTHER, [BARE.id]: BARE } })
    sock.receive({ type: 'session', local: true } as ServerMsg)
    const settings = { ...SETTINGS, capture: { ...SETTINGS.capture, autoAddClean } }
    sock.receive({ type: 'snapshot', state, plan: planView(), settings, ships: [], locations: LOCATIONS, bodies: [] } as unknown as ServerMsg)
    return sock
  }

  it('with AUTO-ADD off it waits for the review', async () => {
    const sock = connectWith(false)
    const request = await capture(sock)
    sock.receive({ type: 'read.result', result: elsewhere('M1'), requestId: request.requestId })
    sock.receive({ type: 'ack', requestId: request.requestId, ok: true, readId: 'M1' })
    await act(() => new Promise((r) => setTimeout(r, 50)))
    expect(sentOf(sock, 'batch')).toHaveLength(0)
    expect(await screen.findByRole('status', { name: 'Screen read' })).toBeInTheDocument()
  })

  it("another device's redirected read with AUTO-ADD off stays in the banner here too: nothing applied it (RVF-R9)", async () => {
    const sock = connectWith(false)
    sock.receive({ type: 'read.result', result: elsewhere('T1') })
    await act(() => new Promise((r) => setTimeout(r, 50)))
    expect(sentOf(sock, 'batch')).toHaveLength(0)
    expect(await screen.findByRole('status', { name: 'Screen read' })).toBeInTheDocument()
  })

  it("another device's redirected read with AUTO-ADD on is that device's to apply: no banner here", async () => {
    const sock = connectWith(true)
    sock.receive({ type: 'read.result', result: elsewhere('T1') })
    await act(() => new Promise((r) => setTimeout(r, 50)))
    expect(sentOf(sock, 'batch')).toHaveLength(0)
    expect(screen.queryByRole('status', { name: 'Screen read' })).toBeNull()
  })

  it('with AUTO-ADD on it is applied there, once', async () => {
    const sock = connectWith(true)
    const request = await capture(sock)
    sock.receive({ type: 'read.result', result: elsewhere('M1'), requestId: request.requestId })
    sock.receive({ type: 'ack', requestId: request.requestId, ok: true, readId: 'M1' })
    await waitFor(() => expect(sentOf(sock, 'batch')).toHaveLength(1))
    expect(sentOf(sock, 'batch')[0]!.commands).toEqual(expect.arrayContaining([expect.objectContaining({ contractId: 'B-1' })]))
  })
})
