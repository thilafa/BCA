import type { CostSettings } from '../core/plan/travel'
import type { KeyProvider, SettingsPatch } from '../shared/protocol'
import { applyCapturePatch, applyReaderPatch, applyCostsPatch, generateToken, type Settings } from './settings'

export interface SettingsControllerDeps {
  save(settings: Settings): Promise<void>
  setCosts(costs: CostSettings): void
  /** restarts the log pipeline for the (new) path or channel; it resyncs on start */
  restartLog(): void
  /** rebinds the server for the current settings; on failure it has already rebound the previous address */
  restartServer(): Promise<void>
  /** the capture settings changed (already saved); re-register the hotkey for them */
  captureChanged(capture: Settings['capture']): void
  /** stores the key encrypted (it is not part of settings.json); rejects when it cannot */
  setKey(provider: KeyProvider, key: string): Promise<void>
  clearKey(provider: KeyProvider): Promise<void>
  broadcastStatus(): void
}

export interface SettingsController {
  readonly settings: Settings
  /** why the last LAN on/off change failed; null once one succeeds */
  readonly lanError: string | null
  /** Applies a whitelisted patch; rejects (with nothing changed for that step) when it cannot. */
  apply(patch: SettingsPatch): Promise<void>
}

const errorText = (e: unknown): string => (e instanceof Error ? e.message : String(e))
const withLan = (s: Settings, change: Partial<Pick<Settings['lan'], 'enabled' | 'https'>>): Settings => ({ ...s, lan: { ...s.lan, ...change } })

export function createSettingsController(initial: Settings, deps: SettingsControllerDeps): SettingsController {
  let settings = initial
  let lanError: string | null = null

  /** Saves a LAN on/off or HTTPS on/off change and rebinds the server for it; on failure the change is undone. */
  const setLan = async (field: 'enabled' | 'https', on: boolean): Promise<void> => {
    const next = withLan(settings, { [field]: on })
    await deps.save(next)
    settings = next
    try {
      await deps.restartServer()
      lanError = null
    } catch (e) {
      // the server is back on its previous address; make the settings say so again
      settings = withLan(settings, { [field]: !on })
      lanError = `${field === 'enabled' ? 'LAN' : 'LAN HTTPS'} ${on ? 'enable' : 'disable'} failed: ${errorText(e)}`
      await deps.save(settings).catch(() => {})
      throw e
    }
  }

  /** New pairing token: saved first, then the server restarts so every connected device is dropped and must pair again. */
  const rotateToken = async (): Promise<void> => {
    const next: Settings = { ...settings, lan: { ...settings.lan, token: generateToken() } }
    await deps.save(next)
    settings = next
    await deps.restartServer()
  }

  return {
    get settings() {
      return settings
    },
    get lanError() {
      return lanError
    },
    async apply(patch) {
      // validate everything before changing anything
      const costs = patch.costs !== undefined ? applyCostsPatch(settings.costs, patch.costs as unknown as Record<string, unknown>) : null
      const capture = patch.capture !== undefined ? applyCapturePatch(settings.capture, patch.capture as Record<string, unknown>) : null
      const reader = patch.reader !== undefined ? applyReaderPatch(settings.reader, patch.reader as Record<string, unknown>) : null
      const next: Settings = {
        ...settings,
        ...(costs && { costs }),
        ...(capture && { capture }),
        ...(reader && { reader }),
        ...('logPath' in patch && { logPath: patch.logPath ?? null }),
        ...(patch.channel !== undefined && { channel: patch.channel })
      }
      const changed = costs !== null || capture !== null || reader !== null || next.logPath !== settings.logPath || next.channel !== settings.channel
      const logChanged = next.logPath !== settings.logPath || next.channel !== settings.channel
      try {
        if (changed) {
          await deps.save(next)
          settings = next
          if (costs) deps.setCosts(costs)
          if (capture) deps.captureChanged(capture)
          if (logChanged) deps.restartLog()
        }
        if (patch.setKey) await deps.setKey(patch.setKey.provider, patch.setKey.key)
        if (patch.clearKey) await deps.clearKey(patch.clearKey)
        if (patch.lanEnabled !== undefined && patch.lanEnabled !== settings.lan.enabled) await setLan('enabled', patch.lanEnabled)
        if (patch.lanHttps !== undefined && patch.lanHttps !== settings.lan.https) await setLan('https', patch.lanHttps)
        if (patch.rotateToken) await rotateToken()
      } finally {
        deps.broadcastStatus()
      }
    }
  }
}
