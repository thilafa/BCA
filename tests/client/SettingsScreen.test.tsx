import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, within } from '@testing-library/react'
import type { Ship } from '@core/data/reference'
import { DEFAULT_COSTS } from '@core/plan/travel'
import type { PublicSettings } from '@shared/protocol'
import { SettingsScreen } from '../../src/client/screens/SettingsScreen'
import { useBca } from '../../src/client/BcaProvider'
import type { StatusMsg } from '../../src/client/connection'
import { bcaApi } from './bcaFixtures'

vi.mock('../../src/client/BcaProvider', () => ({ useBca: vi.fn() }))

const SHIPS: Ship[] = [
  { name: 'Drake Caterpillar', scu: 576, containerSizes: [1, 2, 4, 8, 16, 24, 32] },
  { name: 'MISC Hull A', scu: 64, containerSizes: [1, 2, 4, 8, 16] },
  { name: 'RSI Zeus Mk II CL', scu: 128, containerSizes: [1, 2, 4, 8, 16, 32] }
]

const LAN_URL = 'http://192.168.1.20:4787/?token=secret-token'

const settings = (over: Partial<PublicSettings> = {}): PublicSettings => ({
  logPath: null,
  channel: 'LIVE',
  costs: { ...DEFAULT_COSTS },
  lanEnabled: false,
  capture: { displayId: null, crop: null, hotkey: 'Ctrl+Shift+F9', storeCaptures: true },
  ...over
})

const status = (over: Partial<StatusMsg> = {}): StatusMsg => ({
  type: 'status',
  log: { connected: true, path: 'C:\\SC\\LIVE\\Game.log' },
  lanUrl: null,
  lanQr: null,
  lanError: null,
  hotkeyError: null,
  stateError: null,
  warnings: [],
  installs: [
    { channel: 'LIVE', logPath: 'C:\\SC\\LIVE\\Game.log' },
    { channel: 'PTU', logPath: 'C:\\SC\\PTU\\Game.log' }
  ],
  ...over
})

const mockBca = (...args: Parameters<typeof bcaApi>): ReturnType<typeof bcaApi> => {
  const api = bcaApi({ ships: SHIPS, settings: settings(), status: status(), ...args[0] }, args[1])
  vi.mocked(useBca).mockReturnValue(api)
  return api
}

const section = (name: string): HTMLElement => screen.getByRole('region', { name })

beforeEach(() => vi.mocked(useBca).mockReset())

describe('SettingsScreen', () => {
  it('ship picker searches by name, shows SCU and container sizes, and sends ship.select', async () => {
    const api = mockBca()
    render(<SettingsScreen />)
    const ship = section('SHIP')
    fireEvent.change(within(ship).getByRole('searchbox', { name: 'Search ships' }), { target: { value: 'hull' } })
    expect(within(ship).queryByRole('button', { name: /Drake Caterpillar/ })).toBeNull()
    const hull = within(ship).getByRole('button', { name: /MISC Hull A/ })
    expect(hull).toHaveTextContent('64 SCU')
    expect(hull).toHaveTextContent('1 · 2 · 4 · 8 · 16')
    fireEvent.click(hull)
    expect(api.send).toHaveBeenCalledWith({ type: 'ship.select', origin: 'user', name: 'MISC Hull A' })
    await screen.findByRole('button', { name: /MISC Hull A/ })
  })

  it('marks the selected ship', () => {
    mockBca({}, { shipName: 'Drake Caterpillar' })
    render(<SettingsScreen />)
    expect(within(section('SHIP')).getByRole('button', { name: /Drake Caterpillar/ })).toHaveAttribute('aria-pressed', 'true')
  })

  it('shows a rejected ship selection inline', async () => {
    mockBca({ send: vi.fn().mockResolvedValue({ ok: false, error: 'unknown ship Foo' }) })
    render(<SettingsScreen />)
    fireEvent.click(within(section('SHIP')).getByRole('button', { name: /Drake Caterpillar/ }))
    expect(await within(section('SHIP')).findByRole('alert')).toHaveTextContent('unknown ship Foo')
  })

  it('current location picker sends location.setCurrent', async () => {
    const api = mockBca()
    render(<SettingsScreen />)
    fireEvent.click(within(section('CURRENT LOCATION')).getByRole('button', { name: 'Current location: Everus Harbor' }))
    expect(api.send).toHaveBeenCalledWith({ type: 'location.setCurrent', origin: 'user', id: 'everus' })
    await screen.findByRole('button', { name: 'Current location: Everus Harbor' })
  })

  it('LAN toggle sends settings.update { lanEnabled: true }', async () => {
    const api = mockBca()
    render(<SettingsScreen />)
    const lan = section('TABLET / LAN')
    const toggle = within(lan).getByRole('button', { name: 'LAN ACCESS' })
    expect(toggle).toHaveAttribute('aria-pressed', 'false')
    fireEvent.click(toggle)
    expect(api.updateSettings).toHaveBeenCalledWith({ lanEnabled: true })
    await screen.findByRole('button', { name: 'LAN ACCESS' })
  })

  it('keeps the LAN URL and QR hidden until SHOW is pressed', () => {
    mockBca({ settings: settings({ lanEnabled: true }), status: status({ lanUrl: LAN_URL, lanQr: 'data:image/png;base64,AAAA' }) })
    render(<SettingsScreen />)
    const lan = section('TABLET / LAN')
    expect(within(lan).getByRole('button', { name: 'LAN ACCESS' })).toHaveAttribute('aria-pressed', 'true')
    expect(lan).not.toHaveTextContent(LAN_URL)
    expect(within(lan).queryByRole('img', { name: 'Pairing QR code' })).toBeNull()
    fireEvent.click(within(lan).getByRole('button', { name: 'SHOW' }))
    expect(lan).toHaveTextContent(LAN_URL)
    expect(within(lan).getByRole('img', { name: 'Pairing QR code' })).toHaveAttribute('src', 'data:image/png;base64,AAAA')
    fireEvent.click(within(lan).getByRole('button', { name: 'HIDE' }))
    expect(lan).not.toHaveTextContent(LAN_URL)
  })

  it('NEW PAIRING CODE asks the server to rotate the token (only while LAN is on)', async () => {
    const api = mockBca({ settings: settings({ lanEnabled: true }), status: status({ lanUrl: LAN_URL }) })
    render(<SettingsScreen />)
    fireEvent.click(within(section('TABLET / LAN')).getByRole('button', { name: 'NEW PAIRING CODE' }))
    expect(api.updateSettings).toHaveBeenCalledWith({ rotateToken: true })
    await screen.findByRole('button', { name: 'NEW PAIRING CODE' })
  })

  it('has no NEW PAIRING CODE while LAN is off', () => {
    mockBca()
    render(<SettingsScreen />)
    expect(screen.queryByRole('button', { name: 'NEW PAIRING CODE' })).toBeNull()
  })

  it('shows the LAN failure the server reports', () => {
    mockBca({ status: status({ lanError: 'LAN enable failed: listen EADDRINUSE' }) })
    render(<SettingsScreen />)
    expect(within(section('TABLET / LAN')).getByRole('alert')).toHaveTextContent('listen EADDRINUSE')
  })

  it('does not treat the expected reconnect after a LAN toggle as an error', async () => {
    const api = mockBca({ updateSettings: vi.fn().mockRejectedValue(new Error('disconnected')) })
    render(<SettingsScreen />)
    fireEvent.click(within(section('TABLET / LAN')).getByRole('button', { name: 'LAN ACCESS' }))
    await vi.waitFor(() => expect(api.updateSettings).toHaveBeenCalled())
    await screen.findByRole('button', { name: 'LAN ACCESS' })
    expect(within(section('TABLET / LAN')).queryByRole('alert')).toBeNull()
  })

  it('RESET DEFAULTS sends DEFAULT_COSTS', async () => {
    const api = mockBca({ settings: settings({ costs: { ...DEFAULT_COSTS, stopCostGm: 45, nearFullPct: 0.5 } }) })
    render(<SettingsScreen />)
    fireEvent.click(within(section('ROUTE COSTS')).getByRole('button', { name: 'RESET DEFAULTS' }))
    expect(api.updateSettings).toHaveBeenCalledWith({ costs: DEFAULT_COSTS })
    await screen.findByRole('button', { name: 'RESET DEFAULTS' })
  })

  it('cost steppers show percentages and send fractions', async () => {
    const api = mockBca()
    render(<SettingsScreen />)
    const costs = section('ROUTE COSTS')
    const nearEmpty = within(costs).getByRole('group', { name: 'Near-empty %' })
    expect(within(nearEmpty).getByTestId('stepper-value')).toHaveTextContent('30')
    fireEvent.click(within(nearEmpty).getByRole('button', { name: 'Increase' }))
    fireEvent.click(within(nearEmpty).getByRole('button', { name: 'Confirm' }))
    expect(api.updateSettings).toHaveBeenCalledWith({ costs: { ...DEFAULT_COSTS, nearEmptyPct: 0.35 } })
    await screen.findByRole('button', { name: 'RESET DEFAULTS' })
  })

  it('shows a rejected cost change inline', async () => {
    mockBca({ updateSettings: vi.fn().mockRejectedValue(new Error('costs.stopCostGm must be a finite number >= 0')) })
    render(<SettingsScreen />)
    const costs = section('ROUTE COSTS')
    fireEvent.click(within(costs).getByRole('button', { name: 'RESET DEFAULTS' }))
    expect(await within(costs).findByRole('alert')).toHaveTextContent('stopCostGm must be a finite number')
  })

  it('log section lists detected installs, accepts a manual path and resyncs', async () => {
    const api = mockBca()
    render(<SettingsScreen />)
    const log = section('LOG')
    expect(within(log).getByRole('button', { name: /LIVE/ })).toHaveAttribute('aria-pressed', 'true')
    fireEvent.click(within(log).getByRole('button', { name: /PTU/ }))
    expect(api.updateSettings).toHaveBeenCalledWith({ logPath: null, channel: 'PTU' })
    await screen.findByRole('button', { name: 'RESYNC LOG' })

    fireEvent.change(within(log).getByRole('textbox', { name: 'Manual log path' }), { target: { value: '  D:\\Games\\Game.log ' } })
    fireEvent.click(within(log).getByRole('button', { name: 'USE PATH' }))
    expect(api.updateSettings).toHaveBeenLastCalledWith({ logPath: 'D:\\Games\\Game.log' })
    await screen.findByRole('button', { name: 'RESYNC LOG' })

    fireEvent.click(within(log).getByRole('button', { name: 'RESYNC LOG' }))
    expect(api.resync).toHaveBeenCalled()
    await screen.findByRole('button', { name: 'RESYNC LOG' })
  })

  it('the manual path field follows the saved log path', () => {
    mockBca({ settings: settings({ logPath: 'D:/Old/Game.log' }) })
    const { rerender } = render(<SettingsScreen />)
    const input = within(section('LOG')).getByRole('textbox', { name: 'Manual log path' })
    expect(input).toHaveValue('D:/Old/Game.log')
    mockBca({ settings: settings({ logPath: 'E:/New/Game.log' }) })
    rerender(<SettingsScreen />)
    expect(input).toHaveValue('E:/New/Game.log')
    mockBca({ settings: settings({ logPath: null }) })
    rerender(<SettingsScreen />)
    expect(input).toHaveValue('')
  })

  it('shows the log error and a rejected resync inline', async () => {
    mockBca({
      status: status({ log: { connected: false, path: null, error: 'Game.log not found' }, installs: [] }),
      resync: vi.fn().mockRejectedValue(new Error('disconnected'))
    })
    render(<SettingsScreen />)
    const log = section('LOG')
    expect(log).toHaveTextContent('Game.log not found')
    expect(log).toHaveTextContent('NO INSTALLS DETECTED')
    fireEvent.click(within(log).getByRole('button', { name: 'RESYNC LOG' }))
    expect(await within(log).findByRole('alert')).toHaveTextContent('disconnected')
  })
})
