// The shell without the top band (spec §5–§7, Task 3): views replace the tabs, every view starts its strip with the
// BCA key, the menu is the way around, and everything the top band did still has a home (Review Focus 5).
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { CAPTURE_NO_CROP, type UpdateStatus } from '@shared/protocol'
import type { FlightStatus } from '@shared/telemetry'
import { App } from '../../src/client/App'
import { useBca } from '../../src/client/BcaProvider'
import { loadNav } from '../../src/client/nav/nav'
import { DEFAULT_COSTS } from '@core/plan/travel'
import { bcaApi, FLIGHT_SETTINGS, goTo, menu, openMenu, OVERLAY_SETTINGS, startAt } from './bcaFixtures'
import { read } from './readFixtures'
import type { PastStopRef, PastStopView } from '@core/model/pastStops'

vi.mock('../../src/client/BcaProvider', async () => ({
  useBca: vi.fn(),
  BcaProvider: ({ children }: { children: React.ReactNode }) => children
}))
vi.mock('../../src/client/screens/ManifestScreen', () => ({ ManifestScreen: () => <div>MANIFEST SCREEN</div> }))
vi.mock('../../src/client/screens/RouteScreen', () => ({
  RouteScreen: ({ onShowInHold }: { onShowInHold?: (stop: PastStopView) => void }) => (
    <div>
      <span>ROUTE SCREEN</span>
      <button onClick={() => onShowInHold?.({ index: 2, place: null, at: '2026-12-07T10:00:00.000Z', lines: [] } as unknown as PastStopView)}>SHOW IN HOLD</button>
    </div>
  )
}))
vi.mock('../../src/client/screens/HoldScreen', () => ({
  HoldScreen: ({ pastStop }: { pastStop?: PastStopRef | null }) => (
    <div>
      <span>HOLD SCREEN</span>
      {pastStop && <span>{`PAST STOP ${pastStop.index} ${pastStop.at}`}</span>}
    </div>
  )
}))
vi.mock('../../src/client/screens/SettingsScreen', () => ({ SettingsScreen: () => <div>SETTINGS SCREEN</div> }))

const label = (): string | null => screen.getByTestId('view-label').textContent
const key = (): HTMLElement => screen.getByRole('button', { name: 'Open the BCA menu' })
const update = (state: UpdateStatus['state'], over: Partial<UpdateStatus> = {}): UpdateStatus => ({ state, version: null, error: null, ...over })
const status = (over: Partial<NonNullable<ReturnType<typeof bcaApi>['status']>> = {}): ReturnType<typeof bcaApi>['status'] => ({
  type: 'status', log: { connected: true, path: 'p' }, lanUrl: null, pairingCode: null, lanQr: null, codeRotation: null, lanError: null,
  lanHttps: { state: 'off', reason: null, setupUrl: null, setupQr: null, caName: null, caFingerprint: null, caReplaced: false, caExpiresSoon: false },
  installs: [], hotkeyError: null, keys: { claude: 'none', openai: 'none' }, keysUnreadable: { claude: false, openai: false }, stateError: null,
  warnings: [], update: update('none'), appVersion: '0.1.0', ...over
})

const SETTINGS = {
  logPath: null,
  channel: 'LIVE',
  costs: { ...DEFAULT_COSTS },
  lanEnabled: false,
  lanHttps: true,
  lanPort: 4787,
  capture: { displayId: null, crop: null, freightCrop: null, hotkey: 'Ctrl+Shift+F9', storeCaptures: true, autoAddClean: true, autoScanOnAccept: true, shutterSound: true },
  reader: { provider: 'ocr' as const, claudeModel: 'm', claudeWorkspaceIdSet: false, openaiModel: null },
  logConfirm: 'ask' as const, guideShown: true, overlay: OVERLAY_SETTINGS, flight: { ...FLIGHT_SETTINGS, telemetry: true }
}

beforeEach(() => {
  vi.mocked(useBca).mockReset()
  vi.mocked(useBca).mockReturnValue(bcaApi())
})

describe('the view a screen opens on (no start view: the last module view, else Home)', () => {
  it('opens Home when this screen has nothing stored', () => {
    localStorage.removeItem('bca.nav.v1')
    render(<App />)
    expect(label()).toBe('HOME')
    expect(key()).toBeInTheDocument()
  })

  it('opens Home when the browser storage is refused', () => {
    const getItem = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('denied')
    })
    const setItem = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('denied')
    })
    try {
      render(<App />)
      expect(label()).toBe('HOME')
      goTo('ROUTE')
      expect(screen.getByText('ROUTE SCREEN')).toBeInTheDocument()
    } finally {
      getItem.mockRestore()
      setItem.mockRestore()
    }
  })

  it('a reload opens the last module view this screen showed, the HUD with its pinned context', () => {
    startAt('home')
    const first = render(<App />)
    goTo('ROUTE')
    first.unmount()
    const second = render(<App />)
    expect(label()).toBe('CARGO › ROUTE')
    goTo('ON FOOT')
    second.unmount()
    render(<App />)
    expect(loadNav()).toMatchObject({ current: 'hud', hudContext: 'foot' })
    expect(within(document.querySelector('.flight .view-strip-row') as HTMLElement).getByTestId('view-label')).toHaveTextContent('HUD › ON FOOT')
  })

  it('a reload on Settings or Connections opens the last module view instead', () => {
    startAt('cargo/hold')
    const first = render(<App />)
    goTo('SETTINGS')
    first.unmount()
    const second = render(<App />)
    expect(label()).toBe('CARGO › HOLD')
    goTo('CONNECTIONS')
    second.unmount()
    render(<App />)
    expect(label()).toBe('CARGO › HOLD')
  })

  it('opens the stored last module view', () => {
    startAt('cargo/route')
    render(<App />)
    expect(label()).toBe('CARGO › ROUTE')
    expect(screen.getByText('ROUTE SCREEN')).toBeInTheDocument()
  })

  it("SHOW IN HOLD on a done stop opens CARGO › HOLD with that stop, for that visit only", () => {
    startAt('cargo/route')
    render(<App />)
    fireEvent.click(screen.getByRole('button', { name: 'SHOW IN HOLD' }))
    expect(label()).toBe('CARGO › HOLD')
    expect(screen.getByText('PAST STOP 2 2026-12-07T10:00:00.000Z')).toBeInTheDocument()
    goTo('ROUTE')
    goTo('HOLD')
    expect(screen.getByText('HOLD SCREEN')).toBeInTheDocument()
    expect(screen.queryByText(/PAST STOP/)).not.toBeInTheDocument()
  })
})

describe('the menu reaches every view', () => {
  const views: [string, string, string, string][] = [
    ['MANIFEST', 'CARGO › MANIFEST', 'MANIFEST SCREEN', 'cargo/manifest'],
    ['ROUTE', 'CARGO › ROUTE', 'ROUTE SCREEN', 'cargo/route'],
    ['HOLD', 'CARGO › HOLD', 'HOLD SCREEN', 'cargo/hold'],
    ['SETTINGS', 'SETTINGS', 'SETTINGS SCREEN', 'settings'],
    ['CONNECTIONS', 'CONNECTIONS', 'CONNECTIONS', 'connections'],
    ['HOME', 'HOME', 'HOME', 'home']
  ]
  for (const [item, strip, content, id] of views) {
    it(`${item}: shows the view with its strip label, lights it in the menu and remembers it on this screen`, () => {
      startAt(id === 'home' ? 'cargo/route' : 'home')
      render(<App />)
      goTo(item)
      expect(screen.queryByRole('dialog', { name: 'BCA menu' })).toBeNull()
      expect(label()).toBe(strip)
      expect(screen.getAllByText(content).length).toBeGreaterThan(0)
      expect(loadNav().current).toBe(id)
      openMenu()
      expect(within(menu()).getByRole('button', { name: new RegExp(item) })).toHaveAttribute('aria-current', 'page')
    })
  }

  it('reaches the HUD, its strip starting with the key and the dim label', () => {
    render(<App />)
    goTo('SHIP')
    const row = document.querySelector('.flight .view-strip-row')!
    expect(row.firstElementChild).toBe(key())
    expect(within(row as HTMLElement).getByTestId('view-label')).toHaveTextContent('HUD › SHIP')
    // no screen padding: the HUD lays out its own edges (CornerHud: the key at 12, 10)
    expect(document.querySelector('main')).toHaveClass('screen-hud')
    expect(loadNav().current).toBe('hud')
  })

  it('CARGO remembers the last CARGO view on this screen', () => {
    render(<App />)
    goTo('HOLD')
    goTo('SETTINGS')
    expect(loadNav().lastCargo).toBe('cargo/hold')
  })

  it('a reload after Settings, Connections or Home opens the last module view this screen showed (owner)', () => {
    localStorage.removeItem('bca.nav.v1')
    const first = render(<App />)
    goTo('HOLD')
    goTo('ROUTE')
    goTo('SETTINGS')
    expect(loadNav()).toMatchObject({ current: 'settings', lastModule: 'cargo/route' })
    first.unmount()
    const second = render(<App />)
    expect(label()).toBe('CARGO › ROUTE')
    goTo('SHIP')
    goTo('CONNECTIONS')
    goTo('HOME')
    expect(loadNav().lastModule).toBe('hud')
    second.unmount()
    render(<App />)
    expect(label()).toBe('HUD › SHIP')
  })

  it('never draws a top band: the key is the only navigation on a view', () => {
    for (const id of ['home', 'cargo/manifest', 'cargo/route', 'cargo/hold', 'hud', 'settings', 'connections'] as const) {
      startAt(id)
      const { unmount } = render(<App />)
      // Settings and Connections are never reopened: reach them through the menu
      if (id === 'settings') goTo('SETTINGS')
      if (id === 'connections') goTo('CONNECTIONS')
      expect(document.querySelector('.top-band')).toBeNull()
      expect(screen.queryByRole('navigation', { name: 'Screens' })).toBeNull()
      expect(screen.getAllByRole('button', { name: 'Open the BCA menu' })).toHaveLength(1)
      unmount()
    }
  })
})

describe('HUD SHIP / ON FOOT', () => {
  const ctx = (): string | null => document.querySelector('.flight')!.getAttribute('data-ctx')
  const stripButton = (name: string): HTMLElement => within(document.querySelector<HTMLElement>('.flight .ctx')!).getByRole('button', { name })

  it('ON FOOT from the menu pins it as the strip button does; the strip button and the menu are one state', () => {
    render(<App />)
    goTo('ON FOOT')
    expect(ctx()).toBe('foot')
    expect(stripButton('ON FOOT')).toHaveAttribute('aria-pressed', 'true')
    expect(label()).toBe('HUD › ON FOOT')
    expect(loadNav().hudContext).toBe('foot')
    // the strip's SHIP pins SHIP; the menu then lights SHIP
    fireEvent.click(stripButton('SHIP'))
    expect(ctx()).toBe('ship')
    expect(loadNav().hudContext).toBe('ship')
    openMenu()
    expect(within(menu()).getByRole('button', { name: 'SHIP' })).toHaveAttribute('aria-current', 'page')
    expect(within(menu()).getByRole('button', { name: 'ON FOOT' })).not.toHaveAttribute('aria-current')
  })

  it('pressing the pinned context in the strip goes back to automatic, as before', () => {
    render(<App />)
    goTo('ON FOOT')
    fireEvent.click(stripButton('ON FOOT'))
    expect(loadNav().hudContext).toBeNull()
    expect(ctx()).toBe('ship')
  })

  it('the pinned context comes back with the view', () => {
    startAt('hud')
    localStorage.setItem('bca.nav.v1', JSON.stringify({ ...JSON.parse(localStorage.getItem('bca.nav.v1')!), hudContext: 'foot' }))
    render(<App />)
    expect(ctx()).toBe('foot')
    expect(stripButton('ON FOOT')).toHaveAttribute('aria-pressed', 'true')
  })
})

describe('everything the top band did still has a home', () => {
  it('the update banner still shows with its RESTART', () => {
    const api = bcaApi({ status: status({ update: update('ready', { version: '1.2.0' }) }) })
    vi.mocked(useBca).mockReturnValue(api)
    render(<App />)
    expect(screen.getByRole('status', { name: 'Update ready' })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'RESTART' }))
    expect(api.installUpdate).toHaveBeenCalledTimes(1)
  })

  it('the read banner still shows, above the view', () => {
    vi.mocked(useBca).mockReturnValue(bcaApi({ read: read() }))
    render(<App />)
    const banner = screen.getByRole('status', { name: 'Screen read' })
    expect(banner.compareDocumentPosition(key()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('the read banner CALIBRATE opens the calibration under Settings; BACK TO SETTINGS returns there', () => {
    const failed = read({ fields: { title: null, reward: null, maxBoxSize: null, objectives: [], uncertain: [] }, error: CAPTURE_NO_CROP })
    vi.mocked(useBca).mockReturnValue(bcaApi({ read: failed }))
    render(<App />)
    fireEvent.click(within(screen.getByRole('alert', { name: 'Screen read failed' })).getByRole('button', { name: 'CALIBRATE' }))
    expect(label()).toBe('SETTINGS › CALIBRATE')
    expect(loadNav().current).toBe('settings')
    fireEvent.click(screen.getByRole('button', { name: 'BACK TO SETTINGS' }))
    expect(label()).toBe('SETTINGS')
    expect(screen.getByText('SETTINGS SCREEN')).toBeInTheDocument()
  })

  it('CONNECTION LOST: the key turns red and the menu says it', () => {
    vi.mocked(useBca).mockReturnValue(bcaApi({ connected: false }))
    render(<App />)
    expect(key().querySelector('.bca-key-dot')).toHaveClass('down')
    openMenu()
    expect(within(menu()).getByText(/CONNECTION LOST/)).toBeInTheDocument()
  })

  it('the key is amber while telemetry waits and green when all is well', () => {
    const waiting: FlightStatus = { state: 'waiting', port: 2942, build: null, changed: [], error: null }
    const base = bcaApi({ settings: SETTINGS, status: status() })
    vi.mocked(useBca).mockReturnValue({ ...base, flight: { telemetry: waiting } as never })
    const { unmount } = render(<App />)
    expect(key().querySelector('.bca-key-dot')).toHaveClass('attention')
    unmount()
    vi.mocked(useBca).mockReturnValue(bcaApi({ status: status() }))
    render(<App />)
    expect(key().querySelector('.bca-key-dot')).toHaveClass('ok')
  })

  it('the ship chip in the menu opens Settings › SHIP', () => {
    render(<App />)
    openMenu()
    fireEvent.click(within(menu()).getByTestId('ship-chip'))
    expect(label()).toBe('SETTINGS')
    expect(screen.getByText('SETTINGS SCREEN')).toBeInTheDocument()
  })

  it('"?" in the menu opens the guide', () => {
    render(<App />)
    openMenu()
    fireEvent.click(within(menu()).getByRole('button', { name: 'Getting started' }))
    expect(screen.getByRole('dialog', { name: 'GETTING STARTED' })).toBeInTheDocument()
  })

  it('Esc opens the menu on this PC and closes it again', () => {
    render(<App />)
    fireEvent.keyDown(document.body, { key: 'Escape' })
    expect(menu()).toBeInTheDocument()
    fireEvent.keyDown(document.body, { key: 'Escape' })
    expect(screen.queryByRole('dialog', { name: 'BCA menu' })).toBeNull()
  })
})
