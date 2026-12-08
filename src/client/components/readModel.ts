import type { AppState, Contract } from '@core/model/types'
import { endedContractsWithReadTitle, matchReadCandidates } from '@core/reader/normalize'
import type { ReadResult } from '@core/reader/types'
import { similarity } from '@core/data/match'
import { titleKey } from '@core/reader/titleKey'
import { draftObjectiveId, fixValuesOf, type FixEdits, type FixObjective, type FixValues } from './manifest/manifestModel'
import type { ProposedLeg } from './readLegs'

export const ENGINE_LABELS: Record<ReadResult['engine'], string> = { claude: 'CLAUDE', openai: 'OPENAI', paddle: 'OCR' }

/** A read that produced something to review. Without it only the banner's error is useful. */
export const hasReadData = (read: ReadResult): boolean => read.fields.title !== null || read.fields.reward !== null || read.fields.objectives.length > 0

/**
 * The id a read's new contract gets: one per read, so applying the same read twice (two clients, two clicks)
 * can never add a second contract.
 */
export const newContractIdOf = (read: ReadResult): string => `read-${read.id}`

/** Objective ids a new contract's draft uses; a read with several objectives drafts one each. */
export const newObjectiveIds = (newId: string, count: number): string[] => Array.from({ length: Math.max(1, count) }, (_, i) => `${newId}:${i}`)

export type FixField = keyof FixObjective

export interface ReadDraft {
  /** what the owner is asked to review; applying it is the only way a read changes state */
  edits: FixEdits
  /** field keys the reader was unsure of: "reward", "maxBoxSize", "<objectiveId>.<commodity|scuTotal|pickup|destination>" */
  uncertain: Set<string>
  /** the read's own text per objective, for the pickers' "SCREEN READ" line */
  raw: Record<string, { pickup: string | null; destination: string | null }>
  /** per objective the read lists several pickups for: the places to propose as legs (one pickup goes through the pickup field) */
  legs: Record<string, ProposedLeg[]>
  /** the title read from the screen; names a new contract */
  title: string | null
  /** "<objectiveId>.<pickup|destination>" whose place stands in for the game's location placeholder */
  assumed: Set<string>
}

const FIELD_OF: Record<string, FixField> = { commodity: 'commodity', scuTotal: 'scuTotal', pickup: 'pickup', destination: 'destination' }

/**
 * Prefills Quick Fix from a read. `targets` are the objective ids the read's objectives go to, by read index
 * (null where the read has more objectives than the contract). Only values the read established are
 * prefilled, so a field it could not read keeps the contract's value.
 */
export function draftFromRead(read: ReadResult, targets: (string | null)[]): ReadDraft {
  const { fields } = read
  const edits: FixEdits = { objectives: {} }
  if (fields.reward !== null) edits.reward = String(fields.reward)
  if (fields.maxBoxSize !== null) edits.maxBoxSize = fields.maxBoxSize
  const uncertain = new Set<string>()
  const assumed = new Set<string>()
  if (fields.uncertain.includes('reward')) uncertain.add('reward')
  if (fields.uncertain.includes('maxBoxSize')) uncertain.add('maxBoxSize')
  const raw: ReadDraft['raw'] = {}
  const legs: ReadDraft['legs'] = {}
  fields.objectives.forEach((o, i) => {
    const id = targets[i]
    if (!id) return
    const e: Partial<FixObjective> = {}
    if (o.commodity !== null) e.commodity = o.commodity
    if (o.scuTotal !== null) e.scuTotal = o.scuTotal
    const listed = o.pickups ?? []
    // a place listed twice is one proposal (the first, taking the amount of a later one if it has none)
    const proposals: ProposedLeg[] = []
    listed.forEach((p, j) => {
      const next: ProposedLeg = {
        location: p.locationId,
        rawLocation: p.rawLocation,
        scu: p.scu,
        uncertain: fields.uncertain.includes(`objectives.${i}.pickups.${j}.location`) || fields.uncertain.includes(`objectives.${i}.pickups.${j}.scu`),
        ...(p.assumed && { assumed: true })
      }
      const same = next.location === null ? undefined : proposals.find((q) => q.location === next.location)
      if (!same) proposals.push(next)
      else if (same.scu === null && next.scu !== null) {
        // the borrowed amount keeps the reader's doubt about it
        same.scu = next.scu
        same.uncertain ||= next.uncertain
      }
    })
    // several pickups are proposed as legs; one (or none) stays the objective's pickup field
    if (proposals.length >= 2) {
      legs[id] = proposals
    } else {
      const only = proposals.length === 1 ? proposals[0]!.location : o.pickupId
      if (only !== null) e.pickup = only
      if (proposals.length === 1 && proposals[0]!.assumed) assumed.add(`${id}.pickup`)
    }
    if (o.destinationId !== null) e.destination = o.destinationId
    if (o.destinationAssumed) assumed.add(`${id}.destination`)
    edits.objectives[id] = e
    raw[id] = { pickup: o.rawPickup, destination: o.rawDestination }
    for (const path of fields.uncertain) {
      const m = /^objectives\.(\d+)\.(\w+)$/.exec(path)
      const field = m && Number(m[1]) === i ? FIELD_OF[m[2]!] : undefined
      if (field) uncertain.add(`${id}.${field}`)
    }
    // the one listed pickup is the pickup field
    if (listed.length === 1 && fields.uncertain.includes(`objectives.${i}.pickups.0.location`)) uncertain.add(`${id}.pickup`)
  })
  return { edits, uncertain, raw, legs, title: fields.title, assumed }
}

/**
 * What Quick Fix starts from: the contract's values (or a blank new contract) and the objective ids it edits. A
 * new contract drafts one objective per objective read (`readCount`); `isNew` false with no contract edits none.
 */
export function fixFrame(contract: Contract | null, isNew: boolean, newId: string, readCount: number): { base: FixValues; objectiveIds: string[] } {
  const base = fixValuesOf(contract, draftObjectiveId(newId))
  // a contract the log gave no objectives drafts one per objective read (none without a read: Quick Fix shows NO
  // DESTINATIONS YET and + DESTINATION), in the ids the store gives them as they are added (`<contract>:<n>`, see
  // buildFixCommands)
  const bare = contract !== null && contract.objectives.length === 0
  const objectiveIds = bare
    ? Array.from({ length: readCount }, (_, i) => `${contract.id}:${i}`)
    : contract
      ? Object.keys(base.objectives)
      : isNew
        ? newObjectiveIds(newId, readCount)
        : []
  const blank = base.objectives[bare ? draftObjectiveId(contract.id) : draftObjectiveId(newId)]
  if ((isNew || bare) && blank) for (const id of objectiveIds) base.objectives[id] ??= { ...blank }
  return { base, objectiveIds }
}

/** The objective ids a read's objectives go to, by read index (see draftFromRead); a contract the log gave no objectives drafts one per objective read. */
export const readTargets = (read: ReadResult, contract: Contract | null, objectiveIds: string[]): (string | null)[] =>
  !contract || contract.objectives.length === 0 ? objectiveIds : pairObjectives(read, contract)

/** Pairs each read objective with an objective of the matched contract: same commodity, destination and SCU first, then in order. */
export function pairObjectives(read: ReadResult, contract: AppState['contracts'][string]): (string | null)[] {
  const free = [...contract.objectives]
  const take = (pred: (o: (typeof free)[number]) => boolean): string | null => {
    const at = free.findIndex(pred)
    return at < 0 ? null : free.splice(at, 1)[0]!.id
  }
  const exact = read.fields.objectives.map((r) =>
    take((o) => r.commodity?.toLowerCase() === o.commodity.toLowerCase() && r.destinationId === o.destination && r.scuTotal === o.scuTotal)
  )
  return exact.map((id) => id ?? take(() => true))
}

/**
 * What the drawer reviews the read as: an active contract, a new contract, a choice between candidates, an ended
 * contract of the read's title that APPLY restores, or a prompt about completed ones (never changed).
 */
export type Choice =
  | { kind: 'contract'; id: string }
  /** `chosen`: the owner picked a new contract over a match, so it is not matched away again */
  | { kind: 'new'; chosen: boolean }
  | { kind: 'pick'; candidates: string[] }
  | { kind: 'restore'; id: string }
  | { kind: 'completed'; ids: string[] }

const choiceFor = (candidates: string[]): Choice =>
  candidates.length === 1 ? { kind: 'contract', id: candidates[0]! } : candidates.length === 0 ? { kind: 'new', chosen: false } : { kind: 'pick', candidates }

/**
 * Whether a targeted read (CAPTURE on one contract) is that contract's, by its title (RRF-R1):
 * - `target`: the read has the target's title (its rank suffix aside, or misread: near it), no title, or the target
 *   is gone;
 * - `other`: the title is another active contract's, the one the read fits (see matchReadCandidates), or nearest it:
 *   the screen showed that contract, not the one CAPTURE was pressed on;
 * - `others`: several other active contracts have the title (the owner picks);
 * - `unmatched`: the title is neither the target's nor any active contract's.
 */
export type TargetCheck =
  | { kind: 'target' }
  /** `near`: the read's title is only near the other contract's (a misread), not that title */
  | { kind: 'other'; id: string; near?: true }
  | { kind: 'others'; ids: string[]; near?: true }
  | { kind: 'unmatched' }

export function checkReadTarget(read: ReadResult, state: AppState): TargetCheck {
  const target = read.target && Object.hasOwn(state.contracts, read.target.contractId) ? state.contracts[read.target.contractId] : undefined
  const title = read.fields.title === null ? '' : titleKey(read.fields.title)
  if (!target || !title || titleKey(target.title) === title) return { kind: 'target' }
  const others = Object.values(state.contracts).filter((c) => c.status === 'active' && c.id !== target.id)
  const named = others.filter((c) => titleKey(c.title) === title)
  if (named.length > 0) {
    // the same title rule as an untargeted read: the target's title differs, so every candidate is one of `named`
    const candidates = matchReadCandidates(read.fields, state).filter((id) => named.some((c) => c.id === id))
    const ids = candidates.length > 0 ? candidates : named.map((c) => c.id)
    return ids.length === 1 ? { kind: 'other', id: ids[0]! } : { kind: 'others', ids }
  }
  // OCR misreads titles: one near the target's, at least as near as to any other contract's, is the target's; one
  // nearest another contract's is that contract's (its review: an untargeted read never matches it on a near title)
  const near = (c: AppState['contracts'][string]): number => similarity(titleKey(c.title), title)
  const toTarget = near(target)
  const scored = others.map((c) => ({ id: c.id, score: near(c) })).filter((c) => c.score >= TITLE_SIMILARITY)
  const best = Math.max(0, ...scored.map((c) => c.score))
  if (toTarget >= TITLE_SIMILARITY && toTarget >= best) return { kind: 'target' }
  const nearest = scored.filter((c) => c.score === best).map((c) => c.id)
  if (nearest.length === 0) return { kind: 'unmatched' }
  return nearest.length === 1 ? { kind: 'other', id: nearest[0]!, near: true } : { kind: 'others', ids: nearest, near: true }
}

/** how near a targeted read's title must be to a contract's to be taken as a misread of it (RRF-R1) */
const TITLE_SIMILARITY = 0.8

/**
 * The owner rule (CF-R1 to CF-R4): an active contract with the read's title, else an abandoned or failed one of
 * this run (restored by APPLY), else the completed ones (a prompt), else a new contract. A targeted read (CAPTURE
 * on one contract) goes to that contract by its status, unless its title names another active contract (RRF-R1).
 */
export function readChoice(read: ReadResult, state: AppState | null): Choice {
  if (!state) return { kind: 'new', chosen: false }
  // a CAPTURE for one contract whose read is another's goes to that one (the screen showed it)
  const check = read.target ? checkReadTarget(read, state) : null
  if (check?.kind === 'other') return { kind: 'contract', id: check.id }
  if (check?.kind === 'others') return { kind: 'pick', candidates: check.ids }
  // a CAPTURE for one contract goes to it, whatever its title (a gone one falls back to matching)
  const target = read.target && Object.hasOwn(state.contracts, read.target.contractId) ? state.contracts[read.target.contractId] : undefined
  if (target?.status === 'active') return { kind: 'contract', id: target.id }
  if (target?.status === 'abandoned' || target?.status === 'failed') return { kind: 'restore', id: target.id }
  if (target?.status === 'completed') return { kind: 'completed', ids: [target.id] }
  const candidates = matchReadCandidates(read.fields, state)
  if (candidates.length > 0) return choiceFor(candidates)
  const ended = endedContractsWithReadTitle(read.fields, state)
  if (ended.restorable.length > 0) return { kind: 'restore', id: ended.restorable[0]! }
  if (ended.completed.length > 0) return { kind: 'completed', ids: ended.completed }
  return { kind: 'new', chosen: false }
}
