// The batches that complete a stop, or a part of one, with what really happened (STOP DONE, STOP COMPLETE,
// SCU HERE? CONFIRM, the game log's CONFIRM). Pure: the client builds them for a tap, the main process for
// AUTOMATIC log confirmation (log/stopConfirm).
import { baseLevel } from '../hold/support'
import type { BoxPlacement, HoldStep, HoldView } from '../hold/types'
import type { Command } from '../model/commands'
import { completionParts } from '../log/completionParts'
import { legsToCollect, soleLeg } from '../model/legs'
import type { AppState, Objective, PickupLeg } from '../model/types'
import { parseBoxId } from './boxes'
import type { PlanStop } from './buildPlan'
import { withVisit, type StopVisit } from './stopVisit'

/**
 * Whole boxes whose SCU adds up to exactly `scu`, preferring boxes earlier in the given order (a box
 * is taken whenever the boxes after it can still make up the rest). When no combination is exact,
 * the boxes walked in order up to at most `scu`, skipping one that would overshoot.
 */
export function boxesForScu(boxes: { id: string; size: number }[], scu: number): string[] {
  // reach[i]: the sums boxes i.. can make
  const reach: Set<number>[] = [new Set([0])]
  for (let i = boxes.length - 1; i >= 0; i--) {
    const after = reach[0]!
    reach.unshift(new Set([...after, ...[...after].map((s) => s + boxes[i]!.size)]))
  }
  const out: string[] = []
  if (reach[0]!.has(scu)) {
    let left = scu
    boxes.forEach((b, i) => {
      if (b.size <= left && reach[i + 1]!.has(left - b.size)) {
        out.push(b.id)
        left -= b.size
      }
    })
    return out
  }
  let sum = 0
  for (const b of boxes) {
    if (sum + b.size > scu) continue
    out.push(b.id)
    sum += b.size
  }
  return out
}

/** Box ids the owner ticked at a stop: boxes really pulled out (`unload`) and really loaded (`load`). */
export interface StopChecks {
  unload: string[]
  load: string[]
}

/**
 * What stopCompleteCommands reads besides the stop: the app state (counts, objective totals, manual
 * order) and, from the route hold view, the boxes (sizes and objectives), the confirmed placements
 * of the boxes aboard now (`current`), the hold before the first stop (`initial`) and the ship's bays (`hold`) — right for the
 * next stop, the only one the owner completes.
 */
export interface StopContext {
  state: AppState
  hold: Pick<HoldView, 'boxes' | 'current' | 'initial' | 'hold'>
  /**
   * SCU HERE? amounts the owner typed at this stop and has not confirmed yet, by leg id: STOP COMPLETE
   * records each exactly as CONFIRM would (MP-R26), never the plan's estimate in its place
   */
  entered?: Readonly<Record<string, number>>
  /**
   * the stop visit (plan/stopVisit): the cargo commands carry it, and a batch that finishes the stop ends with its
   * `stop.done` (SA-R2, SA-R4); absent: no visit named (the reducer then records by place and time)
   */
  visit?: StopVisit
}

const sum = (xs: number[]): number => xs.reduce((a, b) => a + b, 0)

const objectiveIn = (state: AppState, objectiveId: string): Objective | null => {
  for (const c of Object.values(state.contracts)) {
    const o = c.objectives.find((x) => x.id === objectiveId)
    if (o) return o
  }
  return null
}

const objectiveOfLeg = (state: AppState, legId: string): Objective | null => {
  for (const c of Object.values(state.contracts)) {
    const o = c.objectives.find((x) => x.pickups.some((l) => l.id === legId))
    if (o) return o
  }
  return null
}

/** how high a box rests at the given spots (0 without one) */
function levelAt(spots: BoxPlacement[], hold: Pick<HoldView, 'hold'>): (id: string) => number {
  const at = new Map(spots.map((p) => [p.boxId, p]))
  const bays = new Map((hold.hold?.bays ?? []).map((b) => [b.id, b]))
  return (id) => {
    const p = at.get(id)
    const bay = p ? bays.get(p.bayId) : undefined
    return p && bay ? baseLevel(bay, p) : 0
  }
}

/**
 * The order the boxes loaded at a stop are reported in: lower planned base first, then larger box,
 * because the reducer confirms a spot only when the boxes under it are already confirmed.
 */
function carriersFirstAt(step: HoldStep, hold: Pick<HoldView, 'boxes' | 'hold'>): (a: string, b: string) => number {
  const level = levelAt(step.placements, hold)
  const size = new Map(hold.boxes.map((b) => [b.id, b.size]))
  return (a, b) => level(a) - level(b) || (size.get(b) ?? 0) - (size.get(a) ?? 0)
}

/**
 * The boxes a leg's pickup of `scu` names at a stop: the leg's boxes this stop loads that make up
 * `scu` (LOAD HERE order, then carriers first), and their planned spots after the stop.
 */
function legPickupBoxes(step: HoldStep | undefined, legId: string, scu: number, hold: Pick<HoldView, 'boxes' | 'hold'>): { boxIds: string[]; placements: BoxPlacement[] } {
  const size = new Map(hold.boxes.map((b) => [b.id, b.size]))
  const ofLeg = (step?.load ?? []).filter((id) => size.has(id) && parseBoxId(id)?.legId === legId)
  const boxIds = step && scu > 0 ? boxesForScu(ofLeg.map((id) => ({ id, size: size.get(id)! })), scu).sort(carriersFirstAt(step, hold)) : []
  const plannedAt = new Map((step?.placements ?? []).map((p) => [p.boxId, p]))
  return { boxIds, placements: boxIds.flatMap((id) => (plannedAt.has(id) ? [plannedAt.get(id)!] : [])) }
}

/**
 * One batch that completes a stop with what really happened: `checked` holds the box ids pulled
 * (from step.unload) and loaded (from step.load); unticked boxes stay where they were. Every box id
 * in the batch is the id the hold view shows (the state before the batch): the reducer re-keys
 * confirmed spots onto the new positional ids itself (model/boxIdentity).
 *
 * 0. box.release of the pins of this stop's loads that are not picked up (left unticked): an AFTER
 *    LOADING move pins every load of the stop, and a pin left behind would bind a later plan.
 * 1. box.placeConfirmed for the boxes aboard that had no confirmed spot yet, at the spot the hold
 *    view shows on arrival (`initial`), so after a stop every box aboard is confirmed. Boxes pulled
 *    here are included (the delivery then removes them): a kept box may rest on one; the reducer
 *    then unconfirms a kept box whose carrier was pulled (it is placed again by the next plan).
 * 2. cargo.delivered per objective with the checked unload boxes' SCU (capped at what is aboard)
 *    and those boxes as `boxIds`, so the reducer removes exactly them. Top-down: the objective whose
 *    boxes sit highest first, so a passenger leaves before the carrier under it.
 * 3. cargo.pickedUp per objective with the checked load boxes' SCU (capped at what is left of the
 *    objective), those boxes as `boxIds` and their planned spots after the stop as `placements`. An
 *    objective with several pickups gets one per leg, with its `legId`, so the leg is credited.
 *    A leg with an amount the owner typed in SCU HERE? (`context.entered`) is picked up exactly as
 *    CONFIRM would: that amount, with the leg's boxes making it up, whatever was ticked (none for 0).
 * 4. leg.setScu for each typed leg with the typed amount, and for each other leg whose amount was
 *    unknown and whose waiting boxes were all loaded here: the stop went as planned, so the planned
 *    amount is the leg's. After every pickup, because an amount re-estimates the objective's other legs.
 * 5. location.setCurrent and, in manual mode, the manual order without this stop's first visit.
 *
 * Deliveries come before pickups, as at the terminal: the boxes pulled at a stop are the ones aboard
 * on arrival. Pickups are ordered carriers first (lower base, then larger box), because the reducer
 * confirms a spot only when the boxes under it are already confirmed.
 *
 * `partial`: only a part of the stop is done (a GAME LOG CONFIRM, log/stopConfirm): the unticked loads
 * are still to come, so their pins stay (no 0.), and the stop is not finished (no 5.).
 */
export function stopCompleteCommands(
  step: HoldStep,
  stop: PlanStop,
  checked: StopChecks,
  locationId: string,
  context: StopContext,
  options: { partial?: boolean } = {}
): Command[] {
  const commands = stopBatch(step, stop, checked, locationId, context, options)
  const batch = [...commands, ...settledCompletions(context.state, locationId, commands)]
  return context.visit ? withVisit(batch, context.visit, !options.partial) : batch
}

/**
 * The game-log completions a stop batch settles (Polish 2 §1), as quiet `log.completionHandled`, only when the
 * batch moves the whole of what they cover at this stop:
 * - a specific completion: its leg has nothing left to collect here (pickup), or its objective has nothing left
 *   aboard to deliver here (drop-off), after the batch, and the batch moved some of it;
 * - one that names the contract only, raised at this stop: no cargo of that contract on that side is left here.
 * A partial turn-in or a one-leg confirm leaves the others open.
 */
export function settledCompletions(state: AppState, locationId: string, batch: readonly Command[]): Command[] {
  const picked = new Map<string, number>()
  const pickedFor = new Map<string, number>()
  const delivered = new Map<string, number>()
  const typed = new Map<string, number>()
  const add = (m: Map<string, number>, k: string, n: number): void => void m.set(k, (m.get(k) ?? 0) + n)
  for (const cmd of batch) {
    if (cmd.type === 'leg.setScu' && cmd.scu !== null) typed.set(cmd.legId, cmd.scu)
    if (cmd.type !== 'cargo.pickedUp' && cmd.type !== 'cargo.delivered') continue
    const found = objectiveWithContract(state, cmd.objectiveId)
    if (!found) continue
    if (cmd.type === 'cargo.delivered') {
      add(delivered, cmd.objectiveId, cmd.scu)
      continue
    }
    const legId = cmd.legId ?? soleLeg(found.objective)?.id
    if (legId) add(picked, legId, cmd.scu)
    add(pickedFor, cmd.objectiveId, cmd.scu)
  }
  /** what is still to collect at a leg after the batch (a typed amount is the leg's) */
  const legLeft = (o: Objective, leg: PickupLeg): number => {
    const collected = state.collected[leg.id] ?? 0
    const moved = (state.aboard[o.id] ?? 0) + (state.delivered[o.id] ?? 0)
    const before = typed.has(leg.id) ? Math.max(0, typed.get(leg.id)! - collected) : (legsToCollect(o, state.collected, moved).find((t) => t.leg.id === leg.id)?.scu ?? 0)
    return Math.max(0, before - (picked.get(leg.id) ?? 0))
  }
  /** what of an objective is still aboard after the batch, to deliver at its destination */
  const aboardLeft = (o: Objective): number => (state.aboard[o.id] ?? 0) + (pickedFor.get(o.id) ?? 0) - (delivered.get(o.id) ?? 0)
  const objective = (id: string): Objective | null => objectiveWithContract(state, id)?.objective ?? null

  return Object.entries(state.logCompletions ?? {}).flatMap(([key, c]): Command[] => {
    const contract = state.contracts[c.missionId]
    if (c.handled || !contract) return []
    const parts = completionParts(state, c)
    let done: boolean
    if (parts) {
      done = parts.every((p) => {
        const o = objective(p.objectiveId)
        if (!o) return false
        if (c.side === 'dropoff') return o.destination === locationId && delivered.has(o.id) && aboardLeft(o) <= 0
        const leg = o.pickups.find((l) => l.id === p.legId)
        return leg !== undefined && leg.location === locationId && picked.has(leg.id) && legLeft(o, leg) === 0
      })
    } else {
      done =
        (c.stop ?? null) === locationId &&
        contract.objectives.every((o) =>
          c.side === 'dropoff' ? o.destination !== locationId || aboardLeft(o) <= 0 : o.pickups.every((l) => l.location !== locationId || legLeft(o, l) === 0)
        )
    }
    return done ? [{ type: 'log.completionHandled', origin: 'user', key, quiet: true }] : []
  })
}

const objectiveWithContract = (state: AppState, objectiveId: string): { contractId: string; objective: Objective } | null => {
  for (const c of Object.values(state.contracts)) {
    const o = c.objectives.find((x) => x.id === objectiveId)
    if (o) return { contractId: c.id, objective: o }
  }
  return null
}

function stopBatch(
  step: HoldStep,
  stop: PlanStop,
  checked: StopChecks,
  locationId: string,
  context: StopContext,
  options: { partial?: boolean }
): Command[] {
  const { state, hold } = context
  const entered = context.entered ?? {}
  const typedLegs = Object.keys(entered).flatMap((legId) => {
    const o = objectiveOfLeg(state, legId)
    return o ? [{ o: o.id, legId, scu: entered[legId]! }] : []
  })
  const typed = new Set(typedLegs.map((t) => t.legId))
  const boxOf = new Map(hold.boxes.map((b) => [b.id, b]))
  const known = (ids: string[], from: string[]): string[] => {
    const allowed = new Set(from)
    return [...new Set(ids)].filter((id) => allowed.has(id) && boxOf.has(id))
  }
  const pulled = known(checked.unload, step.unload.map((u) => u.boxId))
  // a typed leg's boxes are the ones making up its amount, whatever was ticked
  const loaded = known(checked.load, step.load).filter((id) => !typed.has(parseBoxId(id)?.legId ?? ''))
  const objectiveOf = (id: string): string => boxOf.get(id)!.objectiveId
  const sizeOf = (id: string): number => boxOf.get(id)!.size
  const touched = [...new Set([...pulled, ...loaded].map(objectiveOf))]
  const of = (ids: string[], o: string): string[] => ids.filter((id) => objectiveOf(id) === o)

  const commands: Command[] = []
  const confirmed = new Set(hold.current.map((p) => p.boxId))
  const settle = hold.initial.placements.filter((p) => boxOf.has(p.boxId) && !confirmed.has(p.boxId))
  if (settle.length > 0) commands.push({ type: 'box.placeConfirmed', origin: 'user', placements: settle })

  const totalOf = (objectiveId: string): number | null => objectiveIn(state, objectiveId)?.scuTotal ?? null
  const plannedAt = new Map(step.placements.map((p) => [p.boxId, p]))
  const pulledLevel = levelAt(hold.initial.placements, hold)
  const topDown = (a: string, b: string): number => pulledLevel(b) - pulledLevel(a) || sizeOf(a) - sizeOf(b)
  const unloadOrder = touched
    .map((o) => ({ o, ids: of(pulled, o).sort(topDown) }))
    .filter(({ ids }) => ids.length > 0)
    .sort((a, b) => topDown(a.ids[0]!, b.ids[0]!))
  for (const { o, ids: boxIds } of unloadOrder) {
    const scu = Math.min(sum(boxIds.map(sizeOf)), state.aboard[o] ?? 0)
    if (scu > 0) commands.push({ type: 'cargo.delivered', origin: 'user', objectiveId: o, scu, boxIds })
  }
  const carriersFirst = carriersFirstAt(step, hold)
  // an objective with several pickups is loaded leg by leg, so the reducer credits each leg
  const legsOf = (o: string): PickupLeg[] => objectiveIn(state, o)?.pickups ?? []
  interface LoadGroup {
    o: string
    legId: string | null
    ids: string[]
    /** the owner's typed amount, with the planned spots of `ids` */
    typed?: { scu: number; placements: BoxPlacement[] }
  }
  const ticked: LoadGroup[] = touched
    .flatMap((o) => {
      const ids = of(loaded, o)
      if (legsOf(o).length <= 1) return [{ o, legId: null as string | null, ids }]
      const legIds = [...new Set(ids.map((id) => parseBoxId(id)?.legId ?? null))]
      return legIds.map((legId) => ({ o, legId, ids: ids.filter((id) => (parseBoxId(id)?.legId ?? null) === legId) }))
    })
    .map((g) => ({ ...g, ids: g.ids.sort(carriersFirst) }))
    .filter(({ ids }) => ids.length > 0)
  const typedGroups: LoadGroup[] = typedLegs.map(({ o, legId, scu }) => {
    const { boxIds, placements } = legPickupBoxes(step, legId, scu, hold)
    return { o, legId, ids: boxIds, typed: { scu, placements } }
  })
  // carriers first; a typed leg with no boxes here comes after the others
  const loadOrder = [...ticked, ...typedGroups].sort((a, b) =>
    a.ids.length === 0 || b.ids.length === 0 ? Number(a.ids.length === 0) - Number(b.ids.length === 0) : carriersFirst(a.ids[0]!, b.ids[0]!)
  )
  const picked = new Map<string, number>()
  const legScu: Command[] = []
  for (const { o, legId, ids: boxIds, typed: own } of loadOrder) {
    if (legId !== null && own) {
      // the owner's amount, as CONFIRM sends it (0: nothing picked up, only the amount)
      if (own.scu > 0) {
        commands.push({ type: 'cargo.pickedUp', origin: 'user', objectiveId: o, legId, scu: own.scu, boxIds, placements: own.placements })
        picked.set(o, (picked.get(o) ?? 0) + own.scu)
      }
      legScu.push({ type: 'leg.setScu', origin: 'user', objectiveId: o, legId, scu: own.scu })
      continue
    }
    const total = totalOf(o)
    const left = total === null ? Infinity : Math.max(0, total - (state.aboard[o] ?? 0) - (state.delivered[o] ?? 0) - (picked.get(o) ?? 0))
    const scu = Math.min(sum(boxIds.map(sizeOf)), left)
    if (scu <= 0) continue
    picked.set(o, (picked.get(o) ?? 0) + scu)
    const placements = boxIds.flatMap((id) => (plannedAt.has(id) ? [plannedAt.get(id)!] : []))
    if (legId === null) {
      commands.push({ type: 'cargo.pickedUp', origin: 'user', objectiveId: o, scu, boxIds, placements })
      continue
    }
    commands.push({ type: 'cargo.pickedUp', origin: 'user', objectiveId: o, legId, scu, boxIds, placements })
    // a pickup whose amount was not known, loaded whole as planned: that is its amount
    const legs = legsOf(o)
    const leg = legs.find((l) => l.id === legId)
    const whole = hold.boxes.filter((b) => parseBoxId(b.id)?.legId === legId).every((b) => boxIds.includes(b.id))
    const amount = (state.collected[legId] ?? 0) + scu
    const others = legs.reduce((n, l) => (l.id === legId ? n : n + (entered[l.id] ?? l.scu ?? 0)), 0)
    if (leg && leg.scu === null && whole && total !== null && others + amount <= total) {
      legScu.push({ type: 'leg.setScu', origin: 'user', objectiveId: o, legId, scu: amount })
    }
  }
  // after every pickup: an amount re-estimates the objective's other legs, whose boxes must be re-keyed first
  commands.push(...legScu)

  // the pins of loads left behind (an AFTER LOADING move pins every load of the stop) go first, under the
  // ids the hold view shows: a stale pin would bind a later plan of those boxes
  const pickedIds = new Set(commands.flatMap((c) => (c.type === 'cargo.pickedUp' ? (c.boxIds ?? []) : [])))
  const stalePins = step.load.filter((id) => !pickedIds.has(id) && state.boxPins[id]?.boxId === id)
  if (options.partial) return commands
  if (stalePins.length > 0) commands.unshift({ type: 'box.release', origin: 'user', boxIds: stalePins })

  commands.push(...arriveCommands(state, locationId))
  return commands
}

/**
 * A stop at `locationId` is done: in manual mode, the order without its first visit. START is not moved here: the
 * visit's `stop.done` moves it only when the owner is at the stop now (SA-R1).
 */
export function arriveCommands(state: AppState, locationId: string): Command[] {
  const manualOrder = state.manualOrder
  if (manualOrder === null) return []
  const at = manualOrder.indexOf(locationId)
  const rest = at < 0 ? manualOrder : [...manualOrder.slice(0, at), ...manualOrder.slice(at + 1)]
  return [{ type: 'route.setManualOrder', origin: 'user', order: rest.length > 0 ? rest : null }]
}

/** Every box of the step checked: the stop went as planned. */
export const allChecked = (step: HoldStep): StopChecks => ({ unload: step.unload.map((u) => u.boxId), load: [...step.load] })

/**
 * SCU HERE? CONFIRM: the owner's amount at a pickup leg, as one batch. The pickup comes first and
 * credits the leg (`legId`), naming the leg's boxes this stop loads (those that make up `scu`, LOAD
 * HERE order) and their planned spots, so the reducer re-keys them onto the aboard ids with their
 * spots; then leg.setScu records the amount. 0 only records the amount (nothing to pick up).
 *
 * When the leg was the stop's last work (nothing else to load or unload there), CONFIRM completes the
 * stop (MP-R17): the batch is STOP COMPLETE's with only these boxes loaded (the boxes aboard settled
 * at their arrival spots first, then the pickup, then the arrival), with the owner's amount on the
 * pickup and leg.setScu right after the pickups.
 */
export function confirmLegCommands(
  step: HoldStep | undefined,
  leg: { objectiveId: string; legId: string },
  scu: number,
  context: StopContext & { stop: PlanStop }
): Command[] {
  const { objectiveId, legId } = leg
  const { state, hold, stop, visit } = context
  const done = step !== undefined && step.unload.length === 0 && step.load.every((id) => parseBoxId(id)?.legId === legId)
  // the stop's completion with only this leg, at the owner's amount
  if (done) return stopCompleteCommands(step, stop, { unload: [], load: [] }, stop.locationId, { state, hold, entered: { [legId]: scu }, ...(visit && { visit }) })
  const setScu: Command = { type: 'leg.setScu', origin: 'user', objectiveId, legId, scu }
  // NONE HERE (0) too goes through the visit: its run guard (SA-R31)
  if (scu <= 0) return visit ? withVisit([setScu], visit, false) : [setScu]
  const { boxIds, placements } = legPickupBoxes(step, legId, scu, hold)
  const batch: Command[] = [{ type: 'cargo.pickedUp', origin: 'user', objectiveId, legId, scu, boxIds, placements }, setScu]
  const all = [...batch, ...settledCompletions(state, stop.locationId, batch)]
  // work at the visit before it is finished: its record, not a stop of its own (SA-R2)
  return visit ? withVisit(all, visit, false) : all
}
