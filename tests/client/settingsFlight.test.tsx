// Settings › FLIGHT: the GAME TELEMETRY toggle, the telemetry state line and the FROM THE GAME LOG line.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { DEFAULT_COSTS } from '@core/plan/travel'
import type { PublicSettings } from '@shared/protocol'
import type { FlightStatus, FlightView, LogFlightState } from '@shared/telemetry'
import { initialLogFlight } from '../../src/core/log/flightLog'
import { SettingsScreen } from '../../src/client/screens/SettingsScreen'
import { useBca } from '../../src/client/BcaProvider'
import { bcaApi, OVERLAY_SETTINGS } from './bcaFixtures'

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
  flight: { telemetry, skin }
})

const status = (over: Partial<FlightStatus> = {}): FlightStatus => ({ state: 'off', port: null, build: null, changed: [], error: null, ...over })
const view = (telemetry: Partial<FlightStatus> = {}, log: Partial<LogFlightState> = {}): FlightView => ({ telemetry: status(telemetry), log: { ...initialLogFlight(), ...log } })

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

  it('disables the toggle on a second screen and says to change it on the PC', () => {
    mock(view(), { local: false })
    render(<SettingsScreen />)
    expect(screen.getByRole('button', { name: 'GAME TELEMETRY · OFF' })).toBeDisabled()
    expect(screen.getByRole('region', { name: 'FLIGHT' })).toHaveTextContent('CHANGE ON THE PC')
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
