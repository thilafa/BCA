import { matchLocation } from '../data/match'
import type { ReferenceData } from '../data/reference'
import { boxFrameExtents } from '../hold/frame'
import { holdFor } from '../hold/grids'
import type { BoxPlacement, Bay } from '../hold/types'
import { boxSegments, boxesOf, type BoxSegments } from '../plan/boxes'
import { locationAt, type MarkerPos } from '../log/markerResolve'
import { BOX_SIZES, type AppState, type Contract, type ContractStatus, type Objective, type Origin, type Provenance } from './types'

export type EditableField = 'title' | 'reward' | 'maxBoxSize' | 'commodity' | 'scuTotal' | 'pickup' | 'destination'

export type Command =
  | { type: 'contract.accepted'; origin: Origin; id: string; title: string; acceptedAt: string; rawPickup: string | null }
  | {
      type: 'objective.added'
      origin: Origin
      contractId: string
      commodity: string
      scuTotal: number
      rawDestination: string
      /** log marker position of the contract's only dropoff / pickup; fills a field text matching left null */
      destPos?: MarkerPos
      pickupPos?: MarkerPos
    }
  | { type: 'contract.ended'; origin: Origin; id: string; status: 'completed' | 'abandoned' | 'failed' }
  | { type: 'contract.reward'; origin: Origin; id: string; amount: number }
  | { type: 'contract.manual'; origin: 'user'; contract: Contract }
  | { type: 'field.edit'; origin: Origin; contractId: string; objectiveId: string | null; field: EditableField; value: unknown }
  | { type: 'cargo.pickedUp'; origin: Origin; objectiveId: string; scu: number }
  | { type: 'cargo.delivered'; origin: Origin; objectiveId: string; scu: number }
  | { type: 'route.setManualOrder'; origin: 'user'; order: string[] | null }
  | { type: 'location.setCurrent'; origin: Origin; id: string | null }
  | { type: 'location.setElevatorOverride'; origin: 'user'; id: string; value: boolean | null }
  | { type: 'box.placeConfirmed'; origin: 'user'; placements: BoxPlacement[] }
  | { type: 'box.move'; origin: 'user'; placement: BoxPlacement }
  | { type: 'box.release'; origin: 'user'; boxIds: string[] }
  | { type: 'cargo.setAboard'; origin: 'user'; objectiveId: string; scu: number }
  | { type: 'cargo.setDelivered'; origin: 'user'; objectiveId: string; scu: number }
  | { type: 'ship.select'; origin: 'user'; name: string | null }
  | { type: 'parse.warning'; origin: 'log'; line: string; at: string }

export type ApplyResult = { ok: true; state: AppState } | { ok: false; error: string }

const MAX_PARSE_WARNINGS = 50

const ok = (state: AppState): ApplyResult => ({ ok: true, state })
const fail = (error: string): ApplyResult => ({ ok: false, error })

const END_STATUSES: readonly ContractStatus[] = ['completed', 'abandoned', 'failed']
const CONTRACT_FIELDS: readonly EditableField[] = ['title', 'reward', 'maxBoxSize']
const OBJECTIVE_FIELDS: readonly EditableField[] = ['commodity', 'scuTotal', 'pickup', 'destination']

const isNonEmptyString = (v: unknown): v is string => typeof v === 'string' && v.trim() !== ''

/** Returns an error message, or null when `value` is acceptable for `field`. */
function validate(field: EditableField, value: unknown, ref: ReferenceData): string | null {
  switch (field) {
    case 'title':
    case 'commodity':
      return isNonEmptyString(value) ? null : `${field} must be a non-empty string`
    case 'scuTotal':
      return Number.isInteger(value) && (value as number) >= 1 ? null : 'scuTotal must be an integer >= 1'
    case 'reward':
      return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? null : 'reward must be a number >= 0'
    case 'maxBoxSize':
      return (BOX_SIZES as readonly unknown[]).includes(value) ? null : 'maxBoxSize must be one of the known box sizes'
    case 'pickup':
    case 'destination':
      return typeof value === 'string' && ref.locationById.has(value) ? null : `${field} must be a known location id`
  }
}

/**
 * Writes one value under the user-wins rule. A user write always applies, records provenance (keeping
 * the incoming values seen) and clears conflicts on the path. A non-user write that equals the
 * current value is a no-op; one that differs from a user-owned value is a conflict unless that same
 * value was already seen (so a resolved conflict does not return on resync); otherwise it applies.
 */
function writeField(
  c: Contract,
  path: string,
  current: unknown,
  value: unknown,
  origin: Origin,
  now: string,
  apply: (c: Contract) => Contract
): Contract {
  const prev = c.provenance[path]
  if (origin === 'user') {
    const next = apply(c)
    const seen = seenOn(prev)
    const stamp: Provenance = seen.length === 0 ? { origin, at: now } : { origin, at: now, seenIncoming: seen }
    return {
      ...next,
      provenance: { ...next.provenance, [path]: stamp },
      conflicts: next.conflicts.filter((x) => x.path !== path)
    }
  }
  const userOwned = prev?.origin === 'user'
  if (current === value) {
    const others = c.conflicts.filter((x) => !(x.path === path && x.origin === origin))
    const agreed = others.length === c.conflicts.length ? c : { ...c, conflicts: others }
    return userOwned ? rememberIncoming(agreed, path, value) : agreed
  }
  if (userOwned) return conflictIfNew(c, path, current, value, origin, now)
  const next = apply(c)
  return { ...next, provenance: { ...next.provenance, [path]: { origin, at: now } } }
}

/** How many incoming values a path remembers; the oldest is forgotten first. */
const MAX_SEEN_INCOMING = 8

/** The incoming values already seen on a path (a pre-seenIncoming state file kept only the last one). */
function seenOn(p: Provenance | undefined): unknown[] {
  if (!p) return []
  return p.seenIncoming ?? (p.lastIncoming === undefined ? [] : [p.lastIncoming])
}

/** Adds `value` to the incoming values seen on `path` (needs an existing provenance entry). */
function rememberIncoming(c: Contract, path: string, value: unknown): Contract {
  const p = c.provenance[path]
  if (!p) return c
  const seen = seenOn(p)
  if (seen.includes(value)) return c
  const { lastIncoming: _legacy, ...rest } = p
  const stamp: Provenance = { ...rest, seenIncoming: [...seen, value].slice(-MAX_SEEN_INCOMING) }
  return { ...c, provenance: { ...c.provenance, [path]: stamp } }
}

/**
 * Raises (or refreshes) a conflict for an incoming value that differs from the current one, unless it
 * equals an incoming value already seen on the path: that one was shown before and is either still
 * listed or was resolved by the user.
 */
function conflictIfNew(c: Contract, path: string, current: unknown, incoming: unknown, origin: Origin, now: string): Contract {
  if (seenOn(c.provenance[path]).includes(incoming)) return c
  return rememberIncoming(withConflict(c, path, current, incoming, origin, now), path, incoming)
}

/** Stores a disagreement, replacing any earlier conflict on the same path from the same origin. */
function withConflict(c: Contract, path: string, current: unknown, incoming: unknown, origin: Origin, now: string): Contract {
  const others = c.conflicts.filter((x) => !(x.path === path && x.origin === origin))
  return { ...c, conflicts: [...others, { path, current, incoming, origin, at: now }] }
}

function withContract(state: AppState, c: Contract): AppState {
  return { ...state, contracts: { ...state.contracts, [c.id]: c } }
}

function findObjective(state: AppState, objectiveId: string): { contract: Contract; objective: Objective } | null {
  for (const contract of Object.values(state.contracts)) {
    const objective = contract.objectives.find((o) => o.id === objectiveId)
    if (objective) return { contract, objective }
  }
  return null
}

function setObjectiveField(c: Contract, objectiveId: string, field: keyof Objective, value: unknown): Contract {
  return { ...c, objectives: c.objectives.map((o) => (o.id === objectiveId ? { ...o, [field]: value } : o)) }
}

/**
 * Writes an objective's scuTotal. A value below the cargo already moved is rejected for the user
 * and, for log/reader input, kept visible as a conflict instead of being applied or lost.
 */
function writeScuTotal(
  state: AppState,
  c: Contract,
  objective: Objective,
  value: number,
  origin: Origin,
  now: string,
  ref: ReferenceData
): ApplyResult {
  const path = `objectives.${objective.id}.scuTotal`
  const moved = (state.aboard[objective.id] ?? 0) + (state.delivered[objective.id] ?? 0)
  let next: Contract
  if (value < moved) {
    if (origin === 'user') return fail('scuTotal is below the cargo already aboard or delivered')
    next = conflictIfNew(c, path, objective.scuTotal, value, origin, now)
  } else {
    next = writeField(c, path, objective.scuTotal, value, origin, now, (x) => setObjectiveField(x, objective.id, 'scuTotal', value))
  }
  if (next === c) return ok(state)
  const written = withContract(state, next)
  return ok(releaseStale(written, objective.id, ref))
}

function editField(
  state: AppState,
  cmd: Extract<Command, { type: 'field.edit' }>,
  ref: ReferenceData,
  now: string
): ApplyResult {
  const c = state.contracts[cmd.contractId]
  if (!c) return fail(`unknown contract ${cmd.contractId}`)
  const invalid = validate(cmd.field, cmd.value, ref)
  if (invalid) return fail(invalid)

  if (cmd.objectiveId === null) {
    if (!CONTRACT_FIELDS.includes(cmd.field)) return fail(`${cmd.field} needs an objectiveId`)
    const field = cmd.field as 'title' | 'reward' | 'maxBoxSize'
    const next = writeField(c, field, c[field], cmd.value, cmd.origin, now, (x) => ({ ...x, [field]: cmd.value }))
    return ok(next === c ? state : withContract(state, next))
  }

  if (!OBJECTIVE_FIELDS.includes(cmd.field)) return fail(`${cmd.field} is a contract field`)
  const objective = c.objectives.find((o) => o.id === cmd.objectiveId)
  if (!objective) return fail(`unknown objective ${cmd.objectiveId}`)
  const field = cmd.field as 'commodity' | 'scuTotal' | 'pickup' | 'destination'
  const objectiveId = cmd.objectiveId
  if (field === 'scuTotal') return writeScuTotal(state, c, objective, cmd.value as number, cmd.origin, now, ref)
  const next = writeField(c, `objectives.${objectiveId}.${field}`, objective[field], cmd.value, cmd.origin, now, (x) =>
    setObjectiveField(x, objectiveId, field, cmd.value)
  )
  return ok(next === c ? state : withContract(state, next))
}

function addObjective(
  state: AppState,
  cmd: Extract<Command, { type: 'objective.added' }>,
  ref: ReferenceData,
  now: string
): ApplyResult {
  const c = state.contracts[cmd.contractId]
  if (!c) return fail(`unknown contract ${cmd.contractId}`)
  if (!isNonEmptyString(cmd.commodity)) return fail('commodity must be a non-empty string')
  const invalid = validate('scuTotal', cmd.scuTotal, ref)
  if (invalid) return fail(invalid)
  const existing = c.objectives.find((o) => o.rawCommodity === cmd.commodity && o.rawDestination === cmd.rawDestination)
  if (existing) {
    const r = writeScuTotal(state, c, existing, cmd.scuTotal, cmd.origin, now, ref)
    if (!r.ok) return r
    const current = r.state.contracts[c.id]!
    const filled = fillFromMarkers(current, existing.id, cmd, ref, now)
    return filled === current ? r : ok(withContract(r.state, filled))
  }

  const rawPickup = c.rawPickup ?? null
  const objective: Objective = {
    id: `${c.id}:${c.objectives.length}`,
    commodity: cmd.commodity,
    rawCommodity: cmd.commodity,
    scuTotal: cmd.scuTotal,
    pickup: rawPickup ? (matchLocation(rawPickup, ref.locations)?.id ?? null) : null,
    rawPickup,
    destination: matchLocation(cmd.rawDestination, ref.locations)?.id ?? null,
    rawDestination: cmd.rawDestination
  }
  const stamp = { origin: cmd.origin, at: now }
  const provenance = { ...c.provenance }
  for (const field of ['commodity', 'scuTotal', 'pickup', 'destination'] as const) {
    if (field === 'commodity' || field === 'scuTotal' || objective[field] !== null) {
      provenance[`objectives.${objective.id}.${field}`] = stamp
    }
  }
  const added = { ...c, objectives: [...c.objectives, objective], provenance }
  return ok(withContract(state, fillFromMarkers(added, objective.id, cmd, ref, now)))
}

/**
 * Last step of the resolution order (user value -> text match -> marker position -> null): fills a
 * pickup/destination that is still null from the log marker position. A null field has no user
 * value (users can only set known ids), so nothing is ever overwritten.
 */
function fillFromMarkers(
  c: Contract,
  objectiveId: string,
  cmd: Extract<Command, { type: 'objective.added' }>,
  ref: ReferenceData,
  now: string
): Contract {
  let next = c
  for (const [field, pos] of [['pickup', cmd.pickupPos], ['destination', cmd.destPos]] as const) {
    const objective = next.objectives.find((o) => o.id === objectiveId)
    if (!pos || !objective || objective[field] !== null) continue
    const hit = locationAt(pos, ref.locations)
    if (!hit) continue
    next = setObjectiveField(next, objectiveId, field, hit.id)
    next = { ...next, provenance: { ...next.provenance, [`objectives.${objectiveId}.${field}`]: { origin: 'log', at: now } } }
  }
  return next
}

function moveCargo(
  state: AppState,
  cmd: Extract<Command, { type: 'cargo.pickedUp' | 'cargo.delivered' }>,
  ref: ReferenceData
): ApplyResult {
  const found = findObjective(state, cmd.objectiveId)
  if (!found) return fail(`unknown objective ${cmd.objectiveId}`)
  if (!Number.isInteger(cmd.scu) || cmd.scu <= 0) return fail('scu must be an integer > 0')
  const aboard = state.aboard[cmd.objectiveId] ?? 0
  const delivered = state.delivered[cmd.objectiveId] ?? 0
  if (cmd.type === 'cargo.pickedUp') {
    if (aboard + delivered + cmd.scu > found.objective.scuTotal) return fail('picked up more than the objective total')
    return ok({ ...state, aboard: { ...state.aboard, [cmd.objectiveId]: aboard + cmd.scu } })
  }
  if (cmd.scu > aboard) return fail('delivered more than is aboard')
  const next = {
    ...state,
    aboard: { ...state.aboard, [cmd.objectiveId]: aboard - cmd.scu },
    delivered: { ...state.delivered, [cmd.objectiveId]: delivered + cmd.scu }
  }
  return ok(releaseStale(next, cmd.objectiveId, ref))
}

/** Splits a box id `${objectiveId}#${k}`; null when it is not in that form. */
function parseBoxId(boxId: string): { objectiveId: string; index: number } | null {
  const at = boxId.lastIndexOf('#')
  const index = Number(boxId.slice(at + 1))
  return at > 0 && Number.isInteger(index) && index >= 0 ? { objectiveId: boxId.slice(0, at), index } : null
}

function withoutKeys<T>(map: Record<string, T>, drop: (key: string) => boolean): Record<string, T> {
  return Object.fromEntries(Object.entries(map).filter(([k]) => !drop(k)))
}

/** Drops placements and pins of the matching boxes. */
function releaseBoxes(state: AppState, drop: (boxId: string) => boolean): AppState {
  const hit = (map: Record<string, BoxPlacement>): boolean => Object.keys(map).some(drop)
  if (!hit(state.boxPlacements) && !hit(state.boxPins)) return state
  return { ...state, boxPlacements: withoutKeys(state.boxPlacements, drop), boxPins: withoutKeys(state.boxPins, drop) }
}

/** An objective's box sizes on the selected ship and which indices are delivered, aboard and waiting. */
function segmentsOf(state: AppState, objective: Objective, c: Contract, ref: ReferenceData): { sizes: number[]; seg: BoxSegments } {
  const ship = ref.ships.find((s) => s.name === state.shipName) ?? null
  const sizes = boxesOf(objective, c, ship)
  return { sizes, seg: boxSegments(sizes, state.delivered[objective.id] ?? 0, state.aboard[objective.id] ?? 0) }
}

/**
 * After an objective's counts or total changed: releases its confirmed placements outside the aboard
 * segment (delivered, back to waiting, or beyond the box count) and its pins of delivered boxes or
 * boxes beyond the count.
 */
function releaseStale(state: AppState, objectiveId: string, ref: ReferenceData): AppState {
  const found = findObjective(state, objectiveId)
  if (!found) return state
  const { sizes, seg } = segmentsOf(state, found.objective, found.contract, ref)
  const [d, a] = seg.aboard
  const indexOf = (id: string): number | null => {
    const p = parseBoxId(id)
    return p !== null && p.objectiveId === objectiveId ? p.index : null
  }
  const placementGone = (id: string): boolean => {
    const k = indexOf(id)
    return k !== null && (k < d || k >= a)
  }
  const pinGone = (id: string): boolean => {
    const k = indexOf(id)
    return k !== null && (k < d || k >= sizes.length)
  }
  if (!Object.keys(state.boxPlacements).some(placementGone) && !Object.keys(state.boxPins).some(pinGone)) return state
  return { ...state, boxPlacements: withoutKeys(state.boxPlacements, placementGone), boxPins: withoutKeys(state.boxPins, pinGone) }
}

function bayOf(state: AppState, bayId: string, ref: ReferenceData): Bay | string {
  const ship = ref.ships.find((s) => s.name === state.shipName)
  if (!ship) return 'select a ship before placing boxes'
  const bay = holdFor(ship.name, ref.holdData, ship.scu).bays.find((b) => b.id === bayId)
  if (!bay) return `unknown bay ${bayId}`
  return bay.autoLoad ? bay : `bay ${bayId} is not loadable`
}

const isCount = (v: unknown): v is number => Number.isInteger(v) && (v as number) >= 0

/**
 * Error message when `p` is not a legal spot for its box on the selected ship, else null: a known,
 * not yet delivered box id (`aboard`: in the aboard segment) at its size and extents, inside a
 * loadable bay, clear of `others`. Pure; the route hold view uses it to re-validate stored
 * placements.
 */
export function placementProblem(
  state: AppState,
  p: BoxPlacement,
  ref: ReferenceData,
  others: readonly BoxPlacement[] = [],
  opts: { aboard?: boolean } = {}
): string | null {
  const id = typeof p.boxId === 'string' ? parseBoxId(p.boxId) : null
  if (!id) return `invalid box id ${String(p.boxId)}`
  const found = findObjective(state, id.objectiveId)
  if (!found) return `unknown objective for box ${p.boxId}`
  if (![p.x, p.y, p.z, p.w, p.l, p.h].every(isCount) || p.w < 1 || p.l < 1 || p.h < 1) return `box ${p.boxId} has invalid coordinates`
  const { sizes, seg } = segmentsOf(state, found.objective, found.contract, ref)
  const size = sizes[id.index]
  if (size === undefined) return `box ${p.boxId} is beyond the objective's box count`
  if (id.index < seg.delivered[1]) return `box ${p.boxId} is already delivered`
  if (opts.aboard && id.index >= seg.aboard[1]) return `box ${p.boxId} is not aboard`
  const bay = bayOf(state, p.bayId, ref)
  if (typeof bay === 'string') return bay
  const plain = boxFrameExtents(bay, size, false)
  if (!plain) return `box ${p.boxId} has a size without known dimensions (${size} SCU)`
  const fit = typeof p.rotated === 'boolean' ? boxFrameExtents(bay, size, p.rotated) : null
  if (!fit || p.w !== fit.w || p.l !== fit.l || p.h !== fit.h) {
    const turn = boxFrameExtents(bay, size, true)
    return `box ${p.boxId} must be ${plain.w}x${plain.l}x${plain.h}${turn ? ` or turned ${turn.w}x${turn.l}x${turn.h}` : ''} (${size} SCU, in ${bay.id}'s frame)`
  }
  if (p.x + p.w > bay.w || p.y + p.h > bay.h || p.z + p.l > bay.l) return `box ${p.boxId} does not fit inside ${bay.id}`
  const clash = others.find(
    (o) =>
      o.boxId !== p.boxId &&
      o.bayId === p.bayId &&
      p.x < o.x + o.w && o.x < p.x + p.w &&
      p.y < o.y + o.h && o.y < p.y + p.h &&
      p.z < o.z + o.l && o.z < p.z + p.l
  )
  return clash ? `box ${p.boxId} overlaps ${clash.boxId}` : null
}

/**
 * Records placements as one replacement: each is checked against the others in the command and the
 * stored placements of boxes not in it, so a box may take a spot another box of the same command
 * leaves (a stop re-keys placements onto new box ids).
 */
function placeConfirmed(state: AppState, placements: BoxPlacement[], ref: ReferenceData): ApplyResult {
  if (!Array.isArray(placements)) return fail('placements must be a list')
  const replaced = new Set(placements.map((p) => p.boxId))
  const after = [...Object.values(state.boxPlacements).filter((o) => !replaced.has(o.boxId)), ...placements]
  const placed = { ...state.boxPlacements }
  for (const p of placements) {
    const invalid = placementProblem(state, p, ref, after, { aboard: true })
    if (invalid) return fail(invalid)
    placed[p.boxId] = p
  }
  return ok({ ...state, boxPlacements: placed, boxPins: withoutKeys(state.boxPins, (id) => id in placed) })
}

function moveBox(state: AppState, p: BoxPlacement, ref: ReferenceData): ApplyResult {
  const invalid = placementProblem(state, p, ref, Object.values(state.boxPlacements))
  if (invalid) return fail(invalid)
  if (p.boxId in state.boxPlacements && placementProblem(state, p, ref, [], { aboard: true }) === null) {
    return ok({ ...state, boxPlacements: { ...state.boxPlacements, [p.boxId]: p } })
  }
  return ok({ ...state, boxPins: { ...state.boxPins, [p.boxId]: p } })
}

function setAboard(state: AppState, objectiveId: string, scu: number, ref: ReferenceData): ApplyResult {
  const found = findObjective(state, objectiveId)
  if (!found) return fail(`unknown objective ${objectiveId}`)
  const delivered = state.delivered[objectiveId] ?? 0
  if (!Number.isInteger(scu) || scu < 0 || scu > found.objective.scuTotal - delivered) {
    return fail('aboard must be an integer between 0 and the SCU not yet delivered')
  }
  const next = { ...state, aboard: { ...state.aboard, [objectiveId]: scu } }
  return ok(releaseStale(next, objectiveId, ref))
}

function setDelivered(state: AppState, objectiveId: string, scu: number, ref: ReferenceData): ApplyResult {
  const found = findObjective(state, objectiveId)
  if (!found) return fail(`unknown objective ${objectiveId}`)
  const total = found.objective.scuTotal
  if (!Number.isInteger(scu) || scu < 0 || scu > total) return fail('delivered must be an integer between 0 and the objective total')
  const aboard = Math.min(state.aboard[objectiveId] ?? 0, total - scu)
  const next = { ...state, delivered: { ...state.delivered, [objectiveId]: scu }, aboard: { ...state.aboard, [objectiveId]: aboard } }
  return ok(releaseStale(next, objectiveId, ref))
}

/** Switching ship drops placements and pins that are no longer a legal spot on the new ship. */
function selectShip(state: AppState, name: string | null, ref: ReferenceData, now: string): AppState {
  if (name === state.shipName) return state
  const ship = name === null ? null : ref.ships.find((s) => s.name === name)
  const moved = { ...state, shipName: name }
  // an entry stays only when it is still a legal spot on the new ship (a bay id can exist on both with another size)
  const stale = (map: Record<string, BoxPlacement>) => (id: string) => placementProblem(moved, map[id], ref) !== null
  const next = {
    ...moved,
    boxPlacements: withoutKeys(state.boxPlacements, stale(state.boxPlacements)),
    boxPins: withoutKeys(state.boxPins, stale(state.boxPins))
  }
  const count = (s: AppState): number => Object.keys(s.boxPlacements).length + Object.keys(s.boxPins).length
  if (count(next) === count(state)) return next
  const warnings = [...next.parseWarnings, { line: 'PLACEMENTS CLEARED: ship changed', at: now }]
  return { ...next, parseWarnings: warnings.slice(-MAX_PARSE_WARNINGS) }
}

function addManual(state: AppState, contract: Contract, ref: ReferenceData, now: string): ApplyResult {
  if (state.contracts[contract.id]) return fail(`contract ${contract.id} already exists`)
  let invalid = validate('title', contract.title, ref)
  if (!invalid && contract.reward !== null) invalid = validate('reward', contract.reward, ref)
  if (!invalid && contract.maxBoxSize !== null) invalid = validate('maxBoxSize', contract.maxBoxSize, ref)
  const ids = new Set<string>()
  for (const o of contract.objectives) {
    if (invalid) break
    invalid = validate('commodity', o.commodity, ref) ?? validate('scuTotal', o.scuTotal, ref)
    if (!invalid && o.pickup !== null) invalid = validate('pickup', o.pickup, ref)
    if (!invalid && o.destination !== null) invalid = validate('destination', o.destination, ref)
    if (!invalid && (!isNonEmptyString(o.id) || ids.has(o.id))) invalid = `invalid or duplicate objective id ${o.id}`
    ids.add(o.id)
  }
  if (invalid) return fail(invalid)

  const stamp = { origin: 'user' as const, at: now }
  const provenance: Contract['provenance'] = { title: stamp }
  if (contract.reward !== null) provenance.reward = stamp
  if (contract.maxBoxSize !== null) provenance.maxBoxSize = stamp
  const objectives = contract.objectives.map((o) => ({ ...o, rawCommodity: o.commodity }))
  for (const o of objectives) {
    provenance[`objectives.${o.id}.commodity`] = stamp
    provenance[`objectives.${o.id}.scuTotal`] = stamp
    if (o.pickup !== null) provenance[`objectives.${o.id}.pickup`] = stamp
    if (o.destination !== null) provenance[`objectives.${o.id}.destination`] = stamp
  }
  return ok(
    withContract(state, {
      ...contract,
      status: 'active',
      origin: 'user',
      rawPickup: contract.rawPickup ?? null,
      objectives,
      provenance,
      conflicts: []
    })
  )
}

/** Pure reducer: never mutates `state`. Failed commands return `ok: false` and change nothing. */
export function applyCommand(state: AppState, cmd: Command, ref: ReferenceData, now: string): ApplyResult {
  switch (cmd.type) {
    case 'contract.accepted': {
      if (state.contracts[cmd.id]) return ok(state)
      const stamp = { origin: cmd.origin, at: now }
      return ok(
        withContract(state, {
          id: cmd.id,
          title: cmd.title,
          status: 'active',
          origin: cmd.origin,
          acceptedAt: cmd.acceptedAt,
          reward: null,
          maxBoxSize: null,
          objectives: [],
          rawPickup: cmd.rawPickup,
          provenance: { title: stamp },
          conflicts: []
        })
      )
    }
    case 'objective.added':
      return addObjective(state, cmd, ref, now)
    case 'contract.ended': {
      const c = state.contracts[cmd.id]
      if (!c) return fail(`unknown contract ${cmd.id}`)
      if (!END_STATUSES.includes(cmd.status)) return fail(`invalid end status ${String(cmd.status)}`)
      // a user end (COMPLETE / ABANDON) owns the status like any other user edit
      const next = writeField(c, 'status', c.status, cmd.status, cmd.origin, now, (x) => ({ ...x, status: cmd.status }))
      if (next === c) return ok(state)
      const written = withContract(state, next)
      if (!END_STATUSES.includes(next.status)) return ok(written)
      // an ended contract's boxes are no longer planned: drop their placements and pins
      const mine = new Set(next.objectives.map((o) => o.id))
      return ok(releaseBoxes(written, (id) => mine.has(parseBoxId(id)?.objectiveId ?? '')))
    }
    case 'contract.reward':
      return editField(
        state,
        { type: 'field.edit', origin: cmd.origin, contractId: cmd.id, objectiveId: null, field: 'reward', value: cmd.amount },
        ref,
        now
      )
    case 'contract.manual':
      return addManual(state, cmd.contract, ref, now)
    case 'field.edit':
      return editField(state, cmd, ref, now)
    case 'cargo.pickedUp':
    case 'cargo.delivered':
      return moveCargo(state, cmd, ref)
    case 'route.setManualOrder':
      if (cmd.order !== null && cmd.order.some((id) => !ref.locationById.has(id))) return fail('order contains an unknown location')
      return ok({ ...state, manualOrder: cmd.order })
    case 'location.setCurrent':
      if (cmd.id !== null && !ref.locationById.has(cmd.id)) return fail(`unknown location ${cmd.id}`)
      return ok({ ...state, currentLocation: cmd.id })
    case 'location.setElevatorOverride': {
      if (!ref.locationById.has(cmd.id)) return fail(`unknown location ${cmd.id}`)
      const { [cmd.id]: _removed, ...rest } = state.elevatorOverrides
      return ok({ ...state, elevatorOverrides: cmd.value === null ? rest : { ...rest, [cmd.id]: cmd.value } })
    }
    case 'ship.select':
      if (cmd.name !== null && !ref.ships.some((s) => s.name === cmd.name)) return fail(`unknown ship ${cmd.name}`)
      return ok(selectShip(state, cmd.name, ref, now))
    case 'box.placeConfirmed':
      return cmd.origin === 'user' ? placeConfirmed(state, cmd.placements, ref) : fail('box commands are user-only')
    case 'box.move':
      return cmd.origin === 'user' ? moveBox(state, cmd.placement, ref) : fail('box commands are user-only')
    case 'box.release': {
      if (cmd.origin !== 'user') return fail('box commands are user-only')
      if (!Array.isArray(cmd.boxIds)) return fail('boxIds must be a list')
      const ids = new Set(cmd.boxIds)
      return ok(releaseBoxes(state, (id) => ids.has(id)))
    }
    case 'cargo.setAboard':
      return cmd.origin === 'user' ? setAboard(state, cmd.objectiveId, cmd.scu, ref) : fail('cargo corrections are user-only')
    case 'cargo.setDelivered':
      return cmd.origin === 'user' ? setDelivered(state, cmd.objectiveId, cmd.scu, ref) : fail('cargo corrections are user-only')
    case 'parse.warning':
      // a resync replays the same lines, so an identical warning is not recorded twice
      if (state.parseWarnings.some((w) => w.line === cmd.line && w.at === cmd.at)) return ok(state)
      return ok({ ...state, parseWarnings: [...state.parseWarnings, { line: cmd.line, at: cmd.at }].slice(-MAX_PARSE_WARNINGS) })
  }
}
