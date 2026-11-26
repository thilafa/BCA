import type { Ship, Location } from '@core/data/reference'
import type { Command } from '@core/model/commands'
import type { AppState } from '@core/model/types'
import type { PlanView } from '@core/plan/buildPlan'
import type { PlanDiff } from '@core/plan/diff'
import type { CostSettings } from '@core/plan/travel'

/** Settings as seen by clients; never carries the LAN token. */
export interface PublicSettings {
  logPath: string | null
  channel: string
  costs: CostSettings
  lanEnabled: boolean
}

export type SettingsPatch = Partial<Pick<PublicSettings, 'logPath' | 'channel' | 'costs'>> & { lanEnabled?: boolean }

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

export type ServerMsg =
  | { type: 'snapshot'; state: AppState; plan: PlanView; settings: PublicSettings; ships: Ship[]; locations: Location[] }
  | { type: 'ack'; requestId: string; ok: boolean; error?: string }
  | { type: 'preview'; requestId: string; plan: PlanView; diff: PlanDiff }
  | { type: 'status'; log: LogStatus; lanUrl: string | null }
