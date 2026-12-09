import type { BoxPlacement } from '../hold/types'
import type { QtLeg } from '../plan/qt'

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

/** one screen read applied to a contract (LAN capture, §4): the link its drawer follows back to the read */
export interface ContractRead {
  id: string
  /** the store's clock for the batch that applied it: equal to provenance.at of every value that batch wrote */
  appliedAt: string
  /** the read's own metadata when the server still knew it; absent after a restart */
  engine?: 'claude' | 'openai' | 'paddle'
  readAt?: string
  ms?: number
}

/** how many applied reads a contract remembers */
export const MAX_CONTRACT_READS = 10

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
  /** what the game log says was paid for it (its Awarded line) and when; absent: no payment seen */
  awarded?: { amount: number; at: string }
  /** when it ended (completed, abandoned or failed); absent while active, or on contracts ended before it existed */
  endedAt?: string
  /**
   * the SCU still aboard that its completion recorded as delivered, by objective, with the sizes of those boxes in box
   * order (CC-R2, CC-R11): RESTORE of a contract the owner completed moves it back aboard with the same boxes when they
   * still fit the ship (CC-R3); absent: its completion delivered nothing
   */
  completedAboard?: Record<string, { scu: number; sizes: number[] }>
  /** the reads applied to it, oldest first, newest last */
  reads?: ContractRead[]
}

/** what moved for one contract at a stop (Polish 4) */
export interface StopCargo {
  contractId: string
  side: 'pick' | 'drop'
  scu: number
  boxes: number
}

/** what moved for one objective (and pickup leg) at a stop (past stops) */
export interface StopMove {
  /** the contract the objective belonged to when it moved (the same id as the stop's cargo entry) */
  contractId: string
  objectiveId: string
  /** the pickup leg; null for a delivery, or a pickup whose leg is not known */
  legId: string | null
  side: 'pick' | 'drop'
  scu: number
  boxes: number
}

/** one completed stop of a run (Polish 4): recorded by the reducer from the cargo commands that complete it */
export interface StopRecord {
  /**
   * the visit it records (`<place>#<n>`, plan/stopVisit): the work of one visit joins one record, and a later visit
   * to the same place is a record of its own (SA-R2); absent: recorded without a visit (a completion's final drop, an
   * older state)
   */
  id?: string
  /** location id; null: the cargo's place is not known (an unmatched pickup or destination), still counted */
  place: string | null
  /** when the stop was recorded (its first cargo command) */
  at: string
  /** per contract and side, in the order recorded */
  cargo: StopCargo[]
  /** per objective, leg and side, in the order recorded; absent on stops recorded before moves existed */
  moves?: StopMove[]
  /** the quantum jumps from the stop before it (the first: from the START); null: none (same place, off the map) */
  leg: QtLeg | null
}

/**
 * The ship left a place with stop work not recorded (the departure card, spec stop-advance §4): asked until the owner
 * answers DONE, PARTIAL or NOT DONE; never recorded on its own.
 */
export interface Departure {
  /** the stop's place */
  place: string
  /** the log time the ship was seen elsewhere */
  at: string
  /** the SCU the stop had left to move then */
  scu: number
  /** when the log last placed the ship there (its work happened after it); null: not known */
  since: string | null
  /** the stop visit it asks about (SA-R16); absent on a card saved before it */
  visit?: string
  /** the work it asks about (STOP DONE row keys, `pick:<legId>` / `drop:<objectiveId>`) as it was when raised (SA-R24); absent: the whole stop */
  parts?: string[]
  /** answered NOT DONE: kept, hidden, so the same stay never asks again (SA-R23) */
  notDone?: true
}

/** the current run (Polish 4): from a contract becoming active (or an archive) to the next ARCHIVE RUN */
export interface Run {
  id: string
  startedAt: string
  /** completed stops, in completion order */
  stops: StopRecord[]
  /** every contract active at some point of the run */
  contractIds: string[]
  /** where the ship was when the run started (the first stop's leg starts here when no START differs) */
  origin?: string | null
  /** the visits finished (`stop.done`), in order: a visit is finished once (SA-R4); absent: none */
  doneStops?: string[]
  /** visits closed unfinished (NOT DONE on their YOU LEFT card): later work there is a new visit (SA-R17); absent: none */
  closedStops?: string[]
  /** open visits the ship was seen leaving (a log location elsewhere, a START change, a YOU LEFT card): later work there is a new visit (SA-R22); absent: none */
  leftStops?: string[]
  /**
   * the planned route each time it changed, oldest first, at most 50 (spec reader-asks §6): for diagnosis only,
   * never shown; absent: none recorded (an older state)
   */
  plans?: PlanSnapshot[]
}

/** one planned route of a run (reader-asks §6): the start, then each stop's place and the contract SCU moved there */
export interface PlanSnapshot {
  /** when the plan was committed */
  at: string
  /** currentLocation when it was planned */
  start: string | null
  stops: { place: string; pick: { contractId: string; scu: number }[]; drop: { contractId: string; scu: number }[] }[]
}

/** a finished contract as history keeps it: what the history panel shows, nothing more */
export interface ArchivedContract {
  id: string
  title: string
  status: 'completed' | 'abandoned' | 'failed'
  reward: number | null
  awarded: { amount: number; at: string } | null
  acceptedAt: string
  endedAt: string | null
  objectives: { commodity: string; scu: number; delivered: number; pickups: (string | null)[]; destination: string | null }[]
}

/** a run's (or several runs') totals */
export interface RunTotals {
  /** aUEC paid, plus completed rewards without a payment */
  earned: number
  /** the part of `earned` that is a reward without a payment (≈) */
  earnedEstimated: number
  /** SCU delivered */
  scu: number
  boxes: number
  /** the run's span, ms */
  ms: number
  gm: number
  stops: number
  contracts: number
}

/** what clients get of every archived run (Polish 4 fix round 1): the full run is fetched on demand */
export interface RunSummary {
  id: string
  startedAt: string
  endedAt: string
  systems: string[]
  totals: RunTotals
}

/** an archived run (Polish 4) */
export interface ArchivedRun {
  id: string
  startedAt: string
  endedAt: string
  stops: StopRecord[]
  /** the finished contracts it archived */
  contracts: ArchivedContract[]
  totals: RunTotals
  /** the systems its stops were in, in first-visit order */
  systems: string[]
  /** the run's planned routes (Run.plans), for diagnosis only; absent: none recorded */
  plans?: PlanSnapshot[]
}

export interface AppState {
  version: 4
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
  /**
   * the last ships selected (ship.select), distinct, most recent first, at most 3 (recentShips.ts): the HOLD LOAD
   * ship picker's RECENT group; absent: none recorded yet (a file saved before the list: the next ship.select records
   * the ship it replaces too)
   */
  recentShips?: string[]
  manualOrder: string[] | null
  elevatorOverrides: Record<string, boolean>
  /** location id -> palette index (1..12), assigned by core so every client shows the same colors; see locationColors.ts */
  locationColors: Record<string, number>
  parseWarnings: { line: string; at: string }[]
  /**
   * when the owner last pressed DISMISS on the LOG WARNINGS chip (the store's clock): a parse.warning logged at
   * or before it is not recorded again, since every startup re-reads the whole Game.log; absent: never dismissed
   */
  parseWarningsDismissedAt?: string
  /** boxes confirmed physically aboard and where they sit, keyed by box id (`${objectiveId}#${k}`) */
  boxPlacements: Record<string, BoxPlacement>
  /** user-dragged targets for boxes not yet loaded, keyed by box id */
  boxPins: Record<string, BoxPlacement>
  /**
   * transient, within one store commit: pins the reducer dropped because their box left its leg without coming
   * aboard (rekeyObjective). The store reports them in parseWarnings (MOVED BOX(ES) LOST THEIR SPOT) and clears the
   * field before it commits, so it is never persisted or sent (spec reader-asks §7.1)
   */
  lostPins?: string[]
  /** aboard box ids the owner keeps off the grid */
  boxOffGrid: string[]
  /**
   * the sizes (SCU) of each objective's boxes aboard, in box index order (the aboard segment of objectiveBoxes),
   * keyed by objective id: boxes already aboard never change size (hold clusters F0, HC-R1). Kept by rekeyObjective;
   * absent (a file saved before it) or no longer valid for the counts, ship or box limit: the aboard SCU is split as
   * one total, as before.
   * MERGE SAFETY (HC-R16): any code that writes `aboard` or `delivered` of an objective directly must either go through
   * rekeyObjective or delete `aboardBoxes[objectiveId]`; a stale list that still sums to the new aboard SCU would
   * otherwise give the boxes wrong sizes
   */
  aboardBoxes?: Record<string, number[]>
  /** places the ship left with stop work not recorded, one per place (the departure card); absent: none */
  departures?: Departure[]
  /** the current run; null until a contract becomes active (Polish 4) */
  run: Run | null
  /** archived runs, oldest first (saved in userData/history.json, not state.json) */
  history: ArchivedRun[]
  /** the totals of the oldest runs dropped from `history` beyond its cap; absent: none dropped */
  historyFolded?: RunTotals
  /**
   * ids of contracts the owner removed (REMOVE on a finished contract): tombstones, so a log replay (startup,
   * RESYNC) never brings them back, ends them or pays them; absent: none removed
   */
  removedContracts?: string[]
}

export const BOX_SIZES = [1, 2, 4, 8, 16, 24, 32] as const

export function emptyState(): AppState {
  return {
    version: 4,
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
    boxOffGrid: [],
    run: null,
    history: []
  }
}
