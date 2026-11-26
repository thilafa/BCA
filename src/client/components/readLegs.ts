import type { Command } from '@core/model/commands'
import { nextUserLegId } from '@core/model/legs'
import type { Objective } from '@core/model/types'

/** One pickup place a screen read lists for an objective; its location went through the strict matcher (null: unmatched). */
export interface ProposedLeg {
  location: string | null
  /** the text as read */
  rawLocation: string | null
  /** the amount the screen shows; usually not shown */
  scu: number | null
  /** the reader was unsure of the place or the amount */
  uncertain: boolean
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
  /** the amount is not applied because the known legs would pass the contract total; the command's own message */
  over: string | null
  /** applying it changes the contract */
  changes: boolean
}

/** the reducer's rejection, shown here before it can happen */
export const overTotalMessage = (total: number): string => `MORE THAN THE CONTRACT TOTAL (${total} SCU)`

/**
 * What applying a read's pickup list does to one objective (`objective` null: a new contract's, whose pickups
 * are all new): each listed place goes to the leg already there, else to a leg without a place, else becomes a
 * new pickup; a place nothing matched proposes nothing. A known amount is never changed and an unknown one is
 * filled when the screen shows it, unless the known amounts would then pass `scuTotal`. A skipped proposal
 * (by index) sends nothing and changes nothing.
 */
export function planLegs(objective: Objective | null, scuTotal: number | null, proposals: readonly ProposedLeg[], skipped: ReadonlySet<number> = new Set()): LegPlan {
  const first = planWith(objective, scuTotal, proposals, skipped, false)
  // adding a pickup makes a single leg's amount unknown (it no longer carries the whole total)
  return objective && first.rows.some((r) => r.kind === 'new') ? planWith(objective, scuTotal, proposals, skipped, true) : first
}

interface LegPlan {
  rows: ProposedLegRow[]
  commands: Command[]
}

function planWith(objective: Objective | null, scuTotal: number | null, proposals: readonly ProposedLeg[], skipped: ReadonlySet<number>, adds: boolean): LegPlan {
  const legs = objective?.pickups ?? []
  const used = new Set<string>()
  const ids = legs.map((l) => l.id)
  let known = legs.reduce((sum, l) => sum + (adds && l.source === 'single' ? 0 : (l.scu ?? 0)), 0)
  const commands: Command[] = []
  const rows = proposals.map((p, index): ProposedLegRow => {
    if (skipped.has(index)) return { proposed: p, kind: 'skipped', legId: null, scu: null, disagrees: false, over: null, changes: false }
    if (p.location === null) return { proposed: p, kind: 'unrecognized', legId: null, scu: null, disagrees: false, over: null, changes: false }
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
      if (objective) commands.push({ type: 'leg.add', origin: 'user', objectiveId: objective.id, location: p.location })
    }
    const fill = current === null && p.scu !== null
    const over = fill && scuTotal !== null && known + p.scu! > scuTotal ? overTotalMessage(scuTotal) : null
    const applied = fill && over === null
    if (applied) {
      known += p.scu!
      if (objective) commands.push({ type: 'leg.setScu', origin: 'user', objectiveId: objective.id, legId, scu: p.scu })
    }
    const scu = applied ? p.scu : current
    const disagrees = current !== null && p.scu !== null && p.scu !== current
    return { proposed: p, kind, legId: kind === 'new' ? null : legId, scu, disagrees, over, changes: kind !== 'known' || applied }
  })
  return { rows, commands }
}

/** The keys of the proposals the owner skips: "<objectiveId>|<index>"; a proposal the reader was unsure of starts skipped. */
export const skipKey = (objectiveId: string, index: number): string => `${objectiveId}|${index}`
export const initialSkips = (legs: Readonly<Record<string, readonly ProposedLeg[]>>): Set<string> =>
  new Set(Object.entries(legs).flatMap(([id, ps]) => ps.flatMap((p, j) => (p.uncertain && p.location !== null ? [skipKey(id, j)] : []))))
export const skippedOf = (keys: ReadonlySet<string>, objectiveId: string): Set<number> =>
  new Set([...keys].flatMap((k) => (k.startsWith(`${objectiveId}|`) ? [Number(k.slice(objectiveId.length + 1))] : [])))
