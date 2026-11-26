import { baseLevel } from '@core/hold/support'
import type { BoxPlacement, HoldStep, HoldView } from '@core/hold/types'
import type { Command } from '@core/model/commands'
import type { AppState } from '@core/model/types'
import type { PlanStop } from '@core/plan/buildPlan'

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
}

const sum = (xs: number[]): number => xs.reduce((a, b) => a + b, 0)

/**
 * One batch that completes a stop with what really happened: `checked` holds the box ids pulled
 * (from step.unload) and loaded (from step.load); unticked boxes stay where they were. Every box id
 * in the batch is the id the hold view shows (the state before the batch): the reducer re-keys
 * confirmed spots onto the new positional ids itself (model/boxIdentity).
 *
 * 1. box.placeConfirmed for the boxes aboard that had no confirmed spot yet, at the spot the hold
 *    view shows on arrival (`initial`), so after a stop every box aboard is confirmed. Boxes pulled
 *    here are included (the delivery then removes them): a kept box may rest on one; the reducer
 *    then unconfirms a kept box whose carrier was pulled (it is placed again by the next plan).
 * 2. cargo.delivered per objective with the checked unload boxes' SCU (capped at what is aboard)
 *    and those boxes as `boxIds`, so the reducer removes exactly them. Top-down: the objective whose
 *    boxes sit highest first, so a passenger leaves before the carrier under it.
 * 3. cargo.pickedUp per objective with the checked load boxes' SCU (capped at what is left of the
 *    objective), those boxes as `boxIds` and their planned spots after the stop as `placements`.
 * 4. location.setCurrent and, in manual mode, the manual order without this stop's first visit.
 *
 * Deliveries come before pickups, as at the terminal: the boxes pulled at a stop are the ones aboard
 * on arrival. Pickups are ordered carriers first (lower base, then larger box), because the reducer
 * confirms a spot only when the boxes under it are already confirmed.
 */
export function stopCompleteCommands(step: HoldStep, stop: PlanStop, checked: StopChecks, locationId: string, context: StopContext): Command[] {
  const { state, hold } = context
  const boxOf = new Map(hold.boxes.map((b) => [b.id, b]))
  const known = (ids: string[], from: string[]): string[] => {
    const allowed = new Set(from)
    return [...new Set(ids)].filter((id) => allowed.has(id) && boxOf.has(id))
  }
  const pulled = known(checked.unload, step.unload.map((u) => u.boxId))
  const loaded = known(checked.load, step.load)
  const objectiveOf = (id: string): string => boxOf.get(id)!.objectiveId
  const sizeOf = (id: string): number => boxOf.get(id)!.size
  const touched = [...new Set([...pulled, ...loaded].map(objectiveOf))]
  const of = (ids: string[], o: string): string[] => ids.filter((id) => objectiveOf(id) === o)

  const commands: Command[] = []
  const confirmed = new Set(hold.current.map((p) => p.boxId))
  const settle = hold.initial.placements.filter((p) => boxOf.has(p.boxId) && !confirmed.has(p.boxId))
  if (settle.length > 0) commands.push({ type: 'box.placeConfirmed', origin: 'user', placements: settle })

  const totalOf = (objectiveId: string): number | null => {
    for (const c of Object.values(state.contracts)) {
      const o = c.objectives.find((x) => x.id === objectiveId)
      if (o) return o.scuTotal
    }
    return null
  }
  const plannedAt = new Map(step.placements.map((p) => [p.boxId, p]))
  const sitsAt = new Map(hold.initial.placements.map((p) => [p.boxId, p]))
  const bays = new Map((hold.hold?.bays ?? []).map((b) => [b.id, b]))
  const levelAt = (spots: Map<string, BoxPlacement>) => (id: string): number => {
    const p = spots.get(id)
    const bay = p ? bays.get(p.bayId) : undefined
    return p && bay ? baseLevel(bay, p) : 0
  }
  const pulledLevel = levelAt(sitsAt)
  const topDown = (a: string, b: string): number => pulledLevel(b) - pulledLevel(a) || sizeOf(a) - sizeOf(b)
  const unloadOrder = touched
    .map((o) => ({ o, ids: of(pulled, o).sort(topDown) }))
    .filter(({ ids }) => ids.length > 0)
    .sort((a, b) => topDown(a.ids[0]!, b.ids[0]!))
  for (const { o, ids: boxIds } of unloadOrder) {
    const scu = Math.min(sum(boxIds.map(sizeOf)), state.aboard[o] ?? 0)
    if (scu > 0) commands.push({ type: 'cargo.delivered', origin: 'user', objectiveId: o, scu, boxIds })
  }
  const loadLevel = levelAt(plannedAt)
  const carriersFirst = (a: string, b: string): number => loadLevel(a) - loadLevel(b) || sizeOf(b) - sizeOf(a)
  const loadOrder = touched
    .map((o) => ({ o, ids: of(loaded, o).sort(carriersFirst) }))
    .filter(({ ids }) => ids.length > 0)
    .sort((a, b) => carriersFirst(a.ids[0]!, b.ids[0]!))
  for (const { o, ids: boxIds } of loadOrder) {
    const total = totalOf(o)
    const left = total === null ? Infinity : Math.max(0, total - (state.aboard[o] ?? 0) - (state.delivered[o] ?? 0))
    const scu = Math.min(sum(boxIds.map(sizeOf)), left)
    if (scu <= 0) continue
    const placements = boxIds.flatMap((id) => (plannedAt.has(id) ? [plannedAt.get(id)!] : []))
    commands.push({ type: 'cargo.pickedUp', origin: 'user', objectiveId: o, scu, boxIds, placements })
  }

  commands.push({ type: 'location.setCurrent', origin: 'user', id: locationId })
  const manualOrder = state.manualOrder
  if (manualOrder !== null) {
    const at = manualOrder.indexOf(locationId)
    const rest = at < 0 ? manualOrder : [...manualOrder.slice(0, at), ...manualOrder.slice(at + 1)]
    commands.push({ type: 'route.setManualOrder', origin: 'user', order: rest.length > 0 ? rest : null })
  }
  return commands
}

/** Every box of the step checked: the stop went as planned. */
export const allChecked = (step: HoldStep): StopChecks => ({ unload: step.unload.map((u) => u.boxId), load: [...step.load] })
