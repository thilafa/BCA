// Which part of a contract a game-log completion names (Polish 2 §1). Shared by the GAME LOG lines
// (log/stopConfirm) and the stop batches that settle completions (plan/stopCommands).
//
// The mapping (from the owner's logs, see the Polish 2 report): the game numbers a contract's objectives N in the
// `dropoff_<id>_N` of their New Objective notifications (Objective.logIndex). A drop-off N completion is objective
// N; a pickup N completion is objective N's pickup in a one-pickup contract, and the pickup leg of marker N
// (`~pN`) in a multi-pickup one (its legs come from the log's markers). A contract with one objective and no
// index takes N = 0 as its own (a guess the research did not count separately: never applied automatically).
// Anything else is ambiguous.
import { legsToCollect, soleLeg } from '../model/legs'
import type { AppState, Contract, LogCompletion, Objective } from '../model/types'

/** One part of a contract a completion covers: a pickup leg (`legId`) or an objective's drop-off (`legId` null). */
export interface LogPart {
  objectiveId: string
  legId: string | null
}

export interface CompletionMapping {
  parts: LogPart[]
  /** false: the lone-objective guess; the owner confirms it even in AUTOMATIC */
  automatic: boolean
}

/** The objective the game numbers N (`guessed`: a lone objective without a number, taken as N = 0). */
function objectiveNumbered(c: Contract, index: number): { objective: Objective; guessed: boolean } | null {
  const numbered = c.objectives.find((o) => o.logIndex === index)
  if (numbered) return { objective: numbered, guessed: false }
  const only = c.objectives.length === 1 ? c.objectives[0]! : null
  return only && only.logIndex === undefined && index === 0 ? { objective: only, guessed: true } : null
}

/** The part a completion names and how sure the mapping is, or null when it is ambiguous. */
export function completionMapping(state: AppState, completion: LogCompletion): CompletionMapping | null {
  const c = state.contracts[completion.missionId]
  if (!c) return null
  if (completion.side === 'dropoff') {
    const found = objectiveNumbered(c, completion.index)
    return found ? { parts: [{ objectiveId: found.objective.id, legId: null }], automatic: !found.guessed } : null
  }
  // a multi-pickup contract: its legs are the log's pickup markers, and N is the marker
  if (c.objectives.some((o) => o.pickups.some((l) => l.source === 'log'))) {
    const legs = c.objectives.flatMap((o) => o.pickups.filter((l) => l.id === `${o.id}~p${completion.index}`).map((l) => ({ objectiveId: o.id, legId: l.id, location: l.location })))
    // SA-R11: objectives that share marker N (two commodities picked at one place) are all that pickup, when the
    // marker names one known place for every one of them; else it stays ambiguous
    const place = legs[0]?.location ?? null
    if (legs.length === 0 || (legs.length > 1 && (place === null || legs.some((l) => l.location !== place)))) return null
    return { parts: legs.map(({ objectiveId, legId }) => ({ objectiveId, legId })), automatic: true }
  }
  const found = objectiveNumbered(c, completion.index)
  const leg = found ? soleLeg(found.objective) : null
  return found && leg ? { parts: [{ objectiveId: found.objective.id, legId: leg.id }], automatic: !found.guessed } : null
}

/** The part a completion names, or null when the mapping is ambiguous. */
export const completionParts = (state: AppState, completion: LogCompletion): LogPart[] | null => completionMapping(state, completion)?.parts ?? null

/**
 * Where a contract still has cargo on one side: the locations of its legs with something left to collect
 * (pickup), or the destinations of its objectives with something left to deliver (drop-off). Null stands for a
 * place not known yet. Distinct, in objective order.
 */
export function sideLocations(state: AppState, contract: Contract, side: LogCompletion['side']): (string | null)[] {
  const out = contract.objectives.flatMap((o): (string | null)[] => {
    if (side === 'dropoff') return o.scuTotal - (state.delivered[o.id] ?? 0) > 0 ? [o.destination] : []
    const moved = (state.aboard[o.id] ?? 0) + (state.delivered[o.id] ?? 0)
    return legsToCollect(o, state.collected, moved).map((t) => t.leg.location)
  })
  return [...new Set(out)]
}

/** an owner cargo command this close before a completion (or any time after it) may be the same move */
export const OWNER_AHEAD_MS = 10 * 60_000

/**
 * The stop a completion that names the contract only belongs to (fix round 2 ruling): the one stop the contract
 * still has cargo at on that side; else the fresh inventory location it came with (`codeLocation`), when that is
 * one of those stops; else null (unbound). A specific completion gets null: it belongs to its part's own stop.
 * Never the START or the plan's next stop. Rule 1 reads BCA's progress, so it is skipped when the owner moved
 * cargo of that contract and side within OWNER_AHEAD_MS before the completion or after it (a STOP DONE just
 * before the log line, a resync after manual progress): BCA may be ahead of the log.
 */
export function completionStop(state: AppState, completion: LogCompletion, codeLocation: string | null): string | null {
  const contract = state.contracts[completion.missionId]
  if (!contract || completionMapping(state, completion)) return null
  const candidates = sideLocations(state, contract, completion.side)
  const owner = state.userCargoAt?.[`${contract.id}/${completion.side}`]
  const ownerAhead = owner !== undefined && Date.parse(owner) >= Date.parse(completion.at) - OWNER_AHEAD_MS
  if (candidates.length === 1 && !ownerAhead) return candidates[0] ?? null
  return codeLocation !== null && candidates.includes(codeLocation) ? codeLocation : null
}
