import type { Command } from '../model/commands'
import type { PlanView } from '../plan/buildPlan'
import type { BoxPlacement, HoldBox, HoldView, PlannerStep } from './types'

/** One box to move at a stop, with where it sits (on arrival to unload, after the stop to load). */
export interface WorkBox {
  id: string
  size: number
  objectiveId: string
  contractId: string
  destId: string | null
  commodity: string
  /** its spot; null when the hold lists none */
  placement: BoxPlacement | null
  /** the spot is on the off-grid pad */
  offGrid: boolean
}

/** A box to pull; order 1 = first to pull. */
export interface UnloadBox extends WorkBox {
  order: number
}

/** What a stop asks for: boxes to pull, in pull order, and boxes to load. */
export interface StopWork {
  locationId: string
  unload: UnloadBox[]
  load: WorkBox[]
}

/** Stop work the automatic tracking moved past (since `at`) and nobody has confirmed yet. */
export interface HeldStop {
  locationId: string
  at: string
  work: StopWork
}

/** The hold on arrival at stop `i`: the initial hold for the first stop, else the hold stop i - 1 leaves. */
export const arrivalOf = (view: Pick<HoldView, 'initial' | 'steps'>, i: number): PlannerStep => (i === 0 ? view.initial : (view.steps[i - 1] ?? view.initial))

/** Everything before a box id's last `#`: the objective id for cargo aboard, the leg id for cargo waiting. */
const prefixOf = (id: string): string => id.slice(0, Math.max(0, id.lastIndexOf('#')))

function workBox(id: string, boxes: Map<string, HoldBox>, spots: Pick<PlannerStep, 'placements' | 'offGrid'>): WorkBox {
  const box = boxes.get(id)
  const fields = box
    ? { size: box.size, objectiveId: box.objectiveId, contractId: box.contractId, destId: box.destId, commodity: box.commodity }
    : { size: 0, objectiveId: '', contractId: '', destId: null, commodity: '' }
  const onGrid = spots.placements.find((p) => p.boxId === id)
  const offGrid = onGrid ? undefined : spots.offGrid.find((p) => p.boxId === id)
  return { id, ...fields, placement: onGrid ?? offGrid ?? null, offGrid: offGrid !== undefined }
}

/**
 * The work of stop `index` (default the next one): its unloads with their spots on arrival, its loads with their spots
 * after the stop. null when the plan has no such stop or hold step.
 */
export function stopWork(plan: Pick<PlanView, 'stops' | 'hold'>, index = 0): StopWork | null {
  const stop = plan.stops[index]
  const step = plan.hold.steps[index]
  if (!stop || !step) return null
  const boxes = new Map(plan.hold.boxes.map((b) => [b.id, b]))
  const arrival = arrivalOf(plan.hold, index)
  return {
    locationId: stop.locationId,
    unload: step.unload.map((u) => ({ ...workBox(u.boxId, boxes, arrival), order: u.order })),
    load: step.load.map((id) => workBox(id, boxes, step))
  }
}

/** Per prefix, the first (count before − count after) boxes of `before`, in list order. */
function movedSide<T extends WorkBox>(before: readonly T[], after: readonly T[]): T[] {
  const left = new Map<string, number>()
  for (const b of before) left.set(prefixOf(b.id), (left.get(prefixOf(b.id)) ?? 0) + 1)
  for (const b of after) left.set(prefixOf(b.id), (left.get(prefixOf(b.id)) ?? 0) - 1)
  return before.filter((b) => {
    const n = left.get(prefixOf(b.id)) ?? 0
    if (n <= 0) return false
    left.set(prefixOf(b.id), n - 1)
    return true
  })
}

/**
 * The work that left a stop between two readings of it: per side and per box-id prefix, as many boxes as the list
 * lost, the first ones of `before`. `after` at another location counts as the stop gone (all of `before` moved).
 */
export function movedWork(before: StopWork, after: StopWork | null): StopWork {
  const next = after && after.locationId === before.locationId ? after : null
  return {
    locationId: before.locationId,
    unload: movedSide(before.unload, next?.unload ?? []),
    load: movedSide(before.load, next?.load ?? [])
  }
}

/**
 * The held stop after an automatic change moved the next stop's work from `before` to `after`: nothing moved keeps
 * `held` as it is; work moved at the held stop's location is added to it (its `at` kept); elsewhere a new hold starts
 * at `before`'s location at `at`.
 */
export function holdAfterAuto(held: HeldStop | null, before: StopWork | null, after: StopWork | null, at: string): HeldStop | null {
  if (before === null) return held
  const moved = movedWork(before, after)
  if (moved.unload.length === 0 && moved.load.length === 0) return held
  if (held && held.locationId === before.locationId) {
    return { ...held, work: { ...held.work, unload: [...held.work.unload, ...moved.unload], load: [...held.work.load, ...moved.load] } }
  }
  return { locationId: before.locationId, at, work: moved }
}

const RELEASING: ReadonlySet<Command['type']> = new Set<Command['type']>(['cargo.pickedUp', 'cargo.delivered', 'cargo.setAboard', 'cargo.setDelivered'])

/** A cargo command (picked up, delivered, or set by hand) settles the held stop. */
export function releasesHold(commands: readonly Pick<Command, 'type'>[]): boolean {
  return commands.some((c) => RELEASING.has(c.type))
}
