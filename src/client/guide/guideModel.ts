import type { AppState } from '@core/model/types'
import type { LogStatus, PublicSettings } from '@shared/protocol'

export type GuideStepId = 'ship' | 'log' | 'scan' | 'contract'
export type SettingsSection = 'SHIP' | 'LOG' | 'CAPTURE' | 'SECOND SCREEN'
export type GuideTarget = { screen: 'manifest' } | { screen: 'settings'; section: SettingsSection }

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
    { id: 'ship', done: state.shipName !== null, value: state.shipName, pcOnly: false, target: { screen: 'settings', section: 'SHIP' } },
    { id: 'log', done: logDone, value: logDone ? settings.channel : null, pcOnly: true, target: { screen: 'settings', section: 'LOG' } },
    { id: 'scan', done: settings.capture.crop !== null, value: null, pcOnly: true, target: { screen: 'settings', section: 'CAPTURE' } },
    {
      id: 'contract',
      done: Object.keys(state.contracts).length > 0 || state.history.length > 0,
      value: null,
      pcOnly: false,
      target: { screen: 'manifest' }
    }
  ]
}

/** No ship, no contracts, no history: a first run (never true for someone upgrading with data). */
export function isFresh(state: AppState): boolean {
  return state.shipName === null && Object.keys(state.contracts).length === 0 && state.history.length === 0
}

export function shouldAutoOpen(state: AppState | null, settings: PublicSettings | null): boolean {
  if (!state || !settings) return false
  return !settings.guideShown && isFresh(state)
}
