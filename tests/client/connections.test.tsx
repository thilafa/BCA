// Connections (spec §9, Task 6): each screen tells the PC what it shows; the CONNECTIONS view lists the host with its
// windows, then the LAN screens, marks THIS SCREEN, and offers NEW WINDOW on the PC only (Review Focus 2).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import type { ClientMsg, ScreenInfo, ServerMsg } from '@shared/protocol'
import { App } from '../../src/client/App'
import { useBca } from '../../src/client/BcaProvider'
import { BcaConnection } from '../../src/client/connection'
import { screenKind } from '../../src/client/nav/screenKind'
import { ConnectionsScreen } from '../../src/client/screens/ConnectionsScreen'
import { bcaApi, goTo, startAt } from './bcaFixtures'

vi.mock('../../src/client/BcaProvider', async () => ({
  useBca: vi.fn(),
  BcaProvider: ({ children }: { children: React.ReactNode }) => children
}))
vi.mock('../../src/client/screens/ManifestScreen', () => ({ ManifestScreen: () => <div>MANIFEST SCREEN</div> }))
vi.mock('../../src/client/screens/RouteScreen', () => ({ RouteScreen: () => <div>ROUTE SCREEN</div> }))
vi.mock('../../src/client/screens/HoldScreen', () => ({ HoldScreen: () => <div>HOLD SCREEN</div> }))
vi.mock('../../src/client/screens/SettingsScreen', () => ({
  SettingsScreen: ({ focus }: { focus?: { section: string } }) => <div>SETTINGS SCREEN {focus?.section ?? ''}</div>
}))

const IPAD = 'Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1'
const IPADOS_DESKTOP = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15'
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1'
const ANDROID_TABLET = 'Mozilla/5.0 (Linux; Android 14; SM-X710) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'
const ANDROID_PHONE = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36'
const WINDOWS = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'

describe('screenKind', () => {
  const desk = { maxTouchPoints: 0, shortSide: 1080 }
  it('is a window on this PC, whatever the browser says', () => {
    expect(screenKind({ local: true, userAgent: IPAD, ...desk })).toBe('window')
  })
  it('tells a tablet from a phone from a desktop browser on the LAN', () => {
    expect(screenKind({ local: false, userAgent: IPAD, maxTouchPoints: 5, shortSide: 820 })).toBe('tablet')
    expect(screenKind({ local: false, userAgent: IPADOS_DESKTOP, maxTouchPoints: 5, shortSide: 820 })).toBe('tablet')
    expect(screenKind({ local: false, userAgent: ANDROID_TABLET, maxTouchPoints: 10, shortSide: 800 })).toBe('tablet')
    expect(screenKind({ local: false, userAgent: IPHONE, maxTouchPoints: 5, shortSide: 390 })).toBe('phone')
    expect(screenKind({ local: false, userAgent: ANDROID_PHONE, maxTouchPoints: 5, shortSide: 412 })).toBe('phone')
    expect(screenKind({ local: false, userAgent: IPADOS_DESKTOP, ...desk })).toBe('browser')
    expect(screenKind({ local: false, userAgent: WINDOWS, ...desk })).toBe('browser')
  })
  it('falls back on the screen size for a touch device it does not know', () => {
    expect(screenKind({ local: false, userAgent: 'Unknown', maxTouchPoints: 5, shortSide: 400 })).toBe('phone')
    expect(screenKind({ local: false, userAgent: 'Unknown', maxTouchPoints: 5, shortSide: 768 })).toBe('tablet')
  })
})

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

describe('the connection', () => {
  beforeEach(() => {
    MockSocket.all = []
    vi.useFakeTimers()
  })
  afterEach(() => vi.useRealTimers())
  const make = (): BcaConnection => new BcaConnection({ pageUrl: 'http://localhost:1/', WebSocketImpl: MockSocket as unknown as typeof WebSocket })
  const views = (s: MockSocket) => s.sent.filter((m) => m.type === 'screen.view').map(({ requestId: _r, ...m }) => m)

  it('says what this screen shows once open, on every change, and again on a new socket', () => {
    const c = make()
    c.connect()
    c.setScreenView({ kind: 'tablet', view: 'home', hud: null })
    const s1 = MockSocket.all[0]!
    expect(s1.sent).toEqual([])
    s1.open()
    expect(views(s1)).toEqual([{ type: 'screen.view', kind: 'tablet', view: 'home' }])
    c.setScreenView({ kind: 'tablet', view: 'hud', hud: 'foot' })
    expect(views(s1).at(-1)).toEqual({ type: 'screen.view', kind: 'tablet', view: 'hud', hud: 'foot' })
    s1.close()
    vi.advanceTimersByTime(500)
    const s2 = MockSocket.all[1]!
    s2.open()
    expect(views(s2)).toEqual([{ type: 'screen.view', kind: 'tablet', view: 'hud', hud: 'foot' }])
    c.dispose()
  })

  it("passes the page's window slot on to its socket", () => {
    new BcaConnection({ pageUrl: 'http://127.0.0.1:4787/?window=2', WebSocketImpl: MockSocket as unknown as typeof WebSocket }).connect()
    expect(MockSocket.all[0]!.url).toBe('ws://127.0.0.1:4787/ws?window=2')
  })

  it('keeps the connections list and asks the PC for a new window', async () => {
    const c = make()
    c.connect()
    const s = MockSocket.all[0]!
    s.open()
    const screens: ScreenInfo[] = [{ id: 's1', host: true, kind: 'window', slot: 1, view: 'home', hud: null, you: true }]
    s.receive({ type: 'connections', hostName: 'GAMING-PC', screens })
    expect(c.getSnapshot().connections).toEqual({ hostName: 'GAMING-PC', screens })
    const opened = c.openWindow()
    const msg = s.sent.find((m) => m.type === 'window.open')!
    s.receive({ type: 'ack', requestId: msg.requestId, ok: true })
    await expect(opened).resolves.toEqual({ ok: true, error: undefined })
    c.dispose()
  })
})

const row = (over: Partial<ScreenInfo>): ScreenInfo => ({ id: 'x', host: false, kind: 'tablet', slot: null, view: 'home', hud: null, you: false, ...over })
const LIST: ScreenInfo[] = [
  row({ id: 'a', host: true, kind: 'window', slot: 1, view: 'cargo/route', you: true }),
  row({ id: 'b', kind: 'tablet', view: 'hud', hud: 'ship' }),
  row({ id: 'c', host: true, kind: 'window', slot: 2, view: 'hud', hud: 'foot' }),
  row({ id: 'd', kind: 'phone', view: 'cargo/hold' })
]

describe('the CONNECTIONS view', () => {
  beforeEach(() => {
    vi.mocked(useBca).mockReset()
  })

  it('lists the host with its windows indented, then the LAN screens, each with its view', () => {
    vi.mocked(useBca).mockReturnValue(bcaApi({ local: true, connections: { hostName: 'gaming-pc', screens: LIST } }))
    render(<ConnectionsScreen onPair={() => {}} />)
    expect(screen.getByRole('heading', { name: 'CONNECTIONS' })).toBeInTheDocument()
    const rows = screen.getAllByRole('listitem')
    expect(rows.map((r) => r.getAttribute('data-row'))).toEqual(['host', 'window', 'window', 'lan', 'lan'])
    const host = rows[0]!
    expect(host).toHaveTextContent('gaming-pc')
    expect(within(host).getByText('HOST')).toBeInTheDocument()
    // on the PC, THIS SCREEN tags the window this is, not the host row
    expect(within(host).queryByText('THIS SCREEN')).toBeNull()
    expect(within(rows[1]!).getByText('THIS SCREEN')).toBeInTheDocument()
    expect(host).toHaveTextContent('reads the game · closing BCA here stops every screen')
    expect(host).toHaveTextContent('2 WINDOWS')
    expect(rows[1]).toHaveTextContent('WINDOW 1')
    expect(rows[1]).toHaveTextContent('CARGO › ROUTE')
    expect(rows[2]).toHaveTextContent('WINDOW 2')
    expect(rows[2]).toHaveTextContent('HUD › ON FOOT')
    expect(rows[3]).toHaveTextContent('TABLET')
    expect(rows[3]).toHaveTextContent('HUD › SHIP')
    expect(rows[4]).toHaveTextContent('PHONE')
    expect(rows[4]).toHaveTextContent('CARGO › HOLD')
    expect(screen.getAllByText('THIS SCREEN')).toHaveLength(1)
  })

  it('in another PC window, tags that window THIS SCREEN and keeps HOST on the host row', () => {
    const mine = LIST.map((s) => ({ ...s, you: s.id === 'c' }))
    vi.mocked(useBca).mockReturnValue(bcaApi({ local: true, connections: { hostName: 'pc', screens: mine } }))
    render(<ConnectionsScreen onPair={() => {}} />)
    const rows = screen.getAllByRole('listitem')
    expect(within(rows[0]!).getByText('HOST')).toBeInTheDocument()
    expect(rows[2]).toHaveTextContent('WINDOW 2')
    expect(within(rows[2]!).getByText('THIS SCREEN')).toBeInTheDocument()
    expect(screen.getAllByText('THIS SCREEN')).toHaveLength(1)
  })

  it('on the PC offers NEW WINDOW and PAIR A SCREEN', () => {
    const openWindow = vi.fn().mockResolvedValue({ ok: true })
    const onPair = vi.fn()
    vi.mocked(useBca).mockReturnValue(bcaApi({ local: true, openWindow, connections: { hostName: 'pc', screens: LIST } }))
    render(<ConnectionsScreen onPair={onPair} />)
    fireEvent.click(screen.getByRole('button', { name: 'NEW WINDOW' }))
    expect(openWindow).toHaveBeenCalledTimes(1)
    fireEvent.click(screen.getByRole('button', { name: 'PAIR A SCREEN' }))
    expect(onPair).toHaveBeenCalledTimes(1)
  })

  it('names PC windows by their slot: the main window is WINDOW 1, and a closed one leaves the others named', () => {
    const left = [row({ id: 'c', host: true, kind: 'window', slot: 3, view: 'hud' }), row({ id: 'a', host: true, kind: 'window', slot: 1, view: 'home' })]
    vi.mocked(useBca).mockReturnValue(bcaApi({ local: true, connections: { hostName: 'pc', screens: left } }))
    render(<ConnectionsScreen onPair={() => {}} />)
    const rows = screen.getAllByRole('listitem').slice(1)
    expect(rows.map((r) => r.querySelector('.conn-window-name')!.textContent)).toEqual(['WINDOW 1', 'WINDOW 3'])
  })

  it('NEW WINDOW shows why it was refused, or that the request failed', async () => {
    const openWindow = vi.fn().mockResolvedValueOnce({ ok: false, error: 'NEW WINDOWS ARE NOT AVAILABLE' }).mockRejectedValueOnce(new Error('disconnected'))
    vi.mocked(useBca).mockReturnValue(bcaApi({ local: true, openWindow, connections: { hostName: 'pc', screens: LIST } }))
    render(<ConnectionsScreen onPair={() => {}} />)
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'NEW WINDOW' })))
    expect(screen.getByRole('alert')).toHaveTextContent('NEW WINDOWS ARE NOT AVAILABLE')
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'NEW WINDOW' })))
    expect(screen.getByRole('alert')).toHaveTextContent('disconnected')
  })

  it('on a tablet hides NEW WINDOW, and tags its own row THIS SCREEN', () => {
    const mine = LIST.map((s) => ({ ...s, you: s.id === 'b' }))
    vi.mocked(useBca).mockReturnValue(bcaApi({ local: false, connections: { hostName: 'pc', screens: mine } }))
    render(<ConnectionsScreen onPair={() => {}} />)
    expect(screen.queryByRole('button', { name: 'NEW WINDOW' })).toBeNull()
    expect(screen.getByRole('button', { name: 'PAIR A SCREEN' })).toBeInTheDocument()
    const rows = screen.getAllByRole('listitem')
    expect(within(rows[3]!).getByText('THIS SCREEN')).toBeInTheDocument()
    expect(screen.getAllByText('THIS SCREEN')).toHaveLength(1)
  })

  it('numbers screens of one kind when there are several', () => {
    const two = [row({ id: 'a', host: true, kind: 'window', slot: 1 }), row({ id: 'b' }), row({ id: 'c', kind: 'browser' }), row({ id: 'd' })]
    vi.mocked(useBca).mockReturnValue(bcaApi({ local: true, connections: { hostName: 'pc', screens: two } }))
    render(<ConnectionsScreen onPair={() => {}} />)
    const rows = screen.getAllByRole('listitem')
    expect(rows[0]).toHaveTextContent('1 WINDOW')
    expect(rows.slice(2).map((r) => r.querySelector('.conn-name')!.textContent)).toEqual(['TABLET 1', 'BROWSER', 'TABLET 2'])
  })
})

describe('the shell', () => {
  beforeEach(() => {
    vi.mocked(useBca).mockReset()
  })

  it('tells the connection what this screen shows on open and on every change', () => {
    const setScreenView = vi.fn()
    vi.mocked(useBca).mockReturnValue(bcaApi({ local: true, setScreenView }))
    startAt('cargo/route')
    render(<App />)
    expect(setScreenView).toHaveBeenLastCalledWith({ kind: 'window', view: 'cargo/route', hud: null })
    goTo('SETTINGS')
    expect(setScreenView).toHaveBeenLastCalledWith({ kind: 'window', view: 'settings', hud: null })
    goTo('ON FOOT')
    expect(setScreenView).toHaveBeenLastCalledWith({ kind: 'window', view: 'hud', hud: 'foot' })
  })

  it('shows CONNECTIONS from the menu, and PAIR A SCREEN opens Settings at SECOND SCREEN', () => {
    vi.mocked(useBca).mockReturnValue(bcaApi({ local: false, connections: { hostName: 'pc', screens: LIST } }))
    startAt('home')
    render(<App />)
    goTo('CONNECTIONS')
    expect(screen.getByRole('heading', { name: 'CONNECTIONS' })).toBeInTheDocument()
    expect(screen.getByTestId('view-label')).toHaveTextContent('CONNECTIONS')
    expect(screen.queryByRole('button', { name: 'NEW WINDOW' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'PAIR A SCREEN' }))
    expect(screen.getByText('SETTINGS SCREEN SECOND SCREEN')).toBeInTheDocument()
  })
})
