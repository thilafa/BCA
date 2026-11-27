// Polish 2 §1: stop confirmation from the game log. A log completion (AppState.logCompletions) names a pickup or
// drop-off of a contract; this maps it to the part it covers and turns it into the GAME LOG line of the next stop,
// whose CONFIRM is STOP DONE for that part. Pure: the client builds the batch for a tap, the main process for
// AUTOMATIC.
//
// The mapping (from the owner's logs, see the Polish 2 report): the game numbers a contract's objectives N in the
// `dropoff_<id>_N` of their New Objective notifications (Objective.logIndex). A drop-off N completion is objective
// N; a pickup N completion is objective N's pickup in a one-pickup contract, and the pickup leg of marker N
// (`~pN`) in a multi-pickup one (its legs come from the log's markers). A contract with one objective and no
// index takes N = 0 as its own. Anything else is ambiguous: the line then names the contract only and covers its
// whole side at the stop.
import type { Command } from '../model/commands'
import { legAmounts, legsToCollect, soleLeg } from '../model/legs'
import type { AppState, Contract, LogCompletion, Objective } from '../model/types'
import { parseBoxId } from '../plan/boxes'
import type { PlanView } from '../plan/buildPlan'
import { stopCompleteCommands, type StopChecks } from '../plan/stopCommands'

/** One part of a contract a completion covers: a pickup leg (`legId`) or an objective's drop-off (`legId` null). */
export interface LogPart {
  objectiveId: string
  legId: string | null
}

/** A GAME LOG line on the next stop: one per contract and side (and per specific/ambiguous mapping). */
export interface LogHint {
  /** the completions it covers (completionKey), in log order */
  keys: string[]
  side: LogCompletion['side']
  contractId: string
  /** the contract's title */
  title: string
  /** false: the log names no part BCA can tell; the line names the contract only */
  specific: boolean
  /** the parts' commodities, in stop order */
  commodities: string[]
  /** the parts it covers at the next stop, in stop order */
  parts: LogPart[]
}

/** The objective the game numbers N; a lone objective without a number is N = 0. */
function objectiveNumbered(c: Contract, index: number): Objective | null {
  const numbered = c.objectives.find((o) => o.logIndex === index)
  if (numbered) return numbered
  const only = c.objectives.length === 1 ? c.objectives[0]! : null
  return only && only.logIndex === undefined && index === 0 ? only : null
}

/** The part a completion names, or null when the mapping is ambiguous (see the header). */
export function completionParts(state: AppState, completion: LogCompletion): LogPart[] | null {
  const c = state.contracts[completion.missionId]
  if (!c) return null
  if (completion.side === 'dropoff') {
    const o = objectiveNumbered(c, completion.index)
    return o ? [{ objectiveId: o.id, legId: null }] : null
  }
  // a multi-pickup contract: its legs are the log's pickup markers, and N is the marker
  if (c.objectives.some((o) => o.pickups.some((l) => l.source === 'log'))) {
    const legs = c.objectives.flatMap((o) => o.pickups.filter((l) => l.id === `${o.id}~p${completion.index}`).map((l) => ({ objectiveId: o.id, legId: l.id })))
    return legs.length === 1 ? legs : null
  }
  const o = objectiveNumbered(c, completion.index)
  const leg = o ? soleLeg(o) : null
  return o && leg ? [{ objectiveId: o.id, legId: leg.id }] : null
}

const partKey = (p: LogPart): string => `${p.objectiveId}|${p.legId ?? ''}`

/**
 * The GAME LOG lines of the next stop: each unhandled completion of an active contract whose part has work there
 * (a pick line of that leg, a drop line of that objective); an ambiguous one covers the contract's lines of that
 * side. Completions of one contract and side merge into one line. A part done some other way (STOP DONE) has no
 * line left at the stop, so its line clears.
 */
export function logHints(state: AppState, plan: Pick<PlanView, 'nextStop'>): LogHint[] {
  const stop = plan.nextStop
  if (!stop) return []
  const hints = new Map<string, LogHint>()
  for (const [key, completion] of Object.entries(state.logCompletions ?? {})) {
    const c = state.contracts[completion.missionId]
    if (completion.handled || !c || c.status !== 'active') continue
    const lines = (completion.side === 'pickup' ? stop.picks : stop.drops).filter((l) => l.contractId === c.id)
    const asLine = (l: (typeof lines)[number]): LogPart => ({ objectiveId: l.objectiveId, legId: completion.side === 'pickup' ? l.legId : null })
    const parts = completionParts(state, completion)
    const here = parts
      ? lines.map(asLine).filter((p) => parts.some((q) => partKey(q) === partKey(p)))
      : lines.map(asLine)
    if (here.length === 0) continue
    const group = `${c.id}|${completion.side}|${parts !== null}`
    const hint = hints.get(group) ?? { keys: [], side: completion.side, contractId: c.id, title: c.title, specific: parts !== null, commodities: [], parts: [] }
    hint.keys.push(key)
    for (const p of here) if (!hint.parts.some((q) => partKey(q) === partKey(p))) hint.parts.push(p)
    hints.set(group, hint)
  }
  return [...hints.values()].map((hint) => {
    const order = (p: LogPart): number => (hint.side === 'pickup' ? stop.picks : stop.drops).findIndex((l) => partKey({ objectiveId: l.objectiveId, legId: hint.side === 'pickup' ? l.legId : null }) === partKey(p))
    const parts = [...hint.parts].sort((a, b) => order(a) - order(b))
    const commodities = [...new Set(parts.map((p) => objectiveOf(state, p.objectiveId)?.commodity ?? p.objectiveId))]
    return { ...hint, parts, commodities }
  })
}

const objectiveOf = (state: AppState, objectiveId: string): Objective | null => {
  for (const c of Object.values(state.contracts)) {
    const o = c.objectives.find((x) => x.id === objectiveId)
    if (o) return o
  }
  return null
}

/**
 * The hint's pickup legs whose amount is only an estimate (no amount known, nothing collected): SCU HERE? asks
 * for them first, and no CONFIRM records an estimate as known (MP-R27).
 */
export function estimatedLegs(state: AppState, hint: LogHint): string[] {
  if (hint.side !== 'pickup') return []
  return hint.parts.flatMap((p) => {
    const o = objectiveOf(state, p.objectiveId)
    const i = o ? o.pickups.findIndex((l) => l.id === p.legId) : -1
    if (!o || i < 0) return []
    const leg = o.pickups[i]!
    if (leg.scu !== null || (state.collected[leg.id] ?? 0) > 0) return []
    const moved = (state.aboard[o.id] ?? 0) + (state.delivered[o.id] ?? 0)
    const planned = legsToCollect(o, state.collected, moved).find((t) => t.leg.id === leg.id)
    return legAmounts(o)[i]!.kind === 'estimated' || (planned?.trimmed ?? false) ? [leg.id] : []
  })
}

export interface LogConfirmContext {
  state: AppState
  plan: Pick<PlanView, 'stops' | 'nextStop' | 'hold'>
  /** SCU HERE? amounts the owner typed, by leg id; only the hint's legs are used */
  entered?: Readonly<Record<string, number>>
}

/**
 * CONFIRM of a GAME LOG line: STOP DONE for the part the log covered, as one batch with the completions marked
 * handled (a second confirm is refused as a whole). The part's boxes are ticked: its loads (pickup) or its pulls
 * (drop-off). When that is all the stop has left, the batch is STOP DONE's; otherwise only the part moves and the
 * stop stays next (stopCompleteCommands `partial`). A typed SCU HERE? amount is recorded as CONFIRM would.
 */
export function logConfirmCommands(hint: LogHint, context: LogConfirmContext): Command[] {
  const { state, plan } = context
  const stop = plan.nextStop
  const step = stop ? plan.hold.steps[plan.stops.indexOf(stop)] : undefined
  const handled: Command[] = hint.keys.map((key) => ({ type: 'log.completionHandled', origin: 'user', key }))
  if (!stop || !step) return handled
  const legIds = new Set(hint.parts.flatMap((p) => (p.legId !== null ? [p.legId] : [])))
  const objectiveIds = new Set(hint.parts.map((p) => p.objectiveId))
  const checks: StopChecks =
    hint.side === 'pickup'
      ? { unload: [], load: step.load.filter((id) => legIds.has(parseBoxId(id)?.legId ?? '')) }
      : { unload: step.unload.map((u) => u.boxId).filter((id) => objectiveIds.has(parseBoxId(id)?.objectiveId ?? '')), load: [] }
  const entered = Object.fromEntries(Object.entries(context.entered ?? {}).filter(([legId]) => legIds.has(legId)))
  const whole = checks.unload.length === step.unload.length && checks.load.length === step.load.length
  const batch = stopCompleteCommands(step, stop, checks, stop.locationId, { state, hold: plan.hold, entered }, { partial: !whole })
  return [...batch, ...handled]
}

/**
 * AUTOMATIC: the batch for the first GAME LOG line that a new completion (`fresh`) makes, when the tap would
 * apply it at once: a specific line with no estimated leg. Ambiguous lines and estimates stay for the owner;
 * null when there is nothing to apply.
 */
export function autoConfirmBatch(state: AppState, plan: Pick<PlanView, 'stops' | 'nextStop' | 'hold'>, fresh: ReadonlySet<string>): Command[] | null {
  for (const hint of logHints(state, plan)) {
    if (!hint.specific || !hint.keys.some((k) => fresh.has(k)) || estimatedLegs(state, hint).length > 0) continue
    return logConfirmCommands(hint, { state, plan })
  }
  return null
}
