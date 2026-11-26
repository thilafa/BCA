import type { BoxPlacement } from '../hold/types'

export type Origin = 'log' | 'reader' | 'user'
export type ContractStatus = 'candidate' | 'active' | 'completed' | 'abandoned' | 'failed'

export interface Provenance {
  origin: Origin
  /** ISO timestamp */
  at: string
  /**
   * The most recent log/reader values already raised as a conflict (or that met a user value) on this
   * path, oldest first, at most MAX_SEEN_INCOMING. Any of them arriving again (e.g. on a resync)
   * raises no new conflict; user writes keep them.
   */
  seenIncoming?: unknown[]
  /** @deprecated state files written before seenIncoming; read as `seenIncoming: [lastIncoming]` */
  lastIncoming?: unknown
}

/**
 * A disagreement between a user-owned value and incoming log/reader data.
 * `path` is `"<field>"` for contract fields, `"objectives.<objectiveId>.<field>"` for objective fields.
 */
export interface Conflict {
  path: string
  current: unknown
  incoming: unknown
  origin: Origin
  at: string
}

export interface Objective {
  id: string
  commodity: string
  /** commodity as first parsed; stays fixed when the user edits `commodity` (dedupe key) */
  rawCommodity: string
  scuTotal: number
  pickup: string | null
  rawPickup: string | null
  destination: string | null
  rawDestination: string | null
}

export interface Contract {
  id: string
  title: string
  status: ContractStatus
  origin: Origin
  acceptedAt: string
  reward: number | null
  maxBoxSize: number | null
  objectives: Objective[]
  /** raw pickup text from the log; objectives added later inherit it */
  rawPickup?: string | null
  /** keyed by the same path format as Conflict.path */
  provenance: Record<string, Provenance>
  conflicts: Conflict[]
}

export interface AppState {
  version: 2
  contracts: Record<string, Contract>
  /** keyed by objective id, SCU */
  aboard: Record<string, number>
  /** keyed by objective id, SCU */
  delivered: Record<string, number>
  currentLocation: string | null
  shipName: string | null
  manualOrder: string[] | null
  elevatorOverrides: Record<string, boolean>
  parseWarnings: { line: string; at: string }[]
  /** boxes confirmed physically aboard and where they sit, keyed by box id (`${objectiveId}#${k}`) */
  boxPlacements: Record<string, BoxPlacement>
  /** user-dragged targets for boxes not yet loaded, keyed by box id */
  boxPins: Record<string, BoxPlacement>
}

export const BOX_SIZES = [1, 2, 4, 8, 16, 24, 32] as const

export function emptyState(): AppState {
  return {
    version: 2,
    contracts: {},
    aboard: {},
    delivered: {},
    currentLocation: null,
    shipName: null,
    manualOrder: null,
    elevatorOverrides: {},
    parseWarnings: [],
    boxPlacements: {},
    boxPins: {}
  }
}
