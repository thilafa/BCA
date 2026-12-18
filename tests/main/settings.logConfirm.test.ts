// Polish 2 §1: CONFIRM STOPS FROM THE GAME LOG: ASK | AUTOMATIC (default ASK).
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createDefaultSettings, loadSettings, type Settings } from '../../src/main/settings'
import { createSettingsController } from '../../src/main/settingsController'

let dir = ''
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'bca-settings-log-'))
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

const deps = () => ({
  save: vi.fn<(s: Settings) => Promise<void>>(async () => {}),
  setCosts: vi.fn(),
  restartLog: vi.fn(),
  restartServer: vi.fn(async () => {}),
  captureChanged: vi.fn(),
  overlayChanged: vi.fn(),
  flightChanged: vi.fn(),
  setKey: vi.fn(async () => {}),
  clearKey: vi.fn(async () => {}),
  setPassphrase: vi.fn(async () => {}),
  clearPassphrase: vi.fn(async () => {}),
  broadcastStatus: vi.fn()
})

describe('logConfirm setting', () => {
  it('defaults to ask', () => {
    expect(createDefaultSettings().logConfirm).toBe('ask')
    expect(loadSettings(join(dir, 'missing.json')).logConfirm).toBe('ask')
  })

  it('keeps a saved automatic and reads anything else as ask', () => {
    const file = join(dir, 'settings.json')
    writeFileSync(file, JSON.stringify({ logConfirm: 'automatic', lan: { token: 't', code: '123456' } }))
    expect(loadSettings(file).logConfirm).toBe('automatic')
    writeFileSync(file, JSON.stringify({ logConfirm: 'always', lan: { token: 't', code: '123456' } }))
    expect(loadSettings(file).logConfirm).toBe('ask')
  })

  it('a patch saves it; an invalid value changes nothing', async () => {
    const d = deps()
    const controller = createSettingsController(createDefaultSettings(), d)
    await controller.apply({ logConfirm: 'automatic' })
    expect(controller.settings.logConfirm).toBe('automatic')
    expect(d.save).toHaveBeenCalledWith(expect.objectContaining({ logConfirm: 'automatic' }))
    expect(d.restartLog).not.toHaveBeenCalled()
    await expect(controller.apply({ logConfirm: 'sometimes' as never })).rejects.toThrow(/logConfirm/)
    expect(controller.settings.logConfirm).toBe('automatic')
  })
})
