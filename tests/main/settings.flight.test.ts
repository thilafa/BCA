// The flight settings: telemetry off by default, loaded field by field, patched through the controller.
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { applyFlightPatch, createDefaultSettings, DEFAULT_SETTINGS, loadSettings, type Settings } from '../../src/main/settings'
import { createSettingsController } from '../../src/main/settingsController'

let dir = ''
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'bca-settings-flight-'))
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
  broadcastStatus: vi.fn()
})

const LAN = { token: 't', code: '123456' }

describe('flight settings', () => {
  it('defaults to the telemetry off and the keycaps skin', () => {
    expect(DEFAULT_SETTINGS.flight).toEqual({ telemetry: false, skin: 'keycaps' })
    expect(createDefaultSettings().flight).toEqual({ telemetry: false, skin: 'keycaps' })
  })

  it('an old settings file gains telemetry off', () => {
    const file = join(dir, 'settings.json')
    writeFileSync(file, JSON.stringify({ channel: 'PTU', lan: LAN }))
    const settings = loadSettings(file)
    expect(settings.channel).toBe('PTU')
    expect(settings.flight).toEqual({ telemetry: false, skin: 'keycaps' })
  })

  it('keeps a saved value and rejects a non-boolean', () => {
    const file = join(dir, 'settings.json')
    writeFileSync(file, JSON.stringify({ lan: LAN, flight: { telemetry: true } }))
    expect(loadSettings(file).flight).toEqual({ telemetry: true, skin: 'keycaps' })
    writeFileSync(file, JSON.stringify({ lan: LAN, flight: { telemetry: 'yes' } }))
    expect(loadSettings(file).flight).toEqual({ telemetry: false, skin: 'keycaps' })
    expect(applyFlightPatch({ telemetry: false, skin: 'keycaps' }, { telemetry: true, skin: 'keycaps' })).toEqual({ telemetry: true, skin: 'keycaps' })
    expect(() => applyFlightPatch({ telemetry: false, skin: 'keycaps' }, { telemetry: 1 })).toThrow('flight.telemetry must be a boolean')
    expect(() => applyFlightPatch({ telemetry: false, skin: 'keycaps' }, { port: 2942 })).toThrow('unknown flight setting: port')
    expect(() => applyFlightPatch({ telemetry: false, skin: 'keycaps' }, null)).toThrow('flight must be an object')
  })

  it('the controller saves a change and calls flightChanged once; a repeat or an invalid patch does not', async () => {
    const d = deps()
    const controller = createSettingsController(createDefaultSettings(), d)
    await controller.apply({ flight: { telemetry: true } })
    expect(controller.settings.flight.telemetry).toBe(true)
    expect(d.save).toHaveBeenCalledTimes(1)
    expect(d.flightChanged).toHaveBeenCalledTimes(1)
    expect(d.flightChanged).toHaveBeenLastCalledWith({ telemetry: true, skin: 'keycaps' })
    await controller.apply({ flight: { telemetry: true } })
    expect(d.flightChanged).toHaveBeenCalledTimes(1)
    await expect(controller.apply({ flight: { telemetry: 1 as never } })).rejects.toThrow('flight.telemetry must be a boolean')
    expect(controller.settings.flight.telemetry).toBe(true)
    await controller.apply({ flight: { telemetry: false } })
    expect(d.flightChanged).toHaveBeenCalledTimes(2)
    expect(d.flightChanged).toHaveBeenLastCalledWith({ telemetry: false, skin: 'keycaps' })
  })
})


describe('flight skin', () => {
  it('an old settings.json gains skin keycaps', () => {
    const file = join(dir, 'settings.json')
    writeFileSync(file, JSON.stringify({ lan: LAN, flight: { telemetry: true } }))
    expect(loadSettings(file).flight).toEqual({ telemetry: true, skin: 'keycaps' })
  })

  it('keeps a saved skin and loads an unknown skin value as keycaps', () => {
    const file = join(dir, 'settings.json')
    writeFileSync(file, JSON.stringify({ lan: LAN, flight: { skin: 'tiles' } }))
    expect(loadSettings(file).flight).toEqual({ telemetry: false, skin: 'tiles' })
    writeFileSync(file, JSON.stringify({ lan: LAN, flight: { skin: 'glass' } }))
    expect(loadSettings(file).flight.skin).toBe('keycaps')
  })

  it('the controller saves a skin change without calling flightChanged, and refuses skin glass', async () => {
    const d = deps()
    const controller = createSettingsController(createDefaultSettings(), d)
    await controller.apply({ flight: { skin: 'tiles' } })
    expect(controller.settings.flight).toEqual({ telemetry: false, skin: 'tiles' })
    expect(d.save).toHaveBeenCalledTimes(1)
    expect(d.flightChanged).not.toHaveBeenCalled()
    await expect(controller.apply({ flight: { skin: 'glass' as never } })).rejects.toThrow('flight.skin must be keycaps or tiles')
    expect(controller.settings.flight.skin).toBe('tiles')
    expect(d.save).toHaveBeenCalledTimes(1)
  })
})
