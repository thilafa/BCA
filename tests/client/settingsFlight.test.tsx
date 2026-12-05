// Settings › FLIGHT: the GAME TELEMETRY toggle, the telemetry state line and the FROM THE GAME LOG line.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { DEFAULT_COSTS } from '@core/plan/travel'
import type { PublicSettings } from '@shared/protocol'
import type { FlightStatus, FlightView, LogFlightState } from '@shared/telemetry'
import { initialLogFlight } from '../../src/core/log/flightLog'
import { SettingsScreen } from '../../src/client/screens/SettingsScreen'
import { useBca } from '../../src/client/BcaProvider'
import { LOCAL_SOUND_KEY, readLocalSound } from '../../src/client/flight/sound'
import { bcaApi, NO_FLIGHT_ACTIONS, OVERLAY_SETTINGS } from './bcaFixtures'

vi.mock('../../src/client/BcaProvider', () => ({ useBca: vi.fn() }))

const settings = (telemetry = false, skin: 'keycaps' | 'tiles' = 'keycaps'): PublicSettings => ({
  logPath: null,
  channel: 'LIVE',
  costs: { ...DEFAULT_COSTS },
  lanEnabled: false,
  lanHttps: true,
  lanPort: 4787,
  capture: { displayId: null, crop: null, freightCrop: null, hotkey: 'Ctrl+Shift+F9', storeCaptures: true, autoAddClean: true, autoScanOnAccept: true, shutterSound: true },
  reader: { provider: 'claude', claudeModel: 'claude-opus-5-5', claudeWorkspaceIdSet: false, openaiModel: null },
  logConfirm: 'ask',
  guideShown: false,
  overlay: OVERLAY_SETTINGS,
  flight: { telemetry, allowActions: false, skin, sounds: true }
})

const status = (over: Partial<FlightStatus> = {}): FlightStatus => ({ state: 'off', port: null, build: null, changed: [], error: null, ...over })
const view = (telemetry: Partial<FlightStatus> = {}, log: Partial<LogFlightState> = {}): FlightView => ({ telemetry: status(telemetry), log: { ...initialLogFlight(), ...log }, speeds: null, actions: NO_FLIGHT_ACTIONS })

const mock = (flight: FlightView | null, over: Parameters<typeof bcaApi>[0] = {}): ReturnType<typeof bcaApi> => {
  const api = bcaApi({ settings: settings(), flight, ...over })
  vi.mocked(useBca).mockReturnValue(api)
  return api
}

beforeEach(() => vi.mocked(useBca).mockReset())

describe('Settings › FLIGHT', () => {
  it.each<[string, Partial<FlightStatus>, string]>([
    ['off', { state: 'off' }, 'OFF'],
    ['waiting', { state: 'waiting', port: 2942 }, 'WAITING FOR THE GAME · PORT 2942'],
    ['connected', { state: 'connected', port: 2942 }, 'CONNECTED · PORT 2942'],
    ['schema-mismatch', { state: 'schema-mismatch', port: 2942, changed: ['ShipInfo', 'ActorInfo'] }, 'CONNECTED · GAME DATA CHANGED: SHIPINFO, ACTORINFO · THOSE READINGS ARE OFF'],
    ['error', { state: 'error', port: 2942, error: 'THE TELEMETRY SERVICE ANSWERED WITH AN ERROR' }, 'THE TELEMETRY SERVICE ANSWERED WITH AN ERROR · PORT 2942']
  ])('renders the telemetry state %s', (_state, telemetry, text) => {
    mock(view(telemetry))
    render(<SettingsScreen />)
    const flight = screen.getByRole('region', { name: 'FLIGHT' })
    expect(flight).toHaveTextContent(text)
    expect(flight).not.toHaveTextContent('GAME BUILD')
  })

  it('shows the game build when it is known', () => {
    mock(view({ state: 'connected', port: 2942, build: '5.0.1-live.1234' }))
    render(<SettingsScreen />)
    expect(screen.getByText('GAME BUILD 5.0.1-live.1234')).toBeInTheDocument()
  })

  it('summarises the log state and says NOTHING YET when empty', () => {
    mock(view({}, { shipClass: 'DRAK_Ironclad', armistice: true, jurisdiction: 'Rough & Ready', quantum: { destination: 'rs_ext_pyro-nyx_jp', calibrating: false, arrivedAt: null } }))
    const { unmount } = render(<SettingsScreen />)
    expect(screen.getByText('FROM THE GAME LOG')).toBeInTheDocument()
    expect(screen.getByText('SHIP DRAK_IRONCLAD · ARMISTICE YES · JURISDICTION ROUGH & READY · QUANTUM TO RS_EXT_PYRO-NYX_JP')).toBeInTheDocument()
    unmount()
    mock(view({}, { armistice: false, quantum: { destination: null, calibrating: true, arrivedAt: null } }))
    const second = render(<SettingsScreen />)
    expect(screen.getByText('ARMISTICE NO · QUANTUM CALIBRATING')).toBeInTheDocument()
    second.unmount()
    mock(view())
    render(<SettingsScreen />)
    expect(screen.getByText('NOTHING YET')).toBeInTheDocument()
  })

  it('the toggle turns the telemetry on and off', () => {
    const api = mock(view())
    const { unmount } = render(<SettingsScreen />)
    fireEvent.click(screen.getByRole('button', { name: 'GAME TELEMETRY · OFF' }))
    expect(api.updateSettings).toHaveBeenCalledWith({ flight: { telemetry: true } })
    unmount()
    const on = mock(view({ state: 'waiting', port: 2942 }), { settings: settings(true) })
    render(<SettingsScreen />)
    fireEvent.click(screen.getByRole('button', { name: 'GAME TELEMETRY · ON' }))
    expect(on.updateSettings).toHaveBeenCalledWith({ flight: { telemetry: false } })
  })

  it('disables the toggle on a second screen and says to change it on the PC, next to the toggle', () => {
    mock(view(), { local: false })
    render(<SettingsScreen />)
    expect(screen.getByRole('button', { name: 'GAME TELEMETRY · OFF' })).toBeDisabled()
    const flight = screen.getByRole('region', { name: 'FLIGHT' })
    expect(flight).toHaveTextContent('CHANGE ON THE PC')
    // the note belongs to the telemetry toggle: it comes before the skin pair, which a tablet may change
    const note = within(flight).getByText('CHANGE ON THE PC')
    expect(note.compareDocumentPosition(within(flight).getByText('FLIGHT SKIN')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('a refused skin change shows its error under the skin pair; a refused toggle under the toggle', async () => {
    mock(view(), { updateSettings: vi.fn().mockRejectedValue(new Error('SKIN REFUSED')) })
    const { unmount } = render(<SettingsScreen />)
    const flight = screen.getByRole('region', { name: 'FLIGHT' })
    fireEvent.click(screen.getByRole('button', { name: 'TILES' }))
    const skinError = await within(flight).findByRole('alert')
    expect(skinError).toHaveTextContent('SKIN REFUSED')
    expect(within(flight).getByText('FLIGHT SKIN').compareDocumentPosition(skinError) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    unmount()
    mock(view(), { updateSettings: vi.fn().mockRejectedValue(new Error('TOGGLE REFUSED')) })
    render(<SettingsScreen />)
    const again = screen.getByRole('region', { name: 'FLIGHT' })
    fireEvent.click(screen.getByRole('button', { name: 'GAME TELEMETRY · OFF' }))
    const toggleError = await within(again).findByRole('alert')
    expect(toggleError).toHaveTextContent('TOGGLE REFUSED')
    expect(toggleError.compareDocumentPosition(within(again).getByText('FLIGHT SKIN')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('a skin change under way does not hold the telemetry toggle', () => {
    mock(view(), { updateSettings: vi.fn().mockReturnValue(new Promise(() => {})) })
    render(<SettingsScreen />)
    fireEvent.click(screen.getByRole('button', { name: 'TILES' }))
    expect(screen.getByRole('button', { name: 'TILES' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'KEYCAPS' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'GAME TELEMETRY · OFF' })).toBeEnabled()
  })

  it('shows FLIGHT SKIN as a KEYCAPS / TILES pair and pressing TILES changes the skin', () => {
    const api = mock(view())
    render(<SettingsScreen />)
    const flight = screen.getByRole('region', { name: 'FLIGHT' })
    expect(flight).toHaveTextContent('FLIGHT SKIN')
    expect(screen.getByRole('button', { name: 'KEYCAPS' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('button', { name: 'TILES' })).toHaveAttribute('aria-pressed', 'false')
    fireEvent.click(screen.getByRole('button', { name: 'TILES' }))
    expect(api.updateSettings).toHaveBeenCalledWith({ flight: { skin: 'tiles' } })
  })

  it('presses TILES when the skin is tiles, and the pair stays enabled on a tablet', () => {
    mock(view(), { settings: settings(false, 'tiles'), local: false })
    render(<SettingsScreen />)
    expect(screen.getByRole('button', { name: 'TILES' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('button', { name: 'KEYCAPS' })).toBeEnabled()
    expect(screen.getByRole('button', { name: 'TILES' })).toBeEnabled()
  })

  it('shows the toggle before the flight message has arrived', () => {
    mock(null)
    render(<SettingsScreen />)
    expect(screen.getByRole('button', { name: 'GAME TELEMETRY · OFF' })).toBeEnabled()
    expect(screen.queryByText('FROM THE GAME LOG')).toBeNull()
  })
})

describe('Settings › FLIGHT sounds', () => {
  beforeEach(() => localStorage.removeItem(LOCAL_SOUND_KEY))

  it('FLIGHT SOUNDS is a shared toggle any device may change', () => {
    const api = mock(view(), { local: false })
    render(<SettingsScreen />)
    const toggle = screen.getByRole('button', { name: 'FLIGHT SOUNDS · ON' })
    expect(toggle).toHaveAttribute('aria-pressed', 'true')
    expect(toggle).toBeEnabled()
    fireEvent.click(toggle)
    expect(api.updateSettings).toHaveBeenCalledWith({ flight: { sounds: false } })
  })

  it('a refused FLIGHT SOUNDS change shows its own error', async () => {
    mock(view(), { updateSettings: vi.fn().mockRejectedValue(new Error('SOUNDS REFUSED')) })
    render(<SettingsScreen />)
    fireEvent.click(screen.getByRole('button', { name: 'FLIGHT SOUNDS · ON' }))
    expect(await within(screen.getByRole('region', { name: 'FLIGHT' })).findByRole('alert')).toHaveTextContent('SOUNDS REFUSED')
  })

  it('the PC has no LOCAL SOUND switch (main plays every sound there)', () => {
    mock(view(), { local: true })
    render(<SettingsScreen />)
    expect(screen.queryByRole('button', { name: /LOCAL SOUND/ })).toBeNull()
  })

  it('a tablet has LOCAL SOUND, off by default, remembered by this browser', () => {
    mock(view(), { local: false })
    render(<SettingsScreen />)
    const local = screen.getByRole('button', { name: 'LOCAL SOUND · OFF' })
    expect(local).toHaveAttribute('aria-pressed', 'false')
    fireEvent.click(local)
    expect(screen.getByRole('button', { name: 'LOCAL SOUND · ON' })).toHaveAttribute('aria-pressed', 'true')
    expect(readLocalSound()).toBe(true)
  })
})
