import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { App } from '../../src/client/App'
import { BcaConnection, MAX_READS } from '../../src/client/connection'
import { DEFAULT_COSTS } from '@core/plan/travel'
import type { ReadResult } from '@core/reader/types'
import type { ClientMsg, ServerMsg } from '@shared/protocol'
import { bcaApi, LOCATIONS, FLIGHT_SETTINGS, OVERLAY_SETTINGS, planView } from './bcaFixtures'
import { read } from './readFixtures'
import themeCss from '../../src/client/theme.css?raw'
import { freightRead } from '../core/reader/freight/freightFixtures'

// the queue of reads waiting for review (reader asks §4): the real connection over a fake socket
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
  capture: { displayId: null, crop: null, freightCrop: null, hotkey: 'Ctrl+Shift+F9', storeCaptures: true, autoAddClean: true, autoScanOnAccept: true, shutterSound: true },
  reader: { provider: 'ocr' as const, claudeModel: 'm', claudeWorkspaceIdSet: false, openaiModel: null },
  logConfirm: 'ask' as const,
  guideShown: true,
  overlay: OVERLAY_SETTINGS,
  flight: FLIGHT_SETTINGS
}

/** a read of the fixture contract C1 that needs the owner: `path` is uncertain */
const unsure = (id: string, path = 'reward'): ReadResult => read({ id, fields: { ...read().fields, uncertain: [path] } })
/** a clean read of an offer no contract has yet: AUTO-ADD CLEAN SCANS adds it */
const clean = (id: string): ReadResult =>
  read({
    id,
    matchedContractId: null,
    fields: {
      ...read().fields,
      title: 'CX-9999',
      objectives: [{ commodity: 'Scrap', scuTotal: 8, pickupId: 'tressler', rawPickup: 'Port Tressler', destinationId: 'everus', rawDestination: 'Everus Harbor' }]
    }
  })

const result = (r: ReadResult): ServerMsg => ({ type: 'read.result', result: r })

function open(): { c: BcaConnection; sock: MockSocket } {
  const c = new BcaConnection({ pageUrl: 'http://localhost:5173/', WebSocketImpl: MockSocket as unknown as typeof WebSocket })
  c.connect()
  const sock = MockSocket.all.at(-1)!
  sock.readyState = 1
  sock.onopen?.()
  return { c, sock }
}

function connectApp(): MockSocket {
  render(<App />)
  const sock = MockSocket.all.at(-1)!
  act(() => {
    sock.readyState = 1
    sock.onopen?.()
  })
  sock.receive({ type: 'session', local: true } as ServerMsg)
  sock.receive({ type: 'snapshot', state: bcaApi().state, plan: planView(), settings: SETTINGS, ships: [], locations: LOCATIONS, bodies: [] } as unknown as ServerMsg)
  return sock
}

const banner = (): HTMLElement => screen.getByRole('status', { name: 'Screen read' })

beforeEach(() => {
  MockSocket.all = []
  vi.stubGlobal('WebSocket', MockSocket)
})
afterEach(() => vi.unstubAllGlobals())

describe('the queue of reads on a connection', () => {
  it('keeps every read that waits, oldest first; the first one goes on show', () => {
    const { c, sock } = open()
    for (const id of ['R1', 'R2', 'R3']) sock.receive(result(unsure(id)))
    expect(c.getSnapshot().reads.map((r) => r.id)).toEqual(['R1', 'R2', 'R3'])
    expect(c.getSnapshot().read?.id).toBe('R1')
    c.showRead('R3')
    expect(c.getSnapshot().read?.id).toBe('R3')
  })

  it('read.applied takes the read out of the queue on every client', () => {
    const a = open()
    const b = open()
    for (const { sock } of [a, b]) for (const id of ['R1', 'R2', 'R3']) sock.receive(result(unsure(id)))
    for (const { sock } of [a, b]) sock.receive({ type: 'read.applied', readId: 'R2' })
    for (const { c } of [a, b]) expect(c.getSnapshot().reads.map((r) => r.id)).toEqual(['R1', 'R3'])
  })

  it('dismissRead drops the read on show, and the next one shows', () => {
    const { c, sock } = open()
    for (const id of ['R1', 'R2', 'R3']) sock.receive(result(unsure(id)))
    c.showRead('R2')
    c.dismissRead()
    expect(c.getSnapshot().reads.map((r) => r.id)).toEqual(['R1', 'R3'])
    expect(c.getSnapshot().read?.id).toBe('R3')
    c.dismissRead()
    expect(c.getSnapshot().read?.id).toBe('R1')
    c.dismissRead()
    expect(c.getSnapshot()).toMatchObject({ reads: [], read: null })
  })

  it(`a read past ${MAX_READS} drops the oldest`, () => {
    const { c, sock } = open()
    for (let i = 1; i <= 11; i++) sock.receive(result(unsure(`R${i}`)))
    expect(MAX_READS).toBe(10)
    expect(c.getSnapshot().reads.map((r) => r.id)).toEqual(['R2', 'R3', 'R4', 'R5', 'R6', 'R7', 'R8', 'R9', 'R10', 'R11'])
    // the read on show was the oldest: the newest shows instead
    expect(c.getSnapshot().read?.id).toBe('R11')
  })

  it('a fill read never enters the queue (CF-R15)', () => {
    const { c, sock } = open()
    sock.receive(result(unsure('R1')))
    sock.receive(result(read({ id: 'R2', target: { contractId: 'C1', mode: 'fill' } })))
    expect(c.getSnapshot().reads.map((r) => r.id)).toEqual(['R1'])
  })

  it('restoreRead brings an undone read back to the queue, on show', () => {
    const { c, sock } = open()
    sock.receive(result(unsure('R1')))
    c.restoreRead(clean('R2'))
    expect(c.getSnapshot().reads.map((r) => r.id)).toEqual(['R1', 'R2'])
    expect(c.getSnapshot().read?.id).toBe('R2')
  })
})

describe('the review banner of the queue', () => {
  it('three reads that need the owner wait together, the newest on show, with the counter and what it needs', () => {
    const sock = connectApp()
    sock.receive(result(unsure('R1', 'reward')))
    expect(banner()).not.toHaveTextContent('READ 1/1')
    expect(screen.queryByRole('button', { name: 'Previous read' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Next read' })).toBeNull()
    sock.receive(result(unsure('R2', 'objectives.0.destination')))
    sock.receive(result(unsure('R3', 'maxBoxSize')))
    expect(banner()).toHaveTextContent('READ 3/3 ·')
    expect(banner()).toHaveTextContent('NEEDS: MAX BOX SIZE')
    fireEvent.click(screen.getByRole('button', { name: 'Previous read' }))
    expect(banner()).toHaveTextContent('READ 2/3 ·')
    expect(banner()).toHaveTextContent('NEEDS: DESTINATION OF OBJECTIVE 1')
    fireEvent.click(screen.getByRole('button', { name: 'Next read' }))
    expect(banner()).toHaveTextContent('READ 3/3 ·')
    expect(screen.getByRole('button', { name: 'Next read' })).toBeDisabled()
  })

  it('read.applied of the second read leaves two; DISCARD drops the one on show and the next shows', () => {
    const sock = connectApp()
    sock.receive(result(unsure('R1', 'reward')))
    sock.receive(result(unsure('R2', 'title')))
    sock.receive(result(unsure('R3', 'maxBoxSize')))
    sock.receive({ type: 'read.applied', readId: 'R2' })
    expect(banner()).toHaveTextContent('READ 2/2 ·')
    fireEvent.click(within(banner()).getByRole('button', { name: 'DISCARD' }))
    expect(banner()).toHaveTextContent('NEEDS: REWARD')
    expect(screen.queryByRole('button', { name: 'Previous read' })).toBeNull()
  })

  it('a clean read arriving during a review is added on its own and does not take the view', async () => {
    const sock = connectApp()
    sock.receive(result(unsure('R1', 'reward')))
    fireEvent.click(screen.getByRole('button', { name: 'REVIEW' }))
    expect(screen.getByRole('dialog', { name: 'Fix contract CX-2291' })).toBeInTheDocument()
    sock.receive(result(clean('R2')))
    const batch = sock.sent.find((m): m is Extract<ClientMsg, { type: 'batch' }> => m.type === 'batch')
    expect(batch).toMatchObject({ readId: 'R2' })
    // the review and the banner stay on R1
    expect(screen.getByRole('dialog', { name: 'Fix contract CX-2291' })).toBeInTheDocument()
    expect(banner()).toHaveTextContent('NEEDS: REWARD')
    expect(banner()).not.toHaveTextContent('READ 1/2')
    sock.receive({ type: 'ack', requestId: batch!.requestId, ok: true })
    sock.receive({ type: 'read.applied', readId: 'R2' })
    expect(await screen.findByRole('status', { name: 'Contract added' })).toHaveTextContent('ADDED · CX-9999')
    expect(screen.getByRole('dialog', { name: 'Fix contract CX-2291' })).toBeInTheDocument()
    expect(banner()).toHaveTextContent('NEEDS: REWARD')
  })

  it('reads that need the owner, arriving during a review, queue behind it: the review stays on its read', () => {
    const sock = connectApp()
    const withReward = (r: ReadResult, reward: number): ReadResult => ({ ...r, fields: { ...r.fields, reward } })
    sock.receive(result(withReward(unsure('R1', 'reward'), 250000)))
    fireEvent.click(screen.getByRole('button', { name: 'REVIEW' }))
    expect(screen.getByLabelText('Reward')).toHaveValue('250000')
    sock.receive(result(withReward(unsure('R2', 'title'), 260000)))
    sock.receive(result(withReward(unsure('R3', 'maxBoxSize'), 270000)))
    // the newest is on show, the review is still R1's
    expect(banner()).toHaveTextContent('READ 3/3 ·')
    expect(screen.getByRole('dialog', { name: 'Fix contract CX-2291' })).toBeInTheDocument()
    expect(screen.getByLabelText('Reward')).toHaveValue('250000')
    // R1 applied (on any client): its review closes, R2 and R3 still wait
    sock.receive({ type: 'read.applied', readId: 'R1' })
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(banner()).toHaveTextContent('READ 2/2 ·')
    expect(banner()).toHaveTextContent('NEEDS: MAX BOX SIZE')
    fireEvent.click(screen.getByRole('button', { name: 'Previous read' }))
    expect(banner()).toHaveTextContent('NEEDS: TITLE')
  })

  it('a fill read of another device never joins the queue', () => {
    const sock = connectApp()
    sock.receive(result(unsure('R1', 'reward')))
    sock.receive(result(unsure('R2', 'title')))
    sock.receive(result(read({ id: 'R3', target: { contractId: 'C1', mode: 'fill' } })))
    expect(banner()).toHaveTextContent('READ 2/2 ·')
  })

  it('a freight read waits in the same queue with its own banner', async () => {
    const sock = connectApp()
    sock.receive(result(unsure('R1', 'reward')))
    // a terminal list of a contract BCA does not have: it waits for its review
    const freight = read({
      id: 'F1',
      matchedContractId: null,
      fields: { title: null, reward: null, maxBoxSize: null, objectives: [], uncertain: [] },
      freight: freightRead([{ title: 'UNKNOWN > NOWHERE', tiles: [[1, 16]] }])
    })
    sock.receive(result(freight))
    await waitFor(() => expect(screen.getByRole('status', { name: 'Freight read' })).toBeInTheDocument())
    expect(screen.queryByRole('status', { name: 'Screen read' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Previous read' }))
    expect(banner()).toHaveTextContent('READ 1/2 ·')
  })

  it('DISCARD on the freight banner drops it from the queue, as on a contract read', async () => {
    const sock = connectApp()
    sock.receive(result(unsure('R1', 'reward')))
    const freight = read({
      id: 'F1',
      matchedContractId: null,
      fields: { title: null, reward: null, maxBoxSize: null, objectives: [], uncertain: [] },
      freight: freightRead([{ title: 'UNKNOWN > NOWHERE', tiles: [[1, 16]] }])
    })
    sock.receive(result(freight))
    const freightBanner = await screen.findByRole('status', { name: 'Freight read' })
    expect(within(freightBanner).queryByRole('button', { name: 'DISMISS' })).toBeNull()
    fireEvent.click(within(freightBanner).getByRole('button', { name: 'DISCARD' }))
    expect(screen.queryByRole('status', { name: 'Freight read' })).toBeNull()
    expect(banner()).not.toHaveTextContent('READ 1/')
  })

  // jsdom has no layout (RK-R1): the stylesheet keeps the buttons whole and lets the text wrap on a narrow screen
  it('the banner stylesheet keeps REVIEW and DISCARD whole at any width', () => {
    const css = themeCss.replace(/\s+/g, ' ')
    /** the declarations of one selector's rule ('' when there is none) */
    const rule = (selector: string): string =>
      css
        .split('}')
        .map((block: string) => block.split('{'))
        .find(([sel]) => sel!.replace(/\/\*.*?\*\//g, '').trim() === selector)?.[1] ?? ''
    expect(rule('.read-banner')).toContain('flex-wrap: wrap;')
    expect(rule('.read-banner > span')).toContain('min-width: 0;')
    expect(rule('.read-banner > span')).toContain('overflow-wrap: anywhere;')
    expect(rule('.read-banner button')).toContain('flex: none;')
    expect(rule('.read-banner button')).toContain('white-space: nowrap;')
  })
})
