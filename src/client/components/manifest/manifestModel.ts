import type { Location } from '@core/data/reference'
import type { AppState, Contract, Objective } from '@core/model/types'
import type { CargoLine, PlanView } from '@core/plan/buildPlan'

/** Sentinel group key for objectives whose destination is not a known location. */
export const UNMATCHED = 'UNMATCHED'

export interface ObjectiveRow {
  contract: Contract
  objective: Objective
  /** conflict paths on this objective or on its contract, as `field` names */
  conflictFields: Set<string>
  /** the pickup is not matched to a known location */
  pickupUnmatched: boolean
  destinationUnmatched: boolean
}

export interface DestinationGroup {
  /** location id, or UNMATCHED */
  key: string
  rows: ObjectiveRow[]
  contractCount: number
  scu: number
}

const DEST_COLORS = 5

/** Deterministic destination color index (1..5) from a location id. */
export function destinationColor(locationId: string): number {
  let h = 0
  for (const ch of locationId) h = (h * 31 + ch.charCodeAt(0)) >>> 0
  return (h % DEST_COLORS) + 1
}

export const activeContracts = (state: AppState): Contract[] => Object.values(state.contracts).filter((c) => c.status === 'active')

/** Splits a conflict path into its owner objective id (null for a contract field) and field name. */
export function parseConflictPath(path: string): { objectiveId: string | null; field: string } {
  if (!path.startsWith('objectives.')) return { objectiveId: null, field: path }
  const rest = path.slice('objectives.'.length)
  const cut = rest.lastIndexOf('.')
  return { objectiveId: rest.slice(0, cut), field: rest.slice(cut + 1) }
}

export function groupByDestination(contracts: Contract[], plan: PlanView): DestinationGroup[] {
  const unmatched = new Set(plan.unmatched.map((u) => `${u.objectiveId}:${u.field}`))
  const groups = new Map<string, ObjectiveRow[]>()
  for (const contract of contracts) {
    const contractLevel = contract.conflicts.filter((c) => parseConflictPath(c.path).objectiveId === null)
    for (const objective of contract.objectives) {
      const conflictFields = new Set<string>(contractLevel.map((c) => c.path))
      for (const c of contract.conflicts) {
        const p = parseConflictPath(c.path)
        if (p.objectiveId === objective.id) conflictFields.add(p.field)
      }
      const destinationUnmatched = objective.destination === null || unmatched.has(`${objective.id}:destination`)
      const row: ObjectiveRow = {
        contract,
        objective,
        conflictFields,
        destinationUnmatched,
        pickupUnmatched: objective.pickup === null || unmatched.has(`${objective.id}:pickup`)
      }
      const key = destinationUnmatched ? UNMATCHED : (objective.destination as string)
      groups.set(key, [...(groups.get(key) ?? []), row])
    }
  }
  const result = [...groups].map(([key, rows]) => ({
    key,
    rows,
    contractCount: new Set(rows.map((r) => r.contract.id)).size,
    scu: rows.reduce((a, r) => a + r.objective.scuTotal, 0)
  }))
  // UNMATCHED first, then by destination id for a stable order
  return result.sort((a, b) => (a.key === UNMATCHED ? -1 : b.key === UNMATCHED ? 1 : a.key.localeCompare(b.key)))
}

/** Boxes per objective: pickup lines when the plan picks it up, otherwise the aboard cargo's drop lines. */
export function boxesByObjective(plan: PlanView): Map<string, number[]> {
  const picked = new Map<string, number[]>()
  const add = (map: Map<string, number[]>, l: CargoLine): void => {
    map.set(l.objectiveId, [...(map.get(l.objectiveId) ?? []), ...l.boxes])
  }
  for (const s of plan.stops) for (const l of s.picks) add(picked, l)
  const aboard = new Map<string, number[]>()
  for (const s of plan.stops) for (const l of s.drops) if (!picked.has(l.objectiveId)) add(aboard, l)
  return new Map([...picked, ...aboard])
}

/** "4×16 2×8": count × size, largest size first. */
export function formatBoxes(boxes: number[]): string[] {
  const counts = new Map<number, number>()
  for (const b of boxes) counts.set(b, (counts.get(b) ?? 0) + 1)
  return [...counts].sort((a, b) => b[0] - a[0]).map(([size, n]) => `${n}×${size}`)
}

export interface RunSummary {
  reward: number | null
  stops: number
  gm: number
  boxes: number
}

export function summarize(contracts: Contract[], plan: PlanView): RunSummary {
  const rewards = contracts.map((c) => c.reward).filter((r): r is number => r !== null)
  let boxes = 0
  for (const list of boxesByObjective(plan).values()) boxes += list.length
  return {
    reward: rewards.length ? rewards.reduce((a, b) => a + b, 0) : null,
    stops: plan.stopCount,
    gm: plan.travelGm,
    boxes
  }
}

export interface LoadSegment {
  /** destination location id, or UNMATCHED */
  key: string
  scu: number
}

/** What is in the hold after the next stop, split by the destination it is bound for. */
export function holdSegments(state: AppState, plan: PlanView): LoadSegment[] {
  const next = plan.nextStop
  if (!next) return []
  let upTo = plan.stops.indexOf(next)
  if (upTo < 0) upTo = Math.max(0, plan.stops.findIndex((s) => s.locationId === next.locationId))
  const hold = new Map<string, number>(Object.entries(state.aboard))
  for (const s of plan.stops.slice(0, upTo + 1)) {
    for (const l of s.picks) hold.set(l.objectiveId, (hold.get(l.objectiveId) ?? 0) + l.scu)
    for (const l of s.drops) hold.set(l.objectiveId, (hold.get(l.objectiveId) ?? 0) - l.scu)
  }
  const destOf = new Map<string, string>()
  for (const c of Object.values(state.contracts))
    for (const o of c.objectives) destOf.set(o.id, o.destination ?? UNMATCHED)
  const byDest = new Map<string, number>()
  for (const [id, scu] of hold) {
    if (scu <= 0) continue
    const key = destOf.get(id) ?? UNMATCHED
    byDest.set(key, (byDest.get(key) ?? 0) + scu)
  }
  return [...byDest].map(([key, scu]) => ({ key, scu })).sort((a, b) => a.key.localeCompare(b.key))
}

const words = (s: string): Set<string> =>
  new Set(
    s
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, ' ')
      .split(' ')
      .filter(Boolean)
  )

/** Up to `limit` locations whose name shares the most words with `raw` (best first, at least one shared word). */
export function suggestLocations(raw: string, locations: Location[], limit = 3): Location[] {
  const target = words(raw)
  return locations
    .map((l) => ({ l, score: [...words(l.name)].filter((w) => target.has(w)).length }))
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score || a.l.name.localeCompare(b.l.name))
    .slice(0, limit)
    .map((x) => x.l)
}

/** Case-insensitive filter on name or id; an empty query lists the first `limit` by name. */
export function filterLocations(query: string, locations: Location[], limit = 8): Location[] {
  const q = query.trim().toLowerCase()
  const sorted = [...locations].sort((a, b) => a.name.localeCompare(b.name))
  const hits = q ? sorted.filter((l) => l.name.toLowerCase().includes(q) || l.id.toLowerCase().includes(q)) : sorted
  return hits.slice(0, limit)
}
