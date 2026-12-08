import type { ReferenceData } from '../data/reference'
import { pullOrder } from '../hold/pullOrder'
import type { BoxPlacement } from '../hold/types'
import { allowedBoxSizes, boxIdOf, keptSizesValid, maxBoxFor, parseBoxId, splitIntoBoxes, type ObjectiveBoxes } from '../plan/boxes'
import { baysOf, boxesIn, findObjective, placementProblem, shipOf, supportFixpoint, supportProblem } from './placement'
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

/** each leg's waiting boxes, `${legId}#${k}` */
const waitingByLeg = (boxes: ObjectiveBoxes): Map<string, Box[]> =>
  new Map(boxes.waitingByLeg.map((l) => [l.legId, l.sizes.map((size, k) => ({ id: boxIdOf(l.legId, k), index: k, size }))]))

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
 * The boxes of `items` whose sizes sum to the least total that is at least `target` (the earliest such combination in
 * their order), so as few SCU as possible come back re-split (HC-R14); null when the search would be too large.
 */
function leastCovering(items: Box[], target: number): Box[] | null {
  const total = sumOf(items)
  if (total <= target) return items
  if (items.length * (total + 1) > 4_000_000) return null
  // by[s]: the item that first made sum s reachable, from items before it
  const by = new Int32Array(total + 1).fill(-1)
  const reached = new Uint8Array(total + 1)
  reached[0] = 1
  items.forEach((b, i) => {
    for (let s = total; s >= b.size; s--)
      if (!reached[s] && reached[s - b.size]) {
        reached[s] = 1
        by[s] = i
      }
  })
  let s = target
  while (!reached[s]) s++
  const out: Box[] = []
  while (s > 0) {
    const b = items[by[s]!]!
    out.push(b)
    s -= b.size
  }
  return out
}

/**
 * The boxes of `boxes` that left a segment when it shrank by `scu`: the hinted ids first; when they
 * cover less, more boxes in `order` — the first combination summing to exactly the rest, else the
 * combination with the least total that covers it (HC-R14), else the first boxes until it is covered.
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
  let pick = exactSubset(rest, scu - sum) ?? leastCovering(rest, scu - sum)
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

/**
 * The objective's aboard boxes the reducer takes as off the grid: the owner's toggles and, while the
 * boxes aboard are over the ship's SCU, its boxes without a confirmed spot (the plan's automatic
 * off-grid boxes are unconfirmed ones; which ones exactly depends on the route, which the reducer
 * does not have).
 */
function offGridGuess(state: AppState, aboard: Box[], spots: ReadonlyMap<string, BoxPlacement>, ref: ReferenceData): Set<string> {
  const toggled = new Set(state.boxOffGrid)
  const ship = shipOf(state, ref)
  const active = Object.values(state.contracts).filter((c) => c.status === 'active').flatMap((c) => c.objectives)
  const over = ship !== null && active.reduce((n, o) => n + (state.aboard[o.id] ?? 0), 0) > ship.scu
  return new Set(aboard.filter((b) => toggled.has(b.id) || (over && !spots.has(b.id))).map((b) => b.id))
}

/** The state with an objective's kept aboard sizes set (null: removed, so the aboard SCU is split as one total). */
function withAboardSizes(state: AppState, objectiveId: string, sizes: readonly number[] | null): AppState {
  const { [objectiveId]: _old, ...rest } = state.aboardBoxes ?? {}
  if (sizes === null || sizes.length === 0) return state.aboardBoxes === undefined ? state : { ...state, aboardBoxes: rest }
  return { ...state, aboardBoxes: { ...rest, [objectiveId]: [...sizes] } }
}

/**
 * HC-R1 (F0): the boxes aboard after a count change, without re-splitting the ones that stayed: the boxes still aboard
 * as they were and in their order, then the boxes that came aboard: the hinted waiting boxes when their sizes make up
 * exactly the SCU that came aboard, else each pickup leg's collected increase split on its own, else the increase split
 * on its own. `added` lists the hinted boxes when their sizes were used (in hint order). Null when the kept sizes no
 * longer fit the ship or the box limit (keptSizesValid): the aboard SCU is then split as one total.
 */
function keptAboard(
  before: AppState,
  after: AppState,
  objectiveId: string,
  ref: ReferenceData,
  staying: Box[],
  waitingById: ReadonlyMap<string, Box>,
  hints: BoxHints
): { sizes: number[]; added: Box[] } | null {
  const found = findObjective(after, objectiveId)
  if (!found) return null
  const ship = shipOf(after, ref)
  const allowed = allowedBoxSizes(ship)
  const split = (scu: number): number[] => splitIntoBoxes(scu, maxBoxFor(found.contract, allowed), allowed)
  const target = after.aboard[objectiveId] ?? 0
  const extra = target - sumOf(staying)
  if (extra < 0) return null
  let added: Box[] = []
  let sizes: number[] = []
  if (extra > 0) {
    const seen = new Set<string>()
    for (const id of Array.isArray(hints.added) ? hints.added : []) {
      const b = typeof id === 'string' ? waitingById.get(id) : undefined
      if (b && !seen.has(b.id)) {
        seen.add(b.id)
        added.push(b)
      }
    }
    if (sumOf(added) === extra) sizes = added.map((b) => b.size)
    else {
      added = []
      const deltas = found.objective.pickups.map((l) => (after.collected[l.id] ?? 0) - (before.collected[l.id] ?? 0)).filter((d) => d > 0)
      sizes = deltas.reduce((a, d) => a + d, 0) === extra ? deltas.flatMap(split) : split(extra)
    }
  }
  const all = [...staying.map((b) => b.size), ...sizes]
  return keptSizesValid(all, target, found.contract, ship) ? { sizes: all, added } : null
}

/**
 * Carries an objective's physical boxes across any change of its counts (pick-up, delivery,
 * corrections), total, box size limit or ship, from `before` to `after`. Box ids are positional
 * (plan/boxes objectiveBoxes), so they change with the counts; the spots must not:
 *
 * 1. Which aboard boxes left: the `removed` hints first; when the aboard SCU dropped by more than
 *    those, the rest is taken in pull order — off-grid boxes first (offGridGuess), then boxes
 *    nearest their bay's exit, then top-down, unconfirmed boxes last (the order the owner
 *    physically pulls them) — choosing the first
 *    combination whose sizes sum to exactly the SCU that left (more only when none does).
 * 2. The confirmed placements of the boxes still aboard move to the new aboard-segment ids by box
 *    size, largest first, stable by old id. A placement left without a new id of its size is
 *    dropped (its box no longer exists in the split, e.g. after ADJUST ABOARD or a box limit edit).
 * 3. `placements` of `added` boxes (waiting ids `${legId}#${k}`) take the remaining new aboard ids
 *    of their size, in hint order; a spot that is not legal (still taken, outside the bay) or not
 *    supported by the placements confirmed so far (other objectives', including ones a batch
 *    confirmed earlier, and this one's) is not confirmed: the next plan places it. A batch must
 *    therefore load carriers first.
 * 4. Pins of waiting boxes are carried the same way over each leg's waiting boxes; when a leg's
 *    waiting SCU shrinks (boxes came aboard, or its estimate went down), boxes leave it: the hinted
 *    ones first, else unpinned boxes first. A pin that cannot follow its box is never dropped
 *    silently: when no new box of its size is left in the leg, or its box left the leg beyond what
 *    came aboard from that leg, its old id is added to `lostPins` (counted in the hold's
 *    PLACEMENT(S) NO LONGER VALID warning). A hinted box came aboard; the others are covered only by
 *    the SCU collected at their own leg (its `collected` delta), unpinned boxes first: a pickup at
 *    another leg never covers them, nor does an ADJUST ABOARD that leaves `collected` as it was.
 *
 * 5. The confirmed spots are pruned to a support fixpoint (supportFixpoint).
 * 6. Off-grid toggles of the boxes still aboard move to the new aboard ids no spot took, by size
 *    like the spots; the toggles of boxes that left (or no longer exist in the split) are pruned.
 *
 * Every surviving spot keeps its coordinates; only its box id changes.
 *
 * HC-R1 (F0): the boxes still aboard keep their sizes (AppState.aboardBoxes, written here on every change): the new
 * aboard segment is the boxes that stayed, in their order, then the boxes that came aboard (keptAboard), so spots,
 * pins and toggles of the boxes that stayed follow them one to one. Only when the kept sizes no longer fit the ship or
 * the box limit is the aboard SCU split as one total, with spots carried by size as above.
 */
export function rekeyObjective(before: AppState, after: AppState, objectiveId: string, ref: ReferenceData, hints: BoxHints = {}): AppState {
  const was = boxesIn(before, objectiveId, ref)
  if (!was || !findObjective(after, objectiveId)) return after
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
  const order = pullOrder(oldAboard.map((b) => b.id), spots, baysOf(before, ref), (id) => byId.get(id)!.size, offGridGuess(before, oldAboard, spots, ref)).map(
    (id) => byId.get(id)!
  )
  const aboardLeft = Math.max(0, (before.aboard[objectiveId] ?? 0) - (after.aboard[objectiveId] ?? 0))
  const gone = leaving(oldAboard, hints.removed, aboardLeft, order)
  const oldLegs = waitingByLeg(was)
  const waitingById = new Map([...oldLegs.values()].flat().map((b) => [b.id, b]))
  // HC-R1: the boxes that stayed keep their sizes; a re-split only when they no longer fit the ship or the box limit
  const stayed = oldAboard.filter((b) => !gone.has(b.id))
  const kept = keptAboard(before, after, objectiveId, ref, stayed, waitingById, hints)
  const sized = withAboardSizes(after, objectiveId, kept?.sizes ?? null)
  const now = boxesIn(sized, objectiveId, ref)!
  const newAboard = segment(objectiveId, now, now.aboard)
  // old aboard id -> new aboard id: one to one in order while the sizes are kept, else by size
  const carry = (from: Box[]): [Box, Box][] => (kept ? from.map((b): [Box, Box] => [b, newAboard[stayed.indexOf(b)]!]) : matchBySize(from, newAboard))
  const placements: Record<string, BoxPlacement> = {}
  const staying = stayed.filter((b) => spots.has(b.id))
  for (const [from, to] of carry(staying)) placements[to.id] = { ...spots.get(from.id)!, boxId: to.id }

  // 3: spots of the boxes that came aboard (kept sizes: only the new boxes after the ones that stayed)
  const newLegs = waitingByLeg(now)
  const arrived = kept ? newAboard.slice(stayed.length) : newAboard
  const others = othersIn(after.boxPlacements)
  const placed = [...Object.values(others), ...Object.values(placements)]
  const given = Array.isArray(hints.placements) ? hints.placements : []
  for (const id of Array.isArray(hints.added) ? hints.added : []) {
    const box = waitingById.get(id)
    const spot = given.find((p) => p?.boxId === id)
    const at = kept && box ? kept.added.indexOf(box) : -1
    const free = at >= 0 ? arrived[at] : arrived.find((t) => t.size === box?.size && !(t.id in placements))
    if (!box || !spot || !free || free.id in placements) continue
    const p = { ...spot, boxId: free.id }
    if ((placementProblem(sized, p, ref, placed, { aboard: true }) ?? supportProblem(sized, p, ref, placed)) !== null) continue
    placements[free.id] = p
    placed.push(p)
  }

  // 4: pins of the boxes still waiting, leg by leg
  const newPins: Record<string, BoxPlacement> = {}
  const lost: string[] = []
  const hinted = new Set(Array.isArray(hints.added) ? hints.added : [])
  for (const [legId, oldWaiting] of oldLegs) {
    const pins = new Map(oldWaiting.flatMap((b) => {
      const p = stored(before.boxPins, b.id)
      return p ? [[b.id, p] as const] : []
    }))
    if (pins.size === 0) continue
    const newWaiting = newLegs.get(legId) ?? []
    const waitingLeft = Math.max(0, sumOf(oldWaiting) - sumOf(newWaiting))
    const unpinnedFirst = [...oldWaiting.filter((b) => !pins.has(b.id)), ...oldWaiting.filter((b) => pins.has(b.id))]
    const picked = leaving(oldWaiting, hints.added, waitingLeft, unpinnedFirst)
    const waiting = oldWaiting.filter((b) => !picked.has(b.id) && pins.has(b.id))
    const carried = new Set<string>()
    for (const [from, to] of matchBySize(waiting, newWaiting)) {
      newPins[to.id] = { ...pins.get(from.id)!, boxId: to.id }
      carried.add(from.id)
    }
    lost.push(...waiting.filter((b) => !carried.has(b.id)).map((b) => b.id))
    const left = oldWaiting.filter((b) => picked.has(b.id))
    // SCU collected at this leg: its boxes that left up to it went aboard, the rest left with a lower amount
    // (the hinted boxes came aboard: they spend it first)
    const unhinted = left.filter((b) => !hinted.has(b.id))
    let cameAboard = Math.max(0, (after.collected[legId] ?? 0) - (before.collected[legId] ?? 0) - sumOf(left.filter((b) => hinted.has(b.id))))
    for (const b of [...unhinted.filter((b) => !pins.has(b.id)), ...unhinted.filter((b) => pins.has(b.id))]) {
      if (cameAboard >= b.size) cameAboard -= b.size
      else if (pins.has(b.id)) lost.push(b.id)
    }
  }

  // 6: off-grid toggles of the boxes still aboard
  const toggled = new Set(before.boxOffGrid)
  const stillOff = stayed.filter((b) => toggled.has(b.id))
  const offIds = (kept ? carry(stillOff) : matchBySize(stillOff, newAboard.filter((t) => !(t.id in placements)))).map(([, to]) => to.id)

  return {
    ...withAboardSizes(after, objectiveId, newAboard.map((b) => b.size)),
    boxPlacements: supportFixpoint(sized, { ...others, ...placements }, ref),
    boxPins: { ...othersIn(after.boxPins), ...newPins },
    boxOffGrid: [...after.boxOffGrid.filter((id) => !mine(id)), ...offIds],
    ...(lost.length > 0 && { lostPins: [...(after.lostPins ?? []), ...lost] })
  }
}
