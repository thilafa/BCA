import type { ReferenceData, Ship } from '../data/reference'
import { boxFrameExtents } from '../hold/frame'
import { holdFor } from '../hold/grids'
import { isSupported } from '../hold/support'
import { OFFGRID_BAY, type Bay, type BoxPlacement } from '../hold/types'
import { objectiveBoxes, parseBoxId, type ObjectiveBoxes } from '../plan/boxes'
import type { AppState, Contract, Objective } from './types'

export function findObjective(state: AppState, objectiveId: string): { contract: Contract; objective: Objective } | null {
  for (const contract of Object.values(state.contracts)) {
    const objective = contract.objectives.find((o) => o.id === objectiveId)
    if (objective) return { contract, objective }
  }
  return null
}

export const shipOf = (state: AppState, ref: ReferenceData): Ship | null => ref.ships.find((s) => s.name === state.shipName) ?? null

/** An objective's boxes on the selected ship at the state's counts; null for an unknown objective. */
export function boxesIn(state: AppState, objectiveId: string, ref: ReferenceData): ObjectiveBoxes | null {
  const found = findObjective(state, objectiveId)
  if (!found) return null
  return objectiveBoxes(found.objective, found.contract, shipOf(state, ref), state.delivered[objectiveId] ?? 0, state.aboard[objectiveId] ?? 0, state.collected, state.aboardBoxes?.[objectiveId])
}

/** The selected ship's bays (none without a ship). */
export function baysOf(state: AppState, ref: ReferenceData): Bay[] {
  const ship = shipOf(state, ref)
  return ship ? holdFor(ship.name, ref.holdData, ship.scu).bays : []
}

export function bayOf(state: AppState, bayId: string, ref: ReferenceData): Bay | string {
  if (!shipOf(state, ref)) return 'select a ship before placing boxes'
  const bay = baysOf(state, ref).find((b) => b.id === bayId)
  if (!bay) return `unknown bay ${bayId}`
  return bay.autoLoad ? bay : `bay ${bayId} is not loadable`
}

const isCount = (v: unknown): v is number => Number.isInteger(v) && (v as number) >= 0

/**
 * Error message when `p` is not a legal spot for its box on the selected ship, else null: a known,
 * not yet delivered box id (`aboard`: in the aboard segment) at its size and extents, inside a
 * loadable bay that takes its size, clear of `others`. Pure; the route hold view uses it to re-validate stored
 * placements.
 */
export function placementProblem(
  state: AppState,
  p: BoxPlacement,
  ref: ReferenceData,
  others: readonly BoxPlacement[] = [],
  opts: { aboard?: boolean } = {}
): string | null {
  const id = typeof p.boxId === 'string' ? parseBoxId(p.boxId) : null
  if (!id) return `invalid box id ${String(p.boxId)}`
  const boxes = boxesIn(state, id.objectiveId, ref)
  if (!boxes) return `unknown objective for box ${p.boxId}`
  if (![p.x, p.y, p.z, p.w, p.l, p.h].every(isCount) || p.w < 1 || p.l < 1 || p.h < 1) return `box ${p.boxId} has invalid coordinates`
  // a waiting box belongs to its leg; the objective's own ids are delivered or aboard
  const size = id.legId === null ? boxes.sizes[id.index] : boxes.waitingByLeg.find((l) => l.legId === id.legId)?.sizes[id.index]
  if (size === undefined) return `box ${p.boxId} is beyond the objective's box count`
  if (id.legId === null && id.index < boxes.delivered[1]) return `box ${p.boxId} is already delivered`
  if (opts.aboard && id.legId !== null) return `box ${p.boxId} is not aboard`
  // the off-grid pseudo-bay has no geometry: a box goes there by box.setOffGrid
  if (p.bayId === OFFGRID_BAY) return `box ${p.boxId}: off-grid is not a spot on the grid`
  const bay = bayOf(state, p.bayId, ref)
  if (typeof bay === 'string') return bay
  if (bay.maxSize !== null && size > bay.maxSize) return `${bay.id} takes boxes up to ${bay.maxSize} SCU`
  const plain = boxFrameExtents(bay, size, false)
  if (!plain) return `box ${p.boxId} has a size without known dimensions (${size} SCU)`
  const fit = typeof p.rotated === 'boolean' ? boxFrameExtents(bay, size, p.rotated) : null
  if (!fit || p.w !== fit.w || p.l !== fit.l || p.h !== fit.h) {
    const turn = boxFrameExtents(bay, size, true)
    return `box ${p.boxId} must be ${plain.w}x${plain.l}x${plain.h}${turn ? ` or turned ${turn.w}x${turn.l}x${turn.h}` : ''} (${size} SCU, in ${bay.id}'s frame)`
  }
  if (p.x + p.w > bay.w || p.y + p.h > bay.h || p.z + p.l > bay.l) return `box ${p.boxId} does not fit inside ${bay.id}`
  const clash = others.find(
    (o) =>
      o.boxId !== p.boxId &&
      o.bayId === p.bayId &&
      p.x < o.x + o.w && o.x < p.x + p.w &&
      p.y < o.y + o.h && o.y < p.y + p.h &&
      p.z < o.z + o.l && o.z < p.z + p.l
  )
  return clash ? `box ${p.boxId} overlaps ${clash.boxId}` : null
}

/**
 * Error message when `p` would not rest on the bay floor or on boxes at least its size in `others`
 * (the support rule of the drag and the planner), else null. `p` must already be a legal spot.
 */
export function supportProblem(state: AppState, p: BoxPlacement, ref: ReferenceData, others: readonly BoxPlacement[]): string | null {
  const bay = baysOf(state, ref).find((b) => b.id === p.bayId)
  if (!bay || isSupported(bay, p, others)) return null
  return `box ${p.boxId} is not supported: it must rest on the floor or on boxes at least its size`
}

/**
 * Error message when replacing the placements of `moved` (by box id) would leave another box of
 * `before` without the support it had, else null.
 */
export function strandedProblem(state: AppState, before: readonly BoxPlacement[], after: readonly BoxPlacement[], ref: ReferenceData): string | null {
  const bays = new Map(baysOf(state, ref).map((b) => [b.id, b]))
  const now = new Map(after.map((p) => [p.boxId, p]))
  for (const o of before) {
    const bay = bays.get(o.bayId)
    if (!bay || now.get(o.boxId) !== o) continue
    if (isSupported(bay, o, before) && !isSupported(bay, o, after)) {
      const carrier = before.find((c) => c.boxId !== o.boxId && now.get(c.boxId) !== c)
      return `box ${carrier?.boxId ?? '?'} carries ${o.boxId}: move that box first`
    }
  }
  return null
}

/**
 * `placed` pruned to a support fixpoint: a confirmed spot that no longer rests on the floor or on
 * confirmed boxes at least its size (its carrier left, was dropped by a re-split, or was never
 * confirmed) is dropped, repeatedly, so whole stacks go. Dropped boxes are unconfirmed, never moved:
 * the next plan places them.
 */
export function supportFixpoint(state: AppState, placed: Record<string, BoxPlacement>, ref: ReferenceData): Record<string, BoxPlacement> {
  const bays = new Map(baysOf(state, ref).map((b) => [b.id, b]))
  const out = { ...placed }
  for (let changed = true; changed; ) {
    changed = false
    const now = Object.values(out)
    for (const p of now) {
      const bay = bays.get(p.bayId)
      if (!bay || isSupported(bay, p, now)) continue
      delete out[p.boxId]
      changed = true
    }
  }
  return out
}
