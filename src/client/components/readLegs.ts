import type { Command } from '@core/model/commands'
import { legsAfterAdd, legsAtTotal, nextUserLegId } from '@core/model/legs'
import type { Contract, Objective, PickupLeg } from '@core/model/types'

/** One pickup place a screen read lists for an objective; its location went through the strict matcher (null: unmatched). */
export interface ProposedLeg {
  location: string | null
  /** the text as read */
  rawLocation: string | null
  /** the amount the screen shows; usually not shown */
  scu: number | null
  /** the reader was unsure of the place or the amount */
  uncertain: boolean
  /** the place stands in for the game's location placeholder (rawLocation) */
  assumed?: boolean
}

export interface ProposedLegRow {
  proposed: ProposedLeg
  /** known: a leg already at this place; fills: a leg without a place gets it; new: a pickup is added; unrecognized: nothing to send; skipped: the owner left it out */
  kind: 'known' | 'fills' | 'new' | 'unrecognized' | 'skipped'
  /** the leg it lands on; null for a new or unrecognized pickup */
  legId: string | null
  /** the amount the leg has once this is applied (a known amount is never changed), null when unknown */
  scu: number | null
  /** the screen shows another amount than the leg's known one, which stays */
  disagrees: boolean
  /** the leg's amount before, when applying the read makes it unknown (a single pickup getting others, MP-R1) */
  was: number | null
  /** the amount is not applied because the known legs would pass the contract total, in plain words */
  over: string | null
  /** applying it changes the contract */
  changes: boolean
}

/** why a screen amount is not sent: the reducer would reject it with this message */
export const overTotalMessage = (scu: number, total: number): string => `${scu} SCU NOT SET — MORE THAN THE CONTRACT TOTAL (${total} SCU)`

/** The objective a read's pickup list lands on, with what decides its legs' amounts once pickups are added. */
export interface LegTarget {
  contract: Contract
  objective: Objective
  /** state.collected: a single pickup cargo was collected at keeps its amount */
  collected: Readonly<Record<string, number>>
}

/**
 * What applying a read's pickup list does to one objective (`objective` null: a new contract's, whose pickups
 * are all new): each listed place goes to the leg already there, else to a leg without a place, else becomes a
 * new pickup; a place nothing matched proposes nothing. A known amount is never changed and an unknown one is
 * filled when the screen shows it, unless the known amounts would then pass `scuTotal`. A skipped proposal
 * (by index) sends nothing and changes nothing. The legs' amounts are the reducer's: those at `scuTotal`
 * (the total the same read may set first), then, when a pickup is added, `legsAfterAdd` (MP-R1).
 */
export function planLegs(target: LegTarget | null, scuTotal: number | null, proposals: readonly ProposedLeg[], skipped: ReadonlySet<number> = new Set()): LegPlan {
  const objective = target?.objective ?? null
  const before = target === null ? [] : scuTotal === null ? target.objective.pickups : legsAtTotal(target.contract, target.objective, scuTotal)
  const first = planWith(objective, before, before, scuTotal, proposals, skipped)
  if (!target || !first.rows.some((r) => r.kind === 'new')) return first
  const after = legsAfterAdd(target.contract, { ...target.objective, pickups: before }, target.collected, 'user')
  return planWith(objective, before, after, scuTotal, proposals, skipped)
}

interface LegPlan {
  rows: ProposedLegRow[]
  commands: Command[]
}

/** `before`: the objective's legs as the read finds them; `legs`: the same legs once the read's pickups are added. */
function planWith(
  objective: Objective | null,
  before: readonly PickupLeg[],
  legs: readonly PickupLeg[],
  scuTotal: number | null,
  proposals: readonly ProposedLeg[],
  skipped: ReadonlySet<number>
): LegPlan {
  const used = new Set<string>()
  const ids = legs.map((l) => l.id)
  let known = legs.reduce((sum, l) => sum + (l.scu ?? 0), 0)
  const commands: Command[] = []
  const rows = proposals.map((p, index): ProposedLegRow => {
    if (skipped.has(index)) return { proposed: p, kind: 'skipped', legId: null, scu: null, disagrees: false, was: null, over: null, changes: false }
    if (p.location === null) return { proposed: p, kind: 'unrecognized', legId: null, scu: null, disagrees: false, was: null, over: null, changes: false }
    const free = (match: (l: (typeof legs)[number]) => boolean) => legs.find((l) => !used.has(l.id) && match(l))
    const existing = free((l) => l.location === p.location) ?? free((l) => l.location === null)
    let legId: string
    let current: number | null
    let kind: ProposedLegRow['kind']
    if (existing && objective) {
      used.add(existing.id)
      legId = existing.id
      current = existing.scu
      kind = existing.location === null ? 'fills' : 'known'
      if (kind === 'fills') commands.push({ type: 'leg.setLocation', origin: 'user', objectiveId: objective.id, legId, location: p.location, ...(p.rawLocation !== null ? { rawLocation: p.rawLocation } : {}) })
    } else {
      kind = 'new'
      current = null
      legId = objective ? nextUserLegId(objective.id, ids) : ''
      ids.push(legId)
      if (objective) commands.push({ type: 'leg.add', origin: 'user', objectiveId: objective.id, location: p.location, ...(p.assumed && p.rawLocation !== null ? { rawLocation: p.rawLocation } : {}) })
    }
    const fill = current === null && p.scu !== null
    const over = fill && scuTotal !== null && known + p.scu! > scuTotal ? overTotalMessage(p.scu!, scuTotal) : null
    const applied = fill && over === null
    if (applied) {
      known += p.scu!
      if (objective) commands.push({ type: 'leg.setScu', origin: 'user', objectiveId: objective.id, legId, scu: p.scu })
    }
    const scu = applied ? p.scu : current
    const disagrees = current !== null && p.scu !== null && p.scu !== current
    const had = kind === 'new' ? null : (before.find((l) => l.id === legId)?.scu ?? null)
    const was = scu === null && had !== null ? had : null
    return { proposed: p, kind, legId: kind === 'new' ? null : legId, scu, disagrees, was, over, changes: kind !== 'known' || applied }
  })
  return { rows, commands }
}

/** The keys of the proposals the owner skips: "<objectiveId>|<index>". */
export const skipKey = (objectiveId: string, index: number): string => `${objectiveId}|${index}`
/**
 * The proposals skipped before the owner touches anything: none. A pickup the reader was unsure of starts included,
 * shown amber, and the owner can SKIP it: a pickup left out unasked is cargo silently dropped (RRF-R4, replacing the
 * earlier unsure-starts-skipped rule)
 */
export const initialSkips = (_legs: Readonly<Record<string, readonly ProposedLeg[]>>): Set<string> => new Set()
export const skippedOf = (keys: ReadonlySet<string>, objectiveId: string): Set<number> =>
  new Set([...keys].flatMap((k) => (k.startsWith(`${objectiveId}|`) ? [Number(k.slice(objectiveId.length + 1))] : [])))
