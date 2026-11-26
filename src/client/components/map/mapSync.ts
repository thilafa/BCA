// Pure rules of the stop list ↔ 3D map sync on the Route screen.
import type { Location } from '@core/data/reference'
import type { PlanView } from '@core/plan/buildPlan'
import type { MapModel, MapView } from './mapModel'

/** the model draws stop `n` (1-based plan position) */
export const showsStop = (model: MapModel, n: number): boolean => model.markers.some((m) => m.stopNumbers.includes(n))

/**
 * The view in which a stop picked in the list is shown: the current one when it draws the stop;
 * otherwise the stop's system view, so a focus on another body (or another system) returns to its
 * system first (Review Focus 4). A stop without a map position leaves the view alone.
 */
export function viewForStop(view: MapView, model: MapModel, n: number, plan: PlanView, locations: Location[]): MapView {
  if (showsStop(model, n) || model.unplaced.includes(n)) return view
  const id = plan.stops[n - 1]?.locationId
  const system = locations.find((l) => l.id === id)?.system ?? null
  return system === null ? view : { mode: 'system', system }
}
