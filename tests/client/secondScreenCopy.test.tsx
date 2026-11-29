import { beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import type { Ship } from '@core/data/reference'
import { DEFAULT_COSTS } from '@core/plan/travel'
import type { PublicSettings } from '@shared/protocol'
import { SettingsScreen } from '../../src/client/screens/SettingsScreen'
import { useBca } from '../../src/client/BcaProvider'
import type { StatusMsg } from '../../src/client/connection'
import { HELP } from '../../src/client/help/helpText'
import { setupPage } from '../../src/main/setupPage'
import { pairingPage } from '../../src/main/pairingPage'
import { bcaApi } from './bcaFixtures'

vi.mock('../../src/client/BcaProvider', () => ({ useBca: vi.fn() }))

const SHIPS: Ship[] = [{ name: 'MISC Hull A', scu: 64, containerSizes: [1, 2, 4, 8, 16] }]

const settings: PublicSettings = {
  logPath: null,
  channel: 'LIVE',
  costs: { ...DEFAULT_COSTS },
  lanEnabled: true,
  lanHttps: true,
  lanPort: 4787,
  capture: { displayId: null, crop: null, freightCrop: null, hotkey: 'Ctrl+Shift+F9', storeCaptures: true, autoAddClean: true },
  reader: { provider: 'claude', claudeModel: 'claude-opus-5-5', claudeWorkspaceIdSet: false, openaiModel: null },
  logConfirm: 'ask'
}

const status: StatusMsg = {
  type: 'status',
  log: { connected: true, path: 'C:\SC\LIVE\Game.log' },
  lanUrl: 'https://192.168.1.2:4787/',
  pairingCode: '482913',
  lanQr: 'data:x',
  codeRotation: null,
  lanError: null,
  lanHttps: {
    state: 'on',
    reason: null,
    setupUrl: 'http://192.168.1.2:4787/setup',
    setupQr: 'data:x',
    caName: 'BCA Local CA (1)',
    caFingerprint: 'AB',
    caReplaced: true,
    caExpiresSoon: true
  },
  hotkeyError: null,
  keys: { claude: 'none', openai: 'none' },
  keysUnreadable: { claude: false, openai: false },
  update: { state: 'disabled', version: null, error: null },
  appVersion: '0.1.0',
  stateError: null,
  warnings: [],
  installs: [{ channel: 'LIVE', logPath: 'C:\SC\LIVE\Game.log' }]
}

const DEVICE_NAMES = /\b(tablet|ipad|iphone|fire|silk|android|chrome|safari)\b/i

beforeEach(() => vi.mocked(useBca).mockReset())

describe('second-screen copy', () => {
  it('Settings second-screen section names no tablet', () => {
    vi.mocked(useBca).mockReturnValue(bcaApi({ ships: SHIPS, settings, status, local: true }))
    render(<SettingsScreen />)
    expect(screen.getByRole('region', { name: 'SECOND SCREEN' })).toBeInTheDocument()
    expect(screen.getByText('DEVICE SETUP')).toBeInTheDocument()
    expect(document.body.textContent).not.toMatch(/tablet/i)
  })

  it('help catalog names no tablet', () => {
    const all = Object.values(HELP)
      .map((h) => `${h.title} ${h.body} ${h.meta ?? ''}`)
      .join('\n')
    expect(all).not.toMatch(/tablet/i)
    expect(HELP['lan.section'].title).toBe('SECOND SCREEN')
  })

  it('setup and pairing pages name no device', () => {
    const setup = setupPage('192.168.1.2:4787', 'BCA Local CA (1)', 'AB')
    expect(setup).not.toMatch(DEVICE_NAMES)
    expect(setup).toContain('Settings › Second screen')
    expect(pairingPage()).not.toMatch(DEVICE_NAMES)
  })
})
