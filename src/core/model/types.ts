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
 * `path` is `"<field>"` for contract fields, `"objectives.<objectiveId>.<field>"` for objective fields
 * and `"objectives.<objectiveId>.pickups.<legId>.<scu|location>"` for pickup legs.
 */
export interface Conflict {
  path: string
  current: unknown
  incoming: unknown
  origin: Origin
  at: string
}

/**
 * One place an objective's cargo is collected. `scu` null: the amount is not known yet (`legAmounts`
 * estimates it). Ids: `${objectiveId}~p${N}` from the log's pickup marker N (`~p0` for a single
 * pickup), `${objectiveId}~u${k}` when the owner adds one.
 */
export interface PickupLeg {
  id: string
  location: string | null
  /** location text as first parsed */
  rawLocation: string | null
  scu: number | null
  /** 'single': the objective's only pickup, carrying its whole total (its scu follows scuTotal) */
  source: 'log' | 'reader' | 'user' | 'single'
}

export interface Objective {
  id: string
  commodity: string
  /** commodity as first parsed; stays fixed when the user edits `commodity` (dedupe key) */
  rawCommodity: string
  scuTotal: number
  /** at least one */
  pickups: PickupLeg[]
  /** marker legs the owner removed; the log never adds them back */
  removedLegs?: string[]
  destination: string | null
  rawDestination: string | null
  /**
   * the N of the game's `dropoff_<id>_N` for this objective, from its New Objective notification: the game's
   * completions of this objective's pickup (one-pickup contracts) and drop-off carry it (see log/stopConfirm)
   */
  logIndex?: number
}

/** A contract part the game log reported done (`<ObjectiveUpserted>` COMPLETED); it carries no SCU. */
export interface LogCompletion {
  missionId: string
  side: 'pickup' | 'dropoff'
  index: number
  /** log timestamp */
  at: string
  /** confirmed by the owner (or applied automatically): it no longer asks */
  handled: boolean
  /**
   * a completion that names the contract only: the location id of the stop it belongs to (the only stop left on
   * that side, else the fresh inventory code it came with, see log/completionParts); null: unbound, shown as a
   * note only. Its line shows at this stop alone, and a stop batch there settles it. Null for a specific
   * completion, which belongs to its part's own stop. Absent on entries saved before it existed: read as null.
   */
  stop?: string | null
}

/** The key of a log completion in AppState.logCompletions. */
export const completionKey = (missionId: string, side: LogCompletion['side'], index: number): string => `${missionId}/${side}/${index}`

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
  /** the id this contract had before the log's accepted event bound it (a contract a scan added first) */
  boundFrom?: string
  /** remarks for the owner, e.g. that it may duplicate a scanned contract */
  notes?: string[]
}

export interface AppState {
  version: 3
  contracts: Record<string, Contract>
  /** keyed by objective id, SCU */
  aboard: Record<string, number>
  /** keyed by objective id, SCU */
  delivered: Record<string, number>
  /** keyed by pickup leg id, SCU collected there; aboard/delivered stay the per-objective truth */
  collected: Record<string, number>
  currentLocation: string | null
  /**
   * who set currentLocation and when: `log` from a Game.log location event (its log time), `user` by hand (the
   * time of the change). A log event applies only when it is later than this, so a manual change wins until the
   * next log location event and a resync never replays an older one over it. Absent: never set.
   */
  currentLocationSet?: { origin: 'log' | 'user'; at: string }
  /** completions the game log reported, by completionKey; kept once seen, so a resync adds nothing */
  logCompletions?: Record<string, LogCompletion>
  /**
   * when the owner last moved cargo of a contract on one side (a pickup or a delivery, by `${contractId}/${side}`):
   * rule 1 of a contract-only completion's binding never runs behind the owner (log/completionParts)
   */
  userCargoAt?: Record<string, string>
  shipName: string | null
  manualOrder: string[] | null
  elevatorOverrides: Record<string, boolean>
  /** location id -> palette index (1..12), assigned by core so every client shows the same colors; see locationColors.ts */
  locationColors: Record<string, number>
  parseWarnings: { line: string; at: string }[]
  /** boxes confirmed physically aboard and where they sit, keyed by box id (`${objectiveId}#${k}`) */
  boxPlacements: Record<string, BoxPlacement>
  /** user-dragged targets for boxes not yet loaded, keyed by box id */
  boxPins: Record<string, BoxPlacement>
  /** aboard box ids the owner keeps off the grid */
  boxOffGrid: string[]
}

export const BOX_SIZES = [1, 2, 4, 8, 16, 24, 32] as const

export function emptyState(): AppState {
  return {
    version: 3,
    contracts: {},
    aboard: {},
    delivered: {},
    collected: {},
    currentLocation: null,
    shipName: null,
    manualOrder: null,
    elevatorOverrides: {},
    locationColors: {},
    parseWarnings: [],
    boxPlacements: {},
    boxPins: {},
    boxOffGrid: []
  }
}
