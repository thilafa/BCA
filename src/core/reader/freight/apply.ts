// Applying a freight terminal read (Polish 2 §4.5): each contract's SCU goes to its pickup leg here, as SCU HERE?
// CONFIRM would record it; a clean read is applied on its own, anything else waits for the owner's review.
import type { Command } from '../../model/commands'
import type { AppState } from '../../model/types'
import type { PlanStop, PlanView } from '../../plan/buildPlan'
import { confirmLegCommands } from '../../plan/stopCommands'
import type { ReadResult } from '../types'
import { combineFreight, type FreightEdits, type FreightTotals } from './combine'
import { matchFreightHeader } from './match'

/** A pickup leg a freight read can fill. */
export interface LegChoice {
  contractId: string
  objectiveId: string
  legId: string
  location: string | null
  commodity: string
}

export type LegPick = { ok: true; leg: LegChoice } | { ok: false; reason: 'no-leg' | 'leg-ambiguous'; options: LegChoice[] }

/** Why a row (or the read) is not applied on its own. */
export type FreightBlock =
  /** the read carries a warning */
  | 'warning'
  /** a header matched no active contract */
  | 'unmatched'
  /** a header matched several contracts */
  | 'ambiguous'
  /** a count or size is a guess, or a check failed */
  | 'uncertain'
  /** the terminal's totals disagree with the tiles */
  | 'mismatch'
  /** the contract has no leg left to collect */
  | 'no-leg'
  /** the contract has several legs here (or none here and several elsewhere) */
  | 'leg-ambiguous'
  /** the leg already has a different known amount */
  | 'contradicts'
  /** more than the objective allows */
  | 'over'
  /** nothing to record (0 SCU) */
  | 'nothing'
  /** the read was applied before */
  | 'already-applied'

/** Blocks that stop even the owner's CONFIRM for that row (the reducer would refuse it, or there is nothing). */
const STOPS_CONFIRM: readonly FreightBlock[] = ['unmatched', 'ambiguous', 'no-leg', 'leg-ambiguous', 'over', 'nothing']

export interface FreightRow {
  key: string
  contractId: string | null
  /** the contract's title, else the header as read */
  title: string | null
  /** the contracts the header may be (the review's picker) */
  candidates: string[]
  leg: LegChoice | null
  /** the legs to choose from when the leg is ambiguous */
  legOptions: LegChoice[]
  scu: number | null
  uncertain: boolean
  /** the leg's amount before (WAS), when known */
  was: number | null
  blocks: FreightBlock[]
}

export interface FreightPlan {
  rows: FreightRow[]
  totals: FreightTotals
  /** the batch CONFIRM sends: every row that can be confirmed */
  commands: Command[]
  /** a clean read: auto-applied under AUTO-ADD CLEAN SCANS */
  clean: boolean
  blocks: FreightBlock[]
}

/** The owner's choices in the review. */
export interface FreightChoices extends FreightEdits {
  /** contract per group index */
  contracts?: Readonly<Record<number, string>>
  /** leg id per contract id */
  legs?: Readonly<Record<string, string>>
}

/** The contract's legs that still have cargo to collect: nothing collected there yet, and the objective not all moved. */
export function pendingLegs(state: AppState, contractId: string): LegChoice[] {
  const c = state.contracts[contractId]
  if (!c || c.status !== 'active') return []
  return c.objectives.flatMap((o) => {
    const moved = (state.aboard[o.id] ?? 0) + (state.delivered[o.id] ?? 0)
    if (moved >= o.scuTotal) return []
    return o.pickups
      .filter((l) => (state.collected[l.id] ?? 0) === 0)
      .map((l): LegChoice => ({ contractId, objectiveId: o.id, legId: l.id, location: l.location, commodity: o.commodity }))
  })
}

/**
 * The leg a contract's freight goes to: its only pending leg; else the one at the current location (START or the
 * log's location), else at the plan's next stop. Several there, or none anywhere, ask the owner.
 */
export function pickLeg(state: AppState, plan: Pick<PlanView, 'nextStop'> | null, contractId: string): LegPick {
  const legs = pendingLegs(state, contractId)
  if (legs.length === 0) return { ok: false, reason: 'no-leg', options: [] }
  if (legs.length === 1) return { ok: true, leg: legs[0]! }
  for (const here of [state.currentLocation, plan?.nextStop?.locationId ?? null]) {
    if (here === null) continue
    const at = legs.filter((l) => l.location === here)
    if (at.length === 1) return { ok: true, leg: at[0]! }
    if (at.length > 1) return { ok: false, reason: 'leg-ambiguous', options: at }
  }
  return { ok: false, reason: 'leg-ambiguous', options: legs }
}

/** The most a leg can take: the objective total less the other legs' known amounts and what has moved. */
function legMax(state: AppState, leg: LegChoice): { max: number; was: number | null } {
  const o = state.contracts[leg.contractId]!.objectives.find((x) => x.id === leg.objectiveId)!
  const l = o.pickups.find((x) => x.id === leg.legId)!
  const moved = (state.aboard[o.id] ?? 0) + (state.delivered[o.id] ?? 0)
  const others = o.pickups.reduce((n, x) => (x.id === l.id ? n : n + (x.scu ?? 0)), 0)
  return { max: Math.max(0, Math.min(o.scuTotal - others, o.scuTotal - moved)), was: l.scu }
}

/** The plan's stop loading `leg` (its hold step's index), else a stand-in stop at the leg's place. */
function stopOf(plan: PlanView | null, leg: LegChoice): { stop: PlanStop; index: number | null } {
  const index = plan ? plan.stops.findIndex((s) => s.picks.some((p) => p.legId === leg.legId)) : -1
  if (plan && index >= 0) return { stop: plan.stops[index]!, index }
  const stop: PlanStop = {
    locationId: leg.location ?? '',
    picks: [],
    drops: [],
    loadAfter: 0,
    loadRange: { min: 0, max: 0 },
    mayNotFit: false,
    loadPct: 0,
    hasElevator: false,
    legGm: 0,
    flags: []
  }
  return { stop, index: null }
}

/**
 * The freight read as rows (one per contract on the terminal), the batch CONFIRM sends and whether the read is
 * clean. Clean: no warning, every header one contract, every count and size sure with no failed check, one leg
 * per contract, an amount the leg takes as it is (not a different known amount, not over the objective, not 0),
 * and not applied before.
 */
export function planFreight(read: ReadResult, state: AppState, plan: PlanView | null, choices: FreightChoices = {}): FreightPlan {
  const freight = read.freight!
  const candidatesOf = freight.groups.map((g) => matchFreightHeader(g.title, state))
  const contractOf = (gi: number): string | null => {
    const chosen = choices.contracts?.[gi]
    if (chosen !== undefined && state.contracts[chosen]?.status === 'active') return chosen
    const c = candidatesOf[gi]!
    return c.length === 1 ? c[0]! : null
  }
  const totals = combineFreight(freight, contractOf, choices)
  const commands: Command[] = []
  const rows = totals.shares.map((share): FreightRow => {
    const blocks: FreightBlock[] = []
    const candidates = [...new Set(share.groups.flatMap((gi) => candidatesOf[gi]!))]
    const group = freight.groups[share.groups[0]!]!
    let leg: LegChoice | null = null
    let legOptions: LegChoice[] = []
    let was: number | null = null
    if (share.contractId === null) blocks.push(candidates.length > 1 ? 'ambiguous' : 'unmatched')
    else {
      const chosen = choices.legs?.[share.contractId]
      const pending = pendingLegs(state, share.contractId)
      const pick = pickLeg(state, plan, share.contractId)
      leg = pending.find((l) => l.legId === chosen) ?? (pick.ok ? pick.leg : null)
      if (!pick.ok) legOptions = pick.options.length > 0 ? pick.options : pending
      if (!leg) blocks.push(pick.ok ? 'no-leg' : pick.reason)
    }
    if (share.uncertain || share.scu === null) blocks.push('uncertain')
    if (leg && share.scu !== null) {
      const limit = legMax(state, leg)
      was = limit.was
      if (share.scu === 0) blocks.push('nothing')
      else if (share.scu > limit.max) blocks.push('over')
      if (limit.was !== null && limit.was !== share.scu) blocks.push('contradicts')
    }
    if (leg && share.scu !== null && !blocks.some((b) => STOPS_CONFIRM.includes(b))) {
      const { stop, index } = stopOf(plan, leg)
      const step = index === null ? undefined : plan?.hold.steps[index]
      const hold = plan?.hold ?? { boxes: [], current: [], initial: { placements: [], offGrid: [], unplaced: [] }, hold: null }
      commands.push(...confirmLegCommands(step, leg, share.scu, { state, hold: hold as PlanView['hold'], stop }))
    }
    const title = share.contractId ? (state.contracts[share.contractId]?.title ?? null) : group.title
    return { key: share.key, contractId: share.contractId, title, candidates, leg, legOptions, scu: share.scu, uncertain: share.uncertain, was, blocks }
  })

  const blocks = new Set<FreightBlock>(rows.flatMap((r) => r.blocks))
  if (read.error) blocks.add('warning')
  if (totals.mismatches.length > 0) blocks.add('mismatch')
  if (rows.length === 0) blocks.add('nothing')
  const ids = rows.flatMap((r) => (r.contractId ? [r.contractId] : []))
  if (new Set(ids).size !== ids.length) blocks.add('ambiguous')
  return { rows, totals, commands, clean: blocks.size === 0 && commands.length > 0, blocks: [...blocks] }
}

/** The clean-read notice: "<n> SCU · <contract>" per contract. */
export const loadedText = (plan: FreightPlan): string => plan.rows.map((r) => `${r.scu ?? '?'} SCU · ${r.title ?? 'UNKNOWN CONTRACT'}`).join(' · ')
