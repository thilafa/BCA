// Applying a freight terminal read (Polish 2 §4.5): each contract's SCU goes to its pickup leg here, as SCU HERE?
// CONFIRM would record it; a clean read is applied on its own, anything else waits for the owner's review.
import type { Command } from '../../model/commands'
import type { AppState } from '../../model/types'
import type { PlanStop, PlanView } from '../../plan/buildPlan'
import { confirmLegCommands } from '../../plan/stopCommands'
import { stopVisit } from '../../plan/stopVisit'
import type { ReadResult } from '../types'
import { combineFreight, type FreightAlternative, type FreightEdits, type FreightTotals } from './combine'
import { extraWords, matchFreightHeader, placeVocabulary } from './match'

/** The review's choice for a header whose contract is not in BCA: its tiles are not recorded. */
export const SKIP_CONTRACT = '__skip__'
/** how long the current location (START or the log's) counts as where the player is */
export const LOCATION_FRESH_MS = 30 * 60_000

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
  /** the leg's pickup is not where the player is (or the location is unknown or stale) */
  | 'not-here'
  /** two or more headers on the terminal match this contract */
  | 'duplicate'
  /** a row of tiles under no header: wrapped tiles, or a header OCR missed */
  | 'missed-header'
  /** a tile's box is larger than the contract allows */
  | 'box-too-large'
  /** the header has words the matched contract's title lacks (an unlisted place, or OCR junk) */
  | 'title-uncertain'
  /** the reference places had not arrived: titles cannot be matched by place */
  | 'no-places'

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
  /** the terminal's totals the owner may take instead of the tile sum (on a mismatch) */
  alternatives: FreightAlternative[]
  /** the owner chose NOT IN BCA / SKIP for its header: nothing is recorded for it */
  skipped: boolean
  /** remarks for the review */
  notes: string[]
  /** CONFIRM records this row (it is in `commands`) */
  recorded: boolean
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
  /** contract per group index (SKIP_CONTRACT: not in BCA, not recorded) */
  contracts?: Readonly<Record<number, string>>
  /** leg id per contract id */
  legs?: Readonly<Record<string, string>>
  /** the amount per row key, when the owner takes a terminal total instead of the tile sum */
  amounts?: Readonly<Record<string, number>>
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
 * log's location); the plan's next stop only when the location is not known. Several there, or none, ask the owner.
 * planFreight never applies a leg on its own unless it is where the player is.
 */
export function pickLeg(state: AppState, plan: Pick<PlanView, 'nextStop'> | null, contractId: string): LegPick {
  const legs = pendingLegs(state, contractId)
  if (legs.length === 0) return { ok: false, reason: 'no-leg', options: [] }
  if (legs.length === 1) return { ok: true, leg: legs[0]! }
  const here = state.currentLocation ?? plan?.nextStop?.locationId ?? null
  const at = here === null ? [] : legs.filter((l) => l.location === here)
  if (at.length === 1) return { ok: true, leg: at[0]! }
  return { ok: false, reason: 'leg-ambiguous', options: at.length > 1 ? at : legs }
}

/** The player is at `location`: it is the current location, set (START or the log) within LOCATION_FRESH_MS of the read. */
function isHere(state: AppState, location: string | null, readAt: string): boolean {
  if (location === null || state.currentLocation !== location || !state.currentLocationSet) return false
  return Date.parse(readAt) - Date.parse(state.currentLocationSet.at) <= LOCATION_FRESH_MS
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
 * clean. Clean (fix round 1): no warning and no failed check; every header exactly one contract, met once, under a
 * header of its own; every count and size sure; one leg per contract, at the place the player is now; an amount the
 * leg takes as it is (not a different known amount, not over the objective, not 0); no box larger than the
 * contract allows. Anything else is reviewed, prefilled with the best guess. `places`: the reference location
 * names (title matching).
 */
export function planFreight(read: ReadResult, state: AppState, plan: PlanView | null, places: readonly string[], choices: FreightChoices = {}): FreightPlan {
  const freight = read.freight!
  const vocabulary = placeVocabulary(places)
  const candidatesOf = freight.groups.map((g) => matchFreightHeader(g.title, state, places, vocabulary))
  const skippedGroup = (gi: number): boolean => choices.contracts?.[gi] === SKIP_CONTRACT
  const contractOf = (gi: number): string | null => {
    const chosen = choices.contracts?.[gi]
    if (chosen === SKIP_CONTRACT) return null
    if (chosen !== undefined && state.contracts[chosen]?.status === 'active') return chosen
    // tiles under no header: prefilled as the contract of the row above them
    if (freight.groups[gi]!.continues && gi > 0) return contractOf(gi - 1)
    const c = candidatesOf[gi]!
    return c.length === 1 ? c[0]! : null
  }
  const totals = combineFreight(freight, contractOf, choices)
  const sizeOf = (index: number, size: number | null): number | null => choices.sizes?.[index] ?? size
  const commands: Command[] = []
  const rows = totals.shares.map((share): FreightRow => {
    const blocks: FreightBlock[] = []
    const notes: string[] = []
    const groups = share.groups.map((gi) => freight.groups[gi]!)
    const skipped = share.contractId === null && share.groups.every(skippedGroup)
    const candidates = [...new Set(share.groups.flatMap((gi) => candidatesOf[gi]!))]
    const scu = choices.amounts?.[share.key] ?? share.scu
    let leg: LegChoice | null = null
    let legOptions: LegChoice[] = []
    let was: number | null = null
    if (skipped) notes.push('NOT IN BCA — NOT RECORDED')
    else if (share.contractId === null) blocks.push(candidates.length > 1 ? 'ambiguous' : 'unmatched')
    else {
      const chosen = choices.legs?.[share.contractId]
      const pending = pendingLegs(state, share.contractId)
      const pick = pickLeg(state, plan, share.contractId)
      leg = pending.find((l) => l.legId === chosen) ?? (pick.ok ? pick.leg : null)
      if (!pick.ok) legOptions = pick.options.length > 0 ? pick.options : pending
      if (!leg) blocks.push(pick.ok ? 'no-leg' : pick.reason)
      else if (!isHere(state, leg.location, read.at)) {
        blocks.push('not-here')
        notes.push('THIS PICKUP IS NOT WHERE YOU ARE NOW — CHECK IT')
      }
      const headers = groups.filter((g) => !g.continues).length
      if (headers > 1) {
        blocks.push('duplicate')
        notes.push(`${headers} HEADERS ON THE TERMINAL MATCH THIS CONTRACT`)
      }
      const contractTitle = state.contracts[share.contractId]?.title ?? ''
      const extra = [...new Set(groups.flatMap((g) => (g.title === null ? [] : extraWords(g.title, contractTitle))))]
      if (extra.length > 0) {
        blocks.push('title-uncertain')
        notes.push(`THE TERMINAL TITLE HAS WORDS THIS CONTRACT LACKS: ${extra.join(' ')}`)
      }
      const maxBox = state.contracts[share.contractId]?.maxBoxSize ?? null
      if (maxBox !== null && groups.some((g) => g.tiles.some((t) => (sizeOf(t.index, t.size) ?? 0) > maxBox))) {
        blocks.push('box-too-large')
        notes.push(`A BOX IS LARGER THAN THE CONTRACT ALLOWS (${maxBox} SCU)`)
      }
    }
    if (!skipped && groups.some((g) => g.continues)) {
      blocks.push('missed-header')
      notes.push('TILES UNDER NO HEADER — WRAPPED, OR A HEADER WAS MISSED? CHECK THEIR CONTRACT')
    }
    if (!skipped && (share.uncertain || scu === null)) blocks.push('uncertain')
    if (leg && scu !== null) {
      const limit = legMax(state, leg)
      was = limit.was
      if (scu === 0) blocks.push('nothing')
      else if (scu > limit.max) blocks.push('over')
      if (limit.was !== null && limit.was !== scu) blocks.push('contradicts')
    }
    const recorded = leg !== null && scu !== null && !blocks.some((b) => STOPS_CONFIRM.includes(b))
    if (leg && scu !== null && recorded) {
      const { stop, index } = stopOf(plan, leg)
      const step = index === null ? undefined : plan?.hold.steps[index]
      const hold = plan?.hold ?? { boxes: [], current: [], initial: { placements: [], offGrid: [], unplaced: [] }, hold: null }
      // the read names the stop visit, so its pickup joins that visit's record and a finishing read closes it (SA-R2)
      const visit = plan && index !== null ? stopVisit(state, plan, index) : null
      commands.push(...confirmLegCommands(step, leg, scu, { state, hold: hold as PlanView['hold'], stop, ...(visit && { visit }) }))
    }
    const title = share.contractId ? (state.contracts[share.contractId]?.title ?? null) : (groups.find((g) => g.title !== null)?.title ?? null)
    return {
      key: share.key,
      contractId: share.contractId,
      title,
      candidates,
      leg,
      legOptions,
      scu,
      uncertain: share.uncertain,
      was,
      blocks,
      alternatives: share.alternatives,
      skipped,
      notes,
      recorded
    }
  })

  const blocks = new Set<FreightBlock>(rows.flatMap((r) => r.blocks))
  if (read.error) blocks.add('warning')
  if (places.length === 0) blocks.add('no-places')
  if (totals.mismatches.length > 0) blocks.add('mismatch')
  if (rows.every((r) => r.skipped)) blocks.add('nothing')
  const clean = blocks.size === 0 && commands.length > 0 && !rows.some((r) => r.skipped)
  return { rows, totals, commands, clean, blocks: [...blocks] }
}

/** The clean-read notice: "<n> SCU · <contract>" per contract. */
export const loadedText = (plan: FreightPlan): string => plan.rows.map((r) => `${r.scu ?? '?'} SCU · ${r.title ?? 'UNKNOWN CONTRACT'}`).join(' · ')
