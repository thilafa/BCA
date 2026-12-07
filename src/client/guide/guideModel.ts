import type { AppState, Contract } from '@core/model/types'
import type { LogStatus, PublicSettings } from '@shared/protocol'

export type GuideStepId = 'ship' | 'log' | 'scan' | 'contract'
export type SettingsSection = 'SHIP' | 'LOG' | 'CAPTURE' | 'SECOND SCREEN'
export type GuideTarget = { view: 'cargo/manifest' } | { view: 'settings'; section: SettingsSection }

export interface GuideStep {
  id: GuideStepId
  done: boolean
  /** short value shown on a done step (ship name, log channel); null when none */
  value: string | null
  /** only doable on the PC (loopback-only settings) */
  pcOnly: boolean
  target: GuideTarget
}

export function guideSteps(state: AppState, settings: PublicSettings, log: LogStatus | null | undefined): GuideStep[] {
  const logDone = log?.connected === true
  return [
    { id: 'ship', done: state.shipName !== null, value: state.shipName, pcOnly: false, target: { view: 'settings', section: 'SHIP' } },
    { id: 'log', done: logDone, value: logDone ? settings.channel : null, pcOnly: true, target: { view: 'settings', section: 'LOG' } },
    { id: 'scan', done: settings.capture.crop !== null, value: null, pcOnly: true, target: { view: 'settings', section: 'CAPTURE' } },
    {
      id: 'contract',
      done: Object.values(state.contracts).some(scannedOrTyped) || state.history.length > 0,
      value: null,
      pcOnly: false,
      target: { view: 'cargo/manifest' }
    }
  ]
}

/**
 * A contract the player scanned or typed in: origin user, bound by the log's mission (boundFrom), or one the log added
 * that a scan or an edit then wrote to (a provenance entry whose origin is not the log's). Accepting in the game and
 * scanning afterwards takes that last path. The log alone adds partial contracts for anyone who has played: those
 * carry log provenance only and do not count.
 */
function scannedOrTyped(c: Contract): boolean {
  return c.origin === 'user' || c.boundFrom !== undefined || Object.values(c.provenance ?? {}).some((p) => p.origin !== 'log')
}

/**
 * No ship and no history: a first run (never true for someone upgrading with a ship or runs). Contracts do not count:
 * the log adds a returning player's contracts within seconds of the first launch.
 */
export function isFresh(state: AppState): boolean {
  return state.shipName === null && state.history.length === 0
}

export function shouldAutoOpen(state: AppState | null, settings: PublicSettings | null): boolean {
  if (!state || !settings) return false
  return !settings.guideShown && isFresh(state)
}

/**
 * The home's SET UP card (spec §5.3, ruling N4): the first run lasts while the guide's steps are not all done and no run
 * has been completed, whatever the ship or a flickering log connection says.
 */
export function setUpPending(state: AppState | null, settings: PublicSettings | null, log: LogStatus | null | undefined): boolean {
  if (!state || !settings) return false
  return state.history.length === 0 && !guideSteps(state, settings, log).every((s) => s.done)
}
