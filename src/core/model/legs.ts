import type { Objective, PickupLeg } from './types'

export interface LegAmount {
  legId: string
  scu: number
  kind: 'known' | 'estimated' | 'deduced'
}

/** The provenance/conflict path of a leg field. */
export const legPath = (objectiveId: string, legId: string, field: 'scu' | 'location'): string => `objectives.${objectiveId}.pickups.${legId}.${field}`

/** The only pickup leg of an objective with one, as the log, the migration and a manual contract build it. */
export const singleLeg = (objectiveId: string, location: string | null, rawLocation: string | null, scu: number): PickupLeg => ({
  id: `${objectiveId}~p0`,
  location,
  rawLocation,
  scu,
  source: 'single'
})

/**
 * The SCU of each leg, in the objective's leg order; the only place estimates are made. Known legs
 * keep their value. A single unknown leg is deduced from the total (floored at 0); several share the
 * remainder evenly in integer SCU, the leftover going one by one to the earliest in `orderHint`
 * (legs it does not name come after, in array order).
 */
export function legAmounts(objective: Objective, orderHint: readonly string[] = []): LegAmount[] {
  const legs = objective.pickups
  const known = legs.reduce((sum, l) => sum + (l.scu ?? 0), 0)
  const remainder = Math.max(0, objective.scuTotal - known)
  const unknown = legs.filter((l) => l.scu === null)
  const rank = (l: PickupLeg): number => {
    const i = orderHint.indexOf(l.id)
    return i < 0 ? orderHint.length + legs.indexOf(l) : i
  }
  const share = unknown.length === 0 ? 0 : Math.floor(remainder / unknown.length)
  const extra = new Set([...unknown].sort((a, b) => rank(a) - rank(b)).slice(0, remainder - share * unknown.length).map((l) => l.id))
  return legs.map((l): LegAmount => {
    if (l.scu !== null) return { legId: l.id, scu: l.scu, kind: 'known' }
    if (unknown.length === 1) return { legId: l.id, scu: remainder, kind: 'deduced' }
    return { legId: l.id, scu: share + (extra.has(l.id) ? 1 : 0), kind: 'estimated' }
  })
}

/** What is still to be collected at one pickup leg. */
export interface LegToCollect {
  leg: PickupLeg
  scu: number
  kind: LegAmount['kind']
  /** cut down so the objective is never planned past what it has left (MP-R2) */
  trimmed: boolean
}

/**
 * The SCU still to collect at each leg, in leg order, legs with nothing left omitted: the leg's
 * amount (legAmounts) less what was collected there. The total never exceeds what the objective has
 * left (scuTotal − `moved`, the SCU aboard plus delivered): any excess, e.g. after ADJUST ABOARD on
 * an objective with several legs, is trimmed from the last legs. A single leg keeps
 * collected = aboard + delivered, so its share is exactly the objective's waiting SCU.
 */
export function legsToCollect(objective: Objective, collected: Readonly<Record<string, number>>, moved: number): LegToCollect[] {
  const amounts = legAmounts(objective)
  const left = objective.pickups.map((l, i) => Math.max(0, amounts[i]!.scu - (collected[l.id] ?? 0)))
  let excess = left.reduce((a, b) => a + b, 0) - Math.max(0, objective.scuTotal - moved)
  const trimmed = new Set<number>()
  for (let i = left.length - 1; i >= 0 && excess > 0; i--) {
    const cut = Math.min(left[i]!, excess)
    if (cut === 0) continue
    left[i] = left[i]! - cut
    excess -= cut
    trimmed.add(i)
  }
  return objective.pickups.flatMap((leg, i): LegToCollect[] =>
    left[i]! > 0 ? [{ leg, scu: left[i]!, kind: amounts[i]!.kind, trimmed: trimmed.has(i) }] : []
  )
}

/** `${objectiveId}~p${N}` (log marker N) or `${objectiveId}~u${k}` (added by the owner), never with a `#`. */
const LEG_SUFFIX = /^~[pu](0|[1-9]\d*)$/
export const isLegIdOf = (objectiveId: string, legId: string): boolean =>
  !legId.includes('#') && legId.startsWith(objectiveId) && LEG_SUFFIX.test(legId.slice(objectiveId.length))

/**
 * The shape rules of a supplied pickup list, or null when it follows them: at least one leg, ids in
 * the scheme and unique, amounts null or integers >= 0, and a `single` leg only alone with the whole
 * total. Locations, sources and uniqueness across the state are checked by the reducer.
 */
export function pickupsProblem(objectiveId: string, scuTotal: number, legs: readonly PickupLeg[]): string | null {
  if (legs.length === 0) return `objective ${objectiveId} needs at least one pickup`
  const ids = new Set<string>()
  for (const l of legs) {
    if (typeof l.id !== 'string' || !isLegIdOf(objectiveId, l.id) || ids.has(l.id)) return `invalid or duplicate pickup id ${String(l.id)}`
    ids.add(l.id)
    if (l.scu !== null && !(Number.isInteger(l.scu) && l.scu >= 0)) return 'pickup scu must be an integer >= 0 or null'
  }
  if (legs.some((l) => l.source === 'single') && !(legs.length === 1 && legs[0]!.scu === scuTotal)) {
    return 'a single pickup must be the only one and carry the whole total'
  }
  return null
}

/** The id `leg.add` gives the next user-added pickup: `${objectiveId}~u${k}`, k after the highest k present. */
export function nextUserLegId(objectiveId: string, legIds: readonly string[]): string {
  const prefix = `${objectiveId}~u`
  const used = legIds.filter((id) => id.startsWith(prefix)).map((id) => Number(id.slice(prefix.length)))
  return `${prefix}${Math.max(-1, ...used.filter(Number.isInteger)) + 1}`
}

/** The objective's only leg, or null when it has several. */
export const soleLeg = (o: Objective): PickupLeg | null => (o.pickups.length === 1 ? o.pickups[0]! : null)

/** The pickup location of a single-pickup objective; null when unknown or when there are several pickups. */
export const objectivePickup = (o: Objective): string | null => soleLeg(o)?.location ?? null
