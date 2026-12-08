import type { Location } from '@core/data/reference'
import type { Command, EditableField, ManualContract } from '@core/model/commands'
import { legAmounts, legsToCollect, objectivePickup, singleLeg, type LegAmount } from '@core/model/legs'
import { nextObjectiveId } from '@core/model/objectiveId'
import type { AppState, Contract, Objective, PickupLeg } from '@core/model/types'
import type { CargoLine, PlanView } from '@core/plan/buildPlan'
import { isDestinationPlaceholder, isLocationPlaceholder } from '@core/reader/normalize'
import type { HelpId } from '../../help/helpText'
import { locationColorVar } from '../locationColors'
import { planLegs, skippedOf, type ProposedLeg } from '../readLegs'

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

/** The color variable of a stop: every location of the run has its own color, pickups included. */
export const stopColor = (stop: { locationId: string }): string => locationColorVar(stop.locationId)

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

export type ManifestView = 'contracts' | 'pickups' | 'dropoffs'
export const MANIFEST_VIEWS: readonly { view: ManifestView; label: string; help: HelpId }[] = [
  { view: 'contracts', label: 'CONTRACTS', help: 'manifest.contracts' },
  { view: 'pickups', label: 'PICKUPS', help: 'manifest.pickups' },
  { view: 'dropoffs', label: 'DROP-OFFS', help: 'manifest.dropoffs' }
]
export const DEFAULT_MANIFEST_VIEW: ManifestView = 'contracts'

/** A stored view choice, or the default for anything that is not one. */
export const parseManifestView = (raw: string | null): ManifestView => MANIFEST_VIEWS.find((v) => v.view === raw)?.view ?? DEFAULT_MANIFEST_VIEW

/**
 * The owner corrected a value of a log/reader contract's objective (a leg's amount or location
 * included). A contract the owner created by hand is user-origin throughout, so nothing on it counts.
 */
export const objectiveUserEdited = (contract: Contract, objectiveId: string): boolean =>
  contract.origin !== 'user' && Object.entries(contract.provenance).some(([path, p]) => p.origin === 'user' && parseConflictPath(path).objectiveId === objectiveId)

/** The contract's status pill: the worst state of its objectives. */
function contractStatus(contract: Contract, state: AppState, plan: PlanView, unmatched: boolean): { text: string; cls: string } {
  const objectives = contract.objectives
  if (contract.conflicts.length > 0) return { text: 'CONFLICT', cls: 'conflict' }
  if (unmatched || objectives.some((o) => plan.unmatched.some((u) => u.objectiveId === o.id))) return { text: 'NO MATCH', cls: 'unmatched' }
  if (objectives.length > 0 && objectives.every((o) => (state.delivered[o.id] ?? 0) >= o.scuTotal)) return { text: 'DONE', cls: 'done' }
  if (objectives.some((o) => (state.aboard[o.id] ?? 0) > 0)) return { text: 'ABOARD', cls: 'aboard' }
  if (objectives.some((o) => objectiveUserEdited(contract, o.id))) return { text: 'EDITED', cls: 'edited' }
  return { text: 'PLANNED', cls: 'planned' }
}

export interface LegRowModel {
  objective: Objective
  legId: string
  commodity: string
  location: string | null
  /** the location's name, the raw log text, or null */
  name: string | null
  unmatched: boolean
  scu: number
  kind: LegAmount['kind']
  collected: number
}

export interface DropRowModel {
  objectiveId: string
  commodity: string
  destination: string | null
  name: string | null
  unmatched: boolean
  scu: number
  delivered: number
}

export interface ContractCardModel {
  contract: Contract
  status: { text: string; cls: string }
  pickups: LegRowModel[]
  dropoffs: DropRowModel[]
}

export interface ContractSummary {
  objectives: number
  scu: number
  /** each commodity once, in objective order */
  commodities: string[]
  /** the collapsed row's subline: "3 OBJ · 56 SCU · Agricium, Gold", or "0 OBJ · NO OBJECTIVES" */
  text: string
}

/** What a collapsed contract row says about its objectives. */
export function contractSummary(contract: Contract): ContractSummary {
  const objectives = contract.objectives.length
  const scu = contract.objectives.reduce((n, o) => n + o.scuTotal, 0)
  const commodities = [...new Set(contract.objectives.map((o) => o.commodity))]
  const text = objectives === 0 ? '0 OBJ · NO OBJECTIVES' : `${objectives} OBJ · ${scu} SCU · ${commodities.join(', ')}`
  return { objectives, scu, commodities, text }
}

/** One card per active contract: its pickups (every leg) and drop-offs (every objective). */
export function contractsModel(state: AppState, plan: PlanView, ref: Map<string, Location>): ContractCardModel[] {
  return activeContracts(state).map((contract) => {
    const pickups: LegRowModel[] = []
    const dropoffs: DropRowModel[] = []
    for (const o of contract.objectives) {
      const amounts = legAmounts(o)
      o.pickups.forEach((l, i) => {
        pickups.push({
          objective: o,
          legId: l.id,
          commodity: o.commodity,
          location: l.location,
          name: l.location === null ? l.rawLocation : (ref.get(l.location)?.name ?? l.location),
          unmatched: l.location === null || !ref.has(l.location),
          scu: amounts[i]!.scu,
          kind: amounts[i]!.kind,
          collected: state.collected[l.id] ?? 0
        })
      })
      dropoffs.push({
        objectiveId: o.id,
        commodity: o.commodity,
        destination: o.destination,
        name: o.destination === null ? o.rawDestination : (ref.get(o.destination)?.name ?? o.destination),
        unmatched: o.destination === null || !ref.has(o.destination),
        scu: o.scuTotal,
        delivered: state.delivered[o.id] ?? 0
      })
    }
    const anyUnmatched = pickups.some((p) => p.unmatched) || dropoffs.some((d) => d.unmatched)
    return { contract, status: contractStatus(contract, state, plan, anyUnmatched), pickups, dropoffs }
  })
}

export interface PickupRowModel {
  contractId: string
  contractTitle: string
  objectiveId: string
  legId: string
  commodity: string
  scu: number
  kind: LegAmount['kind']
  destination: string | null
  destinationName: string | null
  destinationUnmatched: boolean
}

export interface PickupGroupModel {
  /** location id, or UNMATCHED */
  key: string
  name: string
  /** the location's system; null for the UNMATCHED group */
  system: string | null
  /** null for the UNMATCHED group */
  hasElevator: boolean | null
  /** the next stop of the route */
  isNext: boolean
  /** SCU still to collect here */
  scu: number
  /** some of it is an estimate */
  estimated: boolean
  rows: PickupRowModel[]
}

/**
 * What is still to collect, by pickup location: groups in the order the route first reaches them,
 * then locations the route does not visit. Legs without a known location come first (they need a fix).
 */
export function pickupsModel(state: AppState, plan: PlanView, ref: Map<string, Location>): PickupGroupModel[] {
  const groups = new Map<string, PickupGroupModel>()
  for (const contract of activeContracts(state)) {
    for (const o of contract.objectives) {
      const moved = (state.aboard[o.id] ?? 0) + (state.delivered[o.id] ?? 0)
      for (const { leg, scu, kind } of legsToCollect(o, state.collected, moved)) {
        const loc = leg.location === null ? undefined : ref.get(leg.location)
        const key = loc ? loc.id : UNMATCHED
        const group: PickupGroupModel = groups.get(key) ?? {
          key,
          name: loc ? loc.name : 'UNMATCHED PICKUP',
          system: loc ? loc.system : null,
          hasElevator: loc ? (state.elevatorOverrides[loc.id] ?? loc.hasElevator) : null,
          isNext: loc !== undefined && plan.nextStop?.locationId === key,
          scu: 0,
          estimated: false,
          rows: []
        }
        group.rows.push({
          contractId: contract.id,
          contractTitle: contract.title,
          objectiveId: o.id,
          legId: leg.id,
          commodity: o.commodity,
          scu,
          kind,
          destination: o.destination,
          destinationName: o.destination === null ? o.rawDestination : (ref.get(o.destination)?.name ?? o.destination),
          destinationUnmatched: o.destination === null || !ref.has(o.destination)
        })
        group.scu += scu
        group.estimated ||= kind !== 'known'
        groups.set(key, group)
      }
    }
  }
  const stopIndex = (key: string): number => plan.stops.findIndex((s) => s.locationId === key)
  const rank = (g: PickupGroupModel): number => (g.key === UNMATCHED ? -1 : stopIndex(g.key) < 0 ? 1 : 0)
  return [...groups.values()].sort((a, b) => rank(a) - rank(b) || (rank(a) === 0 ? stopIndex(a.key) - stopIndex(b.key) : a.name.localeCompare(b.name)))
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
 * What is in the hold after the next stop, split by the destination it is bound for: planned cargo
 * (what the plan drops but never picks is aboard now) and, as UNMATCHED, cargo aboard whose
 * destination is not a known location (the route's base load, never dropped). So the total equals
 * the next stop's loadAfter; cargo of ended contracts is left out.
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
  // aboard with no routable destination: the solver counts it in every stop's load (baseLoad)
  const unroutable = new Set(plan.unmatched.filter((u) => u.field === 'destination').map((u) => u.objectiveId))
  const base = [...unroutable].reduce((n, id) => n + (state.aboard[id] ?? 0), 0)
  if (base > 0) byDest.set(UNMATCHED, (byDest.get(UNMATCHED) ?? 0) + base)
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

/** Case-insensitive filter on name or id, sorted by name; an empty query lists every location. */
export function filterLocations(query: string, locations: Location[]): Location[] {
  const q = query.trim().toLowerCase()
  const sorted = [...locations].sort((a, b) => a.name.localeCompare(b.name))
  return q ? sorted.filter((l) => l.name.toLowerCase().includes(q) || l.id.toLowerCase().includes(q)) : sorted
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

/** A new contract's pickups from a read that lists several: reader legs in screen order; null without any recognized place. */
function proposedPickups(objectiveId: string, scuTotal: number, proposals: readonly ProposedLeg[] | undefined, skipped: ReadonlySet<number>): PickupLeg[] | null {
  const rows = proposals ? planLegs(null, scuTotal, proposals, skipped).rows.filter((r) => r.kind === 'new') : []
  if (rows.length === 0) return null
  return rows.map((r, j): PickupLeg => ({ id: `${objectiveId}~p${j}`, location: r.proposed.location, rawLocation: r.proposed.rawLocation, scu: r.scu, source: 'reader' }))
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
  /** pickup places a screen read lists (several) per objective; proposed as legs (see planLegs) */
  legs?: Record<string, ProposedLeg[]>
  /** proposals the owner skips, see skipKey */
  skipped?: ReadonlySet<string>
  /** state.collected: decides what adding pickups does to a single pickup's amount (see planLegs) */
  collected?: Readonly<Record<string, number>>
  /** the read's own text per objective: a new contract keeps the game's location placeholder a place stands in for */
  raw?: RawTexts
  /**
   * the destination rows added to an existing contract (draft ids in `now`, in list order, see addedObjectives);
   * default: every row of a contract the log gave no objectives, none otherwise
   */
  added?: readonly string[]
}

type RawTexts = Readonly<Record<string, { pickup: string | null; destination: string | null }>>

const placeholderText = (text: string | null | undefined): string | null => (text != null && isLocationPlaceholder(text) ? text : null)

/**
 * The read's destination text when it is the game's destination placeholder ("DestinationAddress"): the game named no
 * place, so the row is applied with its destination pending (null, amber, NO DESTINATION MATCH) instead of blocking
 * everything else the read found (RRF-R3)
 */
const pendingDestination = (raw: RawTexts, draftId: string): string | null => {
  const text = raw[draftId]?.destination
  return text != null && isDestinationPlaceholder(text) ? text : null
}

/**
 * The read's own texts, each kept only while its field still holds the value the read gave it (`read`): a place the
 * owner picked instead is named by its own name, never by the game's placeholder text the read had there, which two
 * rows can share and the store would merge them on (CF-R18).
 */
export function rawWhileRead(raw: RawTexts, now: FixValues, read: FixValues): RawTexts {
  return Object.fromEntries(
    Object.entries(raw).map(([id, t]) => {
      const a = now.objectives[id]
      const b = read.objectives[id]
      return [id, { pickup: a?.pickup === b?.pickup ? t.pickup : null, destination: a?.destination === b?.destination ? t.destination : null }]
    })
  )
}

/** the destination text `objective.added` names an added row's place with: the read's placeholder, else the place's name */
const addedRawDestination = (draftId: string, destination: string, locations: Map<string, Location>, raw: RawTexts): string =>
  placeholderText(raw[draftId]?.destination) ?? locations.get(destination)?.name ?? destination

/** The next free draft id `<prefix>:<n>` (a destination row Quick Fix adds): the id the store would give it. */
export const nextDraftId = nextObjectiveId

const sameCommodity = (a: string, b: string): boolean => a.trim().toLowerCase() === b.trim().toLowerCase()

/**
 * What stops a destination row Quick Fix adds from being applied, by row id: a row missing its commodity, SCU or
 * destination (a new contract's untouched blank row is not part of the draft, see buildFixCommands), or one with the
 * commodity and destination of a saved objective or of an earlier row. The store merges such an `objective.added`
 * into the objective it matches (its raw texts, see addObjective), so the batch's pins would name an objective that
 * is never added. `rows`: every row in list order; the contract's own objectives are not checked.
 */
export function addedRowProblems({
  contract,
  now,
  rows,
  locations,
  raw = {}
}: {
  contract: Contract | null
  now: FixValues
  rows: readonly string[]
  locations: Map<string, Location>
  raw?: RawTexts
}): Record<string, string> {
  const saved = new Set(contract?.objectives.map((o) => o.id) ?? [])
  const problems: Record<string, string> = {}
  rows.forEach((id, i) => {
    if (saved.has(id)) return
    const o = now.objectives[id]
    if (!o) return
    const commodity = o.commodity.trim()
    if (!contract && !commodity && !o.scuTotal && !o.destination && !o.pickup) return
    const pending = !o.destination && pendingDestination(raw, id) !== null
    const missing = [!commodity && 'COMMODITY', !o.scuTotal && 'SCU', !o.destination && !pending && 'DESTINATION'].filter((x): x is string => x !== false)
    if (missing.length > 0) {
      problems[id] = `NEEDS ${missing.join(', ')} — FILL IT IN OR REMOVE IT`
      return
    }
    if (!contract || !o.destination) return
    const rawDestination = addedRawDestination(id, o.destination!, locations, raw)
    const same = rows.slice(0, i).findIndex((other) => {
      const live = contract.objectives.find((x) => x.id === other)
      // the store's own rule (its raw texts), and a bound scan's objective with no place yet
      if (live && live.rawCommodity === commodity && live.rawDestination === rawDestination) return true
      if (live && contract.boundFrom !== undefined && live.logIndex === undefined && live.destination === null && sameCommodity(live.commodity, commodity)) return true
      if (live && sameCommodity(live.commodity, commodity) && live.destination === o.destination) return true
      const drafted = now.objectives[other]
      if (!drafted?.destination || !sameCommodity(drafted.commodity, commodity)) return false
      // the same place, or the same text the store compares (e.g. one placeholder for two places)
      return drafted.destination === o.destination || addedRawDestination(other, drafted.destination, locations, raw) === rawDestination
    })
    if (same >= 0) problems[id] = `SAME COMMODITY AND DESTINATION AS DESTINATION ${same + 1} — CHANGE ITS SCU INSTEAD`
  })
  return problems
}

/**
 * The destination rows Quick Fix adds to a contract (`added`, in list order; for a contract the log gave no
 * objectives, every row drafted in `now`): each one with commodity, SCU and destination set is added in that order,
 * and the store names each one the first free `<contract>:<n>` counting from the objectives it has then
 * (nextObjectiveId, see addObjective), which the commands that pin its places use. A row still missing one of those is left out (Quick Fix blocks APPLY on it, see
 * addedRowProblems). A read's several pickups are applied to the added objective as to any other: against the single
 * leg the store gives it.
 */
function addedObjectives(
  contract: Contract,
  now: FixValues,
  added: readonly string[],
  locations: Map<string, Location>,
  legs: Record<string, ProposedLeg[]>,
  skipped: ReadonlySet<string>,
  collected: Readonly<Record<string, number>>,
  raw: RawTexts
): Command[] {
  const out: Command[] = []
  const placeholder = placeholderText
  const taken = contract.objectives.map((x) => x.id)
  for (const draftId of added) {
    const o = now.objectives[draftId]
    if (!o) continue
    const commodity = o.commodity.trim()
    const pending = o.destination ? null : pendingDestination(raw, draftId)
    if (!commodity || !o.scuTotal || (!o.destination && pending === null)) continue
    const id = nextObjectiveId(contract.id, taken)
    taken.push(id)
    const read = raw[draftId]
    const rawDestination = o.destination ? addedRawDestination(draftId, o.destination, locations, raw) : pending!
    const pin = (field: 'pickup' | 'destination', value: string): Command => {
      const text = placeholder(read?.[field])
      return { type: 'field.edit', origin: 'user', contractId: contract.id, objectiveId: id, field, value, ...(text !== null && { rawText: text }) }
    }
    out.push({ type: 'objective.added', origin: 'user', contractId: contract.id, commodity, scuTotal: o.scuTotal, rawDestination })
    // the raw name resolves to the destination; these pin the picked locations exactly (a pending one stays null)
    if (o.destination) out.push(pin('destination', o.destination))
    const proposals = legs[draftId]
    if (proposals) {
      // the objective as the store adds it: one single leg for the whole total (its place, if the contract's pickup text
      // names one, is taken by the first proposal)
      const objective: Objective = {
        id,
        commodity,
        rawCommodity: commodity,
        scuTotal: o.scuTotal,
        pickups: [singleLeg(id, null, contract.rawPickup ?? null, o.scuTotal)],
        destination: o.destination,
        rawDestination
      }
      const target = { contract: { ...contract, objectives: [objective] }, objective, collected }
      out.push(...planLegs(target, o.scuTotal, proposals, skippedOf(skipped, draftId)).commands)
    } else if (o.pickup) out.push(pin('pickup', o.pickup))
  }
  return out
}

/** The commands that apply the user's edits; empty when nothing changed or a new contract is incomplete. */
export function buildFixCommands({ contract, newId, acceptedAt, now, edits, locations, title, legs = {}, skipped = new Set(), collected = {}, raw = {}, added }: BuildFixArgs): Command[] {
  if (!contract) {
    const name = (id: string | null): string | null => (id ? (locations.get(id)?.name ?? id) : null)
    const placeholder = placeholderText
    // an objective left entirely blank is not part of the draft; a started one has to be complete
    const started = Object.entries(now.objectives).filter(([, o]) => o.commodity.trim() || o.scuTotal || o.destination || o.pickup)
    if (started.length === 0 || started.some(([draftId, o]) => !o.commodity.trim() || !o.scuTotal || (!o.destination && pendingDestination(raw, draftId) === null))) return []
    // numbered in order (a removed or blank draft row leaves no gap): the store names a later added one `<id>:<count>`
    const objectives = started.map(([draftId, o], i) => {
      const id = `${newId}:${i}`
      return {
        id,
        commodity: o.commodity.trim(),
        rawCommodity: o.commodity.trim(),
        scuTotal: o.scuTotal!,
        pickups:
          proposedPickups(id, o.scuTotal!, legs[draftId], skippedOf(skipped, draftId)) ??
          [singleLeg(id, o.pickup, placeholder(raw[draftId]?.pickup) ?? name(o.pickup), o.scuTotal!)],
        destination: o.destination,
        rawDestination: o.destination ? (placeholder(raw[draftId]?.destination) ?? name(o.destination)) : pendingDestination(raw, draftId)
      }
    })
    const first = objectives[0]!
    const draft: ManualContract = {
      id: newId,
      title: title?.trim() || `${first.commodity} to ${name(first.destination) ?? first.rawDestination}`,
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
  /** a pickup or destination keeps the game's location placeholder it was read as */
  const readText = (objectiveId: string | null, field: EditableField): { rawText?: string } => {
    const text = objectiveId === null || (field !== 'pickup' && field !== 'destination') ? null : raw[objectiveId]?.[field]
    return text != null && isLocationPlaceholder(text) ? { rawText: text } : {}
  }
  const edit = (objectiveId: string | null, field: EditableField, value: unknown): Command => ({
    type: 'field.edit',
    origin: 'user',
    contractId: contract.id,
    objectiveId,
    field,
    value,
    ...readText(objectiveId, field)
  })
  const out: Command[] = []
  const rows = added ?? (contract.objectives.length === 0 ? Object.keys(now.objectives) : [])
  if (rows.length > 0) out.push(...addedObjectives(contract, now, rows, locations, legs, skipped, collected, raw))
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
    // a read's pickup list, after the objective's own edits (a new total counts)
    const proposals = legs[o.id]
    if (proposals) out.push(...planLegs({ contract, objective: o, collected }, now.objectives[o.id]?.scuTotal ?? o.scuTotal, proposals, skippedOf(skipped, o.id)).commands)
  }
  if (edits.maxBoxSize !== undefined && edits.maxBoxSize !== contract.maxBoxSize) out.push(edit(null, 'maxBoxSize', edits.maxBoxSize))
  if (edits.reward !== undefined && edits.reward !== '' && Number(edits.reward) !== contract.reward) out.push(edit(null, 'reward', Number(edits.reward)))
  return out
}
