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

/** The objective's only leg, or null when it has several. */
export const soleLeg = (o: Objective): PickupLeg | null => (o.pickups.length === 1 ? o.pickups[0]! : null)

/** The pickup location of a single-pickup objective; null when unknown or when there are several pickups. */
export const objectivePickup = (o: Objective): string | null => soleLeg(o)?.location ?? null
