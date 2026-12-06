import type { ReferenceData } from '../data/reference'
import { buildPlan, type PlanView } from '../plan/buildPlan'
import { diffPlans, type PlanDiff } from '../plan/diff'
import type { CostSettings } from '../plan/travel'
import { applyCommand, type ApplyResult, type Command } from './commands'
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

/**
 * The state a commit keeps: without the pins its plan could not honor (`dropped`) and without the reducer's
 * transient `lostPins`, both already counted in that plan's PLACEMENT(S) NO LONGER VALID warning (spec
 * reader-asks §7.1). The planner ignored those pins, so the plan is the same without them.
 */
function settle(state: AppState, dropped: readonly string[]): AppState {
  if (dropped.length === 0 && state.lostPins === undefined) return state
  const { lostPins: _lost, ...rest } = state
  const gone = new Set(dropped)
  return gone.size === 0 ? rest : { ...rest, boxPins: Object.fromEntries(Object.entries(state.boxPins).filter(([id]) => !gone.has(id))) }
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
  return r.ok ? { ok: true, state: settle(r.state, entry.dropped ?? []) } : r
}

export class Store {
  private base: AppState
  private current: AppState
  private currentPlan: PlanView
  private history: HistoryEntry[] = []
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
    this.base = colored
    this.current = colored
    this.currentPlan = buildPlan(colored, ref, costs)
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
    }
  }

  /**
   * Builds the plan first, so a state that cannot be planned is never committed (the error propagates).
   * `then` updates the history before the listeners hear of the change. The committed state is settled: the
   * pins the plan could not honor (HoldView.droppedPins) leave it, and are recorded on the latest history entry
   * (else dropped from the base) so a replay drops them again. The run keeps the plan when it differs from its last
   * recorded one (recordPlan; its earlier records carried over, see carryPlans), so a replay that plans the same
   * route records nothing.
   */
  private commit(state: AppState, costs: CostSettings = this.costs, then?: () => void): void {
    const plan = buildPlan(state, this.ref, costs)
    const dropped = plan.hold.droppedPins ?? []
    this.current = recordPlan(carryPlans(settle(state, dropped), this.current), plan, this.clock())
    this.currentPlan = plan
    then?.()
    if (dropped.length > 0) {
      const last = this.history[this.history.length - 1]
      if (last) last.dropped = [...(last.dropped ?? []), ...dropped]
      else this.base = settle(this.base, dropped)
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
