// Settings › FLIGHT: the GAME TELEMETRY toggle, the telemetry state line and the FROM THE GAME LOG line.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { DEFAULT_COSTS } from '@core/plan/travel'
import type { PublicSettings } from '@shared/protocol'
import type { ActionLogEntry, FlightStatus, FlightView, LogFlightState } from '@shared/telemetry'
import { initialLogFlight } from '../../src/core/log/flightLog'
import { SettingsScreen } from '../../src/client/screens/SettingsScreen'
import { useBca } from '../../src/client/BcaProvider'
import { LAYOUT_KEY } from '../../src/client/flight/mfdPrefs'
import { LOCAL_SOUND_KEY, readLocalSound } from '../../src/client/flight/sound'
import { bcaApi, NO_FLIGHT_ACTIONS, OVERLAY_SETTINGS } from './bcaFixtures'

vi.mock('../../src/client/BcaProvider', () => ({ useBca: vi.fn() }))

const settings = (telemetry = false, skin: 'keycaps' | 'tiles' = 'keycaps', allowActions = false): PublicSettings => ({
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
  flight: { telemetry, allowActions, lanTelemetry: false, skin, sounds: true }
})

const status = (over: Partial<FlightStatus> = {}): FlightStatus => ({ state: 'off', port: null, build: null, changed: [], error: null, ...over })
const view = (telemetry: Partial<FlightStatus> = {}, log: Partial<LogFlightState> = {}): FlightView => ({ telemetry: status(telemetry), passphrase: { source: 'profile' as const, profileMiss: null, unreadable: false }, log: { ...initialLogFlight(), ...log }, speeds: null, actions: NO_FLIGHT_ACTIONS })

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
    ['error', { state: 'error', port: 2942, error: 'THE TELEMETRY SERVICE ANSWERED WITH AN ERROR' }, 'THE TELEMETRY SERVICE ANSWERED WITH AN ERROR · PORT 2942'],
    ['wrong passphrase', { state: 'error', port: 2942, error: 'WRONG PASSPHRASE' }, 'WRONG PASSPHRASE · PORT 2942 · COPY THE GAME TELEMETRY PASSPHRASE AGAIN IN THE GAME (OPTIONS › COMMS, FOIP, VR & HEAD TRACKING)'],
    ['no passphrase', { state: 'error', port: 2942, error: 'NO PASSPHRASE' }, 'NO PASSPHRASE · PORT 2942 · TURN ON GAME TELEMETRY IN THE GAME (OPTIONS › COMMS, FOIP, VR & HEAD TRACKING) OR PASTE ITS PASSPHRASE IN SETTINGS › FLIGHT']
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
    // the notes belong to the PC-only toggles (telemetry, ALLOW, then SHOW ON SECOND SCREENS): they come before the skin pair, which a tablet may change
    const notes = within(flight).getAllByText('CHANGE ON THE PC')
    expect(notes).toHaveLength(3)
    for (const note of notes) expect(note.compareDocumentPosition(within(flight).getByText('FLIGHT SKIN')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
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

  it('FLIGHT LAYOUT: PANELS by default, MFD kept by this browser only (no setting is sent)', () => {
    localStorage.removeItem(LAYOUT_KEY)
    const api = mock(view(), { local: false })
    render(<SettingsScreen />)
    const group = screen.getByRole('group', { name: 'Flight layout on this screen' })
    expect(within(group).getByRole('button', { name: 'PANELS' })).toHaveAttribute('aria-pressed', 'true')
    fireEvent.click(within(group).getByRole('button', { name: 'MFD' }))
    expect(within(group).getByRole('button', { name: 'MFD' })).toHaveAttribute('aria-pressed', 'true')
    expect(localStorage.getItem(LAYOUT_KEY)).toBe('mfd')
    expect(api.updateSettings).not.toHaveBeenCalled()
    localStorage.removeItem(LAYOUT_KEY)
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

describe('Settings › FLIGHT actions', () => {
  const ALLOW = /ALLOW BCA TO SEND ACTIONS TO THE GAME/
  // a local time, so the line reads the same in any time zone
  const at = (h: number, m: number, sec: number): string => new Date(2026, 11, 5, h, m, sec).toISOString()
  const entry = (over: Partial<ActionLogEntry>): ActionLogEntry => ({ at: at(14, 32, 7), id: 'gear', action: 'v_deploy_landing_system', result: 'OK', from: 'pc', ...over })

  it('ALLOW is off by default and sits right after GAME TELEMETRY', () => {
    mock(view())
    render(<SettingsScreen />)
    const allow = screen.getByRole('button', { name: 'ALLOW BCA TO SEND ACTIONS TO THE GAME · OFF' })
    expect(allow).toHaveAttribute('aria-pressed', 'false')
    expect(allow).toBeEnabled()
    const telemetry = screen.getByRole('button', { name: 'GAME TELEMETRY · OFF' })
    expect(telemetry.compareDocumentPosition(allow) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(allow.compareDocumentPosition(screen.getByText('FLIGHT SKIN')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('pressing ALLOW turns actions on, and off again', () => {
    const api = mock(view())
    const { unmount } = render(<SettingsScreen />)
    fireEvent.click(screen.getByRole('button', { name: ALLOW }))
    expect(api.updateSettings).toHaveBeenCalledWith({ flight: { allowActions: true } })
    unmount()
    const on = mock(view(), { settings: settings(false, 'keycaps', true) })
    render(<SettingsScreen />)
    const allow = screen.getByRole('button', { name: 'ALLOW BCA TO SEND ACTIONS TO THE GAME · ON' })
    expect(allow).toHaveAttribute('aria-pressed', 'true')
    fireEvent.click(allow)
    expect(on.updateSettings).toHaveBeenCalledWith({ flight: { allowActions: false } })
  })

  it('a second screen sees ALLOW disabled, with the CHANGE ON THE PC note under it', () => {
    mock(view(), { local: false })
    render(<SettingsScreen />)
    const allow = screen.getByRole('button', { name: ALLOW })
    expect(allow).toBeDisabled()
    const notes = within(screen.getByRole('region', { name: 'FLIGHT' })).getAllByText('CHANGE ON THE PC')
    expect(notes.some((n) => allow.compareDocumentPosition(n) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(true)
  })

  it('a refused ALLOW change shows its own error', async () => {
    mock(view(), { updateSettings: vi.fn().mockRejectedValue(new Error('ALLOW REFUSED')) })
    render(<SettingsScreen />)
    fireEvent.click(screen.getByRole('button', { name: ALLOW }))
    expect(await within(screen.getByRole('region', { name: 'FLIGHT' })).findByRole('alert')).toHaveTextContent('ALLOW REFUSED')
  })

  it('the ACTION LOG reads the log when the section opens and lists it newest first', async () => {
    const actionLog = vi.fn().mockResolvedValue([
      entry({}),
      entry({ at: at(14, 33, 15), id: 'eject', action: '', result: 'GUARDED FROM THE PC ONLY', from: 'lan' })
    ])
    mock(view(), { actionLog })
    render(<SettingsScreen />)
    expect(screen.getByText('ACTION LOG')).toBeInTheDocument()
    const list = await screen.findByRole('list', { name: 'Action log' })
    await waitFor(() => expect(within(list).getAllByRole('listitem')).toHaveLength(2))
    const lines = within(list).getAllByRole('listitem').map((li) => li.textContent)
    expect(lines).toEqual(['14:33:15 · EJECT · — · GUARDED FROM THE PC ONLY · LAN', '14:32:07 · GEAR · v_deploy_landing_system · OK · PC'])
    expect(actionLog).toHaveBeenCalledTimes(1)
  })

  it('says NO ACTIONS YET when the log is empty, and REFRESH reads it again', async () => {
    const actionLog = vi.fn().mockResolvedValueOnce([]).mockResolvedValueOnce([entry({ result: 'UNAVAILABLE' })])
    mock(view(), { actionLog })
    render(<SettingsScreen />)
    expect(await screen.findByText('NO ACTIONS YET')).toBeInTheDocument()
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'REFRESH' }))
    })
    expect(actionLog).toHaveBeenCalledTimes(2)
    expect(await screen.findByText('14:32:07 · GEAR · v_deploy_landing_system · UNAVAILABLE · PC')).toBeInTheDocument()
    expect(screen.queryByText('NO ACTIONS YET')).toBeNull()
  })

  it('a failed read of the log shows its error', async () => {
    mock(view(), { actionLog: vi.fn().mockRejectedValue(new Error('disconnected')) })
    render(<SettingsScreen />)
    expect(await within(screen.getByRole('region', { name: 'FLIGHT' })).findByRole('alert')).toHaveTextContent(/disconnected/i)
  })

  it('shows where the passphrase comes from, never the passphrase, and pastes one on this PC only', async () => {
    const api = mock({ ...view(), passphrase: { source: 'none', profileMiss: 'missing', unreadable: false } })
    const { unmount } = render(<SettingsScreen />)
    const flight = screen.getByRole('region', { name: 'FLIGHT' })
    expect(flight).toHaveTextContent('MISSING · THE GAME PROFILE HAS NO PASSPHRASE')
    fireEvent.change(screen.getByLabelText('Telemetry passphrase'), { target: { value: '  my-pass  ' } })
    fireEvent.click(screen.getByRole('button', { name: 'SET TELEMETRY PASSPHRASE' }))
    await waitFor(() => expect(api.updateSettings).toHaveBeenCalledWith({ setPassphrase: 'my-pass' }))
    await waitFor(() => expect(screen.getByLabelText('Telemetry passphrase')).toHaveValue(''))
    expect(screen.getByRole('button', { name: 'CLEAR TELEMETRY PASSPHRASE' })).toBeDisabled()
    unmount()
    mock({ ...view(), passphrase: { source: 'manual', profileMiss: null, unreadable: false } }, { local: false })
    render(<SettingsScreen />)
    expect(screen.getByRole('region', { name: 'FLIGHT' })).toHaveTextContent('SET IN BCA')
    expect(screen.queryByLabelText('Telemetry passphrase')).toBeNull()
  })

  it('SHOW TELEMETRY ON SECOND SCREENS is off by default and toggles from this PC', () => {
    const api = mock(view())
    render(<SettingsScreen />)
    fireEvent.click(screen.getByRole('button', { name: 'SHOW TELEMETRY ON SECOND SCREENS · OFF' }))
    expect(api.updateSettings).toHaveBeenCalledWith({ flight: { lanTelemetry: true } })
  })
})

