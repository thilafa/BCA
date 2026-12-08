import type { Location } from '@core/data/reference'
import { blockedUnload, type BlockedUnload } from '@core/hold/blocked'
import { arrivalOf } from '@core/hold/stopWork'
import type { BoxPlacement, HoldBox, HoldStep, HoldView, PlannerStep, ShipHold } from '@core/hold/types'
import { codeOf, commodityKey } from '@core/model/commodityCodes'
import type { AppState } from '@core/model/types'
import { UNKNOWN_LETTER } from './dropGroups'

/** One box as the stop view lists it. */
export interface BoxInfo {
  id: string
  objectiveId: string
  contractId: string
  size: number
  commodity: string
  /** contract title */
  contract: string
  /** destination name; null when unknown */
  destination: string | null
  /** destination location id (its color key); null when unknown */
  destId: string | null
}

const objectiveOfId = (id: string): string => id.slice(0, Math.max(0, id.lastIndexOf('#')))

/** What a box is, from the route hold view; a box the view does not list still shows its id and size. */
export function boxInfo(id: string, view: Pick<HoldView, 'boxes' | 'boxSizes'>, state: AppState, locationById: Map<string, Location>): BoxInfo {
  const box = view.boxes.find((b) => b.id === id)
  if (!box) {
    const objectiveId = objectiveOfId(id)
    const size = view.boxSizes[objectiveId]?.[Number(id.slice(id.lastIndexOf('#') + 1))] ?? 0
    return { id, objectiveId, contractId: '', size, commodity: id, contract: '—', destination: null, destId: null }
  }
  return {
    id,
    objectiveId: box.objectiveId,
    contractId: box.contractId,
    size: box.size,
    commodity: box.commodity,
    contract: state.contracts[box.contractId]?.title ?? box.contractId,
    destination: box.destId === null ? null : (locationById.get(box.destId)?.name ?? box.destId),
    destId: box.destId
  }
}

/** how the legend (and a pad chip) names boxes whose destination is unknown */
export const UNKNOWN_DESTINATION = 'UNKNOWN DESTINATION'

/** One destination of the hold legend: its letter, its color key (null = destination unknown), name and boxes on view. */
export interface LegendEntry {
  key: string | null
  /** the destination's drop letter (dropGroups), `?` when it has none */
  letter: string
  name: string
  /** boxes on view going there */
  count: number
  /** the next drop-off of the boxes on view (nextDrop) */
  next: boolean
}

/**
 * A key per destination of the boxes on view, in letter (drop) order; unknown and unlettered ones last. `next`: the
 * destination of the next drop-off (nextDrop), marked; undefined marks none.
 */
export function holdLegend(
  placements: BoxPlacement[],
  boxes: HoldBox[],
  locationById: Map<string, Location>,
  letters: ReadonlyMap<string, string>,
  next?: string | null
): LegendEntry[] {
  const byId = new Map(boxes.map((b) => [b.id, b]))
  const counts = new Map<string | null, number>()
  for (const p of placements) {
    const key = byId.get(p.boxId)?.destId ?? null
    counts.set(key, (counts.get(key) ?? 0) + 1)
  }
  const rank = new Map([...letters.keys()].map((id, i) => [id, i]))
  const at = (key: string): number => rank.get(key) ?? rank.size
  const entry = (key: string | null, name: string): LegendEntry => ({
    key,
    letter: key === null ? UNKNOWN_LETTER : (letters.get(key) ?? UNKNOWN_LETTER),
    name,
    count: counts.get(key) ?? 0,
    next: next !== undefined && key === next
  })
  const named = [...counts.keys()]
    .filter((k): k is string => k !== null)
    .map((key) => entry(key, locationById.get(key)?.name ?? key))
    .sort((a, b) => at(a.key!) - at(b.key!) || a.name.localeCompare(b.name))
  return counts.has(null) ? [...named, entry(null, UNKNOWN_DESTINATION)] : named
}

/** One commodity of the cargo chips: its key (`commodityKey`; empty: unknown cargo), mark, name and boxes on view. */
export interface CargoEntry {
  key: string
  /** its 2-character cargo mark; `??` without one */
  mark: string
  name: string
  /** SCU of its boxes on view */
  scu: number
  /** its boxes on view */
  count: number
}

export const UNKNOWN_CARGO = 'UNKNOWN CARGO'

/**
 * An entry per commodity of the boxes on view, in the order the marks were handed out (`codes`, from commodityCodes);
 * a commodity without a mark after them, by name, and last the boxes the view does not list or whose commodity has
 * no name, as UNKNOWN CARGO.
 */
export function holdCargo(placements: BoxPlacement[], boxes: HoldBox[], codes: ReadonlyMap<string, string>): CargoEntry[] {
  const byId = new Map(boxes.map((b) => [b.id, b]))
  const entries = new Map<string, CargoEntry>()
  for (const p of placements) {
    const box = byId.get(p.boxId)
    const key = box ? commodityKey(box.commodity) : ''
    const entry = entries.get(key) ?? { key, mark: codeOf(codes, key), name: key === '' ? UNKNOWN_CARGO : box!.commodity.trim(), scu: 0, count: 0 }
    // a box the view does not list: its drawn volume is its size
    entry.scu += box?.size ?? p.w * p.l * p.h
    entry.count += 1
    entries.set(key, entry)
  }
  const rank = new Map([...codes.keys()].map((key, i) => [key, i]))
  const at = (e: CargoEntry): number => (e.key === '' ? rank.size + 1 : (rank.get(e.key) ?? rank.size))
  return [...entries.values()].sort((a, b) => at(a) - at(b) || a.name.localeCompare(b.name))
}

/**
 * The next drop-off of the boxes on view: the location of the first stop, from stop `from` on, that unloads one of
 * them (stops and steps run in step); undefined when the route unloads none of them.
 */
export function nextDrop(
  stops: readonly { locationId: string }[],
  steps: readonly Pick<HoldStep, 'unload'>[],
  from: number,
  shown: ReadonlySet<string>
): string | undefined {
  for (let i = from; i < steps.length; i++) if (steps[i]!.unload.some((u) => shown.has(u.boxId))) return stops[i]?.locationId
  return undefined
}

export const scuOf = (boxes: { size: number }[]): number => boxes.reduce((a, b) => a + b.size, 0)

/** Every SCU amount whole boxes can add up to (subset sums), ascending, 0 included. */
export function achievableScu(boxes: { size: number }[]): number[] {
  let sums = new Set([0])
  for (const b of boxes) sums = new Set([...sums, ...[...sums].map((s) => s + b.size)])
  return [...sums].sort((a, b) => a - b)
}

export { boxesForScu } from '@core/plan/stopCommands'

export { arrivalOf } from '@core/hold/stopWork'

/** Boxes without a spot on arrival or after the stop, each once (arrival first). */
export function unplacedOf(arrival: Pick<PlannerStep, 'unplaced'>, step: Pick<HoldStep, 'unplaced'>): string[] {
  return [...new Set([...arrival.unplaced, ...step.unplaced])]
}

/** A stop whose unload is really blocked (blockedUnload), by its index in the route. */
export interface BlockedStop extends BlockedUnload {
  stopIndex: number
}

/**
 * The stops from `from` on whose deliveries cannot physically come out of the hold as it arrives there (arrivalOf):
 * one entry per such stop, never a box per line (HWC-R1). A seat-time concession (peel, flank, dig) is not a block;
 * a box the owner moved by hand is never singled out, but an unload it really blocks is still stated for its stop
 * (HWC-R2). None without a ship.
 */
export function blockedStops(hold: ShipHold | null, view: Pick<HoldView, 'initial' | 'steps'>, from: number): BlockedStop[] {
  if (!hold) return []
  const out: BlockedStop[] = []
  for (let i = Math.max(0, from); i < view.steps.length; i++) {
    const step = view.steps[i]!
    const got = blockedUnload(hold, arrivalOf(view, i).placements, step.unload.map((u) => u.boxId))
    if (got) out.push({ stopIndex: i, ...got })
  }
  return out
}
