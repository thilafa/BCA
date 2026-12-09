// The STOP DONE panel of the Route screen (Polish 3). STOP DONE (and a GAME LOG line's CONFIRM) open it on the
// next stop: CONFIRM STOP records the stop as planned — an estimated pickup amount included, as the amount loaded:
// the owner accepts the plan's amount by confirming (this overrides ruling MP-R27) — and ADJUST SCU records what
// the owner enters per pickup leg and per drop. A leg whose amount was unknown gets the entered amount as SCU HERE?
// CONFIRM records it; any other row picks or pulls the boxes that make up its amount. One batch: UNDO reverts it.
// Pure: rows, summary, validation and the batch.
import type { Ship } from '../data/reference'
import type { LogHint } from '../log/stopConfirm'
import type { Command } from '../model/commands'
import { legAmounts, legsToCollect, soleLeg } from '../model/legs'
import type { AppState, Contract, Objective } from '../model/types'
import { allowedBoxSizes, maxBoxFor, parseBoxId } from './boxes'
import { nextStopIndex, type CargoLine, type PlanView } from './buildPlan'
import { allChecked, arriveCommands, boxesForScu, settledCompletions, stopCompleteCommands, type StopChecks } from './stopCommands'
import { stopVisit, withVisit } from './stopVisit'

export interface StopDoneContext {
  state: AppState
  plan: Pick<PlanView, 'stops' | 'nextStop' | 'hold'>
  ships: readonly Ship[]
}

export interface StopDoneOptions {
  /** a GAME LOG line: only its part, and its completions marked handled */
  scope?: LogHint | null
  /** ADJUST SCU: the owner's amounts by row key; absent: CONFIRM STOP (as planned) */
  values?: Readonly<Record<string, number>>
  /** SCU HERE? amounts typed on the Hold screen and not confirmed yet, by leg id: they stand in for the plan's */
  typed?: Readonly<Record<string, number>>
  /**
   * the plan stop to finish (default: the next stop). Another stop (a departure card's) has no hold step to tick: it
   * is recorded by amount (SA-R6)
   */
  index?: number
  /** the Hold's ticks (boxes really pulled and loaded); absent: every box of the stop, or of the GAME LOG part */
  checks?: StopChecks
  /**
   * a YOU LEFT card's work (row keys, as when it was raised): only these rows, and the visit finishes with them — work
   * added at the place since is a visit of its own (SA-R24)
   */
  only?: readonly string[]
}

/** the stop a STOP DONE option names: `index`, else the next stop; -1 without one */
const stopIndexOf = (plan: Pick<PlanView, 'stops' | 'nextStop'>, options: Pick<StopDoneOptions, 'index'>): number =>
  options.index !== undefined ? (plan.stops[options.index] ? options.index : -1) : nextStopIndex(plan)

/** one pickup leg or one drop of the next stop */
export interface StopDoneRow {
  /** `pick:<legId>` or `drop:<objectiveId>` */
  key: string
  side: 'pick' | 'drop'
  objectiveId: string
  /** a pickup's leg (the sole leg of a one-pickup objective); null for a drop */
  legId: string | null
  contractId: string
  title: string
  commodity: string
  /** SCU the plan moves here */
  planned: number
  /** the planned boxes' sizes here */
  boxes: number[]
  /** the planned amount is an estimate */
  estimated: boolean
  /** what CONFIRM STOP records: the typed SCU HERE? amount, else the plan's */
  initial: number
  /** the leg's amount was unknown: the entered amount becomes the leg's (leg.setScu, as SCU HERE? CONFIRM) */
  legAmount: boolean
  /** the most that can be entered */
  max: number
  /** what to say past `max` */
  maxText: string
  /** box sizes for the box-count mode, largest first */
  sizes: number[]
}

const objectiveIn = (state: AppState, objectiveId: string): { contract: Contract; objective: Objective } | null => {
  for (const contract of Object.values(state.contracts)) {
    const objective = contract.objectives.find((o) => o.id === objectiveId)
    if (objective) return { contract, objective }
  }
  return null
}

/**
 * A leg of a multi-pickup objective whose amount is not known yet (and where nothing was collected): what is planned
 * is an estimate or deduced. A one-pickup objective's leg holds the whole objective: its amount is known.
 */
function unknownLeg(state: AppState, o: Objective, legId: string): { estimated: boolean; max: number } | null {
  if (o.pickups.length <= 1) return null
  const i = o.pickups.findIndex((l) => l.id === legId)
  const leg = o.pickups[i]
  if (!leg || leg.scu !== null || (state.collected[leg.id] ?? 0) > 0) return null
  const moved = (state.aboard[o.id] ?? 0) + (state.delivered[o.id] ?? 0)
  const planned = legsToCollect(o, state.collected, moved).find((t) => t.leg.id === leg.id)
  const others = o.pickups.reduce((n, x) => (x.id === leg.id ? n : n + (x.scu ?? 0)), 0)
  return { estimated: legAmounts(o)[i]!.kind === 'estimated' || (planned?.trimmed ?? false), max: Math.max(0, Math.min(o.scuTotal - others, o.scuTotal - moved)) }
}

const inScope = (scope: LogHint | null | undefined, side: 'pick' | 'drop', line: CargoLine): boolean =>
  !scope ||
  ((scope.side === 'pickup') === (side === 'pick') &&
    scope.parts.some((p) => p.objectiveId === line.objectiveId && (side === 'drop' || (p.legId ?? null) === (line.legId ?? null))))

/** The stop's rows (the next stop's by default): its pickup legs, then its drops (in the plan's order); a GAME LOG line's part only. */
export function stopDoneRows(ctx: StopDoneContext, options: Pick<StopDoneOptions, 'scope' | 'typed' | 'index' | 'only'> = {}): StopDoneRow[] {
  const { state, plan, ships } = ctx
  const stop = plan.stops[stopIndexOf(plan, options)]
  if (!stop) return []
  const allowed = allowedBoxSizes(ships.find((s) => s.name === state.shipName) ?? null)
  const sizesFor = (contract: Contract): number[] => {
    const most = maxBoxFor(contract, allowed)
    return allowed.filter((s) => s <= most).sort((a, b) => b - a)
  }
  const rows: StopDoneRow[] = []
  for (const line of stop.picks) {
    const found = objectiveIn(state, line.objectiveId)
    if (!found || !inScope(options.scope, 'pick', line)) continue
    const { contract, objective } = found
    const legId = line.legId ?? soleLeg(objective)?.id ?? null
    if (legId === null) continue
    const unknown = unknownLeg(state, objective, legId)
    const typed = unknown ? options.typed?.[legId] : undefined
    rows.push({
      key: `pick:${legId}`,
      side: 'pick',
      objectiveId: objective.id,
      legId,
      contractId: contract.id,
      title: contract.title,
      commodity: objective.commodity,
      planned: line.scu,
      boxes: line.boxes,
      estimated: line.estimated || (unknown?.estimated ?? false),
      initial: typed ?? line.scu,
      legAmount: unknown !== null,
      max: unknown ? unknown.max : line.scu,
      maxText: unknown ? `MORE THAN THE ${unknown.max} SCU THIS LEG CAN HOLD (CONTRACT TOTAL ${objective.scuTotal} SCU)` : `MORE THAN THE ${line.scu} SCU PLANNED HERE`,
      sizes: sizesFor(contract)
    })
  }
  for (const line of stop.drops) {
    const found = objectiveIn(state, line.objectiveId)
    if (!found || !inScope(options.scope, 'drop', line)) continue
    const { contract, objective } = found
    rows.push({
      key: `drop:${objective.id}`,
      side: 'drop',
      objectiveId: objective.id,
      legId: null,
      contractId: contract.id,
      title: contract.title,
      commodity: objective.commodity,
      planned: line.scu,
      boxes: line.boxes,
      estimated: line.estimated,
      initial: line.scu,
      legAmount: false,
      max: line.scu,
      maxText: `MORE THAN THE ${line.scu} SCU PLANNED HERE`,
      sizes: sizesFor(contract)
    })
  }
  return options.only ? rows.filter((r) => options.only!.includes(r.key)) : rows
}

/** What CONFIRM STOP records, one line a side: `PICK 149 SCU · 7 BOX (EST)`, `DROP —`. */
export function stopDoneSummary(rows: readonly StopDoneRow[]): { pick: string; drop: string } {
  const side = (s: 'pick' | 'drop'): string => {
    const label = s === 'pick' ? 'PICK' : 'DROP'
    const here = rows.filter((r) => r.side === s)
    if (here.length === 0) return `${label} —`
    const scu = here.reduce((n, r) => n + r.initial, 0)
    // the planned boxes, unless a typed amount stands in for a plan's
    const asPlanned = here.every((r) => r.initial === r.planned)
    const boxes = asPlanned ? ` · ${here.reduce((n, r) => n + r.boxes.length, 0)} BOX` : ''
    const est = here.some((r) => r.estimated && r.initial === r.planned) ? ' (EST)' : ''
    return `${label} ${scu} SCU${boxes}${est}`
  }
  return { pick: side('pick'), drop: side('drop') }
}

/** box counts by size (SCU) → their SCU */
export const boxTotal = (counts: Readonly<Record<number, number>>): number =>
  Object.entries(counts).reduce((n, [size, count]) => n + Number(size) * count, 0)

/** a total as boxes, largest first (the box-count mode starts from the total) */
export function splitIntoBoxes(scu: number, sizes: readonly number[]): Record<number, number> {
  const out: Record<number, number> = {}
  let left = Math.max(0, Math.floor(scu))
  for (const size of [...sizes].sort((a, b) => b - a)) {
    const n = Math.floor(left / size)
    if (n > 0) out[size] = n
    left -= n * size
  }
  return out
}

/** some of `boxes` add up to exactly `scu` */
const makes = (boxes: readonly number[], scu: number): boolean => {
  let reach = new Set([0])
  for (const b of boxes) reach = new Set([...reach, ...[...reach].map((s) => s + b)])
  return reach.has(scu)
}

/** what is wrong with an entered amount, in plain words; null when it can be recorded */
export function stopDoneProblem(row: StopDoneRow, scu: number): string | null {
  if (!Number.isInteger(scu) || scu < 0) return 'ENTER WHOLE SCU'
  if (scu > row.max) return row.maxText
  // a known amount moves real boxes: some of the planned ones must make it up
  if (!row.legAmount && !makes(row.boxes, scu)) return `NO BOXES HERE MAKE ${scu} SCU (${row.boxes.join(' + ')})`
  return null
}

const without = (ids: string[], drop: ReadonlySet<string>): string[] => ids.filter((id) => !drop.has(id))

/**
 * A row recorded by amount, from the plan's cargo line, when the hold has no boxes for it (no ship selected, boxes
 * not placed, no hold step): a drop delivers its amount (its cargo first recorded aboard when the state has less
 * aboard, e.g. a log contract whose pickup was never recorded), a pickup picks its amount up with no boxes or
 * placements (on its leg for a multi-pickup objective), and a leg whose amount was unknown gets it (leg.setScu).
 */
function byAmount(state: AppState, rows: { row: StopDoneRow; value: number }[], next = true): Command[] {
  const drops: Command[] = []
  const picks: Command[] = []
  const legScu: Command[] = []
  for (const { row: r, value } of rows) {
    if (value <= 0) {
      if (r.side === 'pick' && r.legAmount && r.legId !== null) legScu.push({ type: 'leg.setScu', origin: 'user', objectiveId: r.objectiveId, legId: r.legId, scu: value })
      continue
    }
    if (r.side === 'drop') {
      const aboard = state.aboard[r.objectiveId] ?? 0
      // a stop that is not next never puts cargo aboard (SA-R15): only what is aboard now is delivered there
      if (!next) {
        const scu = Math.min(aboard, value)
        if (scu > 0) drops.push({ type: 'cargo.delivered', origin: 'user', objectiveId: r.objectiveId, scu })
        continue
      }
      if (aboard < value) drops.push({ type: 'cargo.setAboard', origin: 'user', objectiveId: r.objectiveId, scu: value })
      drops.push({ type: 'cargo.delivered', origin: 'user', objectiveId: r.objectiveId, scu: value })
      continue
    }
    const multi = (objectiveIn(state, r.objectiveId)?.objective.pickups.length ?? 0) > 1
    picks.push({ type: 'cargo.pickedUp', origin: 'user', objectiveId: r.objectiveId, scu: value, ...(multi && r.legId !== null ? { legId: r.legId } : {}) })
    if (r.legAmount && r.legId !== null) legScu.push({ type: 'leg.setScu', origin: 'user', objectiveId: r.objectiveId, legId: r.legId, scu: value })
  }
  // deliveries before pickups, as at the terminal; leg amounts after every pickup
  return [...drops, ...picks, ...legScu]
}

/** a completion the stop batch settles (settledCompletions): quiet, recomputed once every cargo command is in */
const isSettled = (c: Command): boolean => c.type === 'log.completionHandled' && c.quiet === true

/**
 * The batch for CONFIRM STOP (no `values`) or CONFIRM & NEXT (`values` by row key). Every box of the stop (or of
 * the GAME LOG line's part) is ticked as planned; a row with an entered amount ticks the boxes that make it up, or,
 * for a leg whose amount was unknown, records the amount as SCU HERE? CONFIRM does. CONFIRM STOP records each
 * estimated leg at its planned (or typed) amount. A row the hold has no boxes for is recorded by amount from the
 * plan's cargo line (byAmount). The stop completes (STOP COMPLETE semantics: the manual order, and the visit's
 * `stop.done`) unless a GAME LOG part leaves other work there. The next stop is found by place as well as identity
 * (nextStopIndex): the client's plan is a JSON copy.
 *
 * One rule for every opener (SA-R5): Route, Hold (its ticks as `checks`), a GAME LOG line, AUTOMATIC, a departure
 * card (`index`, by amount). The cargo carries the stop visit and its work time, and a finished stop ends with
 * `stop.done` (SA-R2, SA-R4).
 */
export function stopDoneCommands(ctx: StopDoneContext, options: StopDoneOptions = {}): Command[] {
  const { state, plan } = ctx
  const index = stopIndexOf(plan, options)
  const stop = plan.stops[index]
  const scope = options.scope ?? null
  const handled: Command[] = scope ? scope.keys.map((key) => ({ type: 'log.completionHandled', origin: 'user', key })) : []
  if (!stop) return handled
  const visit = stopVisit(state, plan, index, scope?.keys ?? [])
  /** the visit named on the cargo, and `stop.done` when the stop is finished */
  const visited = (batch: Command[], whole: boolean): Command[] => (visit ? withVisit(batch, visit, whole) : batch)
  const rows = stopDoneRows(ctx, { ...options, index })
  const valueOf = (r: StopDoneRow): number => options.values?.[r.key] ?? r.initial
  // only the next stop has a hold step to tick: another one's boxes are not where its step says yet (SA-R6)
  const step = index === nextStopIndex(plan) ? plan.hold.steps[index] : undefined
  /** this line's own completions come first (`handled`); the batch's settling of them is dropped */
  const withScope = (batch: Command[]): Command[] => {
    if (!scope) return batch
    const mine = new Set(scope.keys)
    return [...handled, ...batch.filter((c) => !(c.type === 'log.completionHandled' && mine.has(c.key)))]
  }
  if (!step) {
    // no hold step at all: the whole part by amount; the stop is done when the part is all it has
    const whole = !scope || options.only !== undefined || rows.length === stopDoneRows(ctx, { typed: options.typed, index }).length
    const core = [...byAmount(state, rows.map((row) => ({ row, value: valueOf(row) })), index === nextStopIndex(plan)), ...(whole ? arriveCommands(state, stop.locationId) : [])]
    return visited(withScope([...core, ...settledCompletions(state, stop.locationId, core)]), whole)
  }
  const all = allChecked(step)
  const rowOfBox = (id: string): string | null => {
    const parsed = parseBoxId(id)
    return parsed ? (parsed.legId !== null ? `pick:${parsed.legId}` : null) : null
  }
  const keys = new Set(rows.map((r) => r.key))
  // the boxes each row stands for: a leg's loads (waiting boxes carry their leg), an objective's pulls
  const loadsOf = (r: StopDoneRow): string[] =>
    step.load.filter((id) => rowOfBox(id) === r.key || (rowOfBox(id) === null && parseBoxId(id)?.objectiveId === r.objectiveId))
  const pullsOf = (r: StopDoneRow): string[] => step.unload.map((u) => u.boxId).filter((id) => parseBoxId(id)?.objectiveId === r.objectiveId)
  const scoped: StopChecks = scope || options.only
    ? {
        load: rows.filter((r) => r.side === 'pick').flatMap(loadsOf),
        unload: rows.filter((r) => r.side === 'drop').flatMap(pullsOf)
      }
    : all
  const whole = options.only !== undefined || (scoped.load.length === all.load.length && scoped.unload.length === all.unload.length)
  // the Hold's ticks stand for the boxes really moved (STOP COMPLETE): an unticked box stays where it was
  const ticks = options.checks ?? null
  const checks: StopChecks = ticks
    ? { load: scoped.load.filter((id) => ticks.load.includes(id)), unload: scoped.unload.filter((id) => ticks.unload.includes(id)) }
    : { load: [...scoped.load], unload: [...scoped.unload] }
  const sizeOf = new Map(plan.hold.boxes.map((b) => [b.id, b.size]))
  const entered: Record<string, number> = {}
  // rows the hold step has no boxes for (no ship, unplaced): recorded by amount
  const unboxed: { row: StopDoneRow; value: number }[] = []
  for (const r of rows) {
    if (!keys.has(r.key)) continue
    const value = options.values?.[r.key]
    if (r.legAmount && r.legId !== null) {
      // CONFIRM STOP: an estimate (or a typed amount) is recorded as the amount loaded; a deduced amount as planned
      // (with no boxes here, by amount: stopBatch only records a leg it loads boxes of, or a typed one)
      if (value !== undefined) entered[r.legId] = value
      // SA-R27: with the Hold's ticks the boxes ticked are what came aboard: stopBatch picks them and records the leg's
      // amount only when every box of it was ticked. A typed SCU HERE? amount stays the owner's explicit override
      else if (ticks && loadsOf(r).length > 0 && options.typed?.[r.legId] === undefined) continue
      else if (r.estimated || r.initial !== r.planned || loadsOf(r).length === 0) entered[r.legId] = r.initial
      continue
    }
    const ids = r.side === 'pick' ? loadsOf(r) : pullsOf(r)
    if (ids.length === 0) {
      unboxed.push({ row: r, value: valueOf(r) })
      continue
    }
    if (ticks || value === undefined || value === r.planned) continue
    const chosen = boxesForScu(ids.map((id) => ({ id, size: sizeOf.get(id) ?? 0 })), value)
    const off = new Set(ids)
    if (r.side === 'pick') checks.load = [...without(checks.load, off), ...chosen]
    else checks.unload = [...without(checks.unload, off), ...chosen]
  }
  const batch = stopCompleteCommands(step, stop, checks, stop.locationId, { state, hold: plan.hold, entered }, { partial: !whole })
  if (unboxed.length === 0) return visited(withScope(batch), whole)
  // the unboxed rows by amount, after the boxed cargo and before the manual order moves on; then what the whole batch
  // settles
  const core = batch.filter((c) => !isSettled(c))
  const arrive = core.findIndex((c) => c.type === 'route.setManualOrder')
  const at = arrive < 0 ? core.length : arrive
  const full = [...core.slice(0, at), ...byAmount(state, unboxed), ...core.slice(at)]
  return visited(withScope([...full, ...settledCompletions(state, stop.locationId, full)]), whole)
}

/**
 * What the Hold's ticks amount to per row (the FINISH check's summary on the Hold): a row's ticked boxes' SCU; a row
 * the step has no boxes for keeps its planned amount.
 */
export function valuesFromChecks(rows: readonly StopDoneRow[], plan: Pick<PlanView, 'hold'>, index: number, checks: StopChecks, typed: Readonly<Record<string, number>> = {}): Record<string, number> {
  const step = plan.hold.steps[index]
  const size = new Map(plan.hold.boxes.map((b) => [b.id, b.size]))
  const out: Record<string, number> = {}
  for (const r of rows) {
    // an estimated leg follows the ticks too (SA-R27), unless the owner typed its amount (that amount stands)
    if (!step || (r.legId !== null && typed[r.legId] !== undefined)) continue
    const listed =
      r.side === 'pick'
        ? step.load.filter((id) => parseBoxId(id)?.legId === r.legId || (parseBoxId(id)?.legId === null && parseBoxId(id)?.objectiveId === r.objectiveId))
        : step.unload.map((u) => u.boxId).filter((id) => parseBoxId(id)?.objectiveId === r.objectiveId)
    if (listed.length === 0) continue
    const ticked = r.side === 'pick' ? checks.load : checks.unload
    out[r.key] = listed.filter((id) => ticked.includes(id)).reduce((n, id) => n + (size.get(id) ?? 0), 0)
  }
  return out
}
