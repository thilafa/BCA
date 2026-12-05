import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import type { Ship } from '@core/data/reference'
import { DEFAULT_COSTS } from '@core/plan/travel'
import type { PublicSettings } from '@shared/protocol'
import { SettingsScreen } from '../../src/client/screens/SettingsScreen'
import { useBca } from '../../src/client/BcaProvider'
import type { StatusMsg } from '../../src/client/connection'
import { HELP } from '../../src/client/help/helpText'
import { OPEN_DELAY_MS } from '../../src/client/help/Tip'
import { bcaApi, FLIGHT_SETTINGS, OVERLAY_SETTINGS } from './bcaFixtures'

vi.mock('../../src/client/BcaProvider', () => ({ useBca: vi.fn() }))

const SHIPS: Ship[] = [{ name: 'Drake Ironclad', scu: 2200, containerSizes: [1, 2, 4, 8, 16, 24, 32] }]

const settings = (over: Partial<PublicSettings> = {}): PublicSettings => ({
  logPath: null,
  channel: 'LIVE',
  costs: { ...DEFAULT_COSTS },
  lanEnabled: true,
  lanHttps: true,
  lanPort: 4787,
  capture: { displayId: null, crop: null, freightCrop: null, hotkey: 'Ctrl+Shift+F9', storeCaptures: true, autoAddClean: true, autoScanOnAccept: true, shutterSound: true },
  reader: { provider: 'claude', claudeModel: 'claude-opus-5-5', claudeWorkspaceIdSet: false, openaiModel: null },
  logConfirm: 'ask', guideShown: false, overlay: OVERLAY_SETTINGS, flight: FLIGHT_SETTINGS,
  ...over
})

const status = (): StatusMsg => ({
  type: 'status',
  log: { connected: true, path: 'C:\SC\LIVE\Game.log' },
  lanUrl: 'http://192.168.1.20:4787/',
  pairingCode: '482913',
  lanQr: null,
  codeRotation: null,
  lanError: null,
  lanHttps: { state: 'on', reason: null, setupUrl: 'http://192.168.1.20:4787/setup', setupQr: null, caName: 'BCA CA', caFingerprint: 'AA', caReplaced: false, caExpiresSoon: false },
  hotkeyError: null,
  keys: { claude: 'none', openai: 'none' },
  keysUnreadable: { claude: false, openai: false },
  update: { state: 'disabled', version: null, error: null },
  appVersion: '0.1.0',
  stateError: null,
  warnings: [],
  installs: [{ channel: 'LIVE', logPath: 'C:\SC\LIVE\Game.log' }]
})

const mockBca = (over: Parameters<typeof bcaApi>[0] = {}): void => {
  vi.mocked(useBca).mockReturnValue(bcaApi({ ships: SHIPS, settings: settings(), status: status(), ...over }, { shipName: 'Drake Ironclad' }))
}

const entry = { slug: 'drak-ironclad', verified: false, model: { scale: 1, rotation: [0, 0, 0], offset: [0, 0, 0] }, grids: {} }
const wait = (ms: number): void => act(() => void vi.advanceTimersByTime(ms))

beforeEach(() => {
  vi.mocked(useBca).mockReset()
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ ships: { 'Drake Ironclad': entry }, overridden: [] })))
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('Settings help tips', () => {
  it('hovering Stop cost (Gm) shows the STOP COST tip', async () => {
    mockBca()
    render(<SettingsScreen />)
    await act(async () => {})
    vi.useFakeTimers()
    fireEvent.pointerEnter(screen.getByText('Stop cost (Gm)'), { pointerType: 'mouse' })
    wait(OPEN_DELAY_MS)
    const t = screen.getByRole('tooltip')
    expect(within(t).getByText('STOP COST')).toBeInTheDocument()
  })

  it('CALIBRATE HOLOGRAM explains itself', async () => {
    mockBca()
    render(<SettingsScreen onCalibrateHologram={() => {}} />)
    const button = await screen.findByRole('button', { name: 'CALIBRATE HOLOGRAM' })
    vi.useFakeTimers()
    // a keyboard focus
    const matches = button.matches.bind(button)
    vi.spyOn(button, 'matches').mockImplementation((s: string) => s === ':focus-visible' || matches(s))
    fireEvent.focus(button)
    expect(within(screen.getByRole('tooltip')).getByText(HELP['ship.calibrateHologram'].body)).toBeInTheDocument()
  })

  it('a loopback-only button on a tablet still explains itself', async () => {
    mockBca({ local: false })
    render(<SettingsScreen />)
    await act(async () => {})
    const button = screen.getByRole('button', { name: /STORE CAPTURES/ })
    expect(button).toBeDisabled()
    vi.useFakeTimers()
    fireEvent.pointerEnter(button.parentElement!, { pointerType: 'mouse' })
    wait(OPEN_DELAY_MS)
    expect(within(screen.getByRole('tooltip')).getByText('STORE CAPTURES')).toBeInTheDocument()
  })

  it('every Settings help id is on screen', async () => {
    mockBca()
    const { container } = render(<SettingsScreen onCalibrateHologram={() => {}} />)
    await screen.findByRole('button', { name: 'CALIBRATE HOLOGRAM' })
    const ids = Object.keys(HELP).filter((id) => /^(log|lan|ship|capture|costs|reader|overlay)\./.test(id))
    expect(ids.length).toBeGreaterThan(30)
    for (const id of ids) expect(container.querySelector(`[data-help="${id}"]`), id).not.toBeNull()
  })
})
