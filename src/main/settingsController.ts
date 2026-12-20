import type { CostSettings } from '../core/plan/travel'
import type { KeyProvider, SettingsPatch } from '../shared/protocol'
import { applyCapturePatch, applyFlightPatch, applyOverlayPatch, applyReaderPatch, applyCostsPatch, checkHotkeyClash, generateCode, generateToken, isLogConfirmMode, type Settings } from './settings'

export interface SettingsControllerDeps {
  save(settings: Settings): Promise<void>
  setCosts(costs: CostSettings): void
  /** restarts the log pipeline for the (new) path or channel; it resyncs on start */
  restartLog(): void
  /** rebinds the server for the current settings; on failure it has already rebound the previous address */
  restartServer(): Promise<void>
  /** the capture settings changed (already saved); re-register the hotkey for them */
  captureChanged(capture: Settings['capture']): void
  /** the overlay settings or the capture hotkey changed (already saved); the overlay follows them */
  overlayChanged(overlay: Settings['overlay'], capture: Settings['capture']): void
  /** the telemetry or actions setting changed (already saved); the telemetry reader follows `telemetry`, the action gate `allowActions` */
  flightChanged(flight: Settings['flight']): void
  /** stores the key encrypted (it is not part of settings.json); rejects when it cannot */
  setKey(provider: KeyProvider, key: string): Promise<void>
  clearKey(provider: KeyProvider): Promise<void>
  /** stores or forgets the telemetry passphrase (encrypted, like the keys) */
  setPassphrase(passphrase: string): Promise<void>
  clearPassphrase(): Promise<void>
  broadcastStatus(): void
}

export interface SettingsController {
  readonly settings: Settings
  /** why the last LAN on/off, HTTPS or port change failed; null once one succeeds */
  readonly lanError: string | null
  /** Applies a whitelisted patch; rejects (with nothing changed for that step) when it cannot. */
  apply(patch: SettingsPatch): Promise<void>
}

const errorText = (e: unknown): string => (e instanceof Error ? e.message : String(e))
type LanField = 'enabled' | 'https' | 'port'
const withLan = (s: Settings, change: Partial<Pick<Settings['lan'], LanField>>): Settings => ({ ...s, lan: { ...s.lan, ...change } })
/** what a failed rebind for a LAN change is called in lanError */
const lanChange = (field: LanField, value: boolean | number): string =>
  field === 'port' ? `LAN PORT ${value}` : `${field === 'enabled' ? 'LAN' : 'LAN HTTPS'} ${value ? 'enable' : 'disable'}`
const validPort = (v: unknown): v is number => Number.isInteger(v) && (v as number) >= 1 && (v as number) <= 65535

export function createSettingsController(initial: Settings, deps: SettingsControllerDeps): SettingsController {
  let settings = initial
  let lanError: string | null = null

  /** Saves a LAN on/off, HTTPS on/off or port change and rebinds the server for it; on failure the change is undone. */
  const setLan = async <K extends LanField>(field: K, value: Settings['lan'][K]): Promise<void> => {
    const previous = settings.lan[field]
    const next = withLan(settings, { [field]: value })
    await deps.save(next)
    settings = next
    try {
      await deps.restartServer()
      lanError = null
    } catch (e) {
      // the server is back on its previous address; make the settings say so again
      settings = withLan(settings, { [field]: previous })
      lanError = `${lanChange(field, value)} failed: ${errorText(e)}`
      await deps.save(settings).catch(() => {})
      throw e
    }
  }

  /**
   * New pairing token: saved first, then the server restarts so every connected device is dropped and must pair
   * again. The code changes with it, so a code someone saw cannot pair them again.
   */
  const rotateToken = async (): Promise<void> => {
    const next: Settings = { ...settings, lan: { ...settings.lan, token: generateToken(), code: generateCode() } }
    await deps.save(next)
    settings = next
    await deps.restartServer()
  }

  /** New pairing code; the token stays, so paired devices stay paired and nothing restarts. */
  const rotateCode = async (): Promise<void> => {
    const next: Settings = { ...settings, lan: { ...settings.lan, code: generateCode() } }
    await deps.save(next)
    settings = next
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
      if (patch.lanPort !== undefined && !validPort(patch.lanPort)) throw new Error('lanPort must be an integer from 1 to 65535')
      if (patch.logConfirm !== undefined && !isLogConfirmMode(patch.logConfirm)) throw new Error('logConfirm must be ask or automatic')
      const costs = patch.costs !== undefined ? applyCostsPatch(settings.costs, patch.costs as unknown as Record<string, unknown>) : null
      const capture = patch.capture !== undefined ? applyCapturePatch(settings.capture, patch.capture as Record<string, unknown>) : null
      const reader = patch.reader !== undefined ? applyReaderPatch(settings.reader, patch.reader as Record<string, unknown>) : null
      const flight = patch.flight !== undefined ? applyFlightPatch(settings.flight, patch.flight) : null
      const captureHotkey = (capture ?? settings.capture).hotkey
      const hotkeyChanged = captureHotkey !== settings.capture.hotkey
      // an overlay patch is checked against the capture hotkey it will live with; a new capture hotkey against the overlay's
      const overlay = patch.overlay !== undefined ? applyOverlayPatch(settings.overlay, patch.overlay, captureHotkey, hotkeyChanged) : null
      if (!overlay && hotkeyChanged) checkHotkeyClash(settings.overlay.hotkeys, captureHotkey, { capture: true })
      const next: Settings = {
        ...settings,
        ...(costs && { costs }),
        ...(capture && { capture }),
        ...(reader && { reader }),
        ...(overlay && { overlay }),
        ...(flight && { flight }),
        ...('logPath' in patch && { logPath: patch.logPath ?? null }),
        ...(patch.channel !== undefined && { channel: patch.channel }),
        ...(patch.logConfirm !== undefined && { logConfirm: patch.logConfirm }),
        ...(patch.guideShown === true && { guide: { shown: true } })
      }
      const changed =
        costs !== null || capture !== null || reader !== null || overlay !== null || flight !== null || next.logPath !== settings.logPath || next.channel !== settings.channel || next.logConfirm !== settings.logConfirm || next.guide.shown !== settings.guide.shown
      const logChanged = next.logPath !== settings.logPath || next.channel !== settings.channel
      const previousFlight = settings.flight
      try {
        if (changed) {
          await deps.save(next)
          settings = next
          if (costs) deps.setCosts(costs)
          if (capture) deps.captureChanged(capture)
          if (overlay || hotkeyChanged) deps.overlayChanged(next.overlay, next.capture)
          if (flight && (flight.telemetry !== previousFlight.telemetry || flight.allowActions !== previousFlight.allowActions || flight.lanTelemetry !== previousFlight.lanTelemetry)) deps.flightChanged(flight)
          if (logChanged) deps.restartLog()
        }
        if (patch.setKey) await deps.setKey(patch.setKey.provider, patch.setKey.key)
        if (patch.clearKey) await deps.clearKey(patch.clearKey)
        if (patch.setPassphrase !== undefined) await deps.setPassphrase(patch.setPassphrase)
        if (patch.clearPassphrase) await deps.clearPassphrase()
        if (patch.lanEnabled !== undefined && patch.lanEnabled !== settings.lan.enabled) await setLan('enabled', patch.lanEnabled)
        if (patch.lanHttps !== undefined && patch.lanHttps !== settings.lan.https) await setLan('https', patch.lanHttps)
        if (patch.lanPort !== undefined && patch.lanPort !== settings.lan.port) await setLan('port', patch.lanPort)
        if (patch.rotateToken) await rotateToken()
        else if (patch.rotateCode) await rotateCode()
      } finally {
        deps.broadcastStatus()
      }
    }
  }
}
