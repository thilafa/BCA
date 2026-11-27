import type { Location } from '@core/data/reference'
import type { BoxPlacement, ConcessionKind, HoldBox, HoldStep, HoldView, PlannerStep } from '@core/hold/types'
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
  return counts.has(null) ? [...named, entry(null, 'UNKNOWN DESTINATION')] : named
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

export interface HoldIssue {
  boxId: string
  kind: 'unplaced' | ConcessionKind
}

/** The hold on arrival at stop `i`: the initial hold for the first stop, else the hold stop i - 1 leaves. */
export const arrivalOf = (view: Pick<HoldView, 'initial' | 'steps'>, i: number): PlannerStep => (i === 0 ? view.initial : (view.steps[i - 1] ?? view.initial))

/** Boxes without a spot and concessions on arrival and after the stop, each box and kind once. */
export function holdIssues(arrival: PlannerStep, step: HoldStep): HoldIssue[] {
  const seen = new Set<string>()
  const out: HoldIssue[] = []
  const add = (boxId: string, kind: HoldIssue['kind']): void => {
    const key = `${boxId}|${kind}`
    if (seen.has(key)) return
    seen.add(key)
    out.push({ boxId, kind })
  }
  for (const s of [arrival, step]) s.unplaced.forEach((id) => add(id, 'unplaced'))
  for (const s of [arrival, step]) s.concessions.forEach((c) => add(c.boxId, c.kind))
  return out
}
