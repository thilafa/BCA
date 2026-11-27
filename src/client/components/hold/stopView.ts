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

/** One destination of the hold legend: its letter, its color key (null = destination unknown) and name. */
export interface LegendEntry {
  key: string | null
  /** the destination's drop letter (dropGroups), `?` when it has none */
  letter: string
  name: string
  /** the stop shown */
  here: boolean
}

/** A key per destination of the boxes on view, in letter (drop) order; unknown and unlettered ones last. */
export function holdLegend(
  placements: BoxPlacement[],
  boxes: HoldBox[],
  locationById: Map<string, Location>,
  hereId: string,
  letters: ReadonlyMap<string, string>
): LegendEntry[] {
  const byId = new Map(boxes.map((b) => [b.id, b]))
  const keys = new Set(placements.map((p) => byId.get(p.boxId)?.destId ?? null))
  const rank = new Map([...letters.keys()].map((id, i) => [id, i]))
  const at = (key: string): number => rank.get(key) ?? rank.size
  const named: LegendEntry[] = [...keys]
    .filter((k): k is string => k !== null)
    .map((key) => ({ key, letter: letters.get(key) ?? UNKNOWN_LETTER, name: locationById.get(key)?.name ?? key, here: key === hereId }))
    .sort((a, b) => at(a.key) - at(b.key) || a.name.localeCompare(b.name))
  return keys.has(null) ? [...named, { key: null, letter: UNKNOWN_LETTER, name: 'UNKNOWN DESTINATION', here: false }] : named
}

export const scuOf = (boxes: { size: number }[]): number => boxes.reduce((a, b) => a + b.size, 0)

/** Every SCU amount whole boxes can add up to (subset sums), ascending, 0 included. */
export function achievableScu(boxes: { size: number }[]): number[] {
  let sums = new Set([0])
  for (const b of boxes) sums = new Set([...sums, ...[...sums].map((s) => s + b.size)])
  return [...sums].sort((a, b) => a - b)
}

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
