import { singleLeg } from '../src/core/model/legs'
import type { AppState, Objective, PickupLeg } from '../src/core/model/types'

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

/**
 * The state without the run's planned routes (Run.plans, reader-asks §6): the store records one more when an UNDO
 * plans a different route, and the reducer alone records none, so state comparisons across them leave them out.
 */
export function withoutPlans(state: AppState): AppState {
  if (!state.run || state.run.plans === undefined) return state
  const { plans: _plans, ...run } = state.run
  return { ...state, run }
}
