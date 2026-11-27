import { singleLeg } from '../src/core/model/legs'
import type { Objective, PickupLeg } from '../src/core/model/types'

export interface ObjectiveSpec {
  id: string
  scuTotal: number
  commodity?: string
  rawCommodity?: string
  /** the one pickup (a single leg `${id}~p0` carrying scuTotal), unless `pickups` is given */
  pickup?: string | null
  rawPickup?: string | null
  pickups?: PickupLeg[]
  destination?: string | null
  rawDestination?: string | null
}

/** An objective for tests; defaults: Iron, no pickup or destination, one single leg. */
export function objective(spec: ObjectiveSpec): Objective {
  const commodity = spec.commodity ?? 'Iron'
  return {
    id: spec.id,
    commodity,
    rawCommodity: spec.rawCommodity ?? commodity,
    scuTotal: spec.scuTotal,
    pickups: spec.pickups ?? [singleLeg(spec.id, spec.pickup ?? null, spec.rawPickup ?? null, spec.scuTotal)],
    destination: spec.destination ?? null,
    rawDestination: spec.rawDestination ?? null
  }
}
