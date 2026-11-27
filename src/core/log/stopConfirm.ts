// Polish 2 §1: stop confirmation from the game log. A log completion (AppState.logCompletions) names a pickup or
// drop-off of a contract (log/completionParts); this turns it into the GAME LOG line of the next stop, whose
// CONFIRM is STOP DONE for that part. Pure: the client builds the batch for a tap, the main process for AUTOMATIC.
// A completion the mapping cannot tie to a part names the contract only, covers its whole side at the stop, and
// shows only at the stop it was raised for (LogCompletion.stop): never at the contract's next stop.
import type { Command } from '../model/commands'
import { legAmounts, legsToCollect } from '../model/legs'
import type { AppState, LogCompletion, Objective } from '../model/types'
import { parseBoxId } from '../plan/boxes'
import { nextStopIndex, type PlanView } from '../plan/buildPlan'
import { stopCompleteCommands, type StopChecks } from '../plan/stopCommands'
import { completionMapping, sideLocations, type LogPart } from './completionParts'

export { completionMapping, completionParts, type LogPart } from './completionParts'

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
  /** every completion's mapping may apply on its own (AUTOMATIC); false for the lone-objective guess */
  automatic: boolean
  /** the parts' commodities, in stop order */
  commodities: string[]
  /** the parts it covers at the next stop, in stop order */
  parts: LogPart[]
}

const partKey = (p: LogPart): string => `${p.objectiveId}|${p.legId ?? ''}`

/**
 * The GAME LOG lines of the next stop: each unhandled completion of an active contract whose part has work there
 * (a pick line of that leg, a drop line of that objective). An ambiguous one covers the contract's lines of that
 * side, and only at the stop it was raised for. Completions of one contract and side merge into one line. A part
 * done some other way (STOP DONE) has no line left at the stop, and the stop batch settles the completion, so its
 * line clears. `only`: just these completion keys (AUTOMATIC builds its batch from the fresh ones alone).
 */
export function logHints(state: AppState, plan: Pick<PlanView, 'nextStop'>, only?: ReadonlySet<string>): LogHint[] {
  const stop = plan.nextStop
  if (!stop) return []
  const hints = new Map<string, LogHint>()
  for (const [key, completion] of Object.entries(state.logCompletions ?? {})) {
    const c = state.contracts[completion.missionId]
    if (completion.handled || !c || c.status !== 'active' || (only && !only.has(key))) continue
    const lines = (completion.side === 'pickup' ? stop.picks : stop.drops).filter((l) => l.contractId === c.id)
    const asLine = (l: (typeof lines)[number]): LogPart => ({ objectiveId: l.objectiveId, legId: completion.side === 'pickup' ? l.legId : null })
    const mapping = completionMapping(state, completion)
    const parts = mapping?.parts ?? null
    if (!parts && (completion.stop ?? null) !== stop.locationId) continue
    const here = parts
      ? lines.map(asLine).filter((p) => parts.some((q) => partKey(q) === partKey(p)))
      : lines.map(asLine)
    if (here.length === 0) continue
    const group = `${c.id}|${completion.side}|${parts !== null}`
    const hint = hints.get(group) ?? { keys: [], side: completion.side, contractId: c.id, title: c.title, specific: parts !== null, automatic: true, commodities: [], parts: [] }
    hint.automatic &&= mapping?.automatic ?? false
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
  const step = stop ? plan.hold.steps[nextStopIndex(plan)] : undefined
  // first: a second confirm (another device) fails on these, never masked by a cargo command's error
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
  // the stop batch settles this line's completions too: once is enough
  const mine = new Set(hint.keys)
  return [...handled, ...batch.filter((c) => !(c.type === 'log.completionHandled' && mine.has(c.key)))]
}

/**
 * AUTOMATIC: the batch for the first GAME LOG line the new completions (`fresh`) make on their own, when the tap
 * would apply it at once: a specific line, mapped by index or marker, with no estimated leg. Older open
 * completions (read at startup or on a resync, recorded under ASK, reverted by UNDO) never ride along; ambiguous
 * lines, the lone-objective guess and estimates stay for the owner. Null when there is nothing to apply.
 */
export function autoConfirmBatch(state: AppState, plan: Pick<PlanView, 'stops' | 'nextStop' | 'hold'>, fresh: ReadonlySet<string>): Command[] | null {
  for (const hint of logHints(state, plan, fresh)) {
    if (!hint.specific || !hint.automatic || estimatedLegs(state, hint).length > 0) continue
    // the stop batch may settle open completions too: AUTOMATIC marks the fresh ones only
    return logConfirmCommands(hint, { state, plan }).filter((c) => c.type !== 'log.completionHandled' || fresh.has(c.key))
  }
  return null
}

/** A completion that names the contract only and belongs to no stop yet: a note, never a line to confirm. */
export interface LogNote {
  keys: string[]
  side: LogCompletion['side']
  contractId: string
  title: string
  /** the commodities the contract still has on that side */
  commodities: string[]
}

/**
 * The NEXT STOP panel's notes (fix round 2): open contract-only completions of active contracts that are bound
 * to no stop, one per contract and side, while that contract still has cargo on that side somewhere. They move
 * nothing and are never applied automatically; they go when the side is done or the contract ends.
 */
export function logNotes(state: AppState): LogNote[] {
  const notes = new Map<string, LogNote>()
  for (const [key, completion] of Object.entries(state.logCompletions ?? {})) {
    const c = state.contracts[completion.missionId]
    if (completion.handled || !c || c.status !== 'active' || (completion.stop ?? null) !== null || completionMapping(state, completion)) continue
    if (sideLocations(state, c, completion.side).length === 0) continue
    const group = `${c.id}|${completion.side}`
    const note = notes.get(group) ?? { keys: [], side: completion.side, contractId: c.id, title: c.title, commodities: openCommodities(state, c.id, completion.side) }
    note.keys.push(key)
    notes.set(group, note)
  }
  return [...notes.values()]
}

/** the commodities of a contract's objectives with cargo left on one side */
function openCommodities(state: AppState, contractId: string, side: LogCompletion['side']): string[] {
  const c = state.contracts[contractId]!
  const open = c.objectives.filter((o) => {
    if (side === 'dropoff') return o.scuTotal - (state.delivered[o.id] ?? 0) > 0
    const moved = (state.aboard[o.id] ?? 0) + (state.delivered[o.id] ?? 0)
    return legsToCollect(o, state.collected, moved).length > 0
  })
  return [...new Set(open.map((o) => o.commodity))]
}
