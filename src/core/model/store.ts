import type { ReferenceData } from '../data/reference'
import { buildPlan, type PlanView } from '../plan/buildPlan'
import { diffPlans, type PlanDiff } from '../plan/diff'
import type { CostSettings } from '../plan/travel'
import { applyCommand, MAX_PARSE_WARNINGS, type ApplyResult, type Command } from './commands'
import { withLocationColors } from './locationColors'
import { recordPlan } from './run'
import type { AppState } from './types'

interface HistoryEntry {
  commands: Command[]
  user: boolean
  /** timestamp used when the entry was first applied, reused on replay so provenance stays stable */
  now: string
  /** replayed command by command, skipping failures, instead of all-or-nothing */
  settled?: boolean
  /** the screen read this batch applied (see undoRead) */
  readId?: string
  /** pins the commits after this entry dropped (HoldView.droppedPins): a replay drops them again (see settle) */
  dropped?: string[]
}

type Listener = (state: AppState, plan: PlanView) => void

/** REOPEN of a stop whose batch is no longer in this session's history (a restart, or folded away) */
export const NOT_REOPENABLE = 'THIS STOP CAN NO LONGER BE REOPENED'
/** REOPEN refused: a later stop's batch depends on this one */
export const REOPEN_LATER_FIRST = 'REOPEN THE LATER STOPS FIRST'

/** a folded visit's key: its run and its id (visit numbers restart with each run) */
const foldKey = (runId: string | undefined, id: string): string => `${runId ?? ''}|${id}`

/** the stop visits an entry records: its cargo commands' tags and its `stop.done` */
const visitsOf = (entry: HistoryEntry): string[] =>
  entry.commands.flatMap((c) => (c.type === 'stop.done' ? [c.id] : (c.type === 'cargo.pickedUp' || c.type === 'cargo.delivered') && c.stop ? [c.stop.id] : []))

const MAX_HISTORY = 500

/** Applies a batch to `from` atomically; on failure returns the error prefixed with the failing index. */
function applyBatch(from: AppState, cmds: Command[], ref: ReferenceData, now: string): ApplyResult {
  let state = from
  for (let i = 0; i < cmds.length; i++) {
    const r = applyCommand(state, cmds[i], ref, now)
    if (!r.ok) return { ok: false, error: `${i}: ${r.error}` }
    state = r.state
  }
  return { ok: true, state }
}

/** Applies each command in order to a working copy, skipping those that fail. */
function applySettled(from: AppState, cmds: Command[], ref: ReferenceData, now: string): { state: AppState; applied: Command[] } {
  let state = from
  const applied: Command[] = []
  for (const cmd of cmds) {
    const r = applyCommand(state, cmd, ref, now)
    if (!r.ok) continue
    state = r.state
    applied.push(cmd)
  }
  return { state, applied }
}

/** The LOG WARNINGS line for pins dropped for good; it stays until DISMISS (spec reader-asks §7.1, RK-R13). */
export const lostSpotLine = (n: number): string => `${n} MOVED ${n === 1 ? 'BOX' : 'BOXES'} LOST THEIR SPOT`

/**
 * The state a commit keeps: without the pins its plan dropped for good (`dropped`, HoldView.droppedPins) and without
 * the reducer's transient `lostPins`. The pins that actually leave are reported once by a parseWarnings line stamped
 * `at`, which stays until the LOG WARNINGS chip's DISMISS; a replay rebuilds the state from the commands, so it adds
 * the line again only where the commit did. The planner ignored those pins, so the plan is the same without them.
 */
function settle(state: AppState, dropped: readonly string[], at: string): AppState {
  if (dropped.length === 0 && state.lostPins === undefined) return state
  const { lostPins, ...rest } = state
  const gone = new Set(dropped.filter((id) => id in state.boxPins))
  const n = gone.size + (lostPins?.length ?? 0)
  const pins = gone.size === 0 ? rest : { ...rest, boxPins: Object.fromEntries(Object.entries(state.boxPins).filter(([id]) => !gone.has(id))) }
  return n === 0 ? pins : { ...pins, parseWarnings: [...pins.parseWarnings, { line: lostSpotLine(n), at }].slice(-MAX_PARSE_WARNINGS) }
}

/**
 * `next` with the planned routes `prev` recorded for the same run (Run.plans). The reducer never records them (the
 * store does, see commit), so a replay from the base (UNDO) would lose them: they come from the committed run, or
 * from its archived copy when the replay brings back an archived run (UNDO of ARCHIVE RUN).
 */
function carryPlans(next: AppState, prev: AppState): AppState {
  const run = next.run
  if (!run) return next
  const plans = prev.run?.id === run.id ? prev.run.plans : prev.history.find((h) => h.id === run.id)?.plans
  if (plans === undefined || plans === run.plans) return next
  return { ...next, run: { ...run, plans } }
}

/** Replays one history entry as its commit kept it (settle), so a pin dropped once stays dropped. */
function replayEntry(from: AppState, entry: HistoryEntry, ref: ReferenceData): ApplyResult {
  const r = entry.settled ? { ok: true as const, state: applySettled(from, entry.commands, ref, entry.now).state } : applyBatch(from, entry.commands, ref, entry.now)
  return r.ok ? { ok: true, state: settle(r.state, entry.dropped ?? [], entry.now) } : r
}

export class Store {
  private base: AppState
  private current: AppState
  private currentPlan: PlanView
  private history: HistoryEntry[] = []
  /** the current run's stop visits with an entry folded into the base (past MAX_HISTORY): REOPEN can no longer take them back whole */
  private folded = new Set<string>()
  private listeners = new Set<Listener>()
  private warnings: string[] = []
  /** refuses commands the host cannot keep (e.g. ARCHIVE RUN while history.json cannot be written); null: none */
  private guard: ((cmd: Command) => string | null) | null = null

  constructor(
    initial: AppState,
    private readonly ref: ReferenceData,
    private costs: CostSettings,
    private readonly clock: () => string = () => new Date().toISOString()
  ) {
    const colored = withLocationColors(initial)
    const plan = buildPlan(colored, ref, costs)
    // pins that can no longer apply (e.g. after a reference-data update) leave at once, reported like any other drop
    const settled = settle(colored, plan.hold.droppedPins ?? [], clock())
    this.base = settled
    this.current = settled
    this.currentPlan = settled === colored ? plan : buildPlan(settled, ref, costs)
  }

  get state(): AppState {
    return this.current
  }

  get plan(): PlanView {
    return this.currentPlan
  }

  /** Entries skipped by the most recent undo because they no longer applied. */
  get replayWarnings(): string[] {
    return this.warnings
  }

  dispatch(cmd: Command): ApplyResult {
    return this.dispatchAll([cmd])
  }

  /** Sets what refuses a command before it applies (its words are the refusal); null lifts it. */
  setGuard(guard: ((cmd: Command) => string | null) | null): void {
    this.guard = guard
  }

  /** Applies the batch atomically as ONE history entry; on failure nothing changes. `readId`: the screen read it applies. */
  dispatchAll(cmds: Command[], readId?: string): ApplyResult {
    for (const cmd of cmds) {
      const refused = this.guard?.(cmd) ?? null
      if (refused !== null) return { ok: false, error: refused }
    }
    const now = this.clock()
    const r = applyBatch(this.current, cmds, this.ref, now)
    if (!r.ok) return r
    // choosing the ship already selected changes nothing: no UNDO entry that would undo nothing visible (RVF-R8)
    if (r.state === this.current && cmds.every((c) => c.type === 'ship.select')) return r
    // commit first: if the plan cannot be built it throws and neither state nor history changes
    this.commit(r.state, this.costs, () => this.history.push({ commands: cmds, user: cmds.some((c) => c.origin === 'user'), now, ...(readId !== undefined && { readId }) }))
    this.foldOverflow()
    return r
  }

  /** The read whose apply is the latest user entry, so its own UNDO may still revert it; null otherwise. */
  get undoableRead(): string | null {
    return this.history[this.lastUserIndex()]?.readId ?? null
  }

  /** ARCHIVE RUN is the latest user entry: UNDO would revert it (its banner's UNDO shows only then; Polish 4 I3). */
  get undoableArchive(): boolean {
    return this.history[this.lastUserIndex()]?.commands.some((c) => c.type === 'run.archive') ?? false
  }

  /**
   * The first history index of the current run: just after the latest ARCHIVE RUN still in the history (0: none). Visit
   * numbers restart with each run, so REOPEN looks only from here (SA-R21).
   */
  private runStart(): number {
    for (let i = this.history.length - 1; i >= 0; i--) if (this.history[i]!.commands.some((c) => c.type === 'run.archive')) return i + 1
    return 0
  }

  /** The stop visits REOPEN can take back: those a user entry of the current run in this session's history recorded (SA-R8, SA-R21). */
  get reopenable(): string[] {
    return [...new Set(this.history.slice(this.runStart()).filter((e) => e.user).flatMap(visitsOf))].filter((id) => !this.folded.has(foldKey(this.current.run?.id, id)))
  }

  /**
   * Why REOPEN of `id` would change later work (SA-R14): a later entry records another visit to the same place, or a
   * visit moving an objective this one moved, or ends one of its contracts (COMPLETE CONTRACT, the log's completion);
   * null when nothing later depends on it.
   */
  private laterDependents(id: string, first: number, dropped: ReadonlySet<number>): string | null {
    const stops = this.current.run?.stops ?? []
    const mine = stops.find((s) => s.id === id)?.moves ?? []
    const objectives = new Set(mine.map((m) => m.objectiveId))
    const contracts = new Set(mine.map((m) => m.contractId))
    // a later pickup depends on this visit only through the same leg; a later drop through any of its objectives (SA-R25)
    const legs = new Set(mine.flatMap((m) => (m.side === 'pick' && m.legId !== null ? [m.legId] : [])))
    const depends = (m: { side: 'pick' | 'drop'; objectiveId: string; legId: string | null }): boolean =>
      m.side === 'drop' ? objectives.has(m.objectiveId) : m.legId !== null ? legs.has(m.legId) : objectives.has(m.objectiveId)
    const place = id.slice(0, Math.max(0, id.lastIndexOf('#')))
    for (let i = first + 1; i < this.history.length; i++) {
      if (dropped.has(i)) continue
      const entry = this.history[i]!
      for (const v of visitsOf(entry)) {
        if (v === id) continue
        if (v.slice(0, Math.max(0, v.lastIndexOf('#'))) === place) return REOPEN_LATER_FIRST
        if ((stops.find((s) => s.id === v)?.moves ?? []).some(depends)) return REOPEN_LATER_FIRST
      }
      if (entry.commands.some((c) => c.type === 'contract.ended' && contracts.has(c.id))) return REOPEN_LATER_FIRST
    }
    return null
  }

  /**
   * REOPEN (SA-R8): takes back every user entry that recorded the stop visit `id` (its cargo, its record, its
   * `stop.done` and START) and replays the rest. Refused, changing nothing, when a later user entry would no longer
   * apply as it did (a later stop moved the same cargo); log entries replay as for UNDO.
   */
  reopen(id: string): { ok: true } | { ok: false; error: string } {
    // only the current run's entries: an archived run's visit with the same number is another visit (SA-R21)
    const start = this.runStart()
    const drop = new Set(this.history.flatMap((e, i) => (i >= start && e.user && visitsOf(e).includes(id) ? [i] : [])))
    // part of it folded into the base past the history limit: it can no longer be taken back whole
    if (drop.size === 0 || this.folded.has(foldKey(this.current.run?.id, id))) return { ok: false, error: NOT_REOPENABLE }
    const depends = this.laterDependents(id, Math.min(...drop), drop)
    if (depends !== null) return { ok: false, error: depends }
    const history = this.history.filter((_, i) => !drop.has(i))
    const warnings: string[] = []
    let state = this.base
    for (const entry of history) {
      if (entry.user && entry.settled) {
        const r = applySettled(state, entry.commands, this.ref, entry.now)
        if (r.applied.length !== entry.commands.length) return { ok: false, error: REOPEN_LATER_FIRST }
        state = settle(r.state, entry.dropped ?? [], entry.now)
        continue
      }
      const r = replayEntry(state, entry, this.ref)
      if (r.ok) state = r.state
      else if (entry.user) return { ok: false, error: REOPEN_LATER_FIRST }
      else warnings.push(`skipped on replay: ${entry.commands.map((c) => c.type).join(', ')} (${r.error})`)
    }
    this.commit(state, this.costs, () => {
      this.history = history
      this.warnings = warnings
    })
    return { ok: true }
  }

  /** Reverts the apply of `readId` only while it is the latest user entry (see undo); false changes nothing. */
  undoRead(readId: string): boolean {
    return this.undoableRead === readId && this.undo()
  }

  /**
   * Applies the commands that succeed, in order, and skips the rest; commits once as ONE history
   * entry and notifies once. Nothing changes (and nobody is notified) when none applies.
   */
  dispatchSettled(cmds: Command[]): { applied: number; skipped: number } {
    const now = this.clock()
    const allowed = this.guard ? cmds.filter((c) => this.guard!(c) === null) : cmds
    const { state, applied } = applySettled(this.current, allowed, this.ref, now)
    if (applied.length > 0) {
      this.commit(state, this.costs, () => this.history.push({ commands: applied, user: applied.some((c) => c.origin === 'user'), now, settled: true }))
      this.foldOverflow()
    }
    return { applied: applied.length, skipped: cmds.length - applied.length }
  }

  preview(cmds: Command[]): { plan: PlanView; diff: PlanDiff } | { error: string } {
    const r = applyBatch(this.current, cmds, this.ref, this.clock())
    if (!r.ok) return { error: r.error }
    const plan = buildPlan(r.state, this.ref, this.costs)
    return { plan, diff: diffPlans(this.currentPlan, plan) }
  }

  /** Removes the last user entry and replays everything else, so later log commands keep their effect. */
  undo(): boolean {
    const index = this.lastUserIndex()
    if (index < 0) return false
    const history = this.history.filter((_, i) => i !== index)

    const warnings: string[] = []
    let state = this.base
    for (const entry of history) {
      const r = replayEntry(state, entry, this.ref)
      if (r.ok) state = r.state
      else warnings.push(`skipped on replay: ${entry.commands.map((c) => c.type).join(', ')} (${r.error})`)
    }
    this.commit(state, this.costs, () => {
      this.history = history
      this.warnings = warnings
    })
    return true
  }

  private lastUserIndex(): number {
    for (let i = this.history.length - 1; i >= 0; i--) if (this.history[i]!.user) return i
    return -1
  }

  setCosts(costs: CostSettings): void {
    this.commit(this.current, costs)
    this.costs = costs
  }

  subscribe(fn: Listener): () => void {
    this.listeners.add(fn)
    return () => {
      this.listeners.delete(fn)
    }
  }

  /** Oldest entries beyond the cap become part of the base and can no longer be undone. */
  private foldOverflow(): void {
    while (this.history.length > MAX_HISTORY) {
      const entry = this.history.shift()!
      const r = replayEntry(this.base, entry, this.ref)
      if (r.ok) this.base = r.state
      // keyed by the run the entry recorded in: the next run reuses the visit numbers (SA-R21)
      for (const id of visitsOf(entry)) this.folded.add(foldKey(this.base.run?.id, id))
    }
  }

  /**
   * Builds the plan first, so a state that cannot be planned is never committed (the error propagates).
   * `then` updates the history before the listeners hear of the change. The committed state is settled: the
   * pins the plan dropped for good (HoldView.droppedPins) leave it, and are recorded on the latest history entry
   * (else dropped from the base) so a replay drops them again. The run keeps the plan when it differs from its last
   * recorded one (recordPlan; its earlier records carried over, see carryPlans), so a replay that plans the same
   * route records nothing.
   */
  private commit(state: AppState, costs: CostSettings = this.costs, then?: () => void): void {
    const plan = buildPlan(state, this.ref, costs)
    const dropped = plan.hold.droppedPins ?? []
    const at = this.clock()
    this.current = recordPlan(carryPlans(settle(state, dropped, at), this.current), plan, at)
    this.currentPlan = plan
    then?.()
    if (dropped.length > 0) {
      const last = this.history[this.history.length - 1]
      if (last) last.dropped = [...(last.dropped ?? []), ...dropped]
      else this.base = settle(this.base, dropped, at)
    }
    for (const fn of [...this.listeners]) {
      try {
        fn(this.current, this.currentPlan)
      } catch {
        // a faulty subscriber must not affect the others
      }
    }
  }
}
