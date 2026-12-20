import type { ReferenceData } from '../data/reference'
import type { BoxPlacement } from '../hold/types'
import { keptSizesValid, parseBoxId } from '../plan/boxes'
import { locationAt, type MarkerPos } from '../log/markerResolve'
import { rekeyObjective } from './boxIdentity'
import { withLocationColors } from './locationColors'
import { legPath, legsAfterAdd, legsAtTotal, nextUserLegId, pickupsProblem, singleLeg, soleLeg } from './legs'
import { nextObjectiveId } from './objectiveId'
import { boxesIn, findObjective, placementProblem, strandedProblem, supportFixpoint, supportProblem } from './placement'
import { contractSystemHint, matchLocation, normalize } from '../data/match'
import { completionStop } from '../log/completionParts'
import { canRestore } from './complete'
import { archiveRun, awardArchived, findArchived, removeContract, trackRun } from './run'
import { titleKey } from '../reader/titleKey'
import { isDestinationPlaceholder } from '../reader/normalize'
import { rememberShip } from './recentShips'
import { BOX_SIZES, MAX_CONTRACT_READS, completionKey, type AppState, type Contract, type ContractRead, type ContractStatus, type LogCompletion, type Objective, type Origin, type PickupLeg, type Provenance } from './types'

export { placementProblem } from './placement'

/** The note on a log contract when several scanned contracts could have been it. */
export const MAY_DUPLICATE_SCAN = 'MAY DUPLICATE A SCANNED CONTRACT — CHECK AND ABANDON ONE'
/** how long before (or after) the log's acceptance a scanned contract may have been added and still be bound to it */
const BIND_WINDOW_MS = 24 * 60 * 60 * 1000

/**
 * The active contracts a scan (or the owner) added that the log's newly accepted contract may be: added by the
 * user, not bound to a mission yet, within BIND_WINDOW_MS of the acceptance, with the same title (rank suffix
 * aside) and, when both have one, the same reward.
 */
function scannedCandidates(state: AppState, cmd: Extract<Command, { type: 'contract.accepted' }>): Contract[] {
  const title = titleKey(cmd.title)
  const at = Date.parse(cmd.acceptedAt)
  return Object.values(state.contracts).filter(
    (c) =>
      c.status === 'active' &&
      c.origin === 'user' &&
      c.boundFrom === undefined &&
      title !== '' &&
      titleKey(c.title) === title &&
      (cmd.reward == null || c.reward === null || c.reward === cmd.reward) &&
      Math.abs(at - Date.parse(c.acceptedAt)) <= BIND_WINDOW_MS
  )
}

/**
 * Binds a scanned contract to the log's mission: it takes the mission id (so the log's objectives, completions,
 * reward and end reach it) and the log as its source; its values stay, and log values that contradict them
 * become conflicts as usual (see addObjective).
 */
function bindScanned(state: AppState, c: Contract, cmd: Extract<Command, { type: 'contract.accepted' }>): AppState {
  const { [c.id]: _scanned, ...others } = state.contracts
  const bound: Contract = { ...c, id: cmd.id, origin: cmd.origin, boundFrom: c.id, acceptedAt: cmd.acceptedAt, rawPickup: c.rawPickup ?? cmd.rawPickup }
  const stamps = state.userCargoAt && Object.fromEntries(Object.entries(state.userCargoAt).map(([k, v]) => [k.startsWith(`${c.id}/`) ? `${cmd.id}${k.slice(c.id.length)}` : k, v]))
  return { ...state, contracts: { ...others, [cmd.id]: bound }, ...(stamps && { userCargoAt: stamps }) }
}

/** A manual contract as a client sends it: an objective without `pickups` gets one single leg for its total. */
export type ManualObjective = Omit<Objective, 'pickups'> & { pickups?: PickupLeg[] }
export type ManualContract = Omit<Contract, 'objectives'> & { objectives: ManualObjective[] }

export type EditableField = 'title' | 'reward' | 'maxBoxSize' | 'commodity' | 'scuTotal' | 'pickup' | 'destination'

/** a cargo command's stop visit (`<place>#<n>`, plan/stopVisit) and the work time (absent: the store's clock) */
export interface StopTag {
  id: string
  at?: string
  /** the run the visit belongs to (visit numbers restart with each run): a batch of another run is refused (SA-R29) */
  run?: string
}

/** a stop batch built for a run that has since been archived (a delayed second device): refused whole (SA-R29) */
export const STOP_FROM_ANOTHER_RUN = 'STOP FROM AN ARCHIVED RUN'

/** a stop batch names a run that is not the current one */
const wrongRun = (state: AppState, run: unknown): boolean => run !== undefined && run !== (state.run?.id ?? null)

/** the refusal of a second `stop.done` for one visit (a double tap, another tablet, a stale screen): nothing is wrong */
export const STOP_ALREADY_DONE = 'STOP ALREADY DONE'
/** a log START this recent at another place wins over STOP DONE's (SA-R1) */
export const LOG_START_FRESH_MS = 30 * 60_000

export type Command =
  /** `reward`: when the accepted event names one, a scanned contract with another reward is not bound to it */
  | { type: 'contract.accepted'; origin: Origin; id: string; title: string; acceptedAt: string; rawPickup: string | null; reward?: number | null }
  | {
      type: 'objective.added'
      origin: Origin
      contractId: string
      commodity: string
      scuTotal: number
      rawDestination: string
      /** log marker position of the contract's only dropoff; fills a field text matching left null */
      destPos?: MarkerPos
      /** the contract's pickup markers (see pickupMarkers): one leg `~p${index}` each; a position that matches no location is null */
      pickupLegs?: { index: number; pos: MarkerPos | null }[]
      /** the notification's `dropoff_<id>_N` index (Objective.logIndex) */
      logIndex?: number
    }
  /** `at`: the log time of the end (default: when it is applied) */
  | { type: 'contract.ended'; origin: Origin; id: string; status: 'completed' | 'abandoned' | 'failed'; at?: string }
  /** from the log, the contract's Awarded line: what was paid (Contract.awarded); `at` its log time */
  | { type: 'contract.reward'; origin: Origin; id: string; amount: number; at?: string }
  /** ARCHIVE RUN (Polish 4): the finished contracts and the run's stops go to history; a new run starts */
  | { type: 'run.archive'; origin: 'user' }
  /** REMOVE on a finished contract: it is gone for good (no history, no earnings) and the log never brings it back */
  | { type: 'contract.remove'; origin: 'user'; id: string }
  /** RESTORE on an abandoned contract, or a screen read applied to an abandoned or failed one: active again (a user-owned status) */
  | { type: 'contract.restore'; origin: 'user'; id: string }
  | { type: 'contract.manual'; origin: 'user'; contract: ManualContract }
  /** server-only (never from a client): a screen read was applied to this contract; appliedAt is the store's clock */
  | { type: 'contract.readLinked'; origin: 'reader'; contractId: string; read: Omit<ContractRead, 'appliedAt'> }
  /** `rawText`: for a pickup or destination, the read text the place stands in for (the game's location placeholder) */
  | { type: 'field.edit'; origin: Origin; contractId: string; objectiveId: string | null; field: EditableField; value: unknown; rawText?: string }
  | {
      type: 'cargo.pickedUp'
      origin: Origin
      objectiveId: string
      scu: number
      /** which waiting boxes came aboard (ids before the command) and where they now sit; see rekeyObjective */
      boxIds?: string[]
      placements?: BoxPlacement[]
      /** the pickup leg the cargo came from (default: the objective's only leg); adds to its `collected` */
      legId?: string
      /** the stop visit it belongs to and the real work time (spec stop-advance §1); absent: none named */
      stop?: StopTag
    }
  | {
      type: 'cargo.delivered'
      origin: Origin
      objectiveId: string
      scu: number
      /** which aboard boxes left (ids before the command); without it they are guessed in pull order */
      boxIds?: string[]
      /** the stop visit it belongs to and the real work time (spec stop-advance §1); absent: none named */
      stop?: StopTag
    }
  /**
   * a stop visit finished (STOP DONE, the FINISH check, a departure answer): refused when the run already finished
   * that visit (SA-R4). `start`: the owner is at the stop now, so START may move there (SA-R1); `at`: the work time
   */
  | { type: 'stop.done'; origin: Origin; id: string; place: string; at?: string; start?: boolean; run?: string }
  /** the game log saw the ship leave a place with stop work not recorded (the departure card); one per place */
  | { type: 'stop.left'; origin: 'log'; place: string; at: string; scu: number; since?: string | null; visit?: string; parts?: string[] }
  /**
   * first in every stop batch (plan/stopVisit withVisit): the run the batch was built in. Refused when another run is
   * current, so the whole batch is refused before any command of it applies, whatever kinds it holds (SA-R31)
   */
  | { type: 'stop.run'; origin: Origin; run: string }
  /** NOT DONE on the departure card: the work stays pending, the card goes */
  | { type: 'departure.dismiss'; origin: 'user'; place: string }
  | { type: 'route.setManualOrder'; origin: 'user'; order: string[] | null }
  | { type: 'location.setCurrent'; origin: Origin; id: string | null }
  | { type: 'location.setElevatorOverride'; origin: 'user'; id: string; value: boolean | null }
  | { type: 'box.placeConfirmed'; origin: 'user'; placements: BoxPlacement[] }
  | { type: 'box.move'; origin: 'user'; placement: BoxPlacement }
  | { type: 'box.release'; origin: 'user'; boxIds: string[] }
  | { type: 'cargo.setAboard'; origin: 'user'; objectiveId: string; scu: number }
  | { type: 'cargo.setDelivered'; origin: 'user'; objectiveId: string; scu: number }
  /** `log`: the game's telemetry put the owner in this ship's pilot seat */
  | { type: 'ship.select'; origin: Origin; name: string | null }
  | { type: 'parse.warning'; origin: 'log'; line: string; at: string }
  /**
   * DISMISS on the LOG WARNINGS chip: clears them and stamps `parseWarningsDismissedAt` with the store's clock,
   * so a resync that re-reads the same Game.log does not bring them back
   */
  | { type: 'parse.warnings.dismiss'; origin: 'user' }
  | { type: 'leg.setScu'; origin: Origin; objectiveId: string; legId: string; scu: number | null }
  /** `rawLocation`: the read text the place stands in for (the game's location placeholder) */
  | { type: 'leg.add'; origin: 'user'; objectiveId: string; location: string | null; rawLocation?: string | null }
  | { type: 'leg.remove'; origin: 'user'; objectiveId: string; legId: string }
  | { type: 'leg.setLocation'; origin: Origin; objectiveId: string; legId: string; location: string | null; rawLocation?: string | null }
  | { type: 'box.setOffGrid'; origin: 'user'; boxIds: string[]; offGrid: boolean }
  /** the game log reports a pickup or drop-off of a contract done (recorded once per completionKey) */
  | {
      type: 'log.objectiveCompleted'
      origin: 'log'
      missionId: string
      side: LogCompletion['side']
      index: number
      at: string
      /**
       * the RequestLocationInventory code logged at most 5 minutes before it with no QT route in between (see
       * toCommands): where the player is, used to bind a contract-only completion (log/completionParts)
       */
      inventoryCode?: string
    }
  /** the owner confirmed a log completion (or it was applied automatically); refused when already handled */
  /** `quiet`: a stop batch settling what is still open; an unknown or handled key is no error */
  | { type: 'log.completionHandled'; origin: Origin; key: string; quiet?: boolean }
  /** a Game.log location event: an inventory `code` (location-codes.json) or a projected start `name` */
  | { type: 'location.fromLog'; origin: 'log'; at: string; code?: string; name?: string }

export type ApplyResult = { ok: true; state: AppState } | { ok: false; error: string }

export const MAX_PARSE_WARNINGS = 50

/** true when ISO time `a` is strictly later than `b`; an unreadable time is never later */
const isAfter = (a: string, b: string): boolean => Date.parse(a) > Date.parse(b)

const ok = (state: AppState): ApplyResult => ({ ok: true, state })
const fail = (error: string): ApplyResult => ({ ok: false, error })

const END_STATUSES: readonly ContractStatus[] = ['completed', 'abandoned', 'failed']
const CONTRACT_FIELDS: readonly EditableField[] = ['title', 'reward', 'maxBoxSize']
const OBJECTIVE_FIELDS: readonly EditableField[] = ['commodity', 'scuTotal', 'pickup', 'destination']

const isNonEmptyString = (v: unknown): v is string => typeof v === 'string' && v.trim() !== ''

/** Returns an error message, or null when `value` is acceptable for `field`. */
function validate(field: EditableField, value: unknown, ref: ReferenceData): string | null {
  switch (field) {
    case 'title':
    case 'commodity':
      return isNonEmptyString(value) ? null : `${field} must be a non-empty string`
    case 'scuTotal':
      return Number.isInteger(value) && (value as number) >= 1 ? null : 'scuTotal must be an integer >= 1'
    case 'reward':
      return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? null : 'reward must be a number >= 0'
    case 'maxBoxSize':
      return (BOX_SIZES as readonly unknown[]).includes(value) ? null : 'maxBoxSize must be one of the known box sizes'
    case 'pickup':
    case 'destination':
      return typeof value === 'string' && ref.locationById.has(value) ? null : `${field} must be a known location id`
  }
}

/**
 * Writes one value under the user-wins rule. A user write always applies, records provenance (keeping
 * the incoming values seen) and clears conflicts on the path. A non-user write that equals the
 * current value is a no-op; one that differs from a user-owned value is a conflict unless that same
 * value was already seen (so a resolved conflict does not return on resync); otherwise it applies.
 */
function writeField(
  c: Contract,
  path: string,
  current: unknown,
  value: unknown,
  origin: Origin,
  now: string,
  apply: (c: Contract) => Contract
): Contract {
  const prev = c.provenance[path]
  if (origin === 'user') {
    const next = apply(c)
    const seen = seenOn(prev)
    const stamp: Provenance = seen.length === 0 ? { origin, at: now } : { origin, at: now, seenIncoming: seen }
    return {
      ...next,
      provenance: { ...next.provenance, [path]: stamp },
      conflicts: next.conflicts.filter((x) => x.path !== path)
    }
  }
  const userOwned = prev?.origin === 'user'
  if (current === value) {
    const others = c.conflicts.filter((x) => !(x.path === path && x.origin === origin))
    const agreed = others.length === c.conflicts.length ? c : { ...c, conflicts: others }
    return userOwned ? rememberIncoming(agreed, path, value) : agreed
  }
  if (userOwned) return conflictIfNew(c, path, current, value, origin, now)
  const next = apply(c)
  return { ...next, provenance: { ...next.provenance, [path]: { origin, at: now } } }
}

/** How many incoming values a path remembers; the oldest is forgotten first. */
const MAX_SEEN_INCOMING = 8

/** The incoming values already seen on a path (a pre-seenIncoming state file kept only the last one). */
function seenOn(p: Provenance | undefined): unknown[] {
  if (!p) return []
  return p.seenIncoming ?? (p.lastIncoming === undefined ? [] : [p.lastIncoming])
}

/** Adds `value` to the incoming values seen on `path` (needs an existing provenance entry). */
function rememberIncoming(c: Contract, path: string, value: unknown): Contract {
  const p = c.provenance[path]
  if (!p) return c
  const seen = seenOn(p)
  if (seen.includes(value)) return c
  const { lastIncoming: _legacy, ...rest } = p
  const stamp: Provenance = { ...rest, seenIncoming: [...seen, value].slice(-MAX_SEEN_INCOMING) }
  return { ...c, provenance: { ...c.provenance, [path]: stamp } }
}

/**
 * Raises (or refreshes) a conflict for an incoming value that differs from the current one, unless it
 * equals an incoming value already seen on the path: that one was shown before and is either still
 * listed or was resolved by the user.
 */
function conflictIfNew(c: Contract, path: string, current: unknown, incoming: unknown, origin: Origin, now: string): Contract {
  if (seenOn(c.provenance[path]).includes(incoming)) return c
  return rememberIncoming(withConflict(c, path, current, incoming, origin, now), path, incoming)
}

/** Stores a disagreement, replacing any earlier conflict on the same path from the same origin. */
function withConflict(c: Contract, path: string, current: unknown, incoming: unknown, origin: Origin, now: string): Contract {
  const others = c.conflicts.filter((x) => !(x.path === path && x.origin === origin))
  return { ...c, conflicts: [...others, { path, current, incoming, origin, at: now }] }
}

function withContract(state: AppState, c: Contract): AppState {
  return { ...state, contracts: { ...state.contracts, [c.id]: c } }
}

function setObjectiveField(c: Contract, objectiveId: string, field: keyof Objective, value: unknown): Contract {
  return { ...c, objectives: c.objectives.map((o) => (o.id === objectiveId ? { ...o, [field]: value } : o)) }
}

function setLeg(c: Contract, objectiveId: string, legId: string, patch: Partial<PickupLeg>): Contract {
  return {
    ...c,
    objectives: c.objectives.map((o) => (o.id === objectiveId ? { ...o, pickups: o.pickups.map((l) => (l.id === legId ? { ...l, ...patch } : l)) } : o))
  }
}

/** A new total; an objective's single leg carries the whole of it, unless its amount was entered. */
function setScuTotal(c: Contract, objectiveId: string, value: number): Contract {
  const next = setObjectiveField(c, objectiveId, 'scuTotal', value)
  return setObjectiveField(next, objectiveId, 'pickups', legsAtTotal(c, next.objectives.find((o) => o.id === objectiveId)!, value))
}

/**
 * Writes an objective's scuTotal. A value below the cargo already moved is rejected for the user
 * and, for log/reader input, kept visible as a conflict instead of being applied or lost.
 */
function writeScuTotal(
  state: AppState,
  c: Contract,
  objective: Objective,
  value: number,
  origin: Origin,
  now: string,
  ref: ReferenceData
): ApplyResult {
  const path = `objectives.${objective.id}.scuTotal`
  const moved = (state.aboard[objective.id] ?? 0) + (state.delivered[objective.id] ?? 0)
  let next: Contract
  if (value < moved) {
    if (origin === 'user') return fail('scuTotal is below the cargo already aboard or delivered')
    next = conflictIfNew(c, path, objective.scuTotal, value, origin, now)
  } else {
    next = writeField(c, path, objective.scuTotal, value, origin, now, (x) => setScuTotal(x, objective.id, value))
  }
  if (next === c) return ok(state)
  return ok(rekeyObjective(state, withContract(state, next), objective.id, ref))
}

function editField(
  state: AppState,
  cmd: Extract<Command, { type: 'field.edit' }>,
  ref: ReferenceData,
  now: string
): ApplyResult {
  const c = state.contracts[cmd.contractId]
  if (!c) return fail(`unknown contract ${cmd.contractId}`)
  const invalid = validate(cmd.field, cmd.value, ref)
  if (invalid) return fail(invalid)

  if (cmd.objectiveId === null) {
    if (!CONTRACT_FIELDS.includes(cmd.field)) return fail(`${cmd.field} needs an objectiveId`)
    const field = cmd.field as 'title' | 'reward' | 'maxBoxSize'
    const next = writeField(c, field, c[field], cmd.value, cmd.origin, now, (x) => ({ ...x, [field]: cmd.value }))
    if (next === c) return ok(state)
    const written = withContract(state, next)
    // a box size limit re-splits the cargo: carry the confirmed spots over to the new boxes
    return ok(field === 'maxBoxSize' ? next.objectives.reduce((s, o) => rekeyObjective(state, s, o.id, ref), written) : written)
  }

  if (!OBJECTIVE_FIELDS.includes(cmd.field)) return fail(`${cmd.field} is a contract field`)
  const objective = c.objectives.find((o) => o.id === cmd.objectiveId)
  if (!objective) return fail(`unknown objective ${cmd.objectiveId}`)
  const field = cmd.field as 'commodity' | 'scuTotal' | 'pickup' | 'destination'
  const objectiveId = cmd.objectiveId
  if (field === 'scuTotal') return writeScuTotal(state, c, objective, cmd.value as number, cmd.origin, now, ref)
  if (field === 'pickup') {
    // the objective-level pickup is its single leg's location; several legs are edited one by one
    const only = soleLeg(objective)
    if (!only) return fail('pickup can only be edited on an objective with one pickup; edit its pickups instead')
    return ok(writeLegLocation(state, c, objectiveId, only, cmd.value as string, cmd.rawText, cmd.origin, now))
  }
  const rawText = field === 'destination' ? cmd.rawText : undefined
  const next = writeField(c, `objectives.${objectiveId}.${field}`, objective[field], cmd.value, cmd.origin, now, (x) => {
    const written = setObjectiveField(x, objectiveId, field, cmd.value)
    return rawText === undefined ? written : setObjectiveField(written, objectiveId, 'rawDestination', rawText)
  })
  return ok(next === c ? state : withContract(state, next))
}

/** The places of a contract matched so far: its objectives' destinations and pickup legs. */
const knownPlaces = (c: Contract): (string | null)[] => c.objectives.flatMap((o) => [o.destination, ...o.pickups.map((l) => l.location)])

/**
 * A place of a contract read from the log. A name several locations share ("Stanton Gateway" is in Nyx and in
 * Pyro) takes the system of the contract's other known places when they are all in one; it stays null otherwise.
 */
function placeOf(raw: string, ref: ReferenceData, known: (string | null)[]): string | null {
  const direct = matchLocation(raw, ref.locations)?.id ?? null
  if (direct !== null) return direct
  const system = contractSystemHint(known, ref.locationById)
  return system === null ? null : (matchLocation(raw, ref.locations, { system })?.id ?? null)
}

/**
 * Destinations still null only because their name is shared between systems ("Stanton Gateway") take the system
 * of the contract's places known by now (text matches and marker positions). A destination the owner cleared
 * (user provenance) stays null.
 */
function resolveSharedNames(c: Contract, ref: ReferenceData, now: string): Contract {
  let next = c
  for (const o of c.objectives) {
    const path = `objectives.${o.id}.destination`
    if (o.destination !== null || !o.rawDestination || c.provenance[path]?.origin === 'user') continue
    const resolved = placeOf(o.rawDestination, ref, knownPlaces(next))
    if (resolved === null) continue
    next = setObjectiveField(next, o.id, 'destination', resolved)
    next = { ...next, provenance: { ...next.provenance, [path]: { origin: 'log', at: now } } }
  }
  return next
}

/** The objective of a bound scanned contract the log's objective is: same commodity, same destination (or one not known on a side), not yet given a log index. */
function scannedObjective(c: Contract, cmd: Extract<Command, { type: 'objective.added' }>, ref: ReferenceData): Objective | undefined {
  const destination = placeOf(cmd.rawDestination, ref, knownPlaces(c))
  return c.objectives.find(
    (o) => o.logIndex === undefined && o.commodity.toLowerCase() === cmd.commodity.toLowerCase() && (o.destination === null || destination === null || o.destination === destination)
  )
}

function addObjective(
  state: AppState,
  cmd: Extract<Command, { type: 'objective.added' }>,
  ref: ReferenceData,
  now: string
): ApplyResult {
  const c = state.contracts[cmd.contractId]
  if (!c) return fail(`unknown contract ${cmd.contractId}`)
  if (!isNonEmptyString(cmd.commodity)) return fail('commodity must be a non-empty string')
  const invalid = validate('scuTotal', cmd.scuTotal, ref)
  if (invalid) return fail(invalid)
  if (cmd.logIndex !== undefined && !(Number.isInteger(cmd.logIndex) && cmd.logIndex >= 0)) return fail('logIndex must be an integer >= 0')
  // a row Quick Fix adds whose destination the game did not name is always its own objective: rows waiting for their
  // destination all share the game's placeholder text, and merging them by it would lose one's SCU (RVF-R1). The log's
  // own objectives still merge by their texts, so a replay adds nothing
  if (cmd.origin === 'user' && isDestinationPlaceholder(cmd.rawDestination)) return addNewObjective(state, c, cmd, ref, now)
  // the log names each drop-off by its index: the objective with that index first, then by the texts one that has no
  // index yet or the same; never one the log gave another index, which is another drop-off (RVF-R11)
  const byIndex = cmd.logIndex === undefined ? undefined : c.objectives.find((o) => o.logIndex === cmd.logIndex)
  const sameIndex = (o: Objective): boolean => cmd.logIndex === undefined || o.logIndex === undefined || o.logIndex === cmd.logIndex
  const existing =
    byIndex ??
    c.objectives.find((o) => sameIndex(o) && o.rawCommodity === cmd.commodity && o.rawDestination === cmd.rawDestination) ??
    // a bound scan's objective, whose texts came from the screen: the same commodity to the same place
    (c.boundFrom === undefined ? undefined : scannedObjective(c, cmd, ref))
  if (existing) {
    const r = writeScuTotal(state, c, existing, cmd.scuTotal, cmd.origin, now, ref)
    if (!r.ok) return r
    const current = r.state.contracts[c.id]!
    // the first index the log gave this objective stays its own
    const indexed = cmd.logIndex !== undefined && existing.logIndex === undefined ? setObjectiveField(current, existing.id, 'logIndex', cmd.logIndex) : current
    const filled = resolveSharedNames(fillFromMarkers(indexed, existing.id, cmd, ref, now, r.state.collected), ref, now)
    return filled === current ? r : ok(withContract(r.state, filled))
  }
  return addNewObjective(state, c, cmd, ref, now)
}

/** Adds `cmd` as a new objective of `c` (the first free `<contract>:<n>`). */
function addNewObjective(
  state: AppState,
  c: Contract,
  cmd: Extract<Command, { type: 'objective.added' }>,
  ref: ReferenceData,
  now: string
): ApplyResult {
  const rawPickup = c.rawPickup ?? null
  const id = nextObjectiveId(c.id, c.objectives.map((o) => o.id))
  const markers = cmd.pickupLegs ?? []
  if (!Array.isArray(markers) || markers.some((m, i) => !Number.isInteger(m?.index) || m.index < 0 || markers.findIndex((x) => x.index === m.index) !== i)) {
    return fail('pickupLegs must list distinct marker indices')
  }
  // the pickup text and the destination fix each other's system when one of them is ambiguous
  const known = knownPlaces(c)
  const directDestination = matchLocation(cmd.rawDestination, ref.locations)?.id ?? null
  const textMatch = rawPickup ? placeOf(rawPickup, ref, [...known, directDestination]) : null
  const destination = directDestination ?? placeOf(cmd.rawDestination, ref, [...known, textMatch])
  const single = singleLeg(id, textMatch, rawPickup, cmd.scuTotal)
  const pickups: PickupLeg[] =
    markers.length > 1
      ? markers.map((m): PickupLeg => ({ id: `${id}~p${m.index}`, location: null, rawLocation: null, scu: null, source: 'log' }))
      : [markers.length === 1 ? { ...single, id: `${id}~p${markers[0]!.index}` } : single]
  const objective: Objective = {
    id,
    commodity: cmd.commodity,
    rawCommodity: cmd.commodity,
    scuTotal: cmd.scuTotal,
    pickups,
    destination,
    rawDestination: cmd.rawDestination,
    ...(cmd.logIndex !== undefined && { logIndex: cmd.logIndex })
  }
  const stamp = { origin: cmd.origin, at: now }
  const provenance = { ...c.provenance }
  provenance[`objectives.${id}.commodity`] = stamp
  provenance[`objectives.${id}.scuTotal`] = stamp
  for (const leg of pickups) if (leg.location !== null) provenance[legPath(id, leg.id, 'location')] = stamp
  if (objective.destination !== null) provenance[`objectives.${id}.destination`] = stamp
  const added: Contract = { ...c, objectives: [...c.objectives, objective], provenance }
  return ok(withContract(state, resolveSharedNames(fillFromMarkers(added, objective.id, cmd, ref, now, state.collected), ref, now)))
}

/**
 * Last step of the resolution order (user value -> text match -> marker position -> null): fills a
 * pickup legs and the destination that are still null from the log marker positions. Each pickup
 * marker is the leg `${objectiveId}~p${index}`; a missing one is added (never renumbering the others,
 * a single leg turning multi by MP-R1). A position never replaces a value the owner set: it raises a
 * conflict instead, and a replay of the same markers adds nothing.
 */
function fillFromMarkers(
  c: Contract,
  objectiveId: string,
  cmd: Extract<Command, { type: 'objective.added' }>,
  ref: ReferenceData,
  now: string,
  collected: Record<string, number>
): Contract {
  const found = c.objectives.find((o) => o.id === objectiveId)
  if (!found) return c
  let objective = found
  let next = c
  const stamp = (path: string): void => {
    next = { ...next, provenance: { ...next.provenance, [path]: { origin: 'log', at: now } } }
  }
  const markers = cmd.pickupLegs ?? []
  // the lone marker of a one-pickup contract belongs to the objective's single leg, whatever its index
  const only = soleLeg(found)
  const legIdOf = (index: number): string => (markers.length === 1 && only?.source === 'single' ? only.id : `${objectiveId}~p${index}`)
  const removed = found.removedLegs ?? []
  const missing = markers.filter((m) => !found.pickups.some((l) => l.id === legIdOf(m.index)) && !removed.includes(legIdOf(m.index)))
  if (missing.length > 0) {
    const added = missing.map((m): PickupLeg => ({ id: legIdOf(m.index), location: null, rawLocation: null, scu: null, source: 'log' }))
    next = setObjectiveField(next, objectiveId, 'pickups', [...legsAfterAdd(next, found, collected, 'log'), ...added])
    objective = next.objectives.find((o) => o.id === objectiveId)!
  }
  for (const m of markers) {
    const leg = objective.pickups.find((l) => l.id === legIdOf(m.index))
    if (!leg) continue // removed by the owner
    const hit = m.pos ? locationAt(m.pos, ref.locations) : null
    const path = legPath(objectiveId, leg.id, 'location')
    // only a null leg or one the owner set takes part: a text match or an earlier log value stays
    if (hit && (leg.location === null || next.provenance[path]?.origin === 'user')) {
      next = writeField(next, path, leg.location, hit.id, 'log', now, (x) => setLeg(x, objectiveId, leg.id, { location: hit.id }))
    }
  }
  const destHit = cmd.destPos && objective.destination === null ? locationAt(cmd.destPos, ref.locations) : null
  if (destHit) {
    next = setObjectiveField(next, objectiveId, 'destination', destHit.id)
    stamp(`objectives.${objectiveId}.destination`)
  }
  return next
}

const isIdList = (v: unknown): boolean => v === undefined || (Array.isArray(v) && v.every((x) => typeof x === 'string'))

function moveCargo(
  state: AppState,
  cmd: Extract<Command, { type: 'cargo.pickedUp' | 'cargo.delivered' }>,
  ref: ReferenceData
): ApplyResult {
  const found = findObjective(state, cmd.objectiveId)
  if (!found) return fail(`unknown objective ${cmd.objectiveId}`)
  if (!Number.isInteger(cmd.scu) || cmd.scu <= 0) return fail('scu must be an integer > 0')
  if (!isIdList(cmd.boxIds)) return fail('boxIds must be a list of box ids')
  const aboard = state.aboard[cmd.objectiveId] ?? 0
  const delivered = state.delivered[cmd.objectiveId] ?? 0
  // CC-R7: a finished contract takes no cargo aboard (a stale pickup would otherwise be delivered again by CC-R4)
  if (cmd.type === 'cargo.pickedUp' && found.contract.status !== 'active') return fail(`contract ${found.contract.id} has ended`)
  // CC-R8: the drop of a contract already completed with nothing aboard (its completion delivered it) is a no-op, so a
  // STOP DONE batch built before the completion still records the rest of the stop
  if (cmd.type === 'cargo.delivered' && found.contract.status === 'completed' && aboard === 0) return ok(state)
  if (cmd.type === 'cargo.pickedUp') {
    if (cmd.placements !== undefined && !Array.isArray(cmd.placements)) return fail('placements must be a list')
    if (aboard + delivered + cmd.scu > found.objective.scuTotal) return fail('picked up more than the objective total')
    const legId = cmd.legId ?? soleLeg(found.objective)?.id ?? null
    if (legId !== null && !found.objective.pickups.some((l) => l.id === legId)) return fail(`unknown pickup ${legId} of objective ${cmd.objectiveId}`)
    const collected = legId === null ? state.collected : { ...state.collected, [legId]: (state.collected[legId] ?? 0) + cmd.scu }
    const next = { ...state, aboard: { ...state.aboard, [cmd.objectiveId]: aboard + cmd.scu }, collected }
    return ok(rekeyObjective(state, next, cmd.objectiveId, ref, { added: cmd.boxIds, placements: cmd.placements }))
  }
  if (cmd.scu > aboard) return fail('delivered more than is aboard')
  const next = {
    ...state,
    aboard: { ...state.aboard, [cmd.objectiveId]: aboard - cmd.scu },
    delivered: { ...state.delivered, [cmd.objectiveId]: delivered + cmd.scu }
  }
  return ok(rekeyObjective(state, next, cmd.objectiveId, ref, { removed: cmd.boxIds }))
}

function withoutKeys<T>(map: Record<string, T>, drop: (key: string) => boolean): Record<string, T> {
  return Object.fromEntries(Object.entries(map).filter(([k]) => !drop(k)))
}

/** Drops placements, pins and off-grid toggles of the matching boxes, and the confirmed boxes left without support. */
function releaseBoxes(state: AppState, drop: (boxId: string) => boolean, ref: ReferenceData): AppState {
  const hit = (map: Record<string, BoxPlacement>): boolean => Object.keys(map).some(drop)
  if (!hit(state.boxPlacements) && !hit(state.boxPins) && !state.boxOffGrid.some(drop)) return state
  // a box that rested on a released one is unconfirmed too (support fixpoint)
  return {
    ...state,
    boxPlacements: supportFixpoint(state, withoutKeys(state.boxPlacements, drop), ref),
    boxPins: withoutKeys(state.boxPins, drop),
    boxOffGrid: state.boxOffGrid.filter((id) => !drop(id))
  }
}

/**
 * Records placements as one replacement: each is checked against the others in the command and the
 * stored placements of boxes not in it, so a box may take a spot another box of the same command
 * leaves (two boxes can swap spots).
 */
function placeConfirmed(state: AppState, given: BoxPlacement[], ref: ReferenceData): ApplyResult {
  if (!Array.isArray(given)) return fail('placements must be a list')
  // CC-R8: spots of boxes of a contract no longer active (a batch built before its end) are dropped, not refused
  const placements = given.filter((p) => {
    const objectiveId = typeof p?.boxId === 'string' ? parseBoxId(p.boxId)?.objectiveId : undefined
    const contract = objectiveId === undefined ? undefined : findObjective(state, objectiveId)?.contract
    return !contract || contract.status === 'active'
  })
  const replaced = new Set(placements.map((p) => p.boxId))
  const after = [...Object.values(state.boxPlacements).filter((o) => !replaced.has(o.boxId)), ...placements]
  const placed = { ...state.boxPlacements }
  for (const p of placements) {
    const invalid = placementProblem(state, p, ref, after, { aboard: true }) ?? supportProblem(state, p, ref, after)
    if (invalid) return fail(invalid)
    placed[p.boxId] = p
  }
  const stranded = strandedProblem(state, Object.values(state.boxPlacements), Object.values(placed), ref)
  if (stranded) return fail(stranded)
  // a box confirmed on the grid is no longer off it
  return ok({
    ...state,
    boxPlacements: placed,
    boxPins: withoutKeys(state.boxPins, (id) => id in placed),
    boxOffGrid: state.boxOffGrid.filter((id) => !(id in placed))
  })
}

/**
 * A drag: a box aboard (confirmed or not) is confirmed at the new spot — the owner moved a real box —
 * when it rests on the floor or on boxes at least its size and leaves no box above it unsupported;
 * an off-grid box moved onto a bay this way is back on the grid (its toggle goes). A box still
 * waiting gets a pin, the planner's target for loading it. A pin may overlap a confirmed box: that
 * box may leave before this one loads (a load taking the spot of a box delivered at the same stop),
 * and the planner checks every pin against who is aboard when.
 */
function moveBox(state: AppState, p: BoxPlacement, ref: ReferenceData): ApplyResult {
  const invalid = placementProblem(state, p, ref)
  if (invalid) return fail(invalid)
  if (placementProblem(state, p, ref, [], { aboard: true }) === null) {
    const clash = placementProblem(state, p, ref, Object.values(state.boxPlacements))
    if (clash) return fail(clash)
    const placed = { ...state.boxPlacements, [p.boxId]: p }
    const unsupported = supportProblem(state, p, ref, Object.values(placed)) ?? strandedProblem(state, Object.values(state.boxPlacements), Object.values(placed), ref)
    if (unsupported) return fail(unsupported)
    return ok({
      ...state,
      boxPlacements: placed,
      boxPins: withoutKeys(state.boxPins, (id) => id === p.boxId),
      boxOffGrid: state.boxOffGrid.filter((id) => id !== p.boxId)
    })
  }
  return ok({ ...state, boxPins: { ...state.boxPins, [p.boxId]: p } })
}

function setAboard(state: AppState, objectiveId: string, scu: number, ref: ReferenceData): ApplyResult {
  const found = findObjective(state, objectiveId)
  if (!found) return fail(`unknown objective ${objectiveId}`)
  const delivered = state.delivered[objectiveId] ?? 0
  // CC-R7: lowering what a finished contract has aboard stays possible (unloaded in game), raising it does not
  if (found.contract.status !== 'active' && scu > (state.aboard[objectiveId] ?? 0)) return fail(`contract ${found.contract.id} has ended`)
  if (!Number.isInteger(scu) || scu < 0 || scu > found.objective.scuTotal - delivered) {
    return fail('aboard must be an integer between 0 and the SCU not yet delivered')
  }
  const next = withSoleCollected({ ...state, aboard: { ...state.aboard, [objectiveId]: scu } }, found.objective)
  return ok(rekeyObjective(state, next, objectiveId, ref))
}

/**
 * MP-R2: an objective with one pickup has collected there everything aboard or delivered, so ADJUST
 * ABOARD / DELIVERED keep its leg's `collected` with them. With several legs the edit does not say
 * which leg it concerns: `collected` stays, and the plan never picks more than the objective has left.
 */
function withSoleCollected(state: AppState, objective: Objective): AppState {
  const only = soleLeg(objective)
  if (!only) return state
  const moved = (state.aboard[objective.id] ?? 0) + (state.delivered[objective.id] ?? 0)
  const rest = withoutKeys(state.collected, (id) => id === only.id)
  return { ...state, collected: moved > 0 ? { ...rest, [only.id]: moved } : rest }
}

function setDelivered(state: AppState, objectiveId: string, scu: number, ref: ReferenceData): ApplyResult {
  const found = findObjective(state, objectiveId)
  if (!found) return fail(`unknown objective ${objectiveId}`)
  const total = found.objective.scuTotal
  if (!Number.isInteger(scu) || scu < 0 || scu > total) return fail('delivered must be an integer between 0 and the objective total')
  const aboard = Math.min(state.aboard[objectiveId] ?? 0, total - scu)
  const next = withSoleCollected({ ...state, delivered: { ...state.delivered, [objectiveId]: scu }, aboard: { ...state.aboard, [objectiveId]: aboard } }, found.objective)
  return ok(rekeyObjective(state, next, objectiveId, ref))
}

/** Selecting another ship puts it first in the recent ships, then switches to it; the current ship again changes nothing (RVF-R8). */
function selectShip(state: AppState, name: string | null, ref: ReferenceData, now: string): AppState {
  if (name === state.shipName) return state
  return rememberShip(switchShip(state, name, ref, now), state.shipName, name)
}

/** Switching ship drops placements and pins that are no longer a legal spot on the new ship. */
function switchShip(state: AppState, name: string | null, ref: ReferenceData, now: string): AppState {
  if (name === state.shipName) return state
  // the new ship's box sizes can split the cargo differently: carry the spots over first
  const objectives = Object.values(state.contracts).flatMap((c) => c.objectives)
  // a pin the new split cannot carry is reported by the PLACEMENTS CLEARED line below, not counted as lost
  const rekeyed = objectives.reduce((s, o) => rekeyObjective(state, s, o.id, ref), { ...state, shipName: name })
  const { lostPins: _lost, ...rest } = rekeyed
  const moved: AppState = state.lostPins ? { ...rest, lostPins: state.lostPins } : rest
  // an entry stays only when it is still a legal spot on the new ship (a bay id can exist on both with another size)
  const stale = (map: Record<string, BoxPlacement>) => (id: string) => placementProblem(moved, map[id]!, ref) !== null
  const next = {
    ...moved,
    boxPlacements: supportFixpoint(moved, withoutKeys(moved.boxPlacements, stale(moved.boxPlacements)), ref),
    boxPins: withoutKeys(moved.boxPins, stale(moved.boxPins))
  }
  const count = (s: AppState): number => Object.keys(s.boxPlacements).length + Object.keys(s.boxPins).length
  if (count(next) === count(state)) return next
  const warnings = [...next.parseWarnings, { line: 'PLACEMENTS CLEARED: ship changed', at: now }]
  return { ...next, parseWarnings: warnings.slice(-MAX_PARSE_WARNINGS) }
}

const LEG_SOURCES: readonly PickupLeg['source'][] = ['log', 'reader', 'user', 'single']

/**
 * Returns an error message, or null when the legs are a valid pickup list for the objective. Leg ids
 * key `collected`, so one already used anywhere (`taken`) is rejected too.
 */
function legsProblem(objectiveId: string, scuTotal: number, legs: PickupLeg[], ref: ReferenceData, taken: ReadonlySet<string>): string | null {
  if (!Array.isArray(legs)) return 'pickups must be a list'
  const shape = pickupsProblem(objectiveId, scuTotal, legs)
  if (shape) return shape
  for (const l of legs) {
    if (taken.has(l.id)) return `invalid or duplicate pickup id ${l.id}`
    if (l.location !== null && !ref.locationById.has(l.location)) return 'pickup location must be a known location id'
    if (!LEG_SOURCES.includes(l.source)) return `invalid pickup source ${String(l.source)}`
  }
  return knownScu(legs) > scuTotal ? overTotal(scuTotal) : null
}

const knownScu = (legs: PickupLeg[]): number => legs.reduce((sum, l) => sum + (l.scu ?? 0), 0)
const overTotal = (scuTotal: number): string => `MORE THAN THE CONTRACT TOTAL (${scuTotal} SCU)`

function addManual(state: AppState, contract: ManualContract, ref: ReferenceData, now: string): ApplyResult {
  if (state.contracts[contract.id]) return fail(`contract ${contract.id} already exists`)
  let invalid = validate('title', contract.title, ref)
  if (!invalid && contract.reward !== null) invalid = validate('reward', contract.reward, ref)
  if (!invalid && contract.maxBoxSize !== null) invalid = validate('maxBoxSize', contract.maxBoxSize, ref)
  const ids = new Set<string>()
  const legIds = new Set(Object.values(state.contracts).flatMap((c) => c.objectives.flatMap((o) => o.pickups.map((l) => l.id))))
  for (const o of contract.objectives) {
    if (invalid) break
    invalid = validate('commodity', o.commodity, ref) ?? validate('scuTotal', o.scuTotal, ref)
    if (!invalid && o.pickups !== undefined) invalid = legsProblem(o.id, o.scuTotal, o.pickups, ref, legIds)
    for (const l of o.pickups ?? []) legIds.add(l.id)
    if (!invalid && o.destination !== null) invalid = validate('destination', o.destination, ref)
    if (!invalid && (!isNonEmptyString(o.id) || ids.has(o.id))) invalid = `invalid or duplicate objective id ${o.id}`
    ids.add(o.id)
  }
  if (invalid) return fail(invalid)

  const stamp = { origin: 'user' as const, at: now }
  const provenance: Contract['provenance'] = { title: stamp }
  if (contract.reward !== null) provenance.reward = stamp
  if (contract.maxBoxSize !== null) provenance.maxBoxSize = stamp
  const objectives: Objective[] = contract.objectives.map((o) => ({
    ...o,
    rawCommodity: o.commodity,
    pickups: o.pickups ? o.pickups.map((l) => ({ ...l })) : [singleLeg(o.id, null, null, o.scuTotal)]
  }))
  for (const o of objectives) {
    provenance[`objectives.${o.id}.commodity`] = stamp
    provenance[`objectives.${o.id}.scuTotal`] = stamp
    for (const l of o.pickups) {
      if (l.location !== null) provenance[legPath(o.id, l.id, 'location')] = stamp
      if (l.scu !== null && l.source !== 'single') provenance[legPath(o.id, l.id, 'scu')] = stamp
    }
    if (o.destination !== null) provenance[`objectives.${o.id}.destination`] = stamp
  }
  return ok(
    withContract(state, {
      ...contract,
      status: 'active',
      origin: 'user',
      rawPickup: contract.rawPickup ?? null,
      objectives,
      provenance,
      conflicts: []
    })
  )
}

function findLeg(state: AppState, objectiveId: string, legId: string): { contract: Contract; objective: Objective; leg: PickupLeg } | string {
  const found = findObjective(state, objectiveId)
  if (!found) return `unknown objective ${objectiveId}`
  const leg = found.objective.pickups.find((l) => l.id === legId)
  return leg ? { ...found, leg } : `unknown pickup ${legId} of objective ${objectiveId}`
}

/** Writes a leg's location under the user-wins rule; the raw text, when given, is kept as read. */
function writeLegLocation(
  state: AppState,
  c: Contract,
  objectiveId: string,
  leg: PickupLeg,
  location: string | null,
  rawLocation: string | null | undefined,
  origin: Origin,
  now: string
): AppState {
  let next = writeField(c, legPath(objectiveId, leg.id, 'location'), leg.location, location, origin, now, (x) => setLeg(x, objectiveId, leg.id, { location }))
  if (rawLocation !== undefined && rawLocation !== leg.rawLocation) next = setLeg(next, objectiveId, leg.id, { rawLocation })
  return next === c ? state : withContract(state, next)
}

/**
 * Records how much a leg holds (null: unknown again). The known legs may not add up past the
 * objective total. On a leg already collected, the entry corrects what was collected there, and
 * aboard follows by the difference.
 */
function setLegScu(state: AppState, cmd: Extract<Command, { type: 'leg.setScu' }>, ref: ReferenceData, now: string): ApplyResult {
  const found = findLeg(state, cmd.objectiveId, cmd.legId)
  if (typeof found === 'string') return fail(found)
  const { contract: c, objective, leg } = found
  const scu = cmd.scu
  if (scu !== null && !(Number.isInteger(scu) && scu >= 0)) return fail('scu must be an integer >= 0 or null')
  const collected = state.collected[leg.id] ?? 0
  if (scu === null && collected > 0) return fail('a pickup with collected cargo needs its SCU')
  if (scu !== null && knownScu(objective.pickups.filter((l) => l.id !== leg.id)) + scu > objective.scuTotal) return fail(overTotal(objective.scuTotal))

  const next = writeField(c, legPath(objective.id, leg.id, 'scu'), leg.scu, scu, cmd.origin, now, (x) => setLeg(x, objective.id, leg.id, { scu }))
  const written = next === c ? state : withContract(state, next)
  const stored = next.objectives.find((o) => o.id === objective.id)!.pickups.find((l) => l.id === leg.id)!.scu
  // the leg's waiting boxes split anew: pins follow their physical box (rekeyObjective)
  if (scu === null || stored !== scu || collected === 0 || collected === scu) return ok(rekeyObjective(state, written, objective.id, ref))
  const delivered = state.delivered[objective.id] ?? 0
  const aboard = Math.min(Math.max(0, (state.aboard[objective.id] ?? 0) + scu - collected), objective.scuTotal - delivered)
  const moved = { ...written, aboard: { ...written.aboard, [objective.id]: aboard }, collected: { ...written.collected, [leg.id]: scu } }
  return ok(rekeyObjective(state, moved, objective.id, ref))
}

/**
 * A pickup the owner adds: unknown amount, id `${objectiveId}~u${k}` after the highest k present.
 * A single leg stops carrying the whole total (MP-R1): its amount becomes unknown too, unless it was
 * entered (user/reader) or cargo was already collected there.
 */
function addLeg(state: AppState, cmd: Extract<Command, { type: 'leg.add' }>, ref: ReferenceData, now: string): ApplyResult {
  const found = findObjective(state, cmd.objectiveId)
  if (!found) return fail(`unknown objective ${cmd.objectiveId}`)
  if (cmd.location !== null && !ref.locationById.has(cmd.location)) return fail('location must be a known location id')
  const { contract: c, objective } = found
  const leg: PickupLeg = { id: nextUserLegId(objective.id, objective.pickups.map((l) => l.id)), location: cmd.location, rawLocation: cmd.rawLocation ?? null, scu: null, source: 'user' }
  const provenance = leg.location === null ? c.provenance : { ...c.provenance, [legPath(objective.id, leg.id, 'location')]: { origin: 'user' as const, at: now } }
  const objectives = c.objectives.map((o) => (o.id === objective.id ? { ...o, pickups: [...legsAfterAdd(c, objective, state.collected, 'user'), leg] } : o))
  // the other legs' amounts can turn into estimates and split anew: pins follow their box
  return ok(rekeyObjective(state, withContract(state, { ...c, objectives, provenance }), objective.id, ref))
}

/** Drops a pickup nothing was collected at, with its provenance, conflicts and waiting-box pins. */
function removeLeg(state: AppState, cmd: Extract<Command, { type: 'leg.remove' }>, ref: ReferenceData): ApplyResult {
  const found = findLeg(state, cmd.objectiveId, cmd.legId)
  if (typeof found === 'string') return fail(found)
  const { contract: c, objective, leg } = found
  if ((state.collected[leg.id] ?? 0) > 0) return fail('a pickup with collected cargo cannot be removed')
  if (objective.pickups.length === 1) return fail('an objective needs at least one pickup')
  const prefix = `objectives.${objective.id}.pickups.${leg.id}.`
  const next: Contract = {
    ...c,
    objectives: c.objectives.map((o) => (o.id === objective.id ? { ...o, pickups: o.pickups.filter((l) => l.id !== leg.id), removedLegs: [...new Set([...(o.removedLegs ?? []), leg.id])] } : o)),
    provenance: withoutKeys(c.provenance, (path) => path.startsWith(prefix)),
    conflicts: c.conflicts.filter((x) => !x.path.startsWith(prefix))
  }
  const written = { ...withContract(state, next), collected: withoutKeys(state.collected, (id) => id === leg.id) }
  // the removed leg's pins go with it; the other legs' estimates split anew and their pins follow their box
  const legBox = (id: string): boolean => id.startsWith(`${leg.id}#`)
  return ok(rekeyObjective(releaseBoxes(state, legBox, ref), releaseBoxes(written, legBox, ref), objective.id, ref))
}

/**
 * The owner keeps boxes aboard off the grid (`offGrid: true`): their confirmed spots go (the boxes
 * that rested on them are unconfirmed too, as in a release) and the planner keeps them off the grid
 * until they are delivered or moved back. `offGrid: false` only removes the toggles: the next plan
 * places the boxes.
 */
function setOffGrid(state: AppState, boxIds: string[], offGrid: boolean, ref: ReferenceData): ApplyResult {
  if (!Array.isArray(boxIds) || !isIdList(boxIds)) return fail('boxIds must be a list of box ids')
  if (typeof offGrid !== 'boolean') return fail('offGrid must be a boolean')
  const ids = new Set(boxIds)
  if (!offGrid) return ok({ ...state, boxOffGrid: state.boxOffGrid.filter((id) => !ids.has(id)) })
  for (const id of ids) {
    const box = parseBoxId(id)
    const boxes = box && box.legId === null ? boxesIn(state, box.objectiveId, ref) : null
    if (!box || !boxes || box.index < boxes.aboard[0] || box.index >= boxes.aboard[1]) return fail(`box ${id} is not aboard`)
  }
  const released = releaseBoxes(state, (id) => ids.has(id), ref)
  return ok({ ...released, boxOffGrid: [...new Set([...state.boxOffGrid, ...ids])] })
}

/** the SCU of a contract still recorded aboard */
const aboardOf = (state: AppState, c: Contract): number => c.objectives.reduce((n, o) => n + (state.aboard[o.id] ?? 0), 0)

/**
 * CC-R2: every objective's cargo still aboard delivered, as cargo.delivered would (its boxes leave the hold model);
 * `moved`: the SCU delivered per objective. The legs never collected stay as they are.
 */
function deliverAboard(state: AppState, c: Contract, origin: Origin, ref: ReferenceData): { state: AppState; moved: NonNullable<Contract['completedAboard']> } | string {
  let next = state
  const moved: NonNullable<Contract['completedAboard']> = {}
  for (const o of c.objectives) {
    const scu = next.aboard[o.id] ?? 0
    if (!Number.isInteger(scu) || scu <= 0) continue
    // CC-R11: the sizes of the boxes aboard as the hold shows them (kept sizes, HC-R1), for RESTORE
    const boxes = boxesIn(next, o.id, ref)
    const sizes = boxes ? boxes.sizes.slice(boxes.aboard[0], boxes.aboard[1]) : []
    // through cargo.delivered, so rekeyObjective clears the objective's kept sizes with its boxes (HC-R16)
    const r = moveCargo(next, { type: 'cargo.delivered', origin, objectiveId: o.id, scu }, ref)
    if (!r.ok) return r.error
    next = r.state
    moved[o.id] = { scu, sizes }
  }
  return { state: next, moved }
}

/**
 * CC-R3: RESTORE of a contract the owner completed: active again (a later log end still applies, see contract.ended),
 * and the SCU its completion delivered (completedAboard) aboard again; trackRun takes that drop out of the run. The
 * boxes come back without a confirmed spot (the plan places them again).
 */
function restoreCompleted(state: AppState, c: Contract, now: string, ref: ReferenceData): AppState {
  const edited = writeField(c, 'status', c.status, 'active', 'user', now, ({ endedAt: _ended, completedAboard: _moved, ...x }) => ({ ...x, status: 'active' }))
  const aboard = { ...state.aboard }
  const delivered = { ...state.delivered }
  const kept = { ...state.aboardBoxes }
  const ship = ref.ships.find((s) => s.name === state.shipName) ?? null
  for (const [objectiveId, entry] of Object.entries(c.completedAboard ?? {})) {
    // a state saved while the entry was a bare SCU number (never released) reads as SCU without sizes
    const scu = typeof entry === 'number' ? entry : entry?.scu
    if (!c.objectives.some((o) => o.id === objectiveId) || typeof scu !== 'number' || !Number.isInteger(scu)) continue
    const back = Math.min(scu, delivered[objectiveId] ?? 0)
    if (back <= 0) continue
    const was = aboard[objectiveId] ?? 0
    aboard[objectiveId] = was + back
    delivered[objectiveId] = (delivered[objectiveId] ?? 0) - back
    // HC-R16, CC-R11: the boxes come back with their sizes when nothing else is aboard and the sizes still fit the ship
    // and the box limit; else the objective's kept sizes go and its aboard SCU is split as one total
    const sizes = typeof entry === 'object' && Array.isArray(entry.sizes) ? entry.sizes : null
    if (was === 0 && sizes && keptSizesValid(sizes, back, edited, ship)) kept[objectiveId] = [...sizes]
    else delete kept[objectiveId]
  }
  const aboardBoxes = Object.keys(kept).length > 0 || state.aboardBoxes !== undefined ? { aboardBoxes: kept } : {}
  return withContract({ ...state, aboard, delivered, ...aboardBoxes }, edited)
}

const COMPLETION_SIDES: readonly LogCompletion['side'][] = ['pickup', 'dropoff']

/**
 * A log completion of an active contract, recorded once: a replay of the same key (resync) changes nothing, and an
 * ended contract records none (its completions were dropped at its end). One that names the contract only is
 * bound to its stop by completionStop (one stop left, else the inventory code it came with); never by the START.
 */
function recordCompletion(state: AppState, cmd: Extract<Command, { type: 'log.objectiveCompleted' }>, ref: ReferenceData): ApplyResult {
  if (cmd.origin !== 'log') return fail('completions come from the game log')
  const contract = state.contracts[cmd.missionId]
  if (!contract) return fail(`unknown contract ${cmd.missionId}`)
  if (contract.status !== 'active') return fail(`contract ${cmd.missionId} has ended`)
  if (!COMPLETION_SIDES.includes(cmd.side)) return fail(`invalid side ${String(cmd.side)}`)
  if (!Number.isInteger(cmd.index) || cmd.index < 0) return fail('index must be an integer >= 0')
  if (typeof cmd.at !== 'string') return fail('at must be a timestamp')
  const key = completionKey(cmd.missionId, cmd.side, cmd.index)
  if (state.logCompletions?.[key]) return ok(state)
  const base: LogCompletion = { missionId: cmd.missionId, side: cmd.side, index: cmd.index, at: cmd.at, handled: false }
  const codeLocation = typeof cmd.inventoryCode === 'string' ? (ref.locationCodes?.[cmd.inventoryCode] ?? null) : null
  const entry: LogCompletion = { ...base, stop: completionStop(state, base, codeLocation) }
  return ok({ ...state, logCompletions: { ...state.logCompletions, [key]: entry } })
}

type CargoCommand = Extract<Command, { type: 'cargo.pickedUp' | 'cargo.delivered' | 'cargo.setAboard' | 'cargo.setDelivered' }>

/** An applied user cargo command stamps its contract and side (AppState.userCargoAt). */
function withUserCargo(before: AppState, r: ApplyResult, cmd: CargoCommand, now: string): ApplyResult {
  if (!r.ok || cmd.origin !== 'user' || r.state === before) return r
  const contractId = findObjective(r.state, cmd.objectiveId)?.contract.id
  if (!contractId) return r
  const side = cmd.type === 'cargo.pickedUp' || cmd.type === 'cargo.setAboard' ? 'pickup' : 'dropoff'
  return ok({ ...r.state, userCargoAt: { ...r.state.userCargoAt, [`${contractId}/${side}`]: now } })
}

/** a second confirm of the same GAME LOG line (another tablet): the client shows no error for it */
export const ALREADY_CONFIRMED = 'ALREADY CONFIRMED'

/**
 * Refused for an unknown or already handled key, so a second confirm (another tablet) changes nothing; `quiet`
 * (a stop batch settling what is still open) never fails.
 */
function handleCompletion(state: AppState, key: string, quiet: boolean): ApplyResult {
  const entry = typeof key === 'string' ? state.logCompletions?.[key] : undefined
  if (!entry || entry.handled) {
    if (quiet) return ok(state)
    return fail(entry ? ALREADY_CONFIRMED : `unknown log completion ${String(key)}`)
  }
  return ok({ ...state, logCompletions: { ...state.logCompletions, [key]: { ...entry, handled: true } } })
}

const SYSTEM_NAMES: readonly string[] = ['stanton', 'pyro', 'nyx']

/** A projected start that names a whole system ("Stanton", "Stanton System") or a body ("Hurston", "Pyro V"). */
export const isSystemOrBody = (name: string, ref: ReferenceData): boolean => {
  const n = normalize(name)
  return SYSTEM_NAMES.some((s) => n === s || n === `${s} system`) || ref.bodies.some((b) => normalize(b.name) === n)
}

/**
 * START from the log: the place a location event names, when it is a BCA location (an inventory code in
 * location-codes.json, or a projected start that matches a station, city or outpost). It applies only when it
 * is later than the last change of currentLocation (currentLocationSet): a manual change wins until the next
 * log location event, and a replayed older event changes nothing. Anything else is refused (skipped).
 */
function locationFromLog(state: AppState, cmd: Extract<Command, { type: 'location.fromLog' }>, ref: ReferenceData): ApplyResult {
  if (cmd.origin !== 'log') return fail('location events come from the game log')
  if (typeof cmd.at !== 'string') return fail('at must be a timestamp')
  let id: string | null = null
  if (typeof cmd.code === 'string') id = ref.locationCodes?.[cmd.code] ?? null
  else if (typeof cmd.name === 'string' && !isSystemOrBody(cmd.name, ref)) id = matchLocation(cmd.name, ref.locations)?.id ?? null
  if (id === null || !ref.locationById.has(id)) return fail('not a known place')
  const set = state.currentLocationSet
  if (set && cmd.at <= set.at) return ok(state)
  return ok(leftElsewhere({ ...state, currentLocation: id, currentLocationSet: { origin: 'log', at: cmd.at } }, id))
}

/**
 * Pure reducer: never mutates `state`. Failed commands return `ok: false` and change nothing. After
 * every command the location colors are brought up to date (deterministic, so replay and undo agree).
 */
export function applyCommand(state: AppState, cmd: Command, ref: ReferenceData, now: string): ApplyResult {
  const r = reduce(state, cmd, ref, now)
  return r.ok ? { ok: true, state: withLocationColors(trackRun(state, r.state, cmd, ref, now)) } : r
}

/** a log time when it is one, else `now` */
const timeOr = (at: unknown, now: string): string => (typeof at === 'string' && !Number.isNaN(Date.parse(at)) ? at : now)

/** the departures without the one at `place` (the field goes when none is left) */
function withoutDeparture(state: AppState, place: string): AppState {
  const left = (state.departures ?? []).filter((d) => d.place !== place)
  if (left.length === (state.departures ?? []).length) return state
  if (left.length > 0) return { ...state, departures: left }
  const { departures: _gone, ...rest } = state
  return rest
}

/**
 * STOP DONE moves START to the stop (the owner is there) unless START is there already, or the game log placed the
 * ship at another place within LOG_START_FRESH_MS (SA-R1): a catch-up confirm never pulls START back.
 */
function startMoves(state: AppState, place: string, now: string): boolean {
  if (state.currentLocation === place) return false
  const set = state.currentLocationSet
  return !(set?.origin === 'log' && Date.parse(now) - Date.parse(set.at) <= LOG_START_FRESH_MS)
}

/** `stop.done`: a visit is finished once (SA-R4); its departure card goes; START moves only by startMoves */
function finishStop(state: AppState, cmd: Extract<Command, { type: 'stop.done' }>, ref: ReferenceData, now: string): ApplyResult {
  if (typeof cmd.id !== 'string' || !cmd.id.includes('#')) return fail('id must be a stop visit')
  if (typeof cmd.place !== 'string' || !ref.locationById.has(cmd.place)) return fail(`unknown location ${String(cmd.place)}`)
  if (wrongRun(state, cmd.run)) return fail(STOP_FROM_ANOTHER_RUN)
  if (state.run?.doneStops?.includes(cmd.id)) return fail(STOP_ALREADY_DONE)
  const next = withoutDeparture(state, cmd.place)
  if (cmd.start !== true || !startMoves(state, cmd.place, now)) return ok(next)
  // START moves to the stop: the open visits elsewhere were left, as with any START change (SA-R28)
  return ok(leftElsewhere({ ...next, currentLocation: cmd.place, currentLocationSet: { origin: 'user', at: now } }, cmd.place))
}

/** `stop.left`: the log saw the ship leave a place with work not recorded; one card per place, the first kept */
function recordDeparture(state: AppState, cmd: Extract<Command, { type: 'stop.left' }>, ref: ReferenceData): ApplyResult {
  if (cmd.origin !== 'log') return fail('departures come from the game log')
  if (typeof cmd.place !== 'string' || !ref.locationById.has(cmd.place)) return fail(`unknown location ${String(cmd.place)}`)
  if (typeof cmd.at !== 'string' || Number.isNaN(Date.parse(cmd.at))) return fail('at must be a timestamp')
  if (typeof cmd.scu !== 'number' || !Number.isFinite(cmd.scu) || cmd.scu < 0) return fail('scu must be a number >= 0')
  const visit = typeof cmd.visit === 'string' && cmd.visit.includes('#') ? cmd.visit : undefined
  const since = typeof cmd.since === 'string' && !Number.isNaN(Date.parse(cmd.since)) ? cmd.since : null
  // one card per place: the same stay's card stays as first raised; a card from an earlier stay (the ship came back
  // after it) or about another visit is replaced (SA-R16)
  const old = state.departures?.find((d) => d.place === cmd.place)
  const laterStay = old !== undefined && since !== null && Date.parse(since) > Date.parse(old.at)
  if (old && !laterStay && (visit === undefined || old.visit === visit)) return ok(state)
  const others = (state.departures ?? []).filter((d) => d.place !== cmd.place)
  const parts = Array.isArray(cmd.parts) ? cmd.parts.filter((p) => typeof p === 'string') : undefined
  const card = { place: cmd.place, at: cmd.at, scu: cmd.scu, since, ...(visit !== undefined && { visit }), ...(parts && { parts }) }
  // the visit the card asks about was left: later work there starts a new one (SA-R22)
  return ok(markLeft({ ...state, departures: [...others, card] }, visit !== undefined ? [visit] : []))
}

/**
 * NOT DONE on a YOU LEFT card: the card goes and the visit it asked about is closed unfinished (`Run.closedStops`), so
 * work there later is a visit of its own, never that visit's old record (SA-R17).
 */
function dismissDeparture(state: AppState, place: string): ApplyResult {
  const card = state.departures?.find((d) => d.place === place && !d.notDone)
  if (!card) return fail('NO DEPARTURE TO ANSWER THERE')
  // kept, answered, so the same stay never asks again (SA-R23); a new stay replaces it
  const next: AppState = { ...state, departures: (state.departures ?? []).map((d) => (d === card ? { ...d, notDone: true as const } : d)) }
  const run = next.run
  const visit = card.visit
  // a visit with no work recorded under it is not closed: it burns no number (SA-R23)
  const worked = visit !== undefined && (run?.stops ?? []).some((s) => s.id === visit)
  if (!run || visit === undefined || !worked || run.doneStops?.includes(visit) || run.closedStops?.includes(visit)) return ok(next)
  return ok({ ...next, run: { ...run, closedStops: [...(run.closedStops ?? []), visit] } })
}

/** the visits recorded under some ids, still open (not finished, closed or left), marked left (SA-R22) */
function markLeft(state: AppState, ids: readonly string[]): AppState {
  const run = state.run
  if (!run || ids.length === 0) return state
  const ended = new Set([...(run.doneStops ?? []), ...(run.closedStops ?? []), ...(run.leftStops ?? [])])
  const fresh = [...new Set(ids)].filter((id) => !ended.has(id) && run.stops.some((s) => s.id === id))
  return fresh.length === 0 ? state : { ...state, run: { ...run, leftStops: [...(run.leftStops ?? []), ...fresh] } }
}

/** the ship is now at place (a log location, a START change): the open visits elsewhere were left (SA-R22) */
const leftElsewhere = (state: AppState, place: string | null): AppState =>
  markLeft(state, (state.run?.stops ?? []).flatMap((s) => (s.id !== undefined && s.place !== place ? [s.id] : [])))

/** the contract a command from the game log's lines names */
function loggedContract(cmd: Command): string | null {
  switch (cmd.type) {
    case 'contract.accepted':
    case 'contract.ended':
    case 'contract.reward':
      return cmd.id
    case 'objective.added':
      return cmd.contractId
    case 'log.objectiveCompleted':
      return cmd.missionId
    default:
      return null
  }
}

function reduce(state: AppState, cmd: Command, ref: ReferenceData, now: string): ApplyResult {
  // Polish 4 fix round 1 (C1): an archived contract is a tombstone. A replay of the log (startup, RESYNC) never
  // brings it back or ends it again; a payment the log reports after the archive goes into its history entry.
  const logged = loggedContract(cmd)
  // REMOVE (2026-11-30): a removed contract is a tombstone too, and its payment goes nowhere (no earnings effect)
  if (logged !== null && !state.contracts[logged] && state.removedContracts?.includes(logged)) return ok(state)
  if (logged !== null && !state.contracts[logged] && findArchived(state, logged)) {
    if (cmd.type === 'contract.reward' && cmd.origin === 'log' && typeof cmd.amount === 'number' && Number.isFinite(cmd.amount) && cmd.amount >= 0) {
      return ok(awardArchived(state, logged, cmd.amount, timeOr(cmd.at, now)))
    }
    return ok(state)
  }
  switch (cmd.type) {
    case 'contract.accepted': {
      if (state.contracts[cmd.id]) return ok(state)
      const candidates = cmd.origin === 'log' ? scannedCandidates(state, cmd) : []
      if (candidates.length === 1) return ok(bindScanned(state, candidates[0]!, cmd))
      const stamp = { origin: cmd.origin, at: now }
      return ok(
        withContract(state, {
          id: cmd.id,
          title: cmd.title,
          status: 'active',
          origin: cmd.origin,
          acceptedAt: cmd.acceptedAt,
          reward: null,
          maxBoxSize: null,
          objectives: [],
          rawPickup: cmd.rawPickup,
          provenance: { title: stamp },
          conflicts: [],
          ...(candidates.length > 1 && { notes: [MAY_DUPLICATE_SCAN] })
        })
      )
    }
    case 'objective.added':
      return addObjective(state, cmd, ref, now)
    case 'contract.ended': {
      const c = state.contracts[cmd.id]
      if (!c) return fail(`unknown contract ${cmd.id}`)
      if (!END_STATUSES.includes(cmd.status)) return fail(`invalid end status ${String(cmd.status)}`)
      // a user end (COMPLETE / ABANDON) owns the status like any other user edit. Final review F1: a contract the
      // owner made active again (RESTORE) still ends from the game: a log end it has not seen yet applies, no conflict
      const restored = cmd.origin !== 'user' && c.status === 'active' && c.provenance.status?.origin === 'user' && !seenOn(c.provenance.status).includes(cmd.status)
      const edited = restored
        ? {
            ...c,
            status: cmd.status,
            provenance: { ...c.provenance, status: { origin: cmd.origin, at: now } },
            conflicts: c.conflicts.filter((x) => x.path !== 'status')
          }
        : writeField(c, 'status', c.status, cmd.status, cmd.origin, now, (x) => ({ ...x, status: cmd.status }))
      // CC-R4: the log's completion of a contract already completed with cargo still aboard (phantom cargo, saved
      // before CC-R2) delivers that cargo; once delivered, a replay changes nothing again
      const repair = edited === c && c.status === 'completed' && cmd.status === 'completed' && cmd.origin === 'log' && aboardOf(state, c) > 0
      if (edited === c && !repair) return ok(state)
      // Polish 4: when it ended (its earnings count then when the log names no payment)
      const ended = END_STATUSES.includes(edited.status) && edited.status !== c.status ? { ...edited, endedAt: timeOr(cmd.at, now) } : edited
      // CC-R2: a completion (the owner's or the game's) takes the cargo still aboard as delivered at its destination, a
      // final drop like STOP DONE's (trackRun records its stop), before the contract leaves the plan
      const delivery = ended.status === 'completed' && cmd.status === 'completed' ? deliverAboard(state, c, cmd.origin, ref) : null
      if (typeof delivery === 'string') return fail(delivery)
      const next = delivery && Object.keys(delivery.moved).length > 0 ? { ...ended, completedAboard: delivery.moved } : ended
      const written = withContract(delivery?.state ?? state, next)
      if (!END_STATUSES.includes(next.status)) return ok(written)
      // an ended contract's boxes are no longer planned: drop their placements and pins, and its log completions
      const mine = new Set(next.objectives.map((o) => o.id))
      const completions = written.logCompletions && Object.fromEntries(Object.entries(written.logCompletions).filter(([, c]) => c.missionId !== next.id))
      const stamps = written.userCargoAt && Object.fromEntries(Object.entries(written.userCargoAt).filter(([k]) => !k.startsWith(`${next.id}/`)))
      const pruned = { ...written, ...(completions && { logCompletions: completions }), ...(stamps && { userCargoAt: stamps }) }
      return ok(releaseBoxes(pruned, (id) => mine.has(parseBoxId(id)?.objectiveId ?? ''), ref))
    }
    case 'contract.reward': {
      const r = editField(
        state,
        { type: 'field.edit', origin: cmd.origin, contractId: cmd.id, objectiveId: null, field: 'reward', value: cmd.amount },
        ref,
        now
      )
      if (!r.ok || cmd.origin !== 'log') return r
      // Polish 4: the log's Awarded line is what was paid, whatever reward the owner typed
      const c = r.state.contracts[cmd.id]!
      if (c.awarded?.amount === cmd.amount) return r
      return ok(withContract(r.state, { ...c, awarded: { amount: cmd.amount, at: timeOr(cmd.at, now) } }))
    }
    case 'run.archive': {
      if (cmd.origin !== 'user') return fail('archiving a run is user-only')
      const archived = archiveRun(state, ref, now)
      return typeof archived === 'string' ? fail(archived) : ok(archived)
    }
    case 'contract.remove': {
      if (cmd.origin !== 'user') return fail('removing a contract is user-only')
      const c = state.contracts[cmd.id]
      if (!c) return fail(`unknown contract ${cmd.id}`)
      if (!END_STATUSES.includes(c.status)) return fail(`contract ${cmd.id} is ${c.status}: abandon it first`)
      // its boxes leave the hold plan as at its end (boxes resting on them are unconfirmed too), then it goes
      const mine = new Set(c.objectives.map((o) => o.id))
      return ok(removeContract(releaseBoxes(state, (id) => mine.has(parseBoxId(id)?.objectiveId ?? ''), ref), cmd.id))
    }
    case 'contract.restore': {
      if (cmd.origin !== 'user') return fail('restoring a contract is user-only')
      const c = state.contracts[cmd.id]
      if (!c) return fail(`unknown contract ${cmd.id}`)
      // CC-R3: one the owner completed comes back with the cargo its completion delivered aboard again
      if (c.status === 'completed') return canRestore(c) ? ok(restoreCompleted(state, c, now, ref)) : fail(`contract ${cmd.id} was completed by the game`)
      // FINISHED's RESTORE is offered on abandoned rows (RA-R3); a screen read of a failed contract restores it too (CF-R3)
      if (c.status !== 'abandoned' && c.status !== 'failed') return fail(`contract ${cmd.id} is not abandoned or failed`)
      const fromLog = c.provenance.status !== undefined && c.provenance.status.origin !== 'user'
      const edited = writeField(c, 'status', c.status, 'active', 'user', now, ({ endedAt: _ended, ...x }) => ({ ...x, status: 'active' }))
      // the log's abandon the owner overrides is seen: a resync replaying it raises no conflict
      return ok(withContract(state, fromLog ? rememberIncoming(edited, 'status', c.status) : edited))
    }
    case 'contract.readLinked': {
      const c = state.contracts[cmd.contractId]
      if (!c) return fail(`unknown contract ${cmd.contractId}`)
      const reads = [...(c.reads ?? []).filter((r) => r.id !== cmd.read.id), { ...cmd.read, appliedAt: now }].slice(-MAX_CONTRACT_READS)
      return ok(withContract(state, { ...c, reads }))
    }
    case 'contract.manual':
      return addManual(state, cmd.contract, ref, now)
    case 'field.edit':
      return editField(state, cmd, ref, now)
    case 'cargo.pickedUp':
    case 'cargo.delivered':
      // a stop batch of an archived run is refused before any cargo moves (SA-R29)
      if (wrongRun(state, cmd.stop?.run)) return fail(STOP_FROM_ANOTHER_RUN)
      return withUserCargo(state, moveCargo(state, cmd, ref), cmd, now)
    case 'route.setManualOrder':
      if (cmd.order !== null && cmd.order.some((id) => !ref.locationById.has(id))) return fail('order contains an unknown location')
      return ok({ ...state, manualOrder: cmd.order })
    case 'location.setCurrent':
      if (cmd.id !== null && !ref.locationById.has(cmd.id)) return fail(`unknown location ${cmd.id}`)
      // a manual change wins until the next log location event (see locationFromLog)
      if (cmd.origin === 'user') return ok(leftElsewhere({ ...state, currentLocation: cmd.id, currentLocationSet: { origin: 'user', at: now } }, cmd.id))
      return ok(leftElsewhere({ ...state, currentLocation: cmd.id }, cmd.id))
    case 'location.fromLog':
      return locationFromLog(state, cmd, ref)
    case 'stop.done':
      return finishStop(state, cmd, ref, now)
    case 'stop.run':
      return typeof cmd.run === 'string' && !wrongRun(state, cmd.run) ? ok(state) : fail(STOP_FROM_ANOTHER_RUN)
    case 'stop.left':
      return recordDeparture(state, cmd, ref)
    case 'departure.dismiss': {
      if (cmd.origin !== 'user') return fail('answering a departure is user-only')
      return dismissDeparture(state, cmd.place)
    }
    case 'log.objectiveCompleted':
      return recordCompletion(state, cmd, ref)
    case 'log.completionHandled':
      return handleCompletion(state, cmd.key, cmd.quiet === true)
    case 'location.setElevatorOverride': {
      if (!ref.locationById.has(cmd.id)) return fail(`unknown location ${cmd.id}`)
      const { [cmd.id]: _removed, ...rest } = state.elevatorOverrides
      return ok({ ...state, elevatorOverrides: cmd.value === null ? rest : { ...rest, [cmd.id]: cmd.value } })
    }
    case 'ship.select':
      if (cmd.name !== null && !ref.ships.some((s) => s.name === cmd.name)) return fail(`unknown ship ${cmd.name}`)
      return ok(selectShip(state, cmd.name, ref, now))
    case 'box.placeConfirmed':
      return cmd.origin === 'user' ? placeConfirmed(state, cmd.placements, ref) : fail('box commands are user-only')
    case 'box.move':
      return cmd.origin === 'user' ? moveBox(state, cmd.placement, ref) : fail('box commands are user-only')
    case 'box.setOffGrid':
      return cmd.origin === 'user' ? setOffGrid(state, cmd.boxIds, cmd.offGrid, ref) : fail('box commands are user-only')
    case 'leg.setScu':
      return setLegScu(state, cmd, ref, now)
    case 'leg.setLocation': {
      if (cmd.location !== null && !ref.locationById.has(cmd.location)) return fail('location must be a known location id')
      const found = findLeg(state, cmd.objectiveId, cmd.legId)
      if (typeof found === 'string') return fail(found)
      return ok(writeLegLocation(state, found.contract, cmd.objectiveId, found.leg, cmd.location, cmd.rawLocation, cmd.origin, now))
    }
    case 'leg.add':
      return cmd.origin === 'user' ? addLeg(state, cmd, ref, now) : fail('adding a pickup is user-only')
    case 'leg.remove':
      return cmd.origin === 'user' ? removeLeg(state, cmd, ref) : fail('removing a pickup is user-only')
    case 'box.release': {
      if (cmd.origin !== 'user') return fail('box commands are user-only')
      if (!Array.isArray(cmd.boxIds)) return fail('boxIds must be a list')
      const ids = new Set(cmd.boxIds)
      return ok(releaseBoxes(state, (id) => ids.has(id), ref))
    }
    case 'cargo.setAboard':
      return cmd.origin === 'user' ? withUserCargo(state, setAboard(state, cmd.objectiveId, cmd.scu, ref), cmd, now) : fail('cargo corrections are user-only')
    case 'cargo.setDelivered':
      return cmd.origin === 'user' ? withUserCargo(state, setDelivered(state, cmd.objectiveId, cmd.scu, ref), cmd, now) : fail('cargo corrections are user-only')
    case 'parse.warning':
      // a resync replays the same lines, so an identical warning is not recorded twice
      if (state.parseWarnings.some((w) => w.line === cmd.line && w.at === cmd.at)) return ok(state)
      // nor one the owner already dismissed (a line logged at or before the DISMISS)
      if (state.parseWarningsDismissedAt !== undefined && !isAfter(cmd.at, state.parseWarningsDismissedAt)) return ok(state)
      return ok({ ...state, parseWarnings: [...state.parseWarnings, { line: cmd.line, at: cmd.at }].slice(-MAX_PARSE_WARNINGS) })
    case 'parse.warnings.dismiss': {
      if (cmd.origin !== 'user') return fail('dismissing log warnings is user-only')
      // the store's clock, or the latest warning shown when that is later, so everything on screen stays dismissed
      const cutoff = state.parseWarnings.reduce((latest, w) => (isAfter(w.at, latest) ? w.at : latest), now)
      return ok({ ...state, parseWarnings: [], parseWarningsDismissedAt: cutoff })
    }
  }
}
