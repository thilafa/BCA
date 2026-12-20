import { describe, expect, it, vi, type Mock } from 'vitest'
import { DEFAULT_COSTS } from '@core/plan/travel'
import type { SettingsPatch } from '@shared/protocol'
import { createDefaultSettings, type Settings } from '../../src/main/settings'
import { createSettingsController, type SettingsControllerDeps } from '../../src/main/settingsController'

type MockDeps = { [K in keyof SettingsControllerDeps]: Mock<SettingsControllerDeps[K]> }

function setup(over: Partial<MockDeps> = {}) {
  const deps: MockDeps = {
    save: vi.fn<(s: Settings) => Promise<void>>(async () => {}),
    setCosts: vi.fn<SettingsControllerDeps['setCosts']>(),
    restartLog: vi.fn<() => void>(),
    restartServer: vi.fn<() => Promise<void>>(async () => {}),
    captureChanged: vi.fn<SettingsControllerDeps['captureChanged']>(),
    overlayChanged: vi.fn<SettingsControllerDeps['overlayChanged']>(),
    flightChanged: vi.fn<SettingsControllerDeps['flightChanged']>(),
    setKey: vi.fn<SettingsControllerDeps['setKey']>(async () => {}),
    clearKey: vi.fn<SettingsControllerDeps['clearKey']>(async () => {}),
    setPassphrase: vi.fn<SettingsControllerDeps['setPassphrase']>(async () => {}),
    clearPassphrase: vi.fn<SettingsControllerDeps['clearPassphrase']>(async () => {}),
    broadcastStatus: vi.fn<() => void>(),
    ...over
  }
  const initial = createDefaultSettings()
  const controller = createSettingsController(initial, deps)
  return { deps, initial, controller }
}

describe('settings controller', () => {
  it('rotateToken saves a new pairing token, then restarts the server so old devices must re-pair', async () => {
    const { deps, initial, controller } = setup()
    deps.restartServer.mockImplementation(async () => {
      expect(controller.settings.lan.token).not.toBe(initial.lan.token) // the server rebinds with the new token
    })
    await controller.apply({ rotateToken: true })
    const token = controller.settings.lan.token
    expect(token).not.toBe(initial.lan.token)
    expect(token).toHaveLength(24)
    // unpairing every device also changes the code, so a code someone saw cannot pair them again
    const code = controller.settings.lan.code
    expect(code).toMatch(/^\d{6}$/)
    expect(code).not.toBe(initial.lan.code)
    expect(deps.save).toHaveBeenCalledWith(expect.objectContaining({ lan: { ...initial.lan, token, code } }))
    expect(deps.restartServer).toHaveBeenCalledTimes(1)
    expect(deps.broadcastStatus).toHaveBeenCalledTimes(1)
  })

  it('rotateCode saves a new six-digit code and keeps the token: paired devices stay paired, nothing restarts', async () => {
    const { deps, initial, controller } = setup()
    await controller.apply({ rotateCode: true })
    const { code, token } = controller.settings.lan
    expect(code).toMatch(/^\d{6}$/)
    expect(code).not.toBe(initial.lan.code)
    expect(token).toBe(initial.lan.token)
    expect(deps.save).toHaveBeenCalledWith(expect.objectContaining({ lan: { ...initial.lan, code } }))
    expect(deps.restartServer).not.toHaveBeenCalled()
    expect(deps.broadcastStatus).toHaveBeenCalledTimes(1)
  })

  it('a code rotation whose save fails keeps the old code', async () => {
    const { initial, controller } = setup({ save: vi.fn<(s: Settings) => Promise<void>>(async () => Promise.reject(new Error('EACCES'))) })
    await expect(controller.apply({ rotateCode: true })).rejects.toThrow('EACCES')
    expect(controller.settings.lan.code).toBe(initial.lan.code)
  })

  it('a rotation whose save fails keeps the old token and does not restart', async () => {
    const { deps, initial, controller } = setup({ save: vi.fn<(s: Settings) => Promise<void>>(async () => Promise.reject(new Error('EACCES'))) })
    await expect(controller.apply({ rotateToken: true })).rejects.toThrow('EACCES')
    expect(controller.settings.lan.token).toBe(initial.lan.token)
    expect(deps.restartServer).not.toHaveBeenCalled()
  })

  it('rejects invalid costs before changing or saving anything', async () => {
    const { deps, initial, controller } = setup()
    const patch = { costs: { ...DEFAULT_COSTS, stopCostGm: -5 } } as SettingsPatch
    await expect(controller.apply(patch)).rejects.toThrow('costs.stopCostGm')
    expect(controller.settings).toBe(initial)
    expect(deps.save).not.toHaveBeenCalled()
    expect(deps.setCosts).not.toHaveBeenCalled()
  })

  it('saves new costs first, then applies them and broadcasts', async () => {
    const { deps, initial, controller } = setup()
    deps.save.mockImplementation(async () => {
      expect(controller.settings).toBe(initial) // not yet switched while the write is pending
    })
    await controller.apply({ costs: { ...DEFAULT_COSTS, gateHopGm: 80 } })
    expect(deps.save).toHaveBeenCalledWith(expect.objectContaining({ costs: { ...DEFAULT_COSTS, gateHopGm: 80 } }))
    expect(controller.settings.costs.gateHopGm).toBe(80)
    expect(deps.setCosts).toHaveBeenCalledWith({ ...DEFAULT_COSTS, gateHopGm: 80 })
    expect(deps.restartLog).not.toHaveBeenCalled()
    expect(deps.broadcastStatus).toHaveBeenCalledTimes(1)
  })

  it('a failed write leaves settings and side effects untouched', async () => {
    const { deps, initial, controller } = setup({ save: vi.fn<(s: Settings) => Promise<void>>(async () => Promise.reject(new Error('EACCES'))) })
    await expect(controller.apply({ logPath: 'D:\\Game.log' })).rejects.toThrow('EACCES')
    expect(controller.settings).toBe(initial)
    expect(deps.restartLog).not.toHaveBeenCalled()
    expect(deps.broadcastStatus).toHaveBeenCalledTimes(1)
  })

  it('restarts the log only when the path or channel changes', async () => {
    const { deps, controller } = setup()
    await controller.apply({ logPath: null, channel: 'LIVE' })
    expect(deps.restartLog).not.toHaveBeenCalled()
    await controller.apply({ logPath: 'D:\\Game.log' })
    expect(controller.settings.logPath).toBe('D:\\Game.log')
    expect(deps.restartLog).toHaveBeenCalledTimes(1)
    await controller.apply({ logPath: null, channel: 'PTU' })
    expect(controller.settings).toMatchObject({ logPath: null, channel: 'PTU' })
    expect(deps.restartLog).toHaveBeenCalledTimes(2)
  })

  it('enabling LAN saves, restarts the server and clears a previous error', async () => {
    const restartServer = vi.fn<() => Promise<void>>().mockRejectedValueOnce(new Error('EADDRINUSE')).mockResolvedValue(undefined)
    const { deps, controller } = setup({ restartServer })
    await expect(controller.apply({ lanEnabled: true })).rejects.toThrow()
    expect(controller.lanError).not.toBeNull()
    await controller.apply({ lanEnabled: true })
    expect(controller.settings.lan.enabled).toBe(true)
    expect(deps.save).toHaveBeenLastCalledWith(expect.objectContaining({ lan: expect.objectContaining({ enabled: true }) }))
    expect(controller.lanError).toBeNull()
  })

  it('a failed LAN restart reverts and saves the flag, records the error and rethrows', async () => {
    const { deps, controller } = setup({ restartServer: vi.fn<() => Promise<void>>(async () => Promise.reject(new Error('listen EADDRINUSE'))) })
    await expect(controller.apply({ lanEnabled: true })).rejects.toThrow('listen EADDRINUSE')
    expect(deps.restartServer).toHaveBeenCalledTimes(1)
    expect(controller.settings.lan.enabled).toBe(false)
    expect(deps.save.mock.calls.map(([s]) => s.lan.enabled)).toEqual([true, false])
    expect(controller.lanError).toBe('LAN enable failed: listen EADDRINUSE')
    expect(deps.broadcastStatus).toHaveBeenCalledTimes(1)
  })

  it('LAN HTTPS is on by default; turning it off saves and rebinds the server, a failed rebind reverts it', async () => {
    const restartServer = vi.fn<() => Promise<void>>().mockRejectedValueOnce(new Error('listen EADDRINUSE')).mockResolvedValue(undefined)
    const { deps, initial, controller } = setup({ restartServer })
    expect(initial.lan.https).toBe(true)
    await expect(controller.apply({ lanHttps: false })).rejects.toThrow('listen EADDRINUSE')
    expect(controller.settings.lan.https).toBe(true)
    expect(controller.lanError).toBe('LAN HTTPS disable failed: listen EADDRINUSE')
    expect(deps.save.mock.calls.map(([s]) => s.lan.https)).toEqual([false, true])
    await controller.apply({ lanHttps: false })
    expect(controller.settings.lan.https).toBe(false)
    expect(controller.lanError).toBeNull()
    expect(deps.restartServer).toHaveBeenCalledTimes(2)
    await controller.apply({ lanHttps: false })
    expect(deps.restartServer).toHaveBeenCalledTimes(2)
  })

  it('a new LAN port is saved and the server rebinds on it; a failed rebind reverts it', async () => {
    const restartServer = vi.fn<() => Promise<void>>().mockRejectedValueOnce(new Error('listen EACCES')).mockResolvedValue(undefined)
    const { deps, initial, controller } = setup({ restartServer })
    expect(initial.lan.port).toBe(4787)
    await expect(controller.apply({ lanPort: 4790 })).rejects.toThrow('listen EACCES')
    expect(controller.settings.lan.port).toBe(4787)
    expect(controller.lanError).toBe('LAN PORT 4790 failed: listen EACCES')
    expect(deps.save.mock.calls.map(([s]) => s.lan.port)).toEqual([4790, 4787])
    await controller.apply({ lanPort: 4790 })
    expect(controller.settings.lan.port).toBe(4790)
    expect(controller.lanError).toBeNull()
    await controller.apply({ lanPort: 4790 }) // unchanged: no rebind
    expect(deps.restartServer).toHaveBeenCalledTimes(2)
  })

  it.each([0, 65536, 47.5, Number.NaN])('rejects LAN port %s before saving anything', async (lanPort) => {
    const { deps, controller } = setup()
    await expect(controller.apply({ lanPort })).rejects.toThrow('lanPort must be an integer from 1 to 65535')
    expect(deps.save).not.toHaveBeenCalled()
    expect(deps.restartServer).not.toHaveBeenCalled()
  })

  it('applies a capture patch: saves, then tells the hotkey owner about the merged settings', async () => {
    const { deps, controller } = setup()
    await controller.apply({ capture: { hotkey: 'F10', crop: { x: 0.1, y: 0.1, w: 0.4, h: 0.4 } } })
    const expected = { displayId: null, crop: { x: 0.1, y: 0.1, w: 0.4, h: 0.4 }, freightCrop: null, hotkey: 'F10', storeCaptures: true, autoAddClean: true, autoScanOnAccept: true, shutterSound: true }
    expect(controller.settings.capture).toEqual(expected)
    expect(deps.save).toHaveBeenCalledWith(expect.objectContaining({ capture: expected }))
    expect(deps.captureChanged).toHaveBeenCalledWith(expected)
    expect(deps.restartLog).not.toHaveBeenCalled()
  })

  it('applies a reader patch: saves it and leaves keys alone', async () => {
    const { deps, controller } = setup()
    await controller.apply({ reader: { provider: 'ocr', claudeModel: ' claude-haiku-5-5 ' } })
    expect(controller.settings.reader).toEqual({ provider: 'ocr', claudeModel: 'claude-haiku-5-5', claudeWorkspaceId: null, openaiModel: null })
    expect(deps.save).toHaveBeenCalledWith(expect.objectContaining({ reader: controller.settings.reader }))
    expect(deps.setKey).not.toHaveBeenCalled()
  })

  it.each([[{ provider: 'gemini' }], [{ claudeModel: '' }], [{ claudeModel: 'x'.repeat(101) }], [{ openaiModel: 5 }], [{ other: 1 }]])('rejects reader patch %j without saving', async (reader) => {
    const { deps, initial, controller } = setup()
    await expect(controller.apply({ reader } as SettingsPatch)).rejects.toThrow('reader')
    expect(controller.settings).toBe(initial)
    expect(deps.save).not.toHaveBeenCalled()
  })

  it('setPassphrase and clearPassphrase go to the secret store, never into the saved settings', async () => {
    const { deps, controller } = setup()
    await controller.apply({ setPassphrase: 'game-pass' })
    expect(deps.setPassphrase).toHaveBeenCalledWith('game-pass')
    await controller.apply({ clearPassphrase: true })
    expect(deps.clearPassphrase).toHaveBeenCalledOnce()
    expect(deps.save).not.toHaveBeenCalled()
    expect(JSON.stringify(controller.settings)).not.toContain('game-pass')
  })

  it('setKey and clearKey go to the secret store, never into the saved settings', async () => {
    const { deps, controller } = setup()
    await controller.apply({ setKey: { provider: 'claude', key: 'sk-secret-1' } })
    expect(deps.setKey).toHaveBeenCalledWith('claude', 'sk-secret-1')
    expect(deps.save).not.toHaveBeenCalled()
    expect(JSON.stringify(controller.settings)).not.toContain('sk-secret-1')
    await controller.apply({ clearKey: 'claude' })
    expect(deps.clearKey).toHaveBeenCalledWith('claude')
    expect(deps.broadcastStatus).toHaveBeenCalledTimes(2)
  })

  it('a failing setKey rejects and still broadcasts status', async () => {
    const { deps, controller } = setup({ setKey: vi.fn<SettingsControllerDeps['setKey']>(async () => Promise.reject(new Error('KEY NOT SAVED'))) })
    await expect(controller.apply({ setKey: { provider: 'openai', key: 'k' } })).rejects.toThrow('KEY NOT SAVED')
    expect(deps.broadcastStatus).toHaveBeenCalledTimes(1)
  })

  it('rejects an invalid capture patch before changing or saving anything', async () => {
    const { deps, initial, controller } = setup()
    await expect(controller.apply({ capture: { crop: { x: 0.8, y: 0, w: 0.5, h: 1 } } })).rejects.toThrow('capture.crop')
    await expect(controller.apply({ capture: { hotkey: '' } })).rejects.toThrow('capture.hotkey')
    expect(controller.settings).toBe(initial)
    expect(deps.save).not.toHaveBeenCalled()
    expect(deps.captureChanged).not.toHaveBeenCalled()
  })

  it('ignores a lanEnabled patch that matches the current value', async () => {
    const { deps, controller } = setup()
    await controller.apply({ lanEnabled: false })
    expect(deps.restartServer).not.toHaveBeenCalled()
    expect(deps.save).not.toHaveBeenCalled()
  })
})
