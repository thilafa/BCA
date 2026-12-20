// The in-game overlay's settings: defaults, validation, loading old files, and the controller's checks.
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { applyOverlayPatch, createDefaultSettings, DEFAULT_OVERLAY, loadSettings, type Settings } from '../../src/main/settings'
import { createSettingsController } from '../../src/main/settingsController'

let dir = ''
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'bca-settings-overlay-'))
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

const LAN = { token: 't', code: '123456' }

describe('overlay settings', () => {
  it('defaults to the overlay off with F6-F9', () => {
    expect(createDefaultSettings().overlay).toEqual(DEFAULT_OVERLAY)
    expect(DEFAULT_OVERLAY).toEqual({
      enabled: false,
      hotkeys: { edit: 'F6', prev: 'F7', next: 'F8', hide: 'F9' },
      bar: { visible: true, x: 0.5, y: 0.012 },
      card: { visible: true, x: 0.86, y: 0.55, width: 0.22 },
      opacity: 0.4,
      hologram: true
    })
  })

  it('applies a valid patch and leaves the rest', () => {
    const next = applyOverlayPatch(DEFAULT_OVERLAY, { enabled: true }, 'Ctrl+Shift+F9')
    expect(next.enabled).toBe(true)
    expect(next.hotkeys).toEqual(DEFAULT_OVERLAY.hotkeys)
    expect(applyOverlayPatch(DEFAULT_OVERLAY, { hotkeys: { next: 'F10' } }, 'Ctrl+Shift+F9').hotkeys).toEqual({ edit: 'F6', prev: 'F7', next: 'F10', hide: 'F9' })
  })

  it('refuses a hotkey another overlay action or the capture hotkey uses, ignoring case', () => {
    expect(() => applyOverlayPatch(DEFAULT_OVERLAY, { hotkeys: { next: 'F7' } }, 'Ctrl+Shift+F9')).toThrow('HOTKEY ALREADY USED: F7')
    expect(() => applyOverlayPatch(DEFAULT_OVERLAY, { hotkeys: { hide: 'ctrl+shift+f9' } }, 'Ctrl+Shift+F9')).toThrow('HOTKEY ALREADY USED')
    expect(() => applyOverlayPatch(DEFAULT_OVERLAY, { hotkeys: { edit: 'f8' } }, 'Ctrl+Shift+F9')).toThrow('HOTKEY ALREADY USED: f8')
    // swapping two keys in one patch is fine
    expect(applyOverlayPatch(DEFAULT_OVERLAY, { hotkeys: { prev: 'F8', next: 'F7' } }, 'Ctrl+Shift+F9').hotkeys).toMatchObject({ prev: 'F8', next: 'F7' })
  })

  it('checks the clash only when the patch touches the hotkeys or turns the overlay on', () => {
    // an old settings file left two actions on one key
    const clashing = { ...DEFAULT_OVERLAY, enabled: true, hotkeys: { ...DEFAULT_OVERLAY.hotkeys, next: 'F7' } }
    expect(applyOverlayPatch(clashing, { card: { x: 0.3 } }, 'Ctrl+Shift+F9').card.x).toBe(0.3)
    expect(applyOverlayPatch(clashing, { enabled: false }, 'Ctrl+Shift+F9').enabled).toBe(false)
    expect(() => applyOverlayPatch({ ...clashing, enabled: false }, { enabled: true }, 'Ctrl+Shift+F9')).toThrow('HOTKEY ALREADY USED: F7')
    expect(() => applyOverlayPatch(clashing, { hotkeys: { hide: 'F10' } }, 'Ctrl+Shift+F9')).toThrow('HOTKEY ALREADY USED: F7')
    // a new capture hotkey checks the pair too
    expect(() => applyOverlayPatch(clashing, { card: { x: 0.3 } }, 'Ctrl+Shift+F10', true)).toThrow('HOTKEY ALREADY USED: F7')
  })

  it('refuses an invalid accelerator, an unknown key and a non-boolean', () => {
    expect(() => applyOverlayPatch(DEFAULT_OVERLAY, { hotkeys: { edit: 'A' } }, 'Ctrl+Shift+F9')).toThrow() // needs a modifier
    expect(() => applyOverlayPatch(DEFAULT_OVERLAY, { hotkeys: { jump: 'F10' } }, 'Ctrl+Shift+F9')).toThrow()
    expect(() => applyOverlayPatch(DEFAULT_OVERLAY, { bogus: 1 }, 'Ctrl+Shift+F9')).toThrow()
    expect(() => applyOverlayPatch(DEFAULT_OVERLAY, { bar: { width: 0.2 } }, 'Ctrl+Shift+F9')).toThrow()
    expect(() => applyOverlayPatch(DEFAULT_OVERLAY, { enabled: 'yes' }, 'Ctrl+Shift+F9')).toThrow()
    expect(() => applyOverlayPatch(DEFAULT_OVERLAY, { card: { visible: 1 } }, 'Ctrl+Shift+F9')).toThrow()
    expect(() => applyOverlayPatch(DEFAULT_OVERLAY, { opacity: Number.NaN }, 'Ctrl+Shift+F9')).toThrow()
    expect(() => applyOverlayPatch(DEFAULT_OVERLAY, null, 'Ctrl+Shift+F9')).toThrow()
  })

  it('clamps opacity, the card width and positions', () => {
    expect(applyOverlayPatch(DEFAULT_OVERLAY, { opacity: 0.01, card: { width: 2, x: -3 } }, 'X')).toMatchObject({ opacity: 0.15, card: { width: 0.45, x: 0 } })
    expect(applyOverlayPatch(DEFAULT_OVERLAY, { opacity: 3, card: { width: 0.01 }, bar: { x: 5, y: -1 } }, 'X')).toMatchObject({ opacity: 1, card: { width: 0.12 }, bar: { x: 1, y: 0 } })
  })

  it('loads an old settings file with the default overlay', () => {
    const file = join(dir, 'settings.json')
    writeFileSync(file, JSON.stringify({ lan: LAN }))
    expect(loadSettings(file).overlay).toEqual(DEFAULT_OVERLAY)
  })

  it('keeps valid fields and defaults broken ones', () => {
    const file = join(dir, 'settings.json')
    writeFileSync(file, JSON.stringify({ lan: LAN, overlay: { enabled: true, opacity: 'x', hotkeys: { edit: 'F10' } } }))
    const overlay = loadSettings(file).overlay
    expect(overlay.enabled).toBe(true)
    expect(overlay.opacity).toBe(0.4)
    expect(overlay.hotkeys.edit).toBe('F10')
    expect(overlay.hotkeys.prev).toBe('F7')
    expect(overlay.card).toEqual(DEFAULT_OVERLAY.card)
  })

  it('the controller refuses a capture hotkey an overlay action uses', async () => {
    const d = deps()
    const controller = createSettingsController(createDefaultSettings(), d)
    await expect(controller.apply({ capture: { hotkey: 'F8' } })).rejects.toThrow('HOTKEY ALREADY USED: F8')
    expect(d.save).not.toHaveBeenCalled()
    expect(controller.settings.capture.hotkey).toBe('Ctrl+Shift+F9')
    // nor an overlay hotkey equal to the capture hotkey
    await expect(controller.apply({ overlay: { hotkeys: { edit: 'Ctrl+Shift+F9' } } })).rejects.toThrow('HOTKEY ALREADY USED: Ctrl+Shift+F9')
    expect(d.save).not.toHaveBeenCalled()
  })

  it('the controller lets a clash loaded from an old file stand for a layout save or turning off, not for turning on', async () => {
    const d = deps()
    const loaded: Settings = { ...createDefaultSettings(), overlay: { ...DEFAULT_OVERLAY, enabled: true, hotkeys: { ...DEFAULT_OVERLAY.hotkeys, next: 'F7' } } }
    const controller = createSettingsController(loaded, d)
    await controller.apply({ overlay: { card: { x: 0.3 } } })
    expect(controller.settings.overlay.card.x).toBe(0.3)
    await controller.apply({ overlay: { enabled: false } })
    expect(controller.settings.overlay.enabled).toBe(false)
    await expect(controller.apply({ overlay: { enabled: true } })).rejects.toThrow('HOTKEY ALREADY USED: F7')
    expect(controller.settings.overlay.enabled).toBe(false)
    // a new capture hotkey alone runs the same check
    await expect(controller.apply({ capture: { hotkey: 'Ctrl+Shift+F10' } })).rejects.toThrow('HOTKEY ALREADY USED: F7')
    expect(controller.settings.capture.hotkey).toBe('Ctrl+Shift+F9')
    expect(d.save).toHaveBeenCalledTimes(2)
  })

  it('checks a capture hotkey and overlay hotkeys sent together against each other', async () => {
    const d = deps()
    const controller = createSettingsController(createDefaultSettings(), d)
    // the capture hotkey moves to F6 while EDIT MODE moves off it: allowed
    await controller.apply({ capture: { hotkey: 'F6' }, overlay: { hotkeys: { edit: 'F10' } } })
    expect(controller.settings.capture.hotkey).toBe('F6')
    expect(controller.settings.overlay.hotkeys.edit).toBe('F10')
  })

  it('calls overlayChanged when the overlay or the capture hotkey changes', async () => {
    const d = deps()
    const controller = createSettingsController(createDefaultSettings(), d)
    await controller.apply({ overlay: { enabled: true } })
    expect(d.save).toHaveBeenLastCalledWith(expect.objectContaining({ overlay: expect.objectContaining({ enabled: true }) }))
    expect(d.overlayChanged).toHaveBeenCalledTimes(1)
    expect(d.overlayChanged).toHaveBeenLastCalledWith(expect.objectContaining({ enabled: true }), controller.settings.capture)
    await controller.apply({ capture: { hotkey: 'Ctrl+Shift+F10' } })
    expect(d.overlayChanged).toHaveBeenCalledTimes(2)
    expect(d.overlayChanged).toHaveBeenLastCalledWith(controller.settings.overlay, expect.objectContaining({ hotkey: 'Ctrl+Shift+F10' }))
    // other capture fields and other settings leave the overlay alone
    await controller.apply({ capture: { storeCaptures: false } })
    await controller.apply({ logConfirm: 'automatic' })
    expect(d.overlayChanged).toHaveBeenCalledTimes(2)
  })
})
