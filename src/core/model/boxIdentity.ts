import type { ReferenceData } from '../data/reference'
import { pullOrder } from '../hold/pullOrder'
import { isSupported } from '../hold/support'
import type { BoxPlacement } from '../hold/types'
import { boxIdOf, parseBoxId, type ObjectiveBoxes } from '../plan/boxes'
import { baysOf, boxesIn, findObjective, placementProblem, supportProblem } from './placement'
import type { AppState } from './types'

/** Which boxes a cargo command moved, by their ids before the command (STOP COMPLETE knows them). */
export interface BoxHints {
  /** aboard boxes that left (cargo.delivered) */
  removed?: readonly string[]
  /** waiting boxes that came aboard (cargo.pickedUp) */
  added?: readonly string[]
  /** where `added` boxes now sit, keyed by their ids before the command */
  placements?: readonly BoxPlacement[]
}

interface Box {
  id: string
  index: number
  size: number
}

const segment = (objectiveId: string, boxes: ObjectiveBoxes, [from, to]: [number, number]): Box[] =>
  Array.from({ length: to - from }, (_, i) => ({ id: boxIdOf(objectiveId, from + i), index: from + i, size: boxes.sizes[from + i]! }))

const sumOf = (boxes: Box[]): number => boxes.reduce((a, b) => a + b.size, 0)

/**
 * The first boxes of `items` (in their order) whose sizes sum to exactly `target`: a box is taken
 * whenever the boxes after it can still make up the rest. Null when no combination does.
 */
function exactSubset(items: Box[], target: number): Box[] | null {
  // fast path: walking in order and skipping a box that would overshoot finds the same boxes when it ends exact
  const quick: Box[] = []
  let left = target
  for (const b of items) {
    if (b.size > left) continue
    quick.push(b)
    left -= b.size
  }
  if (left === 0) return quick
  // can[i][s]: items i.. can make s exactly
  if (items.length * (target + 1) > 4_000_000) return null
  const can: Uint8Array[] = new Array(items.length + 1)
  can[items.length] = new Uint8Array(target + 1)
  can[items.length]![0] = 1
  for (let i = items.length - 1; i >= 0; i--) {
    const next = can[i + 1]!
    const row = next.slice()
    const size = items[i]!.size
    for (let s = size; s <= target; s++) if (next[s - size]) row[s] = 1
    can[i] = row
  }
  if (!can[0]![target]) return null
  const out: Box[] = []
  let s = target
  items.forEach((b, i) => {
    if (b.size <= s && can[i + 1]![s - b.size]) {
      out.push(b)
      s -= b.size
    }
  })
  return out
}

/**
 * The boxes of `boxes` that left a segment when it shrank by `scu`: the hinted ids first; when they
 * cover less, more boxes in `order` — the first combination summing to exactly the rest, else the
 * first boxes until it is covered.
 */
function leaving(boxes: Box[], hinted: readonly string[] | undefined, scu: number, order: Box[]): Set<string> {
  const byId = new Map(boxes.map((b) => [b.id, b]))
  const out = new Set<string>()
  let sum = 0
  for (const id of Array.isArray(hinted) ? hinted : []) {
    const b = typeof id === 'string' ? byId.get(id) : undefined
    if (!b || out.has(b.id)) continue
    out.add(b.id)
    sum += b.size
  }
  if (sum >= scu) return out
  const rest = order.filter((b) => !out.has(b.id))
  let pick = exactSubset(rest, scu - sum)
  if (!pick) {
    pick = []
    for (const b of rest) {
      if (sumOf(pick) >= scu - sum) break
      pick.push(b)
    }
  }
  for (const b of pick) out.add(b.id)
  return out
}

/** Pairs each source with an unused target of the same size: largest first, stable by index. */
function matchBySize(sources: Box[], targets: Box[]): [Box, Box][] {
  const bySize = (a: Box, b: Box): number => b.size - a.size || a.index - b.index
  const free = [...targets].sort(bySize)
  const pairs: [Box, Box][] = []
  for (const s of [...sources].sort(bySize)) {
    const k = free.findIndex((t) => t.size === s.size)
    if (k < 0) continue
    pairs.push([s, free[k]!])
    free.splice(k, 1)
  }
  return pairs
}

const waitingScu = (state: AppState, objectiveId: string, total: number): number =>
  Math.max(0, total - (state.delivered[objectiveId] ?? 0) - (state.aboard[objectiveId] ?? 0))

/**
 * `placed` pruned to a support fixpoint: a confirmed spot that no longer rests on the floor or on
 * confirmed boxes at least its size (its carrier left, was dropped by a re-split, or was never
 * confirmed) is dropped, repeatedly, so whole stacks go. Dropped boxes are unconfirmed, never moved:
 * the next plan places them.
 */
function supportFixpoint(state: AppState, placed: Record<string, BoxPlacement>, ref: ReferenceData): Record<string, BoxPlacement> {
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

/**
 * Carries an objective's physical boxes across any change of its counts (pick-up, delivery,
 * corrections), total, box size limit or ship, from `before` to `after`. Box ids are positional
 * (plan/boxes objectiveBoxes), so they change with the counts; the spots must not:
 *
 * 1. Which aboard boxes left: the `removed` hints first; when the aboard SCU dropped by more than
 *    those, the rest is taken in pull order — boxes nearest their bay's exit first, then top-down,
 *    unconfirmed boxes last (the order the owner physically pulls them) — choosing the first
 *    combination whose sizes sum to exactly the SCU that left (more only when none does).
 * 2. The confirmed placements of the boxes still aboard move to the new aboard-segment ids by box
 *    size, largest first, stable by old id. A placement left without a new id of its size is
 *    dropped (its box no longer exists in the split, e.g. after ADJUST ABOARD or a box limit edit).
 * 3. `placements` of `added` boxes take the remaining new ids of their size, in hint order; a spot
 *    that is not legal (still taken, outside the bay) or not supported by the placements confirmed
 *    so far (other objectives', including ones a batch confirmed earlier, and this one's) is not
 *    confirmed: the next plan places it. A batch must therefore load carriers first.
 * 4. Pins of waiting boxes are carried the same way over the waiting segment; boxes that came
 *    aboard leave it (the hinted ones first, else unpinned boxes first).
 *
 * 5. The confirmed spots are pruned to a support fixpoint (supportFixpoint).
 *
 * Every surviving spot keeps its coordinates; only its box id changes.
 */
export function rekeyObjective(before: AppState, after: AppState, objectiveId: string, ref: ReferenceData, hints: BoxHints = {}): AppState {
  const was = boxesIn(before, objectiveId, ref)
  const now = boxesIn(after, objectiveId, ref)
  const found = findObjective(after, objectiveId)
  if (!was || !now || !found) return after
  const mine = (id: string): boolean => parseBoxId(id)?.objectiveId === objectiveId
  const othersIn = (map: Record<string, BoxPlacement>): Record<string, BoxPlacement> =>
    Object.fromEntries(Object.entries(map).filter(([id]) => !mine(id)))
  const stored = (map: Record<string, BoxPlacement>, id: string): BoxPlacement | undefined => (map[id]?.boxId === id ? map[id] : undefined)

  // 1-2: confirmed placements of the boxes still aboard
  const oldAboard = segment(objectiveId, was, was.aboard)
  const spots = new Map(oldAboard.flatMap((b) => {
    const p = stored(before.boxPlacements, b.id)
    return p ? [[b.id, p] as const] : []
  }))
  const byId = new Map(oldAboard.map((b) => [b.id, b]))
  const order = pullOrder(oldAboard.map((b) => b.id), spots, baysOf(before, ref), (id) => byId.get(id)!.size).map((id) => byId.get(id)!)
  const aboardLeft = Math.max(0, (before.aboard[objectiveId] ?? 0) - (after.aboard[objectiveId] ?? 0))
  const gone = leaving(oldAboard, hints.removed, aboardLeft, order)
  const newAboard = segment(objectiveId, now, now.aboard)
  const placements: Record<string, BoxPlacement> = {}
  const staying = oldAboard.filter((b) => !gone.has(b.id) && spots.has(b.id))
  for (const [from, to] of matchBySize(staying, newAboard)) placements[to.id] = { ...spots.get(from.id)!, boxId: to.id }

  // 3: spots of the boxes that came aboard
  const oldWaiting = segment(objectiveId, was, was.waiting)
  const waitingById = new Map(oldWaiting.map((b) => [b.id, b]))
  const others = othersIn(after.boxPlacements)
  const placed = [...Object.values(others), ...Object.values(placements)]
  const given = Array.isArray(hints.placements) ? hints.placements : []
  for (const id of Array.isArray(hints.added) ? hints.added : []) {
    const box = waitingById.get(id)
    const spot = given.find((p) => p?.boxId === id)
    const free = newAboard.find((t) => t.size === box?.size && !(t.id in placements))
    if (!box || !spot || !free) continue
    const p = { ...spot, boxId: free.id }
    if ((placementProblem(after, p, ref, placed, { aboard: true }) ?? supportProblem(after, p, ref, placed)) !== null) continue
    placements[free.id] = p
    placed.push(p)
  }

  // 4: pins of the boxes still waiting
  const pins = new Map(oldWaiting.flatMap((b) => {
    const p = stored(before.boxPins, b.id)
    return p ? [[b.id, p] as const] : []
  }))
  const waitingLeft = Math.max(0, waitingScu(before, objectiveId, findObjective(before, objectiveId)!.objective.scuTotal) - waitingScu(after, objectiveId, found.objective.scuTotal))
  const unpinnedFirst = [...oldWaiting.filter((b) => !pins.has(b.id)), ...oldWaiting.filter((b) => pins.has(b.id))]
  const picked = leaving(oldWaiting, hints.added, waitingLeft, unpinnedFirst)
  const newPins: Record<string, BoxPlacement> = {}
  const waiting = oldWaiting.filter((b) => !picked.has(b.id) && pins.has(b.id))
  for (const [from, to] of matchBySize(waiting, segment(objectiveId, now, now.waiting))) newPins[to.id] = { ...pins.get(from.id)!, boxId: to.id }

  return { ...after, boxPlacements: supportFixpoint(after, { ...others, ...placements }, ref), boxPins: { ...othersIn(after.boxPins), ...newPins } }
}
