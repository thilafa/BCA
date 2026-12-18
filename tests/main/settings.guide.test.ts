// First-run guide: guide.shown is saved once the guide has opened by itself.
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createDefaultSettings, loadSettings, type Settings } from '../../src/main/settings'
import { createSettingsController } from '../../src/main/settingsController'

let dir = ''
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'bca-settings-guide-'))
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

describe('guide.shown setting', () => {
  it('defaults to not shown', () => {
    expect(createDefaultSettings().guide).toEqual({ shown: false })
    expect(loadSettings(join(dir, 'missing.json')).guide.shown).toBe(false)
  })

  it('keeps a saved true and reads anything else as false', () => {
    const file = join(dir, 'settings.json')
    const lan = { token: 't', code: '123456' }
    writeFileSync(file, JSON.stringify({ guide: { shown: true }, lan }))
    expect(loadSettings(file).guide.shown).toBe(true)
    writeFileSync(file, JSON.stringify({ guide: { shown: 'yes' }, lan }))
    expect(loadSettings(file).guide.shown).toBe(false)
    writeFileSync(file, JSON.stringify({ guide: 3, lan }))
    expect(loadSettings(file).guide.shown).toBe(false)
  })

  it('a patch saves it without restarting anything', async () => {
    const d = deps()
    const controller = createSettingsController(createDefaultSettings(), d)
    await controller.apply({ guideShown: true })
    expect(controller.settings.guide.shown).toBe(true)
    expect(d.save).toHaveBeenCalledWith(expect.objectContaining({ guide: { shown: true } }))
    expect(d.restartLog).not.toHaveBeenCalled()
    expect(d.restartServer).not.toHaveBeenCalled()
  })

  it('applying it again changes nothing and does not save again', async () => {
    const d = deps()
    const controller = createSettingsController(createDefaultSettings(), d)
    await controller.apply({ guideShown: true })
    await controller.apply({ guideShown: true })
    expect(d.save).toHaveBeenCalledTimes(1)
    expect(controller.settings.guide.shown).toBe(true)
  })
})
