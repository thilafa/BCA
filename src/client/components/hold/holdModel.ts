import type { BoxPlacement, HoldStep, HoldView } from '@core/hold/types'
import type { Command } from '@core/model/commands'
import type { AppState } from '@core/model/types'
import { boxSegments } from '@core/plan/boxes'
import type { PlanStop } from '@core/plan/buildPlan'

/** Box ids the owner ticked at a stop: boxes really pulled out (`unload`) and really loaded (`load`). */
export interface StopChecks {
  unload: string[]
  load: string[]
}

/**
 * What stopCompleteCommands reads besides the stop: the app state (counts, objective totals, stored
 * placements, manual order) and, from the route hold view, every objective's box sizes and the
 * confirmed placements of the boxes aboard before the stop (`current` — right for the next stop,
 * the only one the owner completes).
 */
export interface StopContext {
  state: AppState
  hold: Pick<HoldView, 'boxSizes' | 'current'>
}

/** `${objectiveId}#${k}` split; null when it is not in that form */
function parseBoxId(id: string): { objectiveId: string; index: number } | null {
  const at = id.lastIndexOf('#')
  const index = Number(id.slice(at + 1))
  return at > 0 && Number.isInteger(index) && index >= 0 ? { objectiveId: id.slice(0, at), index } : null
}

const overlaps = (a: BoxPlacement, b: BoxPlacement): boolean =>
  a.bayId === b.bayId &&
  a.x < b.x + b.w && b.x < a.x + a.w &&
  a.y < b.y + b.h && b.y < a.y + a.h &&
  a.z < b.z + b.l && b.z < a.z + a.l

const sum = (xs: number[]): number => xs.reduce((a, b) => a + b, 0)

/** largest box first, then by box index */
const bySizeThenIndex = (a: { size: number; index: number }, b: { size: number; index: number }): number =>
  b.size - a.size || a.index - b.index

/**
 * One batch that completes a stop with what really happened: `checked` holds the box ids pulled
 * (from step.unload) and loaded (from step.load); unticked boxes stay where they were.
 *
 * Counts: cargo.delivered per objective with the checked unload boxes' SCU, cargo.pickedUp with the
 * checked load boxes' SCU, capped at what is aboard and what is left of the objective (a box off the
 * SCU boundary or rounded up carries less). Order as at the terminal: drops of cargo already aboard,
 * then pickups, then drops of objectives picked up here.
 *
 * Placements: box ids are positional (delivered = leading indices, then aboard, then waiting), but
 * the owner pulls boxes nearest the exit first, so the physical spots are re-keyed. For each
 * objective with a checked box, the physical spots are its confirmed placements not pulled here plus
 * the planned spots of its checked loads (a planned spot still taken by an unpulled box is skipped);
 * they go to the objective's new aboard-segment ids by box size, largest first, stable by old index.
 * Spots or ids left without a match are not confirmed (the next plan plans those boxes); a stored
 * placement of such an id is released, as it no longer stands for a physical box. One
 * box.placeConfirmed carries every re-keyed spot after the cargo commands, then location.setCurrent
 * and, in manual mode, the manual order without this stop's first visit.
 */
export function stopCompleteCommands(step: HoldStep, stop: PlanStop, checked: StopChecks, locationId: string, context: StopContext): Command[] {
  const { state, hold } = context
  const sizeOf = (id: string): number | undefined => {
    const p = parseBoxId(id)
    return p ? hold.boxSizes[p.objectiveId]?.[p.index] : undefined
  }
  const known = (ids: string[], from: string[]): string[] => {
    const allowed = new Set(from)
    return [...new Set(ids)].filter((id) => allowed.has(id) && sizeOf(id) !== undefined)
  }
  const pulled = known(checked.unload, step.unload.map((u) => u.boxId))
  const loaded = known(checked.load, step.load)
  const objectiveOf = (id: string): string => parseBoxId(id)!.objectiveId
  const touched = [...new Set([...pulled, ...loaded].map(objectiveOf))]
  const pickedHere = new Set(stop.picks.map((l) => l.objectiveId))

  // counts per objective
  const totalOf = (objectiveId: string): number | null => {
    for (const c of Object.values(state.contracts)) {
      const o = c.objectives.find((x) => x.id === objectiveId)
      if (o) return o.scuTotal
    }
    return null
  }
  const delivered = new Map<string, number>()
  const picked = new Map<string, number>()
  const after = new Map<string, { delivered: number; aboard: number }>()
  for (const o of touched) {
    const aboard = state.aboard[o] ?? 0
    const done = state.delivered[o] ?? 0
    const total = totalOf(o)
    const pickSum = sum(loaded.filter((id) => objectiveOf(id) === o).map((id) => sizeOf(id)!))
    const pick = total === null ? pickSum : Math.min(pickSum, Math.max(0, total - aboard - done))
    const dropSum = sum(pulled.filter((id) => objectiveOf(id) === o).map((id) => sizeOf(id)!))
    const drop = Math.min(dropSum, pickedHere.has(o) ? aboard + pick : aboard)
    picked.set(o, pick)
    delivered.set(o, drop)
    after.set(o, { delivered: done + drop, aboard: aboard + pick - drop })
  }
  const deliver = (o: string): Command[] => (delivered.get(o)! > 0 ? [{ type: 'cargo.delivered', origin: 'user', objectiveId: o, scu: delivered.get(o)! }] : [])
  const commands: Command[] = [
    ...touched.filter((o) => !pickedHere.has(o)).flatMap(deliver),
    ...touched.flatMap((o): Command[] => (picked.get(o)! > 0 ? [{ type: 'cargo.pickedUp', origin: 'user', objectiveId: o, scu: picked.get(o)! }] : [])),
    ...touched.filter((o) => pickedHere.has(o)).flatMap(deliver)
  ]

  // physical spots after the stop: unpulled confirmed boxes, then checked loads where the planned spot is free
  const touchedSet = new Set(touched)
  const pulledSet = new Set(pulled)
  const kept = hold.current.filter((p) => touchedSet.has(objectiveOf(p.boxId)) && !pulledSet.has(p.boxId))
  const occupied = [
    ...Object.values(state.boxPlacements).filter((p) => !touchedSet.has(parseBoxId(p.boxId)?.objectiveId ?? '')),
    ...kept
  ]
  const plannedAt = new Map(step.placements.map((p) => [p.boxId, p]))
  const landed: BoxPlacement[] = []
  for (const id of loaded) {
    const p = plannedAt.get(id)
    if (!p || [...occupied, ...landed].some((o) => overlaps(o, p))) continue
    landed.push(p)
  }

  // re-key each touched objective's spots onto its new aboard-segment ids
  const rekeyed: BoxPlacement[] = []
  const released: string[] = []
  for (const o of touched) {
    const sizes = hold.boxSizes[o]!
    const counts = after.get(o)!
    const [from, to] = boxSegments(sizes, counts.delivered, counts.aboard).aboard
    const spots = [...kept, ...landed]
      .filter((p) => objectiveOf(p.boxId) === o)
      .map((p) => ({ p, size: sizeOf(p.boxId)!, index: parseBoxId(p.boxId)!.index }))
      .sort(bySizeThenIndex)
    const ids = Array.from({ length: to - from }, (_, i) => ({ index: from + i, size: sizes[from + i]! })).sort(bySizeThenIndex)
    const given = new Set<number>()
    for (const spot of spots) {
      const id = ids.find((x) => x.size === spot.size && !given.has(x.index))
      if (!id) continue
      given.add(id.index)
      rekeyed.push({ ...spot.p, boxId: `${o}#${id.index}` })
    }
    for (const stored of Object.keys(state.boxPlacements)) {
      const p = parseBoxId(stored)
      if (p && p.objectiveId === o && p.index >= from && p.index < to && !given.has(p.index)) released.push(stored)
    }
  }
  if (released.length > 0) commands.push({ type: 'box.release', origin: 'user', boxIds: released })
  if (rekeyed.length > 0) commands.push({ type: 'box.placeConfirmed', origin: 'user', placements: rekeyed })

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
