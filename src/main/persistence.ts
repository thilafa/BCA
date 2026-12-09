import * as fs from 'node:fs'
import * as path from 'node:path'
import type { BoxPlacement } from '../core/hold/types'
import { legPath, singleLeg } from '../core/model/legs'
import { sanitizeLocationColors, withLocationColors } from '../core/model/locationColors'
import { recentShipsOf } from '../core/model/recentShips'
import { migratedRun } from '../core/model/run'
import { BOX_SIZES, emptyState, MAX_CONTRACT_READS, type AppState, type ArchivedRun, type Contract, type ContractRead, type Departure, type PlanSnapshot, type Run, type RunTotals, type StopCargo, type StopMove, type StopRecord } from '../core/model/types'

const chains = new Map<string, Promise<void>>()

const chainKey = (file: string): string => (process.platform === 'win32' ? path.resolve(file).toLowerCase() : path.resolve(file))

export const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

/** Synchronous atomic write (tmp + rename); removes the tmp file on failure and rethrows. */
export function writeFileAtomicSync(file: string, text: string): void {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const tmp = file + '.tmp'
  try {
    fs.writeFileSync(tmp, text, 'utf8')
    fs.renameSync(tmp, file)
  } catch (e) {
    fs.rmSync(tmp, { force: true })
    throw e
  }
}

/** Atomic write (tmp + rename), serialized per file so the last call wins. */
export function writeFileAtomic(file: string, text: string): Promise<void> {
  const key = chainKey(file)
  const prev = chains.get(key) ?? Promise.resolve()
  const next = prev.then(async () => {
    await fs.promises.mkdir(path.dirname(file), { recursive: true })
    const tmp = file + '.tmp'
    await fs.promises.writeFile(tmp, text, 'utf8')
    await fs.promises.rename(tmp, file)
  })
  const tail = next.catch(() => undefined)
  chains.set(key, tail)
  void tail.then(() => {
    if (chains.get(key) === tail) chains.delete(key)
  })
  return next
}

/** Moves an unreadable file aside as `<file>.bad`, replacing any older backup; false when that failed. */
export function quarantine(file: string): boolean {
  try {
    fs.renameSync(file, file + '.bad')
    return true
  } catch {
    // best effort: a failed backup must not prevent starting with defaults
    return false
  }
}

/**
 * Saves the state without its history (Polish 4: history.json holds it, see saveHistory). `withHistory`: the archived
 * runs too, while history.json could not be written (fix round 1, I2): nothing archived is lost on a restart.
 */
export function saveState(file: string, state: AppState, options: { withHistory?: boolean } = {}): Promise<void> {
  if (options.withHistory) return writeFileAtomic(file, JSON.stringify(state))
  const { history: _history, historyFolded: _folded, ...rest } = state
  return writeFileAtomic(file, JSON.stringify(rest))
}

/** The archived runs file next to state.json (Polish 4). */
export const historyFileOf = (stateFile: string): string => path.join(path.dirname(stateFile), 'history.json')

/** Saves the archived runs (Polish 4) on their own: state.json stays small, and this file changes only on an archive. */
export function saveHistory(file: string, state: Pick<AppState, 'history' | 'historyFolded'>): Promise<void> {
  return writeFileAtomic(file, JSON.stringify({ version: 1, runs: state.history, ...(state.historyFolded && { folded: state.historyFolded }) }))
}

export interface DebouncedSaver {
  /** (Re)starts the delay; the save runs once it elapses without another schedule(). */
  schedule(): void
  /** Cancels any pending delay and saves now. */
  flush(): Promise<void>
}

/** Coalesces bursts of changes into one save; a failed scheduled save goes to `onError`. */
export function debouncedSaver(save: () => Promise<void>, ms: number, onError: (e: unknown) => void = () => {}): DebouncedSaver {
  let timer: NodeJS.Timeout | null = null
  const cancel = (): void => {
    if (timer) clearTimeout(timer)
    timer = null
  }
  return {
    schedule() {
      cancel()
      timer = setTimeout(() => {
        timer = null
        save().catch(onError)
      }, ms)
    },
    flush() {
      cancel()
      return save()
    }
  }
}

/** A file that exists (or may exist) but could not be read: it must be left untouched and never saved over. */
export class UnreadableFileError extends Error {
  constructor(
    readonly file: string,
    cause: unknown
  ) {
    super(`${path.basename(file)} could not be read (${(cause as NodeJS.ErrnoException)?.code ?? String(cause)})`)
    this.name = 'UnreadableFileError'
  }
}

/** Reads a text file; null when it does not exist; throws UnreadableFileError for any other failure. */
export function readIfExists(file: string): string | null {
  try {
    return fs.readFileSync(file, 'utf8')
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code
    if (code === 'ENOENT' || code === 'ENOTDIR') return null
    throw new UnreadableFileError(file, e)
  }
}

const isPlacement = (v: unknown): boolean =>
  isObject(v) &&
  typeof v.boxId === 'string' &&
  typeof v.bayId === 'string' &&
  [v.x, v.y, v.z].every((n) => Number.isInteger(n) && (n as number) >= 0) &&
  [v.w, v.l, v.h].every((n) => Number.isInteger(n) && (n as number) >= 1) &&
  typeof v.rotated === 'boolean'

/**
 * A placement map as saved: entries that are not a placement under their own box id are dropped one
 * by one (a map that is not an object at all is dropped whole); `dropped` counts them.
 */
function placementsOf(v: unknown): { map: Record<string, BoxPlacement>; dropped: number } {
  if (v === undefined) return { map: {}, dropped: 0 }
  if (!isObject(v)) return { map: {}, dropped: 1 }
  const kept = Object.entries(v).filter(([key, p]) => isPlacement(p) && (p as { boxId: string }).boxId === key)
  return { map: Object.fromEntries(kept) as Record<string, BoxPlacement>, dropped: Object.keys(v).length - kept.length }
}

function isAppState(v: unknown): v is AppState {
  return (
    isObject(v) &&
    (v.version === 1 || v.version === 2 || v.version === 3 || v.version === 4) &&
    isObject(v.contracts) &&
    isObject(v.aboard) &&
    isObject(v.delivered) &&
    isObject(v.elevatorOverrides) &&
    Array.isArray(v.parseWarnings) &&
    (v.currentLocation === null || typeof v.currentLocation === 'string') &&
    (v.shipName === null || typeof v.shipName === 'string') &&
    (v.manualOrder === null || Array.isArray(v.manualOrder))
  )
}

const amount = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n) && n >= 0

/**
 * v1/v2 → v3: each objective's pickup becomes its single leg `${objectiveId}~p0` carrying the whole
 * total, with the pickup's provenance and conflicts moved onto the leg location path; that leg has
 * collected what is aboard or delivered. Aboard, delivered and every box id stay as they were.
 */
function withLegs(parsed: AppState): Pick<AppState, 'contracts' | 'collected'> {
  const counted = (map: Record<string, unknown>, id: string): number => (amount(map[id]) ? map[id] : 0)
  const collected: Record<string, number> = {}
  const contracts: Record<string, Contract> = {}
  for (const [id, c] of Object.entries(parsed.contracts)) {
    if (!isObject(c) || !Array.isArray(c.objectives)) {
      contracts[id] = c
      continue
    }
    const renamed = new Map<string, string>()
    const objectives = c.objectives.map((o) => {
      const { pickup, rawPickup, ...rest } = o as typeof o & { pickup?: string | null; rawPickup?: string | null }
      const leg = singleLeg(o.id, pickup ?? null, rawPickup ?? null, o.scuTotal)
      renamed.set(`objectives.${o.id}.pickup`, legPath(o.id, leg.id, 'location'))
      const moved = counted(parsed.aboard, o.id) + counted(parsed.delivered, o.id)
      if (moved > 0) collected[leg.id] = moved
      return { ...rest, pickups: [leg] }
    })
    const provenance = Object.fromEntries(Object.entries(c.provenance ?? {}).map(([path, v]) => [renamed.get(path) ?? path, v]))
    const conflicts = (c.conflicts ?? []).map((x) => (renamed.has(x.path) ? { ...x, path: renamed.get(x.path)! } : x))
    contracts[id] = { ...c, objectives, provenance, conflicts }
  }
  return { contracts, collected }
}

const ENGINES = ['claude', 'openai', 'paddle'] as const

/** One contract's saved reads (ContractRead[]); malformed entries are dropped, the newest MAX_CONTRACT_READS kept, none left: no key. */
function contractReadsOf(v: unknown): ContractRead[] | undefined {
  if (!Array.isArray(v)) return undefined
  const kept: ContractRead[] = []
  for (const r of v) {
    if (!isObject(r) || typeof r.id !== 'string' || !/^[A-Za-z0-9-]+$/.test(r.id) || !isTime(r.appliedAt)) continue
    const read: ContractRead = { id: r.id, appliedAt: r.appliedAt }
    if (ENGINES.includes(r.engine as (typeof ENGINES)[number])) read.engine = r.engine as ContractRead['engine']
    if (isTime(r.readAt)) read.readAt = r.readAt
    if (amount(r.ms)) read.ms = r.ms
    kept.push(read)
  }
  return kept.length > 0 ? kept.slice(-MAX_CONTRACT_READS) : undefined
}

/** Every contract with its saved reads sanitized (the key is dropped when none survive). */
function sanitizedReads(contracts: AppState['contracts']): AppState['contracts'] {
  return Object.fromEntries(
    Object.entries(contracts).map(([id, c]) => {
      if (!isObject(c)) return [id, c]
      const { reads, ...rest } = c as Contract
      const kept = contractReadsOf(reads)
      return [id, kept ? { ...rest, reads: kept } : rest]
    })
  )
}

/** Who set the start (AppState.currentLocationSet) as saved; anything malformed reads as never set. */
function locationSetOf(v: unknown): AppState['currentLocationSet'] {
  return isObject(v) && (v.origin === 'log' || v.origin === 'user') && typeof v.at === 'string' ? { origin: v.origin, at: v.at } : undefined
}

/** The LOG WARNINGS DISMISS cutoff as saved; anything but a readable time reads as never dismissed. */
function dismissedAtOf(v: unknown): string | undefined {
  return typeof v === 'string' && !Number.isNaN(Date.parse(v)) ? v : undefined
}

/** The contract ids the log must never bring back: string entries only; absent when none are readable. */
function removedContractsOf(v: unknown): string[] | undefined {
  if (!Array.isArray(v)) return undefined
  const ids = v.filter((x): x is string => typeof x === 'string')
  return ids.length > 0 ? ids : undefined
}

/** The kept sizes of the boxes aboard (HC-R1), an entry dropped unless it is a list of known box sizes. */
function aboardBoxesOf(v: unknown): AppState['aboardBoxes'] {
  if (!isObject(v)) return undefined
  const sizes = new Set<number>(BOX_SIZES)
  return Object.fromEntries(
    Object.entries(v).filter((e): e is [string, number[]] => Array.isArray(e[1]) && e[1].length > 0 && e[1].every((n) => typeof n === 'number' && sizes.has(n)))
  )
}

/** The owner's last cargo move per contract and side, malformed entries dropped. */
function stampsOf(v: unknown): AppState['userCargoAt'] {
  if (!isObject(v)) return undefined
  return Object.fromEntries(Object.entries(v).filter(([, at]) => typeof at === 'string')) as Record<string, string>
}

/** The saved log completions, malformed entries dropped one by one (a resync records them again). */
function completionsOf(v: unknown): AppState['logCompletions'] {
  if (!isObject(v)) return undefined
  const kept = Object.entries(v).filter(
    ([, c]) =>
      isObject(c) &&
      typeof c.missionId === 'string' &&
      (c.side === 'pickup' || c.side === 'dropoff') &&
      Number.isInteger(c.index) &&
      (c.index as number) >= 0 &&
      typeof c.at === 'string' &&
      typeof c.handled === 'boolean' &&
      (c.stop === undefined || c.stop === null || typeof c.stop === 'string')
  )
  return Object.fromEntries(kept) as AppState['logCompletions']
}

const isTime = (v: unknown): v is string => typeof v === 'string' && !Number.isNaN(Date.parse(v))
const isCount = (v: unknown): v is number => Number.isInteger(v) && (v as number) >= 0

const isCargo = (v: unknown): v is StopCargo =>
  isObject(v) && typeof v.contractId === 'string' && (v.side === 'pick' || v.side === 'drop') && isCount(v.scu) && isCount(v.boxes)

const isMove = (v: unknown): v is StopMove =>
  isObject(v) &&
  typeof v.contractId === 'string' &&
  typeof v.objectiveId === 'string' &&
  (v.legId === null || typeof v.legId === 'string') &&
  (v.side === 'pick' || v.side === 'drop') &&
  Number.isFinite(v.scu) &&
  (v.scu as number) >= 0 &&
  isCount(v.boxes)

const isStatus = (v: unknown): boolean => v === 'completed' || v === 'abandoned' || v === 'failed'
const isAwarded = (v: unknown): boolean => v === null || v === undefined || (isObject(v) && amount(v.amount) && isTime(v.at))
const isArchivedObjective = (v: unknown): boolean =>
  isObject(v) &&
  typeof v.commodity === 'string' &&
  amount(v.scu) &&
  amount(v.delivered) &&
  Array.isArray(v.pickups) &&
  v.pickups.every((x) => x === null || typeof x === 'string') &&
  (v.destination === null || typeof v.destination === 'string')
/** an archived contract the history panel can show (fix round 1, M6) */
const isArchivedContract = (c: unknown): boolean =>
  isObject(c) &&
  typeof c.id === 'string' &&
  typeof c.title === 'string' &&
  isStatus(c.status) &&
  (c.reward === null || amount(c.reward)) &&
  isAwarded(c.awarded) &&
  typeof c.acceptedAt === 'string' &&
  (c.endedAt === null || c.endedAt === undefined || typeof c.endedAt === 'string') &&
  Array.isArray(c.objectives) &&
  c.objectives.every(isArchivedObjective)

const isLeg = (v: unknown): boolean =>
  v === null || (isObject(v) && Array.isArray(v.jumpsGm) && v.jumpsGm.every((g) => amount(g)) && isCount(v.gateways))

/** a stop record as saved; malformed cargo entries and moves dropped, a malformed record dropped whole; no moves on stops saved before them */
function stopOf(v: unknown): StopRecord | null {
  if (!isObject(v) || !(typeof v.place === 'string' || v.place === null) || !isTime(v.at) || !Array.isArray(v.cargo) || !isLeg(v.leg ?? null)) return null
  return {
    ...(typeof v.id === 'string' && { id: v.id }),
    place: v.place,
    at: v.at,
    cargo: v.cargo.filter(isCargo),
    ...(Array.isArray(v.moves) && { moves: v.moves.filter(isMove) }),
    leg: (v.leg ?? null) as StopRecord['leg']
  }
}

const stopsOf = (v: unknown): StopRecord[] => (Array.isArray(v) ? v.map(stopOf).filter((s): s is StopRecord => s !== null) : [])

const isPlanCargo = (v: unknown): boolean => Array.isArray(v) && v.every((x) => isObject(x) && typeof x.contractId === 'string' && amount(x.scu))
const isPlanSnapshot = (v: unknown): v is PlanSnapshot =>
  isObject(v) &&
  isTime(v.at) &&
  (v.start === null || typeof v.start === 'string') &&
  Array.isArray(v.stops) &&
  v.stops.every((s) => isObject(s) && typeof s.place === 'string' && isPlanCargo(s.pick) && isPlanCargo(s.drop))
/** a run's planned routes as saved (reader-asks §6), malformed ones dropped; absent when the file has none */
const plansOf = (v: unknown): { plans?: PlanSnapshot[] } => (Array.isArray(v) ? { plans: v.filter(isPlanSnapshot) } : {})

/** the saved run (schema v4); undefined when it is malformed (the run is then rebuilt as for a v3 file) */
function runOf(v: unknown): Run | null | undefined {
  if (v === null) return null
  if (!isObject(v) || typeof v.id !== 'string' || !isTime(v.startedAt) || !Array.isArray(v.contractIds)) return undefined
  return {
    id: v.id,
    startedAt: v.startedAt,
    stops: stopsOf(v.stops),
    contractIds: v.contractIds.filter((id) => typeof id === 'string'),
    origin: typeof v.origin === 'string' ? v.origin : null,
    ...(Array.isArray(v.doneStops) && { doneStops: v.doneStops.filter((id) => typeof id === 'string') }),
    ...(Array.isArray(v.closedStops) && { closedStops: v.closedStops.filter((id) => typeof id === 'string') }),
    ...(Array.isArray(v.leftStops) && { leftStops: v.leftStops.filter((id) => typeof id === 'string') }),
    ...plansOf(v.plans)
  }
}

/** the departure cards as saved (spec stop-advance §4); malformed ones dropped, absent when none is left */
function departuresOf(v: unknown): Pick<AppState, 'departures'> {
  if (!Array.isArray(v)) return {}
  const kept = v.filter(
    (d): d is Departure =>
      isObject(d) && typeof d.place === 'string' && isTime(d.at) && amount(d.scu) && (d.since === null || isTime(d.since)) && (d.visit === undefined || typeof d.visit === 'string') &&
      (d.parts === undefined || (Array.isArray(d.parts) && d.parts.every((p) => typeof p === 'string'))) &&
      (d.notDone === undefined || d.notDone === true)
  )
  return kept.length > 0 ? { departures: kept } : {}
}

const isTotals = (v: unknown): v is RunTotals =>
  isObject(v) && ['earned', 'earnedEstimated', 'scu', 'boxes', 'ms', 'gm', 'stops', 'contracts'].every((k) => amount(v[k]))

/** an archived run as saved; null when malformed */
function archivedRunOf(v: unknown): ArchivedRun | null {
  if (!isObject(v) || typeof v.id !== 'string' || !isTime(v.startedAt) || !isTime(v.endedAt) || !isTotals(v.totals)) return null
  const contracts = Array.isArray(v.contracts) ? v.contracts.filter(isArchivedContract) : []
  return {
    id: v.id,
    startedAt: v.startedAt,
    endedAt: v.endedAt,
    stops: stopsOf(v.stops),
    contracts: contracts as unknown as ArchivedRun['contracts'],
    totals: v.totals,
    systems: Array.isArray(v.systems) ? v.systems.filter((x) => typeof x === 'string') : [],
    ...plansOf(v.plans)
  }
}

/** the archived runs and folded totals a file (history.json, or state.json's copy) holds; malformed runs dropped */
function historyOf(runs: unknown, folded: unknown): Pick<AppState, 'history' | 'historyFolded'> {
  const history = Array.isArray(runs) ? runs.map(archivedRunOf).filter((r): r is ArchivedRun => r !== null) : []
  return isTotals(folded) ? { history, historyFolded: folded } : { history }
}

/** the only history.json version this BCA reads and writes */
const HISTORY_VERSION = 1

/** A history.json written by a later BCA: it is not read, and never saved over. */
export class LaterVersionError extends Error {
  constructor(readonly file: string) {
    super(`${path.basename(file)} is a later version`)
    this.name = 'LaterVersionError'
  }
}

/**
 * Loads the archived runs (Polish 4). A missing file is no history yet; unparseable content is moved aside as
 * `.bad` (history starts empty, `reset`); a file that cannot be read throws UnreadableFileError, one from a later BCA
 * LaterVersionError; both are left untouched. Malformed runs, contracts and stops are dropped one by one.
 */
export function loadHistory(file: string): Pick<AppState, 'history' | 'historyFolded'> & { reset?: true } {
  const text = readIfExists(file)
  if (text === null) return { history: [] }
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    parsed = null
  }
  if (isObject(parsed) && typeof parsed.version === 'number' && parsed.version > HISTORY_VERSION) throw new LaterVersionError(file)
  if (isObject(parsed) && parsed.version === HISTORY_VERSION && Array.isArray(parsed.runs)) return historyOf(parsed.runs, parsed.folded)
  if (!quarantine(file)) throw new UnmovableFileError(file)
  return { history: [], reset: true }
}

/**
 * history.json's runs with the copy state.json carried (saved while history.json could not be written, I2): a run
 * in both is taken from the copy (written later), the runs ordered by their end; the copy's folded totals win.
 */
export function mergeHistory(
  file: Pick<AppState, 'history' | 'historyFolded'>,
  copy: Pick<AppState, 'history' | 'historyFolded'>
): Pick<AppState, 'history' | 'historyFolded'> {
  if (copy.history.length === 0 && !copy.historyFolded) return file
  const byId = new Map(file.history.map((r) => [r.id, r]))
  for (const r of copy.history) byId.set(r.id, r)
  const history = [...byId.values()].sort((a, b) => Date.parse(a.endedAt) - Date.parse(b.endedAt))
  const folded = copy.historyFolded ?? file.historyFolded
  return folded ? { history, historyFolded: folded } : { history }
}

/** A malformed state file that could not be moved aside: it must be left untouched and never saved over. */
export class UnmovableFileError extends Error {
  constructor(readonly file: string) {
    super(`${path.basename(file)} is malformed and could not be moved aside`)
    this.name = 'UnmovableFileError'
  }
}

/**
 * Loads saved state. A missing file is a fresh start; unparseable or malformed content is moved
 * aside as `.bad` (when that fails it throws UnmovableFileError and leaves the file in place); a
 * file that cannot be read at all (locked, permissions, ...) throws UnreadableFileError and is left
 * untouched. A malformed placement or pin entry is dropped on its own with a warning: the rest of
 * the state (contracts, counts) is kept.
 */
export function loadState(file: string, now: string = new Date().toISOString()): AppState {
  const text = readIfExists(file)
  if (text === null) return emptyState()
  try {
    const parsed: unknown = JSON.parse(text)
    if (isAppState(parsed)) {
      const placements = placementsOf((parsed as Partial<AppState>).boxPlacements)
      const pins = placementsOf((parsed as Partial<AppState>).boxPins)
      const dropped = placements.dropped + pins.dropped
      const warnings =
        dropped === 0
          ? parsed.parseWarnings
          : [...parsed.parseWarnings, { line: `PLACEMENTS DROPPED: ${dropped} malformed saved ${dropped === 1 ? 'entry' : 'entries'}`, at: new Date().toISOString() }]
      // older files (v1 before hold planning, v2 before pickup legs, v3 before runs) upgrade in memory and are saved
      // as v4 on the next save
      const legs =
        parsed.version >= 3
          ? {
              collected: Object.fromEntries(Object.entries(isObject(parsed.collected) ? parsed.collected : {}).filter(([, n]) => amount(n))),
              boxOffGrid: Array.isArray(parsed.boxOffGrid) ? parsed.boxOffGrid.filter((id) => typeof id === 'string') : []
            }
          : { ...withLegs(parsed), boxOffGrid: [] }
      const { history: _history, historyFolded: _folded, departures: _departures, ...saved } = parsed as AppState
      // v4 (Polish 4) keeps the run; an older file (or a malformed run) starts one as of its active contracts
      const run = parsed.version === 4 ? runOf((parsed as Partial<AppState>).run) : undefined
      // the archived runs state.json carries only while history.json could not be written (I2); merged by the caller
      const copy = parsed.version === 4 ? historyOf((parsed as Partial<AppState>).history, (parsed as Partial<AppState>).historyFolded) : { history: [] }
      return withLocationColors({
        ...saved,
        ...legs,
        version: 4,
        ...copy,
        contracts: sanitizedReads((legs as Partial<AppState>).contracts ?? parsed.contracts),
        run: run === undefined ? migratedRun({ contracts: parsed.contracts, history: [], currentLocation: parsed.currentLocation }, now) : run,
        boxPlacements: placements.map,
        boxPins: pins.map,
        locationColors: sanitizeLocationColors((parsed as Partial<AppState>).locationColors),
        parseWarnings: warnings,
        parseWarningsDismissedAt: dismissedAtOf((parsed as Partial<AppState>).parseWarningsDismissedAt),
        currentLocationSet: locationSetOf((parsed as Partial<AppState>).currentLocationSet),
        logCompletions: completionsOf((parsed as Partial<AppState>).logCompletions),
        userCargoAt: stampsOf((parsed as Partial<AppState>).userCargoAt),
        removedContracts: removedContractsOf((parsed as Partial<AppState>).removedContracts),
        recentShips: recentShipsOf((parsed as Partial<AppState>).recentShips),
        aboardBoxes: aboardBoxesOf((parsed as Partial<AppState>).aboardBoxes),
        ...departuresOf((parsed as Partial<AppState>).departures)
      })
    }
  } catch {
    // fall through to quarantine
  }
  if (!quarantine(file)) throw new UnmovableFileError(file)
  return emptyState()
}
