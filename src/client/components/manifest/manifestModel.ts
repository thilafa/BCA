import type { Location } from '@core/data/reference'
import type { Command, EditableField, ManualContract } from '@core/model/commands'
import { objectivePickup, singleLeg } from '@core/model/legs'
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

/**
 * The destination color variable of a stop, or null when the stop only picks up: a location gets a
 * destination color only if cargo is dropped there in this run.
 */
export const stopColor = (stop: { locationId: string; drops: unknown[] }): string | null =>
  stop.drops.length > 0 ? `var(--dest-${destinationColor(stop.locationId)})` : null

export const activeContracts = (state: AppState): Contract[] => Object.values(state.contracts).filter((c) => c.status === 'active')

/** Contracts with at least one objective where every objective is fully delivered. */
export const fullyDelivered = (contracts: Contract[], state: AppState): Contract[] =>
  contracts.filter((c) => c.objectives.length > 0 && c.objectives.every((o) => (state.delivered[o.id] ?? 0) >= o.scuTotal))

const LEG_PATH = /^objectives\.(.+)\.pickups\.(.+)\.(location|scu)$/

/**
 * Splits a conflict path into its owner objective id (null for a contract field) and field name. A
 * pickup leg's location reads as the field `pickup`, its amount as `pickupScu`, with the leg id.
 */
export function parseConflictPath(path: string): { objectiveId: string | null; field: string; legId?: string } {
  if (!path.startsWith('objectives.')) return { objectiveId: null, field: path }
  const leg = LEG_PATH.exec(path)
  if (leg) return { objectiveId: leg[1]!, field: leg[3] === 'location' ? 'pickup' : 'pickupScu', legId: leg[2]! }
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
        // with several pickups, any one without a known location counts
        pickupUnmatched: objective.pickups.some((l) => l.location === null) || unmatched.has(`${objective.id}:pickup`)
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

/** How many of an objective's pickup amounts are unknown (estimated from the others). */
export const unknownLegCount = (o: Objective): number => o.pickups.filter((l) => l.scu === null).length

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

/**
 * What is in the hold after the next stop, split by the destination it is bound for. Only planned
 * cargo counts (what the plan drops but never picks is aboard now), so the total equals the next
 * stop's loadAfter; cargo of ended contracts or with no route is left out.
 */
export function holdSegments(state: AppState, plan: PlanView): LoadSegment[] {
  const next = plan.nextStop
  if (!next) return []
  let upTo = plan.stops.indexOf(next)
  if (upTo < 0) upTo = Math.max(0, plan.stops.findIndex((s) => s.locationId === next.locationId))
  const hold = new Map<string, number>()
  for (const s of plan.stops) {
    for (const l of s.drops) hold.set(l.objectiveId, (hold.get(l.objectiveId) ?? 0) + l.scu)
    for (const l of s.picks) hold.set(l.objectiveId, (hold.get(l.objectiveId) ?? 0) - l.scu)
  }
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
export const LOCATION_LIST_LIMIT = 8
export function filterLocations(query: string, locations: Location[], limit = LOCATION_LIST_LIMIT): Location[] {
  const q = query.trim().toLowerCase()
  const sorted = [...locations].sort((a, b) => a.name.localeCompare(b.name))
  const hits = q ? sorted.filter((l) => l.name.toLowerCase().includes(q) || l.id.toLowerCase().includes(q)) : sorted
  return hits.slice(0, limit)
}

export const messageOf = (e: unknown): string => (e instanceof Error ? e.message : String(e))

export interface FixObjective {
  commodity: string
  scuTotal: number | null
  pickup: string | null
  destination: string | null
}
export interface FixValues {
  maxBoxSize: number | null
  reward: string
  objectives: Record<string, FixObjective>
}
/** Only what the user changed; everything else keeps following the live contract. */
export interface FixEdits {
  maxBoxSize?: number
  reward?: string
  objectives: Record<string, Partial<FixObjective>>
}

const blankObjective = (): FixObjective => ({ commodity: '', scuTotal: null, pickup: null, destination: null })

/** The id of the objective the drawer drafts: the new contract's, or the first one of a contract with none. */
export const draftObjectiveId = (contractId: string): string => `${contractId}:0`

/**
 * Current values of a contract, or blank defaults for a new one (`contract` null). A contract with no
 * parsed objectives gets one blank draft objective (`draftObjectiveId`) so the user can add it.
 */
export function fixValuesOf(contract: Contract | null, newObjectiveId: string): FixValues {
  if (!contract) {
    return { maxBoxSize: null, reward: '', objectives: { [newObjectiveId]: blankObjective() } }
  }
  const objectives: Record<string, FixObjective> =
    contract.objectives.length === 0
      ? { [draftObjectiveId(contract.id)]: blankObjective() }
      : Object.fromEntries(
          contract.objectives.map((o) => [o.id, { commodity: o.commodity, scuTotal: o.scuTotal, pickup: objectivePickup(o), destination: o.destination }])
        )
  return { maxBoxSize: contract.maxBoxSize, reward: contract.reward === null ? '' : String(contract.reward), objectives }
}

export function applyFixEdits(base: FixValues, edits: FixEdits, objectiveIds: string[]): FixValues {
  return {
    maxBoxSize: edits.maxBoxSize ?? base.maxBoxSize,
    reward: edits.reward ?? base.reward,
    objectives: Object.fromEntries(objectiveIds.map((id) => [id, { ...base.objectives[id]!, ...edits.objectives[id] }]))
  }
}

/** Edits that cannot be expressed (a cleared required value), each with a short reason. */
export function fixProblems(contract: Contract | null, edits: FixEdits): { commodity: Record<string, string>; reward: string | null } {
  const commodity: Record<string, string> = {}
  for (const [id, e] of Object.entries(edits.objectives)) {
    if (e.commodity !== undefined && e.commodity.trim() === '') commodity[id] = 'Commodity is required'
  }
  // an existing contract's reward cannot be cleared; a new one may stay empty
  const reward = contract !== null && edits.reward === '' ? 'Reward needs a number' : null
  return { commodity, reward }
}

export interface BuildFixArgs {
  /** null creates a new contract */
  contract: Contract | null
  newId: string
  acceptedAt: string
  now: FixValues
  edits: FixEdits
  locations: Map<string, Location>
  /** a new contract's title as read from the screen; default: "<commodity> to <destination>" */
  title?: string | null
}

/** The commands that apply the user's edits; empty when nothing changed or a new contract is incomplete. */
export function buildFixCommands({ contract, newId, acceptedAt, now, edits, locations, title }: BuildFixArgs): Command[] {
  if (!contract) {
    const name = (id: string | null): string | null => (id ? (locations.get(id)?.name ?? id) : null)
    // an objective left entirely blank is not part of the draft; a started one has to be complete
    const started = Object.entries(now.objectives).filter(([, o]) => o.commodity.trim() || o.scuTotal || o.destination || o.pickup)
    if (started.length === 0 || started.some(([, o]) => !o.commodity.trim() || !o.scuTotal || !o.destination)) return []
    const objectives = started.map(([id, o]) => ({
      id,
      commodity: o.commodity.trim(),
      rawCommodity: o.commodity.trim(),
      scuTotal: o.scuTotal!,
      pickups: [singleLeg(id, o.pickup, name(o.pickup), o.scuTotal!)],
      destination: o.destination,
      rawDestination: name(o.destination)
    }))
    const first = objectives[0]!
    const draft: ManualContract = {
      id: newId,
      title: title?.trim() || `${first.commodity} to ${name(first.destination)}`,
      status: 'active',
      origin: 'user',
      acceptedAt,
      reward: now.reward === '' ? null : Number(now.reward),
      maxBoxSize: now.maxBoxSize,
      objectives,
      rawPickup: first.pickups[0]!.rawLocation,
      provenance: {},
      conflicts: []
    }
    return [{ type: 'contract.manual', origin: 'user', contract: draft }]
  }
  const edit = (objectiveId: string | null, field: EditableField, value: unknown): Command => ({
    type: 'field.edit',
    origin: 'user',
    contractId: contract.id,
    objectiveId,
    field,
    value
  })
  const out: Command[] = []
  if (contract.objectives.length === 0) {
    // the first objective of a contract the log gave none: added once commodity, SCU and destination are set
    const id = draftObjectiveId(contract.id)
    const o = now.objectives[id]
    const commodity = o?.commodity.trim() ?? ''
    if (o && commodity && o.scuTotal && o.destination) {
      const name = locations.get(o.destination)?.name ?? o.destination
      out.push({ type: 'objective.added', origin: 'user', contractId: contract.id, commodity, scuTotal: o.scuTotal, rawDestination: name })
      // the raw name resolves to the destination; these pin the picked locations exactly
      out.push(edit(id, 'destination', o.destination))
      if (o.pickup) out.push(edit(id, 'pickup', o.pickup))
    }
  }
  for (const o of contract.objectives) {
    const e = edits.objectives[o.id] ?? {}
    for (const field of ['commodity', 'scuTotal', 'pickup', 'destination'] as const) {
      const value = e[field]
      // several pickups are edited in the contract detail panel; `field.edit pickup` would reject the batch
      if (field === 'pickup' && o.pickups.length > 1) continue
      if (value === undefined || value === null || value === (field === 'pickup' ? objectivePickup(o) : o[field])) continue
      if (field === 'commodity') {
        const trimmed = String(value).trim()
        if (trimmed !== '' && trimmed !== o.commodity) out.push(edit(o.id, field, trimmed))
      } else out.push(edit(o.id, field, value))
    }
  }
  if (edits.maxBoxSize !== undefined && edits.maxBoxSize !== contract.maxBoxSize) out.push(edit(null, 'maxBoxSize', edits.maxBoxSize))
  if (edits.reward !== undefined && edits.reward !== '' && Number(edits.reward) !== contract.reward) out.push(edit(null, 'reward', Number(edits.reward)))
  return out
}
