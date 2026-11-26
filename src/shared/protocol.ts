import type { Ship, Location } from '@core/data/reference'
import type { Command } from '@core/model/commands'
import type { AppState } from '@core/model/types'
import type { PlanView } from '@core/plan/buildPlan'
import type { PlanDiff } from '@core/plan/diff'
import type { CostSettings } from '@core/plan/travel'

/** The undo ack's error when there is no user change left to undo; clients show it as a notice, not an error. */
export const NOTHING_TO_UNDO = 'NOTHING TO UNDO'

/** Settings as seen by clients; never carries the LAN token. */
export interface PublicSettings {
  logPath: string | null
  channel: string
  costs: CostSettings
  lanEnabled: boolean
}

export type SettingsPatch = Partial<Pick<PublicSettings, 'logPath' | 'channel' | 'costs'>> & {
  lanEnabled?: boolean
  /** replaces the LAN pairing token; every paired device has to pair again */
  rotateToken?: true
}

/** requestIds must be globally unique (use UUIDs): the server dedupes by requestId across all connections. */
export type ClientMsg =
  | { type: 'command'; requestId: string; command: Command }
  | { type: 'batch'; requestId: string; commands: Command[] }
  | { type: 'preview'; requestId: string; commands: Command[] }
  | { type: 'undo'; requestId: string }
  | { type: 'settings.update'; requestId: string; patch: SettingsPatch }
  | { type: 'log.resync'; requestId: string }

export interface LogStatus {
  connected: boolean
  path: string | null
  error?: string
}

/** A Star Citizen install found on this machine. */
export interface InstallInfo {
  channel: string
  logPath: string
}

export type ServerMsg =
  | { type: 'snapshot'; state: AppState; plan: PlanView; settings: PublicSettings; ships: Ship[]; locations: Location[] }
  | { type: 'ack'; requestId: string; ok: boolean; error?: string }
  | { type: 'preview'; requestId: string; plan: PlanView; diff: PlanDiff }
  | {
      type: 'status'
      log: LogStatus
      /** pairing URL (carries the LAN token); null while LAN is off */
      lanUrl: string | null
      /** QR code of lanUrl as a data URL */
      lanQr: string | null
      /** why the last LAN on/off change failed; null once a change succeeds */
      lanError: string | null
      installs: InstallInfo[]
      /** "STATE NOT SAVED: <reason>" while changes are not being saved; null once a save succeeds */
      stateError: string | null
      /** startup problems the user should see (state reset, settings file unreadable) */
      warnings: string[]
    }
