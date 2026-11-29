import { describe, expect, it } from 'vitest'
import { pairingPage } from '../../src/main/pairingPage'
import { setupPage } from '../../src/main/setupPage'

const DEVICE_NAMES = /\b(tablet|ipad|iphone|fire|silk|android|chrome|safari)\b/i

describe('second-screen copy', () => {
  it('setup and pairing pages name no device', () => {
    const setup = setupPage('192.168.1.2:4787', 'BCA Local CA (1)', 'AB')
    expect(setup).not.toMatch(DEVICE_NAMES)
    expect(setup).toContain('Settings › Second screen')
    expect(pairingPage()).not.toMatch(DEVICE_NAMES)
  })
})
