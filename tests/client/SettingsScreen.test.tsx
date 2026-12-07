import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import type { Ship } from '@core/data/reference'
import { DEFAULT_COSTS } from '@core/plan/travel'
import { CA_EXPIRES_SOON_NOTICE, CA_REPLACED_NOTICE, CHANGE_ON_PC, CODE_CHANGED_NOTICE, CODE_ON_PC, LAN_HTTPS_LOCAL_ONLY, type PublicSettings } from '@shared/protocol'
import css from '../../src/client/theme.css?raw'
import { SettingsScreen } from '../../src/client/screens/SettingsScreen'
import { useBca } from '../../src/client/BcaProvider'
import type { StatusMsg } from '../../src/client/connection'
import { bcaApi, FLIGHT_SETTINGS, OVERLAY_SETTINGS } from './bcaFixtures'
import { ERROR_BANNER_MS } from '../../src/client/components/banners'

vi.mock('../../src/client/BcaProvider', () => ({ useBca: vi.fn() }))

const SHIPS: Ship[] = [
  { name: 'Drake Caterpillar', scu: 576, containerSizes: [1, 2, 4, 8, 16, 24, 32] },
  { name: 'MISC Hull A', scu: 64, containerSizes: [1, 2, 4, 8, 16] },
  { name: 'RSI Zeus Mk II CL', scu: 128, containerSizes: [1, 2, 4, 8, 16, 32] },
  { name: 'Drake Ironclad', scu: 2200, containerSizes: [1, 2, 4, 8, 16, 24, 32] },
  { name: 'Anvil Pisces C8', scu: 4, containerSizes: [] }
]

const LAN_URL = 'http://192.168.1.20:4787/'

const settings = (over: Partial<PublicSettings> = {}): PublicSettings => ({
  logPath: null,
  channel: 'LIVE',
  costs: { ...DEFAULT_COSTS },
  lanEnabled: false,
  lanHttps: true,
  lanPort: 4787,
  capture: { displayId: null, crop: null, freightCrop: null, hotkey: 'Ctrl+Shift+F9', storeCaptures: true, autoAddClean: true, autoScanOnAccept: true, shutterSound: true },
  reader: { provider: 'claude', claudeModel: 'claude-opus-5-5', claudeWorkspaceIdSet: false, openaiModel: null },
  logConfirm: 'ask', guideShown: false,
  overlay: OVERLAY_SETTINGS, flight: FLIGHT_SETTINGS,
  ...over
})

const status = (over: Partial<StatusMsg> = {}): StatusMsg => ({
  type: 'status',
  log: { connected: true, path: 'C:\\SC\\LIVE\\Game.log' },
  lanUrl: null,
  pairingCode: null,
  lanQr: null,
  codeRotation: null,
  lanError: null,
  lanHttps: { state: 'off', reason: null, setupUrl: null, setupQr: null, caName: null, caFingerprint: null, caReplaced: false, caExpiresSoon: false },
  hotkeyError: null,
  keys: { claude: 'none', openai: 'none' },
  keysUnreadable: { claude: false, openai: false },
  update: { state: 'disabled', version: null, error: null },
  appVersion: '0.1.0',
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
    expect(hull).toHaveTextContent('MAX BOX 16')
    fireEvent.click(hull)
    expect(api.send).toHaveBeenCalledWith({ type: 'ship.select', origin: 'user', name: 'MISC Hull A' })
    await screen.findByRole('button', { name: /MISC Hull A/ })
  })

  it('a ship row is two lines: the full name, then capacity · max box; never the full list of sizes', () => {
    mockBca()
    render(<SettingsScreen />)
    const ship = section('SHIP')
    fireEvent.change(within(ship).getByRole('searchbox', { name: 'Search ships' }), { target: { value: 'ironclad' } })
    const row = within(ship).getByRole('button', { name: /Drake Ironclad/ })
    const name = row.querySelector('.ship-name')!
    expect(name).toHaveTextContent('Drake Ironclad')
    expect(name).toHaveAttribute('title', 'Drake Ironclad')
    const scu = row.querySelector('.ship-scu')!
    expect(scu).toHaveTextContent('2200 SCU')
    expect(scu).toHaveClass('mono')
    expect(row.querySelector('.ship-maxbox')).toHaveTextContent('MAX BOX 32')
    expect(row.querySelector('.ship-maxbox')).not.toHaveClass('amber')
    expect(row).not.toHaveTextContent('1 · 2')
    // line 1 is the name alone (no side columns share it); line 2 is `2200 SCU · MAX BOX 32`
    expect([...row.querySelector('.ship-line')!.children].map((c) => c.className)).toEqual(['ship-name', 'ship-meta'])
    expect(row.querySelector('.ship-meta')).toHaveTextContent(/^2200 SCU · MAX BOX 32$/)
  })

  it('a ship without size data says NO SIZE DATA in amber on its second line', () => {
    mockBca()
    render(<SettingsScreen />)
    const ship = section('SHIP')
    fireEvent.change(within(ship).getByRole('searchbox', { name: 'Search ships' }), { target: { value: 'pisces' } })
    const box = within(ship).getByRole('button', { name: /Anvil Pisces C8/ }).querySelector('.ship-maxbox')!
    expect(box).toHaveTextContent('NO SIZE DATA')
    expect(box).toHaveClass('amber')
    expect(box.closest('.ship-meta')).toHaveTextContent(/^4 SCU · NO SIZE DATA$/)
  })

  it('the chosen ship header uses the same two lines', () => {
    mockBca({}, { shipName: 'Drake Ironclad' })
    render(<SettingsScreen />)
    const header = section('SHIP').querySelector('.picker-value')!
    expect(header.querySelector('.ship-name')).toHaveTextContent('Drake Ironclad')
    expect(header.querySelector('.ship-scu')).toHaveTextContent('2200 SCU')
    expect(header.querySelector('.ship-maxbox')).toHaveTextContent('MAX BOX 32')
    expect([...header.querySelector('.ship-line')!.children].map((c) => c.className)).toEqual(['ship-name', 'ship-meta'])
  })

  it('the ship row layout: two stacked lines at least 56 px, the name has the full width (ellipsis only when it still does not fit), capacity neutral, max box muted', () => {
    const rule = (selector: string): string => new RegExp(`${selector.replace(/[.[\]]/g, '\\$&')}\\s*\\{([^}]*)\\}`).exec(css)?.[1] ?? ''
    // no side columns next to the name
    expect(rule('.ship-line')).not.toMatch(/grid-template-columns/)
    expect(rule('.ship-line')).toMatch(/flex-direction:\s*column/)
    expect(rule('.ship-line')).toMatch(/min-height:\s*var\(--touch\)/)
    expect(rule('.ship-name')).toMatch(/max-width:\s*100%/)
    expect(rule('.ship-meta')).toMatch(/font-size:\s*14px/)
    expect(rule('.ship-meta')).toMatch(/white-space:\s*nowrap/)
    expect(rule('.ship-name')).toMatch(/text-overflow:\s*ellipsis/)
    expect(rule('.ship-name')).toMatch(/white-space:\s*nowrap/)
    expect(rule('.ship-scu')).toMatch(/color:\s*var\(--text\)/)
    expect(rule('.ship-maxbox')).toMatch(/color:\s*var\(--text-2\)/)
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

  it('has no current location block: the start point is set on the Route screen', () => {
    mockBca()
    render(<SettingsScreen />)
    expect(screen.queryByRole('region', { name: 'CURRENT LOCATION' })).toBeNull()
    expect(screen.queryByRole('button', { name: /Current location/ })).toBeNull()
  })

  it('LAN toggle sends settings.update { lanEnabled: true }', async () => {
    const api = mockBca()
    render(<SettingsScreen />)
    const lan = section('SECOND SCREEN')
    const toggle = within(lan).getByRole('button', { name: 'LAN ACCESS' })
    expect(toggle).toHaveAttribute('aria-pressed', 'false')
    fireEvent.click(toggle)
    expect(api.updateSettings).toHaveBeenCalledWith({ lanEnabled: true })
    await screen.findByRole('button', { name: 'LAN ACCESS' })
  })

  it('keeps the pairing code and its QR hidden until SHOW is pressed, then shows the code as 482 913', () => {
    mockBca({ settings: settings({ lanEnabled: true }), status: status({ lanUrl: LAN_URL, pairingCode: '482913', lanQr: 'data:image/png;base64,AAAA' }) })
    render(<SettingsScreen />)
    const lan = section('SECOND SCREEN')
    expect(within(lan).getByRole('button', { name: 'LAN ACCESS' })).toHaveAttribute('aria-pressed', 'true')
    expect(lan).toHaveTextContent('ENTER THE PAIRING CODE ON THE OTHER DEVICE, OR SCAN THE QR CODE')
    expect(lan).not.toHaveTextContent('482 913')
    expect(within(lan).queryByRole('img', { name: 'Pairing QR code' })).toBeNull()
    fireEvent.click(within(lan).getByRole('button', { name: 'SHOW' }))
    expect(within(lan).getByLabelText('Pairing code')).toHaveTextContent('482 913')
    expect(lan).toHaveTextContent(LAN_URL)
    expect(within(lan).getByRole('img', { name: 'Pairing QR code' })).toHaveAttribute('src', 'data:image/png;base64,AAAA')
    fireEvent.click(within(lan).getByRole('button', { name: 'HIDE' }))
    expect(lan).not.toHaveTextContent('482 913')
  })

  it('ROTATE CODE asks for a new code (paired devices stay paired); UNPAIR ALL DEVICES rotates the token', async () => {
    const api = mockBca({ settings: settings({ lanEnabled: true }), status: status({ lanUrl: LAN_URL, pairingCode: '482913' }) })
    render(<SettingsScreen />)
    const lan = section('SECOND SCREEN')
    fireEvent.click(within(lan).getByRole('button', { name: 'ROTATE CODE' }))
    expect(api.updateSettings).toHaveBeenCalledWith({ rotateCode: true })
    await screen.findByRole('button', { name: 'ROTATE CODE' })
    fireEvent.click(within(lan).getByRole('button', { name: 'UNPAIR ALL DEVICES' }))
    expect(api.updateSettings).toHaveBeenCalledWith({ rotateToken: true })
    expect(lan).toHaveTextContent('DISCONNECTS EVERY PAIRED DEVICE AND CHANGES THE CODE')
    await screen.findByRole('button', { name: 'UNPAIR ALL DEVICES' })
  })

  it('has no pairing controls while LAN is off', () => {
    mockBca()
    render(<SettingsScreen />)
    expect(screen.queryByRole('button', { name: 'ROTATE CODE' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'UNPAIR ALL DEVICES' })).toBeNull()
  })

  it('after many wrong tries: the amber notice with the time the cooldown ends', () => {
    const end = new Date(Date.now() + 4 * 60_000)
    const hhmm = `${String(end.getHours()).padStart(2, '0')}:${String(end.getMinutes()).padStart(2, '0')}`
    mockBca({ settings: settings({ lanEnabled: true }), status: status({ lanUrl: LAN_URL, pairingCode: '135790', codeRotation: { cooldownUntil: end.toISOString(), notSaved: null } }) })
    render(<SettingsScreen />)
    const lan = section('SECOND SCREEN')
    expect(within(lan).getByText(CODE_CHANGED_NOTICE)).toHaveClass('amber')
    expect(CODE_CHANGED_NOTICE).toBe('PAIRING CODE CHANGED AFTER MANY WRONG TRIES')
    expect(within(lan).getByText(`NO NEW DEVICE CAN PAIR UNTIL ${hhmm}`)).toHaveClass('amber')
  })

  it('a rotation that could not be saved says NOT SAVED with the reason; a past cooldown shows no time', () => {
    const past = new Date(Date.now() - 60_000).toISOString()
    mockBca({ settings: settings({ lanEnabled: true }), status: status({ lanUrl: LAN_URL, pairingCode: '135790', codeRotation: { cooldownUntil: past, notSaved: 'SETTINGS NOT SAVED: EACCES' } }) })
    render(<SettingsScreen />)
    const lan = section('SECOND SCREEN')
    expect(within(lan).getByText('PAIRING CODE CHANGED — NOT SAVED: SETTINGS NOT SAVED: EACCES')).toHaveClass('amber')
    expect(within(lan).queryByText(CODE_CHANGED_NOTICE)).toBeNull()
    expect(lan).not.toHaveTextContent('NO NEW DEVICE CAN PAIR')
  })

  it('on a tablet: no code (the server sends none); ROTATE CODE and UNPAIR ALL DEVICES are the PC only', () => {
    const api = mockBca({ local: false, settings: settings({ lanEnabled: true }), status: status({ lanUrl: LAN_URL }) })
    render(<SettingsScreen />)
    const lan = section('SECOND SCREEN')
    expect(lan).toHaveTextContent(CODE_ON_PC)
    expect(within(lan).queryByRole('button', { name: 'SHOW' })).toBeNull()
    for (const name of ['ROTATE CODE', 'UNPAIR ALL DEVICES']) {
      const button = within(lan).getByRole('button', { name })
      expect(button).toBeDisabled()
      fireEvent.click(button)
    }
    expect(api.updateSettings).not.toHaveBeenCalled()
    expect(within(lan).getAllByText(CHANGE_ON_PC).length).toBeGreaterThanOrEqual(2)
  })

  it('shows the LAN failure the server reports', () => {
    mockBca({ status: status({ lanError: 'LAN enable failed: listen EADDRINUSE' }) })
    render(<SettingsScreen />)
    expect(within(section('SECOND SCREEN')).getByRole('alert')).toHaveTextContent('listen EADDRINUSE')
  })

  it('with HTTPS on, shows the device setup QR and URL (no token) without SHOW', () => {
    const setupUrl = 'http://192.168.1.20:4787/setup'
    mockBca({
      settings: settings({ lanEnabled: true }),
      status: status({ lanUrl: LAN_URL.replace('http:', 'https:'), lanHttps: { state: 'on', reason: null, setupUrl, setupQr: 'data:image/png;base64,SETUP', caName: 'BCA Local CA (1A2B3C4D)', caFingerprint: 'AB:12:CD:34:EF:56:78:90', caReplaced: false, caExpiresSoon: false } })
    })
    render(<SettingsScreen />)
    const lan = section('SECOND SCREEN')
    const setup = within(lan).getByRole('region', { name: 'DEVICE SETUP' })
    expect(setup).toHaveTextContent('INSTALL ON EACH DEVICE ONCE')
    expect(setup).toHaveTextContent('BCA Local CA (1A2B3C4D)')
    expect(setup).toHaveTextContent('AB:12:CD:34:EF:56:78:90')
    expect(setup).toHaveTextContent('COMPARE')
    expect(within(setup).queryByText(CA_REPLACED_NOTICE)).toBeNull()
    expect(setup).toHaveTextContent(setupUrl)
    expect(within(setup).getByRole('img', { name: 'Device setup QR code' })).toHaveAttribute('src', 'data:image/png;base64,SETUP')
    expect(within(lan).getByRole('button', { name: 'LAN HTTPS' })).toHaveAttribute('aria-pressed', 'true')
    expect(lan).not.toHaveTextContent('HTTPS UNAVAILABLE')
  })

  it('a replaced CA shows an amber notice until GOT IT dismisses it', async () => {
    const setupUrl = 'http://192.168.1.20:4787/setup'
    const api = mockBca({
      settings: settings({ lanEnabled: true }),
      status: status({ lanUrl: LAN_URL, lanHttps: { ...{ state: 'on', reason: null, setupUrl, setupQr: 'data:image/png;base64,SETUP', caName: 'BCA Local CA (1A2B3C4D)', caFingerprint: 'AB:12:CD:34:EF:56:78:90', caReplaced: false, caExpiresSoon: false }, caReplaced: true } })
    })
    render(<SettingsScreen />)
    const setup = within(section('SECOND SCREEN')).getByRole('region', { name: 'DEVICE SETUP' })
    expect(within(setup).getByText(CA_REPLACED_NOTICE)).toHaveClass('amber')
    fireEvent.click(within(setup).getByRole('button', { name: 'GOT IT' }))
    expect(api.updateSettings).toHaveBeenCalledWith({ dismissCaNotice: true })
    await screen.findByRole('button', { name: 'GOT IT' })
  })

  it('warns when the tablet certificate expires soon', () => {
    const setupUrl = 'http://192.168.1.20:4787/setup'
    mockBca({ settings: settings({ lanEnabled: true }), status: status({ lanUrl: LAN_URL, lanHttps: { ...{ state: 'on', reason: null, setupUrl, setupQr: 'data:image/png;base64,SETUP', caName: 'BCA Local CA (1A2B3C4D)', caFingerprint: 'AB:12:CD:34:EF:56:78:90', caReplaced: false, caExpiresSoon: false }, caExpiresSoon: true } }) })
    render(<SettingsScreen />)
    expect(within(section('SECOND SCREEN')).getByText(CA_EXPIRES_SOON_NOTICE)).toHaveClass('amber')
  })

  it('says plainly when HTTPS is unavailable and tablets use HTTP', () => {
    mockBca({
      settings: settings({ lanEnabled: true }),
      status: status({ lanUrl: LAN_URL, lanHttps: { state: 'unavailable', reason: 'THIS PC CANNOT ENCRYPT THE CERTIFICATE KEY (OS ENCRYPTION IS UNAVAILABLE)', setupUrl: null, setupQr: null, caName: null, caFingerprint: null, caReplaced: false, caExpiresSoon: false } })
    })
    render(<SettingsScreen />)
    const lan = section('SECOND SCREEN')
    const note = within(lan).getByText('HTTPS UNAVAILABLE — DEVICES USE HTTP')
    expect(note).toHaveClass('amber')
    expect(lan).toHaveTextContent('THIS PC CANNOT ENCRYPT THE CERTIFICATE KEY')
    expect(within(lan).queryByRole('region', { name: 'DEVICE SETUP' })).toBeNull()
  })

  it('the HTTPS toggle sends settings.update { lanHttps } and is hidden while LAN is off', async () => {
    const api = mockBca({ settings: settings({ lanEnabled: true }), status: status({ lanUrl: LAN_URL }) })
    const { unmount } = render(<SettingsScreen />)
    fireEvent.click(within(section('SECOND SCREEN')).getByRole('button', { name: 'LAN HTTPS' }))
    expect(api.updateSettings).toHaveBeenCalledWith({ lanHttps: false })
    await screen.findByRole('button', { name: 'LAN HTTPS' })
    unmount()
    mockBca()
    render(<SettingsScreen />)
    expect(within(section('SECOND SCREEN')).queryByRole('button', { name: 'LAN HTTPS' })).toBeNull()
  })

  describe('firewall row', () => {
    const lanOn = (fw: StatusMsg['firewall'], over: Parameters<typeof mockBca>[0] = {}): ReturnType<typeof mockBca> =>
      mockBca({ settings: settings({ lanEnabled: true }), status: status({ lanUrl: LAN_URL, firewall: fw }), ...over })

    it('allowed: a green FIREWALL · OK and no FIX', () => {
      lanOn({ state: 'allowed', profile: 'Private' })
      render(<SettingsScreen />)
      const lan = section('SECOND SCREEN')
      expect(within(lan).getByText('FIREWALL · OK')).toHaveClass('green')
      expect(within(lan).queryByRole('button', { name: 'FIX' })).toBeNull()
      expect(within(lan).queryByText('PUBLIC NETWORK')).toBeNull()
    })

    it('blocked: an amber FIREWALL · NOT OK with an amber FIX that calls fixFirewall', async () => {
      const api = lanOn({ state: 'blocked', profile: 'Private' })
      render(<SettingsScreen />)
      const lan = section('SECOND SCREEN')
      expect(within(lan).getByText('FIREWALL · NOT OK')).toHaveClass('amber')
      const fix = within(lan).getByRole('button', { name: 'FIX' })
      expect(fix).toHaveClass('amber')
      expect(fix).toBeEnabled()
      fireEvent.click(fix)
      expect(api.fixFirewall).toHaveBeenCalledTimes(1)
      await within(lan).findByRole('button', { name: 'FIX' })
    })

    it('fixing: the same label and a disabled WAITING…', () => {
      lanOn({ state: 'fixing', profile: 'Private' })
      render(<SettingsScreen />)
      const lan = section('SECOND SCREEN')
      expect(within(lan).getByText('FIREWALL · NOT OK')).toHaveClass('amber')
      expect(within(lan).getByRole('button', { name: 'WAITING…' })).toBeDisabled()
      expect(within(lan).queryByRole('button', { name: 'FIX' })).toBeNull()
    })

    it('a public network adds a muted PUBLIC NETWORK label and keeps FIREWALL · NOT OK', () => {
      lanOn({ state: 'blocked', profile: 'Public' })
      render(<SettingsScreen />)
      const lan = section('SECOND SCREEN')
      expect(within(lan).getByText('FIREWALL · NOT OK')).toBeInTheDocument()
      expect(within(lan).getByText('PUBLIC NETWORK')).toBeInTheDocument()
    })

    it('on a tablet the status shows, FIX is disabled and CHANGE ON THE PC follows', () => {
      const api = lanOn({ state: 'blocked', profile: 'Private' }, { local: false })
      render(<SettingsScreen />)
      const lan = section('SECOND SCREEN')
      expect(within(lan).getByText('FIREWALL · NOT OK')).toBeInTheDocument()
      const fix = within(lan).getByRole('button', { name: 'FIX' })
      expect(fix).toBeDisabled()
      fireEvent.click(fix)
      expect(api.fixFirewall).not.toHaveBeenCalled()
      expect(fix.closest('.fw-row')!.nextElementSibling).toHaveTextContent(CHANGE_ON_PC)
    })

    it('an unknown status (null or absent) shows no row', () => {
      lanOn(null)
      const { unmount } = render(<SettingsScreen />)
      expect(within(section('SECOND SCREEN')).queryByText(/FIREWALL/)).toBeNull()
      unmount()
      lanOn(undefined)
      render(<SettingsScreen />)
      expect(within(section('SECOND SCREEN')).queryByText(/FIREWALL/)).toBeNull()
    })

    it('LAN off shows no row even when a status is present', () => {
      mockBca({ settings: settings({ lanEnabled: false }), status: status({ firewall: { state: 'blocked', profile: 'Private' } }) })
      render(<SettingsScreen />)
      expect(within(section('SECOND SCREEN')).queryByText(/FIREWALL/)).toBeNull()
    })
  })

  it('on a tablet the HTTPS state is shown read-only: only this PC turns it on or off', () => {
    const api = mockBca({ local: false, settings: settings({ lanEnabled: true }), status: status({ lanUrl: LAN_URL }) })
    render(<SettingsScreen />)
    const lan = section('SECOND SCREEN')
    const toggle = within(lan).getByRole('button', { name: 'LAN HTTPS' })
    expect(toggle).toHaveTextContent('HTTPS · ON')
    expect(toggle).toHaveAttribute('aria-pressed', 'true')
    expect(toggle).toBeDisabled()
    fireEvent.click(toggle)
    expect(api.updateSettings).not.toHaveBeenCalled()
    expect(within(lan).getByText(LAN_HTTPS_LOCAL_ONLY)).toBeInTheDocument()
  })

  it('does not treat the expected reconnect after a LAN toggle as an error', async () => {
    const api = mockBca({ updateSettings: vi.fn().mockRejectedValue(new Error('disconnected')) })
    render(<SettingsScreen />)
    fireEvent.click(within(section('SECOND SCREEN')).getByRole('button', { name: 'LAN ACCESS' }))
    await vi.waitFor(() => expect(api.updateSettings).toHaveBeenCalled())
    await screen.findByRole('button', { name: 'LAN ACCESS' })
    expect(within(section('SECOND SCREEN')).queryByRole('alert')).toBeNull()
  })

  it('shows the ABOUT section with the version from the status message', () => {
    mockBca({ status: status({ appVersion: '4.5.6', update: { state: 'ready', version: '4.6.0', error: null } }) })
    render(<SettingsScreen />)
    expect(section('ABOUT')).toHaveTextContent('VERSION 4.5.6')
    expect(section('ABOUT')).toHaveTextContent('UPDATE READY')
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
    expect(within(nearEmpty).getByTestId('stepper-value')).toHaveValue('30')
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

describe('SCREEN READING section', () => {
  const reading = (): HTMLElement => section('SCREEN READING')
  const capture = (): HTMLElement => section('CAPTURE')

  it('keeps only the AI reading; the capture items have their own CAPTURE section, right below SHIP (Polish 3)', () => {
    mockBca()
    render(<SettingsScreen />)
    expect(within(reading()).queryByLabelText('Capture hotkey')).toBeNull()
    expect(within(reading()).queryByRole('button', { name: /STORE CAPTURES/ })).toBeNull()
    expect(within(reading()).queryByRole('button', { name: 'CALIBRATE' })).toBeNull()
    expect(within(reading()).getByRole('group', { name: 'Reader provider' })).toBeInTheDocument()
    expect(within(reading()).getByLabelText('CLAUDE API key')).toBeInTheDocument()
    expect(reading()).toHaveTextContent('KEYS ARE ENCRYPTED ON THIS PC')
    expect(within(capture()).getByRole('heading', { name: 'CAPTURE' })).toBeInTheDocument()
    expect(within(capture()).getByLabelText('Capture hotkey')).toBeInTheDocument()
    expect(within(capture()).getByRole('button', { name: /STORE CAPTURES/ })).toBeInTheDocument()
    expect(within(capture()).getByRole('button', { name: 'CALIBRATE' })).toBeInTheDocument()
    expect(section('SHIP').nextElementSibling).toBe(capture())
  })

  it('the provider control shows the saved provider and sends a reader patch', async () => {
    const api = mockBca()
    render(<SettingsScreen />)
    expect(within(reading()).getByRole('button', { name: 'CLAUDE' })).toHaveAttribute('aria-pressed', 'true')
    fireEvent.click(within(reading()).getByRole('button', { name: 'OCR ONLY' }))
    expect(api.updateSettings).toHaveBeenCalledWith({ reader: { provider: 'ocr' } })
    await within(reading()).findByRole('button', { name: 'OCR ONLY' })
  })

  it('saves model names trimmed, only when changed', async () => {
    const api = mockBca()
    render(<SettingsScreen />)
    const save = within(reading()).getByRole('button', { name: 'SAVE Claude model' })
    expect(save).toBeDisabled()
    fireEvent.change(within(reading()).getByRole('textbox', { name: 'Claude model' }), { target: { value: ' claude-haiku-5-5 ' } })
    fireEvent.click(save)
    expect(api.updateSettings).toHaveBeenCalledWith({ reader: { claudeModel: 'claude-haiku-5-5' } })
    fireEvent.change(within(reading()).getByRole('textbox', { name: 'OpenAI model' }), { target: { value: 'gpt-x' } })
    fireEvent.click(within(reading()).getByRole('button', { name: 'SAVE OpenAI model' }))
    expect(api.updateSettings).toHaveBeenCalledWith({ reader: { openaiModel: 'gpt-x' } })
    await within(reading()).findByRole('button', { name: 'SAVE OpenAI model' })
  })

  it('SET sends a Claude workspace id trimmed and empties the field; CLEAR is there only when one is set', async () => {
    const api = mockBca()
    render(<SettingsScreen />)
    expect(within(reading()).getByText('NO WORKSPACE ID')).toBeInTheDocument()
    expect(within(reading()).getByRole('button', { name: 'CLEAR CLAUDE WORKSPACE ID' })).toBeDisabled()
    const input = within(reading()).getByRole('textbox', { name: 'Claude workspace ID' }) as HTMLInputElement
    const set = within(reading()).getByRole('button', { name: 'SET CLAUDE WORKSPACE ID' })
    expect(set).toBeDisabled()
    fireEvent.change(input, { target: { value: ' wrkspc_01Test ' } })
    fireEvent.click(set)
    expect(api.updateSettings).toHaveBeenCalledWith({ reader: { claudeWorkspaceId: 'wrkspc_01Test' } })
    await waitFor(() => expect(input.value).toBe(''))
  })

  it('a set workspace id is not shown, only that it is set, and CLEAR clears it', async () => {
    const api = mockBca({ settings: settings({ reader: { ...settings().reader, claudeWorkspaceIdSet: true } }) })
    render(<SettingsScreen />)
    expect(within(reading()).getByText('WORKSPACE ID SET')).toBeInTheDocument()
    expect(within(reading()).getByRole('textbox', { name: 'Claude workspace ID' })).toHaveValue('')
    fireEvent.click(within(reading()).getByRole('button', { name: 'CLEAR CLAUDE WORKSPACE ID' }))
    expect(api.updateSettings).toHaveBeenCalledWith({ reader: { claudeWorkspaceId: null } })
    await within(reading()).findByRole('button', { name: 'CLEAR CLAUDE WORKSPACE ID' })
  })

  it('a LAN device cannot change the workspace id', () => {
    mockBca({ local: false, settings: settings({ reader: { ...settings().reader, claudeWorkspaceIdSet: true } }) })
    render(<SettingsScreen />)
    expect(within(reading()).getByRole('textbox', { name: 'Claude workspace ID' })).toBeDisabled()
    expect(within(reading()).getByRole('button', { name: 'SET CLAUDE WORKSPACE ID' })).toBeDisabled()
    expect(within(reading()).getByRole('button', { name: 'CLEAR CLAUDE WORKSPACE ID' })).toBeDisabled()
    expect(within(reading()).getByText('THE CLAUDE WORKSPACE ID CAN ONLY BE CHANGED ON THIS PC')).toBeInTheDocument()
  })

  it('SET sends the key from a password field and then empties it; the key is not shown anywhere', async () => {
    const api = mockBca()
    render(<SettingsScreen />)
    const input = within(reading()).getByLabelText('CLAUDE API key') as HTMLInputElement
    expect(input.type).toBe('password')
    const set = within(reading()).getByRole('button', { name: 'SET CLAUDE KEY' })
    expect(set).toBeDisabled()
    fireEvent.change(input, { target: { value: ' sk-ant-secret ' } })
    fireEvent.click(set)
    expect(api.updateSettings).toHaveBeenCalledWith({ setKey: { provider: 'claude', key: 'sk-ant-secret' } })
    await waitFor(() => expect(input.value).toBe(''))
    expect(reading()).not.toHaveTextContent('sk-ant-secret')
  })

  it('keeps the typed key and shows the error when SET is rejected', async () => {
    mockBca({ updateSettings: vi.fn().mockRejectedValue(new Error('KEY NOT SAVED: this PC cannot encrypt secrets')) })
    render(<SettingsScreen />)
    const input = within(reading()).getByLabelText('OPENAI API key') as HTMLInputElement
    fireEvent.change(input, { target: { value: 'sk-x' } })
    fireEvent.click(within(reading()).getByRole('button', { name: 'SET OPENAI KEY' }))
    expect(await within(reading()).findByRole('alert')).toHaveTextContent('KEY NOT SAVED')
    expect(input.value).toBe('sk-x')
  })

  it('shows where each key comes from; CLEAR is only for an in-app key and sends clearKey', async () => {
    const api = mockBca({ status: status({ keys: { claude: 'app', openai: 'env' } }) })
    render(<SettingsScreen />)
    expect(reading()).toHaveTextContent('KEY SET · IN APP')
    expect(reading()).toHaveTextContent('KEY SET · ENVIRONMENT')
    expect(within(reading()).getByRole('button', { name: 'CLEAR OPENAI KEY' })).toBeDisabled()
    fireEvent.click(within(reading()).getByRole('button', { name: 'CLEAR CLAUDE KEY' }))
    expect(api.updateSettings).toHaveBeenCalledWith({ clearKey: 'claude' })
    await within(reading()).findByRole('button', { name: 'CLEAR CLAUDE KEY' })
  })

  it('says NO KEY when there is none', () => {
    mockBca()
    render(<SettingsScreen />)
    expect(reading()).toHaveTextContent('NO KEY')
    expect(within(reading()).getByRole('button', { name: 'CLEAR CLAUDE KEY' })).toBeDisabled()
  })

  it('lists the taught box sizes with FORGET per size and FORGET ALL, on this PC only', async () => {
    const api = mockBca({ status: status({ taughtSizes: { 16: 2, 32: 1 } }) })
    const { unmount } = render(<SettingsScreen />)
    const taught = within(capture()).getByRole('group', { name: 'TAUGHT BOX SIZES' })
    expect(taught).toHaveTextContent('16 SCU · 2')
    expect(taught).toHaveTextContent('32 SCU · 1')
    fireEvent.click(within(taught).getByRole('button', { name: 'FORGET 16 SCU' }))
    await waitFor(() => expect(api.forgetFreight).toHaveBeenCalledWith(16))
    fireEvent.click(within(taught).getByRole('button', { name: 'FORGET ALL' }))
    await waitFor(() => expect(api.forgetFreight).toHaveBeenCalledWith(null))
    unmount()
    mockBca({ local: false, status: status({ taughtSizes: { 16: 2 } }) })
    render(<SettingsScreen />)
    expect(within(within(capture()).getByRole('group', { name: 'TAUGHT BOX SIZES' })).getByRole('button', { name: 'FORGET ALL' })).toBeDisabled()
  })

  it('says when no box size is taught', () => {
    mockBca()
    render(<SettingsScreen />)
    expect(within(capture()).getByRole('group', { name: 'TAUGHT BOX SIZES' })).toHaveTextContent('NONE TAUGHT YET')
  })

  it('REPORTED READS · 2; OPEN FOLDER disabled on a tablet', async () => {
    const pc = mockBca({ status: status({ reportedReads: ['r1', 'r2'] }), openCapturesFolder: vi.fn().mockResolvedValue({ ok: true }) })
    const { unmount } = render(<SettingsScreen />)
    expect(within(capture()).getByText('REPORTED READS · 2')).toBeInTheDocument()
    fireEvent.click(within(capture()).getByRole('button', { name: 'OPEN FOLDER' }))
    await waitFor(() => expect(pc.openCapturesFolder).toHaveBeenCalledTimes(1))
    unmount()
    mockBca({ local: false, status: status({ reportedReads: ['r1', 'r2'] }) })
    render(<SettingsScreen />)
    expect(within(capture()).getByRole('button', { name: 'OPEN FOLDER' })).toBeDisabled()
    expect(within(capture()).getByText(CHANGE_ON_PC)).toBeInTheDocument()
  })

  it('REPORTED READS · 0 when none was reported', () => {
    mockBca()
    render(<SettingsScreen />)
    expect(within(capture()).getByText('REPORTED READS · 0')).toBeInTheDocument()
  })

  it('saves the recorded capture hotkey and toggles storeCaptures', async () => {
    const api = mockBca()
    render(<SettingsScreen />)
    const field = within(capture()).getByRole('textbox', { name: 'Capture hotkey' })
    fireEvent.click(field)
    fireEvent.keyDown(field, { code: 'F8', key: 'F8' })
    fireEvent.click(within(capture()).getByRole('button', { name: 'SAVE Capture hotkey' }))
    expect(api.updateSettings).toHaveBeenCalledWith({ capture: { hotkey: 'F8' } })
    const store = within(capture()).getByRole('button', { name: 'STORE CAPTURES · ON' })
    await waitFor(() => expect(store).toBeEnabled()) // one request at a time
    fireEvent.click(store)
    expect(api.updateSettings).toHaveBeenCalledWith({ capture: { storeCaptures: false } })
    await waitFor(() => expect(store).toBeEnabled())
  })

  it('toggles AUTO-ADD CLEAN SCANS on this PC; a tablet sees it disabled', async () => {
    const api = mockBca()
    const { unmount } = render(<SettingsScreen />)
    const toggle = screen.getByRole('button', { name: 'AUTO-ADD CLEAN SCANS · ON' })
    await waitFor(() => expect(toggle).toBeEnabled())
    fireEvent.click(toggle)
    expect(api.updateSettings).toHaveBeenCalledWith({ capture: { autoAddClean: false } })
    await waitFor(() => expect(toggle).toBeEnabled())
    unmount()

    const lan = mockBca({ local: false })
    render(<SettingsScreen />)
    const disabled = screen.getByRole('button', { name: 'AUTO-ADD CLEAN SCANS · ON' })
    expect(disabled).toBeDisabled()
    fireEvent.click(disabled)
    expect(lan.updateSettings).not.toHaveBeenCalled()
  })

  it.each([
    ['AUTO-SCAN ON CONTRACT ACCEPT', 'autoScanOnAccept', 'capture.autoScan'],
    ['CAPTURE SOUND', 'shutterSound', 'capture.sound']
  ] as const)('toggles %s on this PC with its tip; a tablet sees it disabled', async (label, key, help) => {
    const api = mockBca()
    const { unmount } = render(<SettingsScreen />)
    const toggle = within(capture()).getByRole('button', { name: `${label} · ON` })
    expect(toggle).toHaveAttribute('aria-pressed', 'true')
    expect(toggle.closest(`[data-help="${help}"]`)).not.toBeNull()
    await waitFor(() => expect(toggle).toBeEnabled())
    fireEvent.click(toggle)
    expect(api.updateSettings).toHaveBeenCalledWith({ capture: { [key]: false } })
    await waitFor(() => expect(toggle).toBeEnabled())
    unmount()

    mockBca({ settings: settings({ capture: { ...settings().capture, [key]: false } }) })
    const { unmount: unmountOff } = render(<SettingsScreen />)
    expect(within(capture()).getByRole('button', { name: `${label} · OFF` })).toHaveAttribute('aria-pressed', 'false')
    unmountOff()

    const lan = mockBca({ local: false })
    render(<SettingsScreen />)
    const disabled = within(capture()).getByRole('button', { name: `${label} · ON` })
    expect(disabled).toBeDisabled()
    fireEvent.click(disabled)
    expect(lan.updateSettings).not.toHaveBeenCalled()
  })

  it('an unreadable stored key shows an amber notice and can be cleared or set again', async () => {
    const api = mockBca({ status: status({ keys: { claude: 'none', openai: 'none' }, keysUnreadable: { claude: true, openai: false } }) })
    render(<SettingsScreen />)
    expect(reading()).toHaveTextContent("KEY CAN'T BE READ ON THIS PC — SET IT AGAIN")
    const clear = within(reading()).getByRole('button', { name: 'CLEAR CLAUDE KEY' })
    expect(clear).toBeEnabled()
    fireEvent.click(clear)
    expect(api.updateSettings).toHaveBeenCalledWith({ clearKey: 'claude' })
    await waitFor(() => expect(clear).toBeEnabled())
  })

  it('shows an environment key as the source even when the stored one is unreadable', () => {
    mockBca({ status: status({ keys: { claude: 'env', openai: 'none' }, keysUnreadable: { claude: true, openai: false } }) })
    render(<SettingsScreen />)
    expect(reading()).toHaveTextContent('KEY SET · ENVIRONMENT')
    expect(reading()).toHaveTextContent("KEY CAN'T BE READ ON THIS PC")
  })

  it('on a LAN device the key fields are disabled with a note, status still shows', () => {
    mockBca({ local: false, status: status({ keys: { claude: 'app', openai: 'none' } }) })
    render(<SettingsScreen />)
    expect(reading()).toHaveTextContent('KEY SET · IN APP')
    expect(reading()).toHaveTextContent('API KEYS CAN ONLY BE CHANGED ON THIS PC')
    expect(within(reading()).getByLabelText('CLAUDE API key')).toBeDisabled()
    expect(within(reading()).getByRole('button', { name: 'SET CLAUDE KEY' })).toBeDisabled()
    expect(within(reading()).getByRole('button', { name: 'CLEAR CLAUDE KEY' })).toBeDisabled()
  })

  it('the key field asks password managers to stay out', () => {
    mockBca()
    render(<SettingsScreen />)
    const input = within(reading()).getByLabelText('CLAUDE API key')
    expect(input).toHaveAttribute('autocomplete', 'new-password')
    expect(input).toHaveAttribute('data-lpignore', 'true')
    expect(input).toHaveAttribute('data-1p-ignore', 'true')
  })

  it('CALIBRATE calls onCalibrate', () => {
    mockBca()
    const onCalibrate = vi.fn()
    render(<SettingsScreen onCalibrate={onCalibrate} />)
    fireEvent.click(within(capture()).getByRole('button', { name: 'CALIBRATE' }))
    expect(onCalibrate).toHaveBeenCalledTimes(1)
  })
})

describe('CAPTURE HOTKEY records the next key combination (Polish 3)', () => {
  const capture = (): HTMLElement => section('CAPTURE')
  const field = (): HTMLElement => within(capture()).getByRole('textbox', { name: 'Capture hotkey' })
  const save = (): HTMLElement => within(capture()).getByRole('button', { name: 'SAVE Capture hotkey' })
  const PROMPT = 'PRESS KEYS… (ESC TO CANCEL)'

  it('a click asks for keys in cyan; Ctrl+Shift+C is recorded as Ctrl+Shift+C and saved by SAVE', () => {
    const api = mockBca()
    render(<SettingsScreen />)
    expect(field()).toHaveValue('Ctrl+Shift+F9')
    expect(field()).toHaveAttribute('readonly')
    fireEvent.click(field())
    expect(field()).toHaveValue('')
    expect(field()).toHaveAttribute('placeholder', PROMPT)
    expect(field()).toHaveClass('recording')
    fireEvent.keyDown(field(), { code: 'KeyC', key: 'C', ctrlKey: true, shiftKey: true })
    expect(field()).toHaveValue('Ctrl+Shift+C')
    expect(field()).not.toHaveClass('recording')
    fireEvent.click(save())
    expect(api.updateSettings).toHaveBeenCalledWith({ capture: { hotkey: 'Ctrl+Shift+C' } })
  })

  it('focusing the field (the keyboard) starts recording too', () => {
    mockBca()
    render(<SettingsScreen />)
    fireEvent.focus(field())
    expect(field()).toHaveAttribute('placeholder', PROMPT)
  })

  it('a modifier alone keeps waiting', () => {
    mockBca()
    render(<SettingsScreen />)
    fireEvent.click(field())
    fireEvent.keyDown(field(), { code: 'ControlLeft', key: 'Control', ctrlKey: true })
    fireEvent.keyDown(field(), { code: 'ShiftLeft', key: 'Shift', ctrlKey: true, shiftKey: true })
    expect(field()).toHaveClass('recording')
    expect(field()).toHaveValue('')
  })

  it('Esc cancels and restores the previous value', () => {
    mockBca()
    render(<SettingsScreen />)
    fireEvent.click(field())
    fireEvent.keyDown(field(), { code: 'Escape', key: 'Escape' })
    expect(field()).toHaveValue('Ctrl+Shift+F9')
    expect(field()).not.toHaveClass('recording')
    expect(save()).toBeDisabled()
  })

  it('a bare letter is refused in amber and not accepted; recording goes on', () => {
    mockBca()
    render(<SettingsScreen />)
    fireEvent.click(field())
    fireEvent.keyDown(field(), { code: 'KeyC', key: 'c' })
    const why = within(capture()).getByText('ADD CTRL, ALT OR SHIFT · ONLY AN F-KEY WORKS ALONE')
    expect(why).toHaveClass('amber')
    expect(field()).toHaveClass('recording')
    expect(save()).toBeDisabled()
    // the next good combination clears the reason
    fireEvent.keyDown(field(), { code: 'KeyC', key: 'c', altKey: true })
    expect(field()).toHaveValue('Alt+C')
    expect(within(capture()).queryByText(/ONLY AN F-KEY/)).toBeNull()
  })

  it('Tab and Shift+Tab move on as usual: recording stops, the value stays, nothing is recorded', () => {
    mockBca()
    render(<SettingsScreen />)
    for (const shiftKey of [false, true]) {
      fireEvent.focus(field())
      expect(field()).toHaveClass('recording')
      // fireEvent returns false when the default (moving focus) was prevented
      expect(fireEvent.keyDown(field(), { code: 'Tab', key: 'Tab', shiftKey })).toBe(true)
      expect(field()).not.toHaveClass('recording')
      expect(field()).toHaveValue('Ctrl+Shift+F9')
      expect(within(capture()).queryByText(/ONLY AN F-KEY/)).toBeNull()
    }
  })

  it('an F-key alone is accepted', () => {
    mockBca()
    render(<SettingsScreen />)
    fireEvent.click(field())
    fireEvent.keyDown(field(), { code: 'F5', key: 'F5' })
    expect(field()).toHaveValue('F5')
    expect(save()).toBeEnabled()
  })

  it('Backspace clears the field (nothing to save until a new one is recorded)', () => {
    mockBca()
    render(<SettingsScreen />)
    fireEvent.click(field())
    fireEvent.keyDown(field(), { code: 'Backspace', key: 'Backspace' })
    expect(field()).toHaveValue('')
    expect(save()).toBeDisabled()
  })

  it('on a tablet the field is disabled, records nothing, and says CHANGE ON THE PC', () => {
    mockBca({ local: false })
    render(<SettingsScreen />)
    expect(field()).toBeDisabled()
    fireEvent.click(field())
    fireEvent.keyDown(field(), { code: 'F5', key: 'F5' })
    expect(field()).toHaveValue('Ctrl+Shift+F9')
    expect(field()).not.toHaveClass('recording')
    expect(within(capture()).getByText(CHANGE_ON_PC)).toBeInTheDocument()
  })
})

describe('OVERLAY section', () => {
  const overlay = (): HTMLElement => section('OVERLAY')
  const NOTE = 'THE GAME MUST RUN IN BORDERLESS WINDOWED MODE. THE GAME ALSO RECEIVES THESE KEYS: PICK KEYS IT DOES NOT USE.'

  it('shows the OVERLAY section and patches the toggle', async () => {
    const api = mockBca()
    render(<SettingsScreen />)
    expect(within(overlay()).getByText(NOTE)).toBeInTheDocument()
    for (const [label, key] of [['EDIT MODE', 'F6'], ['PREVIOUS STEP', 'F7'], ['NEXT STEP', 'F8'], ['HIDE / SHOW', 'F9']]) {
      expect(within(overlay()).getByText(label)).toBeInTheDocument()
      expect(within(overlay()).getByRole('textbox', { name: label })).toHaveValue(key)
    }
    const toggle = within(overlay()).getByRole('button', { name: 'IN-GAME OVERLAY · OFF' })
    expect(toggle).toHaveAttribute('aria-pressed', 'false')
    fireEvent.click(toggle)
    expect(api.updateSettings).toHaveBeenCalledWith({ overlay: { enabled: true } })
    await waitFor(() => expect(toggle).toBeEnabled())
  })

  it('records an overlay hotkey', async () => {
    const api = mockBca()
    render(<SettingsScreen />)
    const field = within(overlay()).getByRole('textbox', { name: 'NEXT STEP' })
    fireEvent.click(field)
    fireEvent.keyDown(field, { code: 'F10', key: 'F10' })
    expect(field).toHaveValue('F10')
    fireEvent.click(within(overlay()).getByRole('button', { name: 'SAVE NEXT STEP' }))
    expect(api.updateSettings).toHaveBeenCalledWith({ overlay: { hotkeys: { next: 'F10' } } })
    await waitFor(() => expect(within(overlay()).getByRole('button', { name: 'SAVE NEXT STEP' })).toBeEnabled())
    // the capture hotkey keeps its own name
    expect(within(section('CAPTURE')).getByRole('textbox', { name: 'Capture hotkey' })).toBeInTheDocument()
  })

  it('a refused hotkey shows its error under the row', async () => {
    mockBca({ updateSettings: vi.fn().mockRejectedValue(new Error('HOTKEY ALREADY USED: F7')) })
    render(<SettingsScreen />)
    const field = within(overlay()).getByRole('textbox', { name: 'NEXT STEP' })
    fireEvent.click(field)
    fireEvent.keyDown(field, { code: 'F7', key: 'F7' })
    fireEvent.click(within(overlay()).getByRole('button', { name: 'SAVE NEXT STEP' }))
    const error = await within(overlay()).findByRole('alert')
    expect(error).toHaveTextContent('HOTKEY ALREADY USED: F7')
    // under the NEXT STEP row, before the HIDE / SHOW row
    const hide = within(overlay()).getByRole('textbox', { name: 'HIDE / SHOW' })
    expect(field.compareDocumentPosition(error) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(error.compareDocumentPosition(hide) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('on a tablet the overlay settings are shown read-only with CHANGE ON THE PC', () => {
    const api = mockBca({ local: false, settings: settings({ overlay: { ...settings().overlay, enabled: true } }) })
    render(<SettingsScreen />)
    const toggle = within(overlay()).getByRole('button', { name: 'IN-GAME OVERLAY · ON' })
    expect(toggle).toBeDisabled()
    fireEvent.click(toggle)
    for (const label of ['EDIT MODE', 'PREVIOUS STEP', 'NEXT STEP', 'HIDE / SHOW']) {
      expect(within(overlay()).getByRole('textbox', { name: label })).toBeDisabled()
      expect(within(overlay()).getByRole('button', { name: `SAVE ${label}` })).toBeDisabled()
    }
    expect(within(overlay()).getByText(CHANGE_ON_PC)).toBeInTheDocument()
    expect(api.updateSettings).not.toHaveBeenCalled()
  })
})

describe('SettingsScreen: settings only this PC changes (M2, I2)', () => {
  const reading = (): HTMLElement => section('SCREEN READING')
  const capture = (): HTMLElement => section('CAPTURE')

  it('on a tablet the log, reader and capture settings are shown read-only with CHANGE ON THE PC', () => {
    const api = mockBca({ local: false, settings: settings({ logPath: 'C:\SC\LIVE\Game.log' }) })
    render(<SettingsScreen />)
    const log = section('LOG')
    for (const b of within(log).getAllByRole('button', { name: /LIVE|PTU/ })) expect(b).toBeDisabled()
    expect(within(log).getByLabelText('Manual log path')).toBeDisabled()
    expect(within(log).getByRole('button', { name: 'USE PATH' })).toBeDisabled()
    expect(within(log).getByRole('button', { name: 'RESYNC LOG' })).toBeEnabled() // resync changes no setting
    expect(within(log).getByText(CHANGE_ON_PC)).toBeInTheDocument()

    for (const b of within(within(reading()).getByRole('group', { name: 'Reader provider' })).getAllByRole('button')) expect(b).toBeDisabled()
    for (const label of ['Claude model', 'OpenAI model']) {
      expect(within(reading()).getByLabelText(label)).toBeDisabled()
      expect(within(reading()).getByRole('button', { name: `SAVE ${label}` })).toBeDisabled()
    }
    expect(within(reading()).getAllByText(CHANGE_ON_PC).length).toBeGreaterThan(0)
    expect(within(capture()).getByLabelText('Capture hotkey')).toBeDisabled()
    expect(within(capture()).getByRole('button', { name: 'SAVE Capture hotkey' })).toBeDisabled()
    expect(within(capture()).getByLabelText('Capture hotkey')).toHaveValue('Ctrl+Shift+F9') // still shown
    expect(within(capture()).getByRole('button', { name: /STORE CAPTURES/ })).toBeDisabled()
    // CALIBRATE still opens the calibration screen, which tells a tablet to calibrate on the PC
    expect(within(capture()).getAllByText(CHANGE_ON_PC).length).toBeGreaterThan(0)
    fireEvent.click(within(capture()).getByRole('button', { name: /STORE CAPTURES/ }))
    expect(api.updateSettings).not.toHaveBeenCalled()
  })

  it('on this PC the LAN port can be changed', async () => {
    const api = mockBca()
    render(<SettingsScreen />)
    const lan = section('SECOND SCREEN')
    const input = within(lan).getByLabelText('LAN port')
    expect(input).toHaveValue('4787')
    expect(within(lan).getByRole('button', { name: 'SET LAN PORT' })).toBeDisabled() // unchanged
    fireEvent.change(input, { target: { value: '4790' } })
    fireEvent.click(within(lan).getByRole('button', { name: 'SET LAN PORT' }))
    await vi.waitFor(() => expect(api.updateSettings).toHaveBeenCalledWith({ lanPort: 4790 }))
    fireEvent.change(input, { target: { value: '70000' } })
    expect(within(lan).getByRole('button', { name: 'SET LAN PORT' })).toBeDisabled()
  })

  it('a busy port is said in plain words in the LAN section', () => {
    mockBca({ settings: settings({ lanEnabled: true }), status: status({ lanError: 'PORT 4787 IS IN USE — CHOOSE ANOTHER' }) })
    render(<SettingsScreen />)
    expect(within(section('SECOND SCREEN')).getByRole('alert')).toHaveTextContent('PORT 4787 IS IN USE — CHOOSE ANOTHER')
  })

  it('the busy port is persistent status: no DISMISS, and it stays past the error time while the server reports it (CF-R11)', () => {
    vi.useFakeTimers()
    try {
      mockBca({ settings: settings({ lanEnabled: true }), status: status({ lanError: 'PORT 4787 IS IN USE — CHOOSE ANOTHER' }) })
      render(<SettingsScreen />)
      const lan = section('SECOND SCREEN')
      expect(within(lan).getByRole('alert')).toHaveTextContent('PORT 4787 IS IN USE — CHOOSE ANOTHER')
      expect(within(lan).queryByRole('button', { name: 'DISMISS' })).toBeNull()
      act(() => vi.advanceTimersByTime(ERROR_BANNER_MS + 1000))
      expect(within(lan).getByRole('alert')).toHaveTextContent('PORT 4787 IS IN USE — CHOOSE ANOTHER')
    } finally {
      vi.useRealTimers()
    }
  })

  it('ABOUT › CHECK FOR UPDATES sends update.check on this PC; a tablet sees it disabled with CHANGE ON THE PC', async () => {
    const api = mockBca({ status: status({ update: { state: 'none', version: null, error: null } }) })
    const { unmount } = render(<SettingsScreen />)
    fireEvent.click(within(section('ABOUT')).getByRole('button', { name: 'CHECK FOR UPDATES' }))
    await vi.waitFor(() => expect(api.checkForUpdate).toHaveBeenCalledTimes(1))
    unmount()
    const tablet = mockBca({ local: false, status: status({ update: { state: 'none', version: null, error: null } }) })
    render(<SettingsScreen />)
    const about = section('ABOUT')
    expect(within(about).getByRole('button', { name: 'CHECK FOR UPDATES' })).toBeDisabled()
    expect(within(about).getByText(CHANGE_ON_PC)).toBeInTheDocument()
    expect(tablet.checkForUpdate).not.toHaveBeenCalled()
  })

  it('on a tablet the LAN port is shown read-only', () => {
    mockBca({ local: false })
    render(<SettingsScreen />)
    const lan = section('SECOND SCREEN')
    expect(within(lan).getByLabelText('LAN port')).toBeDisabled()
    expect(within(lan).getByLabelText('LAN port')).toHaveValue('4787')
    expect(within(lan).getByRole('button', { name: 'SET LAN PORT' })).toBeDisabled()
    expect(within(lan).getByText(CHANGE_ON_PC)).toBeInTheDocument()
  })
})

describe('SHIP → CALIBRATE HOLOGRAM (Polish 2 §3)', () => {
  const entry = { slug: 'drak-ironclad', verified: false, model: { scale: 1, rotation: [0, 0, 0], offset: [0, 0, 0] }, grids: {} }
  const fetchMock = vi.fn<typeof fetch>()
  beforeEach(() => {
    fetchMock.mockReset()
    fetchMock.mockImplementation(async () => Response.json({ ships: { 'Drake Ironclad': entry }, overridden: [] }))
    vi.stubGlobal('fetch', fetchMock)
  })
  afterEach(() => vi.unstubAllGlobals())

  it('on this PC, a calibrated selected ship offers the tool', async () => {
    mockBca({}, { shipName: 'Drake Ironclad' })
    const open = vi.fn()
    render(<SettingsScreen onCalibrateHologram={open} />)
    fireEvent.click(await within(section('SHIP')).findByRole('button', { name: 'CALIBRATE HOLOGRAM' }))
    expect(open).toHaveBeenCalledTimes(1)
  })

  it('also for a ship whose hologram is estimated (a model, no calibration): the tool starts from the estimate', async () => {
    fetchMock.mockImplementation(async () => Response.json({ ships: {}, overridden: [], models: { 'Drake Caterpillar': 'drak-caterpillar' } }))
    mockBca({}, { shipName: 'Drake Caterpillar' })
    render(<SettingsScreen onCalibrateHologram={() => {}} />)
    expect(await within(section('SHIP')).findByRole('button', { name: 'CALIBRATE HOLOGRAM' })).toBeInTheDocument()
  })

  it('never for a ship without a hologram, nor on a LAN device (which never asks for the calibration)', async () => {
    mockBca({}, { shipName: 'Drake Caterpillar' })
    const { unmount } = render(<SettingsScreen onCalibrateHologram={() => {}} />)
    await act(async () => {})
    expect(screen.queryByRole('button', { name: 'CALIBRATE HOLOGRAM' })).toBeNull()
    unmount()
    fetchMock.mockClear()
    mockBca({ local: false }, { shipName: 'Drake Ironclad' })
    render(<SettingsScreen onCalibrateHologram={() => {}} />)
    await act(async () => {})
    expect(screen.queryByRole('button', { name: 'CALIBRATE HOLOGRAM' })).toBeNull()
    expect(fetchMock).not.toHaveBeenCalled()
  })
})

describe('THIS DEVICE · HTTP', () => {
  const on = { state: 'on', reason: null, setupUrl: 'http://192.168.1.20:4787/setup', setupQr: null, caName: null, caFingerprint: null, caReplaced: false, caExpiresSoon: false } as const
  it('shows with INSTALL CERTIFICATE on a non-PC device over http with HTTPS on, and only then', () => {
    mockBca({ local: false, settings: settings({ lanEnabled: true }), status: status({ lanUrl: LAN_URL, lanHttps: on }) })
    const { unmount } = render(<SettingsScreen />)
    const lan = section('SECOND SCREEN')
    expect(lan).toHaveTextContent('THIS DEVICE · HTTP')
    const link = within(lan).getByRole('link', { name: 'INSTALL CERTIFICATE' })
    expect(link).toHaveAttribute('href', '/setup')
    expect(link).toHaveClass('touch-target')
    unmount()
    mockBca({ local: true, settings: settings({ lanEnabled: true }), status: status({ lanUrl: LAN_URL, lanHttps: on }) })
    render(<SettingsScreen />)
    expect(section('SECOND SCREEN')).not.toHaveTextContent('THIS DEVICE')
  })
  it('is hidden with HTTPS off', () => {
    mockBca({ local: false, settings: settings({ lanEnabled: true }), status: status({ lanUrl: LAN_URL }) })
    render(<SettingsScreen />)
    expect(section('SECOND SCREEN')).not.toHaveTextContent('THIS DEVICE')
  })
})
