// Runs (Polish 4): the stops a run completed, its contracts, and ARCHIVE RUN, which moves the finished contracts and
// the run's stop records into history and starts the next run. The reducer calls trackRun after every command, so
// every path that moves cargo records its stop, and UNDO (a replay) takes a record back with its cargo.
import type { ReferenceData } from '../data/reference'
import type { CargoLine, PlanView } from '../plan/buildPlan'
import { allowedBoxSizes, maxBoxFor, parseBoxId, splitIntoBoxes } from '../plan/boxes'
import { qtLeg } from '../plan/qt'
import type { Command } from './commands'
import { soleLeg } from './legs'
import { findObjective } from './placement'
import type { AppState, ArchivedContract, ArchivedRun, Contract, PlanSnapshot, Run, RunSummary, RunTotals, StopCargo, StopMove, StopRecord } from './types'

/** archived runs kept in full; older ones fold into AppState.historyFolded */
export const MAX_HISTORY_RUNS = 100
/** planned routes a run keeps (Run.plans); the oldest go first */
export const MAX_PLAN_SNAPSHOTS = 50

const END_STATUSES: readonly Contract['status'][] = ['completed', 'abandoned', 'failed']
export const isFinished = (c: Pick<Contract, 'status'>): boolean => END_STATUSES.includes(c.status)

/** a run id unique among the archived ones */
function runId(state: Pick<AppState, 'history'>, at: string): string {
  const base = `run-${at}`
  return state.history.some((h) => h.id === base) ? `${base}-${state.history.length}` : base
}

/** a new run at `at` holding the given contracts */
export function newRun(state: Pick<AppState, 'history' | 'currentLocation'>, at: string, contractIds: string[]): Run {
  return { id: runId(state, at), startedAt: at, stops: [], contractIds, origin: state.currentLocation }
}

/** the earliest valid acceptance time of some contracts */
const earliestAccepted = (contracts: Contract[]): string | undefined =>
  contracts
    .filter((c) => typeof c.acceptedAt === 'string' && !Number.isNaN(Date.parse(c.acceptedAt)))
    .map((c) => c.acceptedAt)
    .sort()[0]

/**
 * The run of a state saved before runs existed (schema v3 → v4): it starts at the earliest active contract's
 * acceptance and holds every contract the state has (the finished ones are archived with it). No active contract:
 * no run (one starts when a contract next becomes active; fix round 1, I4).
 */
export function migratedRun(state: Pick<AppState, 'contracts' | 'history' | 'currentLocation'>, now: string): Run | null {
  const contracts = Object.values(state.contracts)
  const active = contracts.filter((c) => c.status === 'active')
  if (active.length === 0) return null
  return newRun(state, earliestAccepted(active) ?? now, contracts.map((c) => c.id))
}

/** where an archived contract is in history: its run's and its own index */
export function findArchived(state: Pick<AppState, 'history'>, contractId: string): { run: number; contract: number } | null {
  for (let r = state.history.length - 1; r >= 0; r--) {
    const c = state.history[r]!.contracts.findIndex((x) => x.id === contractId)
    if (c >= 0) return { run: r, contract: c }
  }
  return null
}

/** every archived contract id: tombstones the log never brings back (fix round 1, C1) */
export const archivedIds = (state: Pick<AppState, 'history'>): Set<string> => new Set(state.history.flatMap((h) => h.contracts.map((c) => c.id)))

/**
 * A payment the game log reports for an archived contract (its Awarded line came after the archive): it goes into
 * the contract's history entry and its run's totals, replacing what the entry counted for it before. The same
 * payment again changes nothing.
 */
export function awardArchived(state: AppState, contractId: string, amount: number, at: string): AppState {
  const where = findArchived(state, contractId)
  if (!where) return state
  const run = state.history[where.run]!
  const c = run.contracts[where.contract]!
  if (c.awarded?.amount === amount) return state
  const before = contractEarning(c)
  const paid: ArchivedContract = { ...c, awarded: { amount, at } }
  const after = contractEarning(paid)!
  const totals: RunTotals = {
    ...run.totals,
    earned: run.totals.earned - (before?.amount ?? 0) + after.amount,
    earnedEstimated: run.totals.earnedEstimated - (before?.estimated ? before.amount : 0)
  }
  const updated: ArchivedRun = { ...run, contracts: run.contracts.map((x, i) => (i === where.contract ? paid : x)), totals }
  return { ...state, history: state.history.map((h, i) => (i === where.run ? updated : h)) }
}

/** what a cargo command moved, and where: the leg's place for a pickup, the destination for a delivery */
function cargoOf(before: AppState, cmd: Extract<Command, { type: 'cargo.pickedUp' | 'cargo.delivered' }>, ref: ReferenceData): { place: string | null; cargo: StopCargo; move: StopMove } | null {
  const found = findObjective(before, cmd.objectiveId)
  if (!found) return null
  const { contract, objective } = found
  const pick = cmd.type === 'cargo.pickedUp'
  const legId = pick ? (cmd.legId ?? soleLeg(objective)?.id ?? null) : null
  // an unmatched pickup or destination: a stop with an unknown place, still counted (fix round 1, M1)
  const place = pick ? (objective.pickups.find((l) => l.id === legId)?.location ?? null) : objective.destination
  // the boxes the command names, else the boxes its SCU splits into for this contract and ship
  const named = Array.isArray(cmd.boxIds) ? cmd.boxIds.filter((id) => parseBoxId(id) !== null).length : 0
  const ship = ref.ships.find((s) => s.name === before.shipName) ?? null
  const allowed = allowedBoxSizes(ship)
  // SA-R30: a delivery of everything aboard (COMPLETE CONTRACT, the log's completion) counts the boxes kept aboard
  // (aboardBoxes, HC-R1), not a fresh split of its SCU
  const kept = pick ? undefined : before.aboardBoxes?.[objective.id]
  const keptAll = kept !== undefined && kept.reduce((n, s) => n + s, 0) === cmd.scu && (before.aboard[objective.id] ?? 0) === cmd.scu ? kept.length : 0
  const boxes = named > 0 ? named : keptAll > 0 ? keptAll : splitIntoBoxes(cmd.scu, maxBoxFor(contract, allowed), allowed).length
  const side = pick ? 'pick' : 'drop'
  return {
    place,
    cargo: { contractId: contract.id, side, scu: cmd.scu, boxes },
    move: { contractId: contract.id, objectiveId: objective.id, legId, side, scu: cmd.scu, boxes }
  }
}

/** adds `cargo` to a stop's list, joining the entry of the same contract and side */
function withCargo(list: StopCargo[], cargo: StopCargo): StopCargo[] {
  const at = list.findIndex((c) => c.contractId === cargo.contractId && c.side === cargo.side)
  if (at < 0) return [...list, cargo]
  return list.map((c, i) => (i === at ? { ...c, scu: c.scu + cargo.scu, boxes: c.boxes + cargo.boxes } : c))
}

/** adds `move` to a stop's list, joining the entry of the same objective, leg and side */
function withMove(list: StopMove[], move: StopMove): StopMove[] {
  const at = list.findIndex((m) => m.objectiveId === move.objectiveId && m.legId === move.legId && m.side === move.side)
  if (at < 0) return [...list, move]
  return list.map((m, i) => (i === at ? { ...m, scu: m.scu + move.scu, boxes: m.boxes + move.boxes } : m))
}

/** the quantum jumps between two places; none to or from an unknown place */
const legBetween = (from: string | null, to: string | null, ref: ReferenceData): StopRecord['leg'] =>
  from !== null && to !== null ? qtLeg(ref.locationById.get(from), ref.locationById.get(to), ref.locations) : null

/** the place the run started from for its first stop at `place`: where it started, unless that is `place` */
const startOf = (run: Run, place: string | null): string | null => (run.origin != null && run.origin !== place ? run.origin : null)

/**
 * Records the stop a cargo command belongs to, in time order (CC-R9). A command of a stop visit (`id`, SA-R2) joins
 * that visit's record whatever the time; one without joins a record at the same place stamped with the very same time
 * (one batch, one log event; SA-R3) — never an older record just because it is the same place. Otherwise a new stop
 * goes after every stop not later than it (a catch-up stamped with its work time goes where it happened), and the
 * stop after it, if any, is measured from it.
 */
function recordStop(run: Run, before: AppState, place: string | null, cargo: StopCargo, move: StopMove, ref: ReferenceData, now: string, id?: string): Run {
  const stops = run.stops
  const t = Date.parse(now)
  const join = id !== undefined ? stops.findIndex((s) => s.id === id) : stops.findIndex((s) => s.id === undefined && s.place === place && Date.parse(s.at) === t)
  if (join >= 0) {
    const s = stops[join]!
    const merged: StopRecord = { ...s, cargo: withCargo(s.cargo, cargo), moves: withMove(s.moves ?? [], move) }
    return { ...run, stops: stops.map((x, j) => (j === join ? merged : x)) }
  }
  let at = stops.length
  while (at > 0 && Date.parse(stops[at - 1]!.at) > t) at--
  // the leg flown to it: from the stop before, else (the run's first stop) from where the run started or the START,
  // whichever differs — the START only when it was not set after the work (a START the log moved on later is not
  // where the ship came from)
  const set = before.currentLocationSet
  const startThen = set === undefined || !(Date.parse(set.at) > t) ? before.currentLocation : null
  const from = at > 0 ? stops[at - 1]!.place : stops.length === 0 ? ([run.origin, startThen].find((x) => x != null && x !== place) ?? null) : startOf(run, place)
  const record: StopRecord = { ...(id !== undefined && { id }), place, at: now, cargo: [cargo], moves: [move], leg: legBetween(from, place, ref) }
  const next = stops[at]
  const after = next ? [{ ...next, leg: legBetween(place, next.place, ref) }, ...stops.slice(at + 1)] : []
  return { ...run, stops: [...stops.slice(0, at), record, ...after] }
}

/** a contract's objectives whose delivered SCU went up (`sign` 1) or down (-1) from `before` to `after`, and by how much */
function deliveredBy(before: AppState, after: AppState, contractId: string, sign: 1 | -1): [string, number][] {
  const c = after.contracts[contractId]
  if (!c) return []
  return c.objectives.flatMap((o): [string, number][] => {
    const change = sign * ((after.delivered[o.id] ?? 0) - (before.delivered[o.id] ?? 0))
    return change > 0 ? [[o.id, change]] : []
  })
}

/**
 * Takes `scu` of an objective's drops back out of the run's stops, latest first (CC-R3): a move and its contract's cargo
 * entry shrink (boxes in proportion) or go, and a stop left with no cargo goes (the stop after it measured anew).
 */
function unrecordDrop(run: Run, objectiveId: string, scu: number, ref: ReferenceData): Run {
  let left = scu
  const stops = [...run.stops]
  for (let i = stops.length - 1; i >= 0 && left > 0; i--) {
    const stop = stops[i]!
    const move = (stop.moves ?? []).find((m) => m.objectiveId === objectiveId && m.side === 'drop')
    if (!move) continue
    const take = Math.min(left, move.scu)
    const boxes = take === move.scu ? move.boxes : Math.round((move.boxes * take) / move.scu)
    left -= take
    const moves = (stop.moves ?? []).flatMap((m) => (m !== move ? [m] : m.scu - take > 0 ? [{ ...m, scu: m.scu - take, boxes: Math.max(0, m.boxes - boxes) }] : []))
    const cargo = stop.cargo.flatMap((c) =>
      c.contractId !== move.contractId || c.side !== 'drop' ? [c] : c.scu - take > 0 ? [{ ...c, scu: c.scu - take, boxes: Math.max(0, c.boxes - boxes) }] : []
    )
    if (cargo.length === 0) {
      stops.splice(i, 1)
      // the stop after it is measured from the one before it now (CC-R9)
      const next = stops[i]
      if (next) stops[i] = { ...next, leg: legBetween(i > 0 ? stops[i - 1]!.place : startOf(run, next.place), next.place, ref) }
    } else stops[i] = { ...stop, cargo, moves }
  }
  return { ...run, stops }
}

/**
 * After every applied command: a run starts when there is none and a contract is active; every active contract
 * joins the run; a pickup or a delivery records its stop. Pure and deterministic (replay and UNDO agree).
 */
export function trackRun(before: AppState, after: AppState, cmd: Command, ref: ReferenceData, now: string): AppState {
  const active = Object.values(after.contracts).filter((c) => c.status === 'active').map((c) => c.id)
  let run = after.run
  if (run === null) {
    if (active.length === 0) return after
    run = newRun(after, now, active)
  } else {
    const joining = active.filter((id) => !run!.contractIds.includes(id))
    if (joining.length > 0) run = { ...run, contractIds: [...run.contractIds, ...joining] }
  }
  // a cargo command that changed nothing (CC-R8's no-op drop) records no stop
  if ((cmd.type === 'cargo.pickedUp' || cmd.type === 'cargo.delivered') && after !== before) {
    const moved = cargoOf(before, cmd, ref)
    // a stop visit's cargo goes to that visit's record, at the work time it names (SA-R2)
    const tag = cmd.stop
    const at = typeof tag?.at === 'string' && !Number.isNaN(Date.parse(tag.at)) ? tag.at : now
    if (moved) run = recordStop(run, before, moved.place, moved.cargo, moved.move, ref, at, typeof tag?.id === 'string' ? tag.id : undefined)
  }
  // SA-R4: the visit is finished; the reducer refuses it a second time
  if (cmd.type === 'stop.done') run = { ...run, doneStops: [...(run.doneStops ?? []), cmd.id] }
  // CC-R2: a completion that delivered the cargo still aboard records that final drop, at the log's time when it has one
  if (cmd.type === 'contract.ended') {
    const at = typeof cmd.at === 'string' && !Number.isNaN(Date.parse(cmd.at)) ? cmd.at : now
    for (const [objectiveId, scu] of deliveredBy(before, after, cmd.id, 1)) {
      const moved = cargoOf(before, { type: 'cargo.delivered', origin: cmd.origin, objectiveId, scu }, ref)
      if (moved) run = recordStop(run, before, moved.place, moved.cargo, moved.move, ref, at)
    }
  }
  // CC-R3: RESTORE of a contract the owner completed takes that drop back out of the run
  if (cmd.type === 'contract.restore') {
    for (const [objectiveId, scu] of deliveredBy(before, after, cmd.id, -1)) run = unrecordDrop(run, objectiveId, scu, ref)
  }
  return run === after.run ? after : { ...after, run }
}

/** what a contract earned and when: the log's payment, else a completed contract's reward (estimated); null: nothing */
export function contractEarning(c: Pick<Contract, 'status' | 'reward' | 'acceptedAt'> & { awarded?: { amount: number; at: string } | null; endedAt?: string | null }): {
  amount: number
  at: string
  estimated: boolean
} | null {
  if (c.awarded) return { amount: c.awarded.amount, at: c.awarded.at, estimated: false }
  if (c.status === 'completed' && c.reward !== null) return { amount: c.reward, at: c.endedAt ?? c.acceptedAt, estimated: true }
  return null
}

const legGm = (s: StopRecord): number => (s.leg ? s.leg.jumpsGm.reduce((a, g) => a + g, 0) : 0)

/** the delivered SCU and boxes of some stops */
export function deliveredOf(stops: StopRecord[]): { scu: number; boxes: number } {
  let scu = 0
  let boxes = 0
  for (const s of stops) for (const c of s.cargo) if (c.side === 'drop') ((scu += c.scu), (boxes += c.boxes))
  return { scu, boxes }
}

/** the totals of some stops and contracts over `ms` */
export function totalsOf(stops: StopRecord[], contracts: Parameters<typeof contractEarning>[0][], ms: number): RunTotals {
  let earned = 0
  let earnedEstimated = 0
  for (const c of contracts) {
    const e = contractEarning(c)
    if (!e) continue
    earned += e.amount
    if (e.estimated) earnedEstimated += e.amount
  }
  return { earned, earnedEstimated, ...deliveredOf(stops), ms, gm: stops.reduce((a, s) => a + legGm(s), 0), stops: stops.length, contracts: contracts.length }
}

/** two totals added */
export const addTotals = (a: RunTotals, b: RunTotals): RunTotals => ({
  earned: a.earned + b.earned,
  earnedEstimated: a.earnedEstimated + b.earnedEstimated,
  scu: a.scu + b.scu,
  boxes: a.boxes + b.boxes,
  ms: a.ms + b.ms,
  gm: a.gm + b.gm,
  stops: a.stops + b.stops,
  contracts: a.contracts + b.contracts
})

/** a finished contract as history keeps it */
function archived(c: Contract, state: AppState): ArchivedContract {
  return {
    id: c.id,
    title: c.title,
    status: c.status as ArchivedContract['status'],
    reward: c.reward,
    awarded: c.awarded ?? null,
    acceptedAt: c.acceptedAt,
    endedAt: c.endedAt ?? null,
    objectives: c.objectives.map((o) => ({
      commodity: o.commodity,
      scu: o.scuTotal,
      delivered: state.delivered[o.id] ?? 0,
      pickups: o.pickups.map((l) => l.location),
      destination: o.destination
    }))
  }
}

/** the systems of some stops, in first-visit order */
function systemsOf(stops: StopRecord[], ref: ReferenceData): string[] {
  const out: string[] = []
  for (const s of stops) {
    const system = s.place === null ? null : (ref.locationById.get(s.place)?.system ?? null)
    if (system !== null && !out.includes(system)) out.push(system)
  }
  return out
}

/** the refusal when a run has nothing to archive yet */
export const NOTHING_TO_ARCHIVE = 'NOTHING TO ARCHIVE YET'

/**
 * ARCHIVE RUN: the finished contracts (completed, failed, abandoned), the run's stop records and its totals go to
 * history; a new run starts at once, holding the active contracts (their remaining stops continue there). Everything
 * the state keeps per finished contract (cargo counts, box spots, log completions) goes with it. Refused when the run
 * has neither a finished contract nor a stop.
 */
export function archiveRun(state: AppState, ref: ReferenceData, now: string): AppState | string {
  const finished = Object.values(state.contracts).filter(isFinished)
  // no run (none was active since the last archive): the finished contracts' own span
  const run = state.run ?? newRun(state, earliestAccepted(finished) ?? now, [])
  if (finished.length === 0 && run.stops.length === 0) return NOTHING_TO_ARCHIVE
  const ms = Math.max(0, Date.parse(now) - Date.parse(run.startedAt)) || 0
  const entry: ArchivedRun = {
    id: run.id,
    startedAt: run.startedAt,
    endedAt: now,
    stops: run.stops,
    contracts: finished.map((c) => archived(c, state)),
    totals: totalsOf(run.stops, finished, ms),
    systems: systemsOf(run.stops, ref),
    ...(run.plans && { plans: run.plans })
  }
  // the oldest runs beyond the cap fold into one total
  let history = [...state.history, entry]
  let folded = state.historyFolded
  while (history.length > MAX_HISTORY_RUNS) {
    const [oldest, ...rest] = history
    folded = folded ? addTotals(folded, oldest!.totals) : oldest!.totals
    history = rest
  }

  const next: AppState = { ...withoutContracts(state, new Set(finished.map((c) => c.id))), history, ...(folded && { historyFolded: folded }) }
  // the run goes on with the active contracts; with none, there is no run until a contract is next active (I4)
  const active = Object.values(next.contracts)
    .filter((c) => c.status === 'active')
    .map((c) => c.id)
  return { ...next, run: active.length > 0 ? newRun(next, now, active) : null }
}

/** the SCU per contract of some cargo lines, in first-seen order */
function perContract(lines: readonly CargoLine[]): { contractId: string; scu: number }[] {
  const out: { contractId: string; scu: number }[] = []
  for (const l of lines) {
    const seen = out.find((x) => x.contractId === l.contractId)
    if (seen) seen.scu += l.scu
    else out.push({ contractId: l.contractId, scu: l.scu })
  }
  return out
}

const sameRoute = (a: Omit<PlanSnapshot, 'at'>, b: Omit<PlanSnapshot, 'at'>): boolean =>
  JSON.stringify([a.start, a.stops]) === JSON.stringify([b.start, b.stops])

/**
 * The run with the committed plan recorded (spec reader-asks §6, for diagnosis only): a snapshot is appended only
 * when its start or stops (order and contract SCU) differ from the run's last one, and the oldest beyond
 * MAX_PLAN_SNAPSHOTS go. Unchanged (the same object) without a run, when nothing differs, and while nothing was
 * ever planned.
 */
export function recordPlan(state: AppState, plan: Pick<PlanView, 'stops'>, at: string): AppState {
  const run = state.run
  if (!run) return state
  const route: Omit<PlanSnapshot, 'at'> = {
    start: state.currentLocation,
    stops: plan.stops.map((s) => ({ place: s.locationId, pick: perContract(s.picks), drop: perContract(s.drops) }))
  }
  const plans = run.plans ?? []
  const last = plans[plans.length - 1]
  if (last ? sameRoute(last, route) : route.stops.length === 0) return state
  return { ...state, run: { ...run, plans: [...plans, { at, ...route }].slice(-MAX_PLAN_SNAPSHOTS) } }
}

/**
 * REMOVE (2026-11-30): a contract gone for good. It leaves the state with everything kept for it (cargo counts, box
 * spots, log completions, cargo stamps), the run's contracts and the run's stop records (a stop left with no cargo
 * goes too), and its id becomes a tombstone (`removedContracts`) the log never brings back. A run left with no
 * contract and no stop goes: THIS RUN reads between runs until a contract is next active.
 */
export function removeContract(state: AppState, id: string): AppState {
  const next = withoutContracts(state, new Set([id]))
  const removedContracts = [...(state.removedContracts ?? []).filter((x) => x !== id), id]
  const run = state.run
  if (!run) return { ...next, removedContracts }
  const contractIds = run.contractIds.filter((x) => x !== id)
  const stops = run.stops.flatMap((s) => {
    if (!s.cargo.some((c) => c.contractId === id)) return [s]
    const cargo = s.cargo.filter((c) => c.contractId !== id)
    if (cargo.length === 0) return []
    return [s.moves ? { ...s, cargo, moves: s.moves.filter((m) => m.contractId !== id) } : { ...s, cargo }]
  })
  const kept: Run | null = contractIds.length === 0 && stops.length === 0 ? null : { ...run, contractIds, stops }
  return { ...next, removedContracts, run: kept }
}

/** the state without some contracts and everything it keeps for them (cargo counts, box spots, log completions) */
function withoutContracts(state: AppState, gone: ReadonlySet<string>): AppState {
  const finished = Object.values(state.contracts).filter((c) => gone.has(c.id))
  const objectives = new Set(finished.flatMap((c) => c.objectives.map((o) => o.id)))
  const legs = new Set(finished.flatMap((c) => c.objectives.flatMap((o) => o.pickups.map((l) => l.id))))
  const keep = <T>(map: Record<string, T>, drop: (key: string) => boolean): Record<string, T> => Object.fromEntries(Object.entries(map).filter(([k]) => !drop(k)))
  const boxGone = (boxId: string): boolean => objectives.has(parseBoxId(boxId)?.objectiveId ?? '')
  return {
    ...state,
    contracts: keep(state.contracts, (id) => gone.has(id)),
    aboard: keep(state.aboard, (id) => objectives.has(id)),
    delivered: keep(state.delivered, (id) => objectives.has(id)),
    ...(state.aboardBoxes && { aboardBoxes: keep(state.aboardBoxes, (id) => objectives.has(id)) }),
    collected: keep(state.collected, (id) => legs.has(id)),
    boxPlacements: keep(state.boxPlacements, boxGone),
    boxPins: keep(state.boxPins, boxGone),
    boxOffGrid: state.boxOffGrid.filter((id) => !boxGone(id)),
    ...(state.logCompletions && { logCompletions: keep(state.logCompletions, (key) => gone.has(state.logCompletions![key]!.missionId)) }),
    ...(state.userCargoAt && { userCargoAt: keep(state.userCargoAt, (key) => gone.has(key.slice(0, key.lastIndexOf('/')))) })
  }
}

/**
 * A loaded state made consistent with its history (fix round 1, I2): history.json is written before state.json, so a
 * crash between them leaves a state.json from before the archive. Contracts already archived leave the state, and a
 * run already archived is replaced by a new one (from its archive) holding the active contracts, or none. A state
 * that agrees with its history comes back as is.
 */
export function reconcileHistory(state: AppState): AppState {
  const archived = archivedIds(state)
  const gone = new Set(Object.keys(state.contracts).filter((id) => archived.has(id)))
  const done = state.run ? state.history.find((h) => h.id === state.run!.id) : undefined
  if (gone.size === 0 && !done) return state
  const next = gone.size > 0 ? withoutContracts(state, gone) : state
  if (!done) return next
  const active = Object.values(next.contracts)
    .filter((c) => c.status === 'active')
    .map((c) => c.id)
  return { ...next, run: active.length > 0 ? newRun(next, done.endedAt, active) : null }
}

/** an archived run's summary, what every client gets of it */
export const runSummary = (r: ArchivedRun): RunSummary => ({ id: r.id, startedAt: r.startedAt, endedAt: r.endedAt, systems: r.systems, totals: r.totals })

/** archived runs that ended this recently go to clients in full: TODAY needs their payments and stops */
export const RECENT_HISTORY_MS = 36 * 60 * 60 * 1000

/**
 * What clients get of the history (fix round 1, I5): a summary of every run, and in full only the runs that ended
 * within RECENT_HISTORY_MS or since BCA opened (`openedAt`, ms), which TODAY and SINCE BCA OPENED count from.
 * HISTORY fetches any other run on demand.
 */
export function historyForClients(history: readonly ArchivedRun[], now: number, openedAt: number | null): { recent: ArchivedRun[]; index: RunSummary[] } {
  const from = Math.min(now - RECENT_HISTORY_MS, openedAt ?? Infinity)
  return { recent: history.filter((h) => Date.parse(h.endedAt) >= from), index: history.map(runSummary) }
}
