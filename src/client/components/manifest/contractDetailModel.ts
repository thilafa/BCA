import type { Command } from '@core/model/commands'
import { legAmounts, legPath, nextUserLegId, type LegAmount } from '@core/model/legs'
import type { AppState, Contract, Objective, PickupLeg } from '@core/model/types'

/** A pickup as the panel edits it; a leg added in the panel has no id yet (`new:N`) until APPLY. */
export interface LegDraft {
  id: string
  location: string | null
  rawLocation: string | null
  /** null: unknown, estimated from the others */
  scu: number | null
  source: PickupLeg['source']
  isNew: boolean
  /** the owner typed this amount / picked this location: only edited fields are ever sent */
  scuEdited: boolean
  locationEdited: boolean
}

/** What the owner did to one objective's pickups since the panel opened. */
export interface ObjectiveDraft {
  legs: LegDraft[]
  /** ids of pickups the owner removed (every one the panel knew about is in `legs` or here) */
  removed: string[]
  /** the number the next added pickup gets (`new:N`); only grows, so an id is never reused */
  nextNew: number
}

export const emptyDraft = (): ObjectiveDraft => ({ legs: [], removed: [], nextNew: 0 })

/** The edited pickups of each objective, by objective id. */
export type LegDrafts = Record<string, ObjectiveDraft>

const NEW_PREFIX = 'new:'

export const initialDrafts = (contract: Contract): LegDrafts =>
  Object.fromEntries(
    contract.objectives.map((o) => [o.id, { ...emptyDraft(), legs: o.pickups.map((l): LegDraft => ({ ...l, isNew: false, scuEdited: false, locationEdited: false })) }])
  )

/** `+ PICKUP`: an unknown pickup with no location yet. */
export function addDraftLeg(draft: ObjectiveDraft): ObjectiveDraft {
  const added: LegDraft = { id: `${NEW_PREFIX}${draft.nextNew}`, location: null, rawLocation: null, scu: null, source: 'user', isNew: true, scuEdited: false, locationEdited: true }
  return { ...draft, legs: [...draft.legs, added], nextNew: draft.nextNew + 1 }
}

export const removeDraftLeg = (draft: ObjectiveDraft, id: string): ObjectiveDraft => ({
  ...draft,
  legs: draft.legs.filter((l) => l.id !== id),
  removed: draft.legs.some((l) => l.id === id && !l.isNew) ? [...draft.removed, id] : draft.removed
})

/**
 * A single leg stops carrying the whole total once the objective gets another (the reducer's rule):
 * its amount becomes unknown unless it was entered or cargo was collected there.
 */
function unsingled<T extends { id: string; source: PickupLeg['source']; scu: number | null }>(contract: Contract, objectiveId: string, legs: readonly T[], collected: AppState['collected']): T[] {
  const entered = (l: T): boolean => {
    const origin = contract.provenance[legPath(objectiveId, l.id, 'scu')]?.origin
    return origin === 'user' || origin === 'reader' || (collected[l.id] ?? 0) > 0
  }
  return legs.map((l) => (l.source === 'single' ? { ...l, source: 'user', scu: entered(l) ? l.scu : null } : l))
}

/** The legs as the contract will have them after APPLY: the owner's additions turn a single leg into an estimate. */
export function shownLegs(contract: Contract, objectiveId: string, draft: ObjectiveDraft, collected: AppState['collected']): LegDraft[] {
  if (!draft.legs.some((l) => l.isNew)) return draft.legs
  const turned = new Map(unsingled(contract, objectiveId, draft.legs, collected).map((l) => [l.id, l]))
  return draft.legs.map((l) => (l.scuEdited ? l : turned.get(l.id)!))
}

const withLegs = (o: Objective, legs: readonly LegDraft[]): Objective => ({
  ...o,
  pickups: legs.map(({ id, location, rawLocation, scu, source }) => ({ id, location, rawLocation, scu, source }))
})

/** The SCU of each leg, in order (the same estimates the planner makes). */
export const draftAmounts = (o: Objective, legs: readonly LegDraft[]): LegAmount[] => legAmounts(withLegs(o, legs))

const knownSum = (legs: readonly { scu: number | null }[]): number => legs.reduce((sum, l) => sum + (l.scu ?? 0), 0)

/** The reducer's rejection text for amounts that add up past the contract total, or null. */
export const overTotalMessage = (o: Objective, legs: readonly { scu: number | null }[]): string | null =>
  knownSum(legs) > o.scuTotal ? `MORE THAN THE CONTRACT TOTAL (${o.scuTotal} SCU)` : null

/** What is known, estimated, collected and delivered of an objective's draft. */
export function draftTotals(o: Objective, legs: readonly LegDraft[], state: Pick<AppState, 'collected' | 'delivered'>): { known: number; estimated: number; collected: number; delivered: number } {
  const amounts = draftAmounts(o, legs)
  return {
    known: amounts.filter((a) => a.kind === 'known').reduce((sum, a) => sum + a.scu, 0),
    estimated: amounts.filter((a) => a.kind !== 'known').reduce((sum, a) => sum + a.scu, 0),
    collected: legs.reduce((sum, l) => sum + (state.collected[l.id] ?? 0), 0),
    delivered: state.delivered[o.id] ?? 0
  }
}

/**
 * The user commands for what the owner changed since the panel opened, applied to the live contract:
 * the adds first (an objective always keeps a pickup), then removals, location changes and amounts,
 * the amounts that shrink before the ones that grow so the known legs never add up past the total
 * halfway through the batch. Pickups or fields the owner did not touch are never written, so changes
 * the log or another tablet made meanwhile stay; a pickup that is already gone is skipped.
 */
export function detailCommands(contract: Contract, state: Pick<AppState, 'collected'>, drafts: LegDrafts): Command[] {
  const out: Command[] = []
  for (const o of contract.objectives) {
    const draft = drafts[o.id]
    if (!draft) continue
    const live = new Map(o.pickups.map((l) => [l.id, l]))
    const added = draft.legs.filter((l) => l.isNew)
    const ids = o.pickups.map((l) => l.id)
    const finalIds = new Map<string, string>()
    for (const l of added) {
      const id = nextUserLegId(o.id, ids)
      ids.push(id)
      finalIds.set(l.id, id)
      out.push({ type: 'leg.add', origin: 'user', objectiveId: o.id, location: l.location })
    }
    for (const id of draft.removed) if (live.has(id)) out.push({ type: 'leg.remove', origin: 'user', objectiveId: o.id, legId: id })
    const kept = draft.legs.filter((l) => !l.isNew && live.has(l.id))
    // what the live amounts are once the adds have run
    const after = new Map((added.length > 0 ? unsingled(contract, o.id, o.pickups, state.collected) : o.pickups).map((l) => [l.id, l.scu]))
    for (const l of kept) {
      if (l.locationEdited && l.location !== live.get(l.id)!.location) out.push({ type: 'leg.setLocation', origin: 'user', objectiveId: o.id, legId: l.id, location: l.location })
    }
    const amounts: { legId: string; scu: number | null; delta: number }[] = []
    for (const l of kept) {
      const was = after.get(l.id) ?? null
      if (l.scuEdited && l.scu !== was) amounts.push({ legId: l.id, scu: l.scu, delta: (l.scu ?? 0) - (was ?? 0) })
    }
    for (const l of added) if (l.scu !== null) amounts.push({ legId: finalIds.get(l.id)!, scu: l.scu, delta: l.scu })
    amounts.sort((a, b) => a.delta - b.delta)
    for (const a of amounts) out.push({ type: 'leg.setScu', origin: 'user', objectiveId: o.id, legId: a.legId, scu: a.scu })
  }
  return out
}
