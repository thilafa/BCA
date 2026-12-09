// Home (spec §5 and §8, Task 5): only the cards, a card per module with its views and "last here", the HUD's SHIP / ON FOOT
// picker (no start-view checkbox: a screen reopens its last module view), and the SET UP card on the PC while the first
// run lasts.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, within } from '@testing-library/react'
import type { AppState } from '@core/model/types'
import { DEFAULT_COSTS } from '@core/plan/travel'
import { App } from '../../src/client/App'
import { useBca } from '../../src/client/BcaProvider'
import { GUIDE } from '../../src/client/guide/guideText'
import { loadNav, type NavMemory } from '../../src/client/nav/nav'
import { bcaApi, contract, FLIGHT_SETTINGS, goTo, OVERLAY_SETTINGS } from './bcaFixtures'

vi.mock('../../src/client/BcaProvider', async () => ({
  useBca: vi.fn(),
  BcaProvider: ({ children }: { children: React.ReactNode }) => children
}))
vi.mock('../../src/client/screens/ManifestScreen', () => ({ ManifestScreen: () => <div>MANIFEST SCREEN</div> }))
vi.mock('../../src/client/screens/RouteScreen', () => ({ RouteScreen: () => <div>ROUTE SCREEN</div> }))
vi.mock('../../src/client/screens/HoldScreen', () => ({ HoldScreen: () => <div>HOLD SCREEN</div> }))
vi.mock('../../src/client/screens/SettingsScreen', () => ({ SettingsScreen: () => <div>SETTINGS SCREEN</div> }))
vi.mock('../../src/client/screens/FlightScreen', () => ({
  FlightScreen: ({ context }: { context: string | null }) => <div>HUD SCREEN {context ?? 'AUTO'}</div>
}))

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
const status = (logConnected: boolean): ReturnType<typeof bcaApi>['status'] => ({
  type: 'status', log: { connected: logConnected, path: null }, lanUrl: null, pairingCode: null, lanQr: null, codeRotation: null, lanError: null,
  lanHttps: { state: 'off', reason: null, setupUrl: null, setupQr: null, caName: null, caFingerprint: null, caReplaced: false, caExpiresSoon: false },
  installs: [], hotkeyError: null, keys: { claude: 'none', openai: 'none' }, keysUnreadable: { claude: false, openai: false }, stateError: null,
  warnings: [], update: { state: 'none', version: null, error: null }, appVersion: '0.1.0'
})
/** no ship and no history: the first run */
const FRESH: Partial<AppState> = { contracts: {}, shipName: null, history: [] }
/** a run completed: the first run is over */
const USED: Partial<AppState> = { shipName: 'C2 Hercules', history: [{} as never] }

function storeNav(m: Partial<NavMemory>): void {
  localStorage.setItem('bca.nav.v1', JSON.stringify({ current: 'home', hudContext: null, lastCargo: null, ...m }))
}
const label = (): string | null => screen.getByTestId('view-label').textContent
const card = (name: string): HTMLElement => screen.getByRole('button', { name: new RegExp(`^${name}`) })

beforeEach(() => {
  localStorage.clear()
  vi.mocked(useBca).mockReset()
  vi.mocked(useBca).mockReturnValue(bcaApi({ settings: SETTINGS, status: status(true) }, USED))
})

describe('home', () => {
  it('shows the strip, a card per module with its views and SETTINGS: only the cards, in a named group', () => {
    render(<App />)
    expect(label()).toBe('HOME')
    const cargo = card('CARGO')
    for (const v of ['MANIFEST', 'ROUTE', 'HOLD']) expect(within(cargo).getByText(v)).toBeInTheDocument()
    const hud = card('HUD')
    for (const v of ['SHIP', 'ON FOOT']) expect(within(hud).getByText(v)).toBeInTheDocument()
    // the chips describe the cards; a card's name is its module's (and "last here" when there is one)
    expect(screen.getByRole('button', { name: 'CARGO' })).toBe(cargo)
    const settings = screen.getByRole('button', { name: 'SETTINGS' })
    expect(Array.from(settings.querySelectorAll('.home-chip'), (c) => c.textContent)).toEqual(['GAME', 'SCREENS', 'ABOUT'])
    // owner ruling 2026-12-07: no visible title and no LATER area; a module gets its card once it exists
    const group = screen.getByRole('group', { name: 'MODULES' })
    expect(within(group).getAllByRole('button')).toHaveLength(3)
    for (const gone of ['OPEN ON THIS SCREEN', 'LATER', 'MARKET', 'CRAFTING']) expect(screen.queryByText(gone)).toBeNull()
    // the strip's label is the screen's one heading (an h1); the home body adds none
    expect(screen.getAllByRole('heading')).toEqual([screen.getByTestId('view-label')])
  })

  it('says where each module was last, and nothing about a start view', () => {
    storeNav({ hudContext: 'foot', lastCargo: 'cargo/hold' })
    render(<App />)
    expect(within(card('CARGO')).getByText('last here: HOLD')).toBeInTheDocument()
    expect(within(card('HUD')).getByText('last here: ON FOOT')).toBeInTheDocument()
    expect(screen.queryByText(/opens at start/i)).toBeNull()
  })

  it('lights the card of the module this screen reopens in (its last module view)', () => {
    storeNav({ lastCargo: 'cargo/route', lastModule: 'cargo/route', hudContext: 'ship' })
    render(<App />)
    goTo('HOME')
    expect(card('CARGO')).toHaveClass('lit')
    expect(card('HUD')).not.toHaveClass('lit')
  })

  it('shows no "last here" for a module this screen has not been to', () => {
    render(<App />)
    expect(screen.queryByText(/last here/)).toBeNull()
  })

  it('CARGO opens its last view, which the screen then reopens in', () => {
    storeNav({ lastCargo: 'cargo/hold' })
    render(<App />)
    fireEvent.click(card('CARGO'))
    expect(screen.getByText('HOLD SCREEN')).toBeInTheDocument()
    expect(loadNav()).toMatchObject({ current: 'cargo/hold', lastModule: 'cargo/hold' })
    expect(loadNav()).not.toHaveProperty('start')
  })

  it('CARGO opens MANIFEST when this screen has not been to CARGO', () => {
    render(<App />)
    fireEvent.click(card('CARGO'))
    expect(screen.getByText('MANIFEST SCREEN')).toBeInTheDocument()
    expect(loadNav().current).toBe('cargo/manifest')
  })

  it('HOME from the menu while on Home starts Home afresh: the HUD picker closes', () => {
    render(<App />)
    fireEvent.click(card('HUD'))
    expect(screen.getByRole('button', { name: 'ON FOOT' })).toBeInTheDocument()
    goTo('HOME')
    expect(card('CARGO')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'ON FOOT' })).toBeNull()
  })

  it('HUD shows SHIP and ON FOOT to pick from, with a way back', () => {
    render(<App />)
    fireEvent.click(card('HUD'))
    expect(screen.getByRole('button', { name: 'SHIP' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'ON FOOT' })).toBeInTheDocument()
    // no OPEN THIS AT START checkbox any more (owner, 2026-12-07)
    expect(screen.queryByRole('checkbox')).toBeNull()
    expect(screen.queryByText(/AT START/)).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Back to the modules' }))
    expect(card('CARGO')).toBeInTheDocument()
    expect(loadNav().current).toBe('home')
  })

  it('the HUD picker opens the HUD with the chosen context, pinned; the screen then reopens in it', () => {
    render(<App />)
    fireEvent.click(card('HUD'))
    fireEvent.click(screen.getByRole('button', { name: 'ON FOOT' }))
    expect(screen.getByText('HUD SCREEN foot')).toBeInTheDocument()
    expect(loadNav()).toMatchObject({ current: 'hud', lastModule: 'hud', hudContext: 'foot' })
  })

  it('an old stored start view is ignored: the screen reopens its last module view, else home', () => {
    localStorage.setItem('bca.nav.v1', JSON.stringify({ current: 'home', start: 'cargo/route', hudContext: null, lastCargo: null, lastModule: null }))
    render(<App />)
    expect(label()).toBe('HOME')
  })

  it('SETTINGS opens Settings and leaves the last module view alone', () => {
    storeNav({ lastModule: 'cargo/route' })
    render(<App />)
    goTo('HOME')
    fireEvent.click(card('SETTINGS'))
    expect(screen.getByText('SETTINGS SCREEN')).toBeInTheDocument()
    expect(loadNav()).toMatchObject({ current: 'settings', lastModule: 'cargo/route' })
  })
})

describe('SET UP', () => {
  const setUp = (): HTMLElement | null => screen.queryByRole('button', { name: /^SET UP/ })
  /** every guide step done: ship, log, capture crop, a contract typed in; no run completed */
  const ALL_DONE = { ...SETTINGS, capture: { ...SETTINGS.capture, crop: { x: 0, y: 0, w: 0.5, h: 0.5 } } }
  const allDoneState: Partial<AppState> = { shipName: 'C2 Hercules', history: [], contracts: { C1: contract({ origin: 'user' }) } }

  it('comes first on the PC during the first run, and opens the getting-started guide', () => {
    vi.mocked(useBca).mockReturnValue(bcaApi({ settings: SETTINGS, status: status(false) }, FRESH))
    render(<App />)
    const cards = screen.getAllByRole('button').filter((b) => b.classList.contains('home-card'))
    expect(cards[0]).toBe(setUp())
    expect(within(setUp()!).getByText('0 OF 4 DONE')).toBeInTheDocument()
    fireEvent.click(setUp()!)
    expect(screen.getByRole('dialog', { name: GUIDE.title })).toBeInTheDocument()
  })

  it('stays after the first steps: a ship picked, the log found', () => {
    vi.mocked(useBca).mockReturnValue(bcaApi({ settings: SETTINGS, status: status(false) }, { ...FRESH, shipName: 'C2 Hercules' }))
    const { unmount } = render(<App />)
    expect(within(setUp()!).getByText('1 OF 4 DONE')).toBeInTheDocument()
    unmount()
    vi.mocked(useBca).mockReturnValue(bcaApi({ settings: SETTINGS, status: status(true) }, { ...FRESH, shipName: 'C2 Hercules' }))
    render(<App />)
    expect(within(setUp()!).getByText('2 OF 4 DONE')).toBeInTheDocument()
  })

  it('is gone once every step is done, or a run is completed', () => {
    vi.mocked(useBca).mockReturnValue(bcaApi({ settings: ALL_DONE, status: status(true) }, allDoneState))
    const { unmount } = render(<App />)
    expect(setUp()).toBeNull()
    unmount()
    vi.mocked(useBca).mockReturnValue(bcaApi({ settings: SETTINGS, status: status(false) }, { ...FRESH, history: [{} as never] }))
    render(<App />)
    expect(setUp()).toBeNull()
  })

  it('is never on a tablet', () => {
    vi.mocked(useBca).mockReturnValue(bcaApi({ local: false, settings: { ...SETTINGS, guideShown: false }, status: status(false) }, FRESH))
    render(<App />)
    expect(setUp()).toBeNull()
  })
})
