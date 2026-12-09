import type { Command, EditableField, ManualContract, ManualObjective, StopTag } from '../core/model/commands'
import type { BoxPlacement } from '../core/hold/types'
import { pickupsProblem } from '../core/model/legs'
import type { PickupLeg } from '../core/model/types'
import { isLocationPlaceholder } from '../core/reader/normalize'

/**
 * Validates a command sent by a client (the window or a LAN tablet) and rebuilds it from its known
 * fields with origin 'user': clients act for the user, so they can never pose as the log. Values the
 * reducer checks against reference data (ids, ranges) are left to it; this only guarantees shape.
 */
export function parseClientCommand(raw: unknown): { command: Command } | { error: string } {
  try {
    return { command: build(raw) }
  } catch (e) {
    return { error: e instanceof Error ? e.message : String(e) }
  }
}

const EDITABLE_FIELDS: readonly EditableField[] = ['title', 'reward', 'maxBoxSize', 'commodity', 'scuTotal', 'pickup', 'destination']

type Fields = Record<string, unknown>

const isObject = (v: unknown): v is Fields => typeof v === 'object' && v !== null && !Array.isArray(v)

function str(o: Fields, key: string): string {
  if (typeof o[key] !== 'string') throw new Error(`${key} must be a string`)
  return o[key]
}
/** A pickup's read text is kept only when it is the game's location placeholder the place stands in for; any other text is dropped. */
function placeholderText<K extends 'rawLocation' | 'rawText'>(o: Fields, key: K): { [k in K]?: string } {
  const text = o[key]
  return typeof text === 'string' && isLocationPlaceholder(text) ? ({ [key]: text } as { [k in K]?: string }) : {}
}
function strOrNull(o: Fields, key: string): string | null {
  return o[key] === null || o[key] === undefined ? null : str(o, key)
}
function num(o: Fields, key: string): number {
  if (typeof o[key] !== 'number' || !Number.isFinite(o[key])) throw new Error(`${key} must be a finite number`)
  return o[key]
}
function numOrNull(o: Fields, key: string): number | null {
  return o[key] === null || o[key] === undefined ? null : num(o, key)
}

const LEG_SOURCES: readonly PickupLeg['source'][] = ['log', 'reader', 'user', 'single']

function leg(raw: unknown): PickupLeg {
  if (!isObject(raw)) throw new Error('pickups must be objects')
  const source = str(raw, 'source') as PickupLeg['source']
  if (!LEG_SOURCES.includes(source)) throw new Error(`invalid pickup source ${source}`)
  return { id: str(raw, 'id'), location: strOrNull(raw, 'location'), rawLocation: strOrNull(raw, 'rawLocation'), scu: numOrNull(raw, 'scu'), source }
}

function objective(raw: unknown): ManualObjective {
  if (!isObject(raw)) throw new Error('objectives must be objects')
  const commodity = str(raw, 'commodity')
  if (raw.pickups !== undefined && !Array.isArray(raw.pickups)) throw new Error('pickups must be an array')
  const id = str(raw, 'id')
  const scuTotal = num(raw, 'scuTotal')
  const pickups = raw.pickups === undefined ? undefined : raw.pickups.map(leg)
  // the leg id scheme and the single-leg rule; the reducer checks the rest against the state
  const problem = pickups === undefined ? null : pickupsProblem(id, scuTotal, pickups)
  if (problem) throw new Error(problem)
  return {
    id,
    commodity,
    rawCommodity: raw.rawCommodity === undefined ? commodity : str(raw, 'rawCommodity'),
    scuTotal,
    ...(pickups === undefined ? {} : { pickups }),
    destination: strOrNull(raw, 'destination'),
    rawDestination: strOrNull(raw, 'rawDestination')
  }
}

function placement(raw: unknown): BoxPlacement {
  if (!isObject(raw)) throw new Error('placement must be an object')
  if (typeof raw.rotated !== 'boolean') throw new Error('rotated must be a boolean')
  return {
    boxId: str(raw, 'boxId'),
    bayId: str(raw, 'bayId'),
    x: num(raw, 'x'),
    y: num(raw, 'y'),
    z: num(raw, 'z'),
    w: num(raw, 'w'),
    l: num(raw, 'l'),
    h: num(raw, 'h'),
    rotated: raw.rotated
  }
}

function idList(o: Fields, key: string): string[] {
  const v = o[key]
  if (!Array.isArray(v) || !v.every((id) => typeof id === 'string')) throw new Error(`${key} must be a list of strings`)
  return [...(v as string[])]
}

/** the optional box hints of a cargo command (which boxes moved, ids as the client saw them) */
const boxIds = (o: Fields): { boxIds?: string[] } => (o.boxIds === undefined ? {} : { boxIds: idList(o, 'boxIds') })

/** an optional time field, kept only when it reads as a time */
function time(o: Fields, key: string): { at?: string } {
  if (o[key] === undefined) return {}
  const v = str(o, key)
  if (Number.isNaN(Date.parse(v))) throw new Error(`${key} must be a timestamp`)
  return { at: v }
}

/** the optional stop visit of a cargo command (spec stop-advance §1) */
function stopTag(o: Fields): { stop?: StopTag } {
  if (o.stop === undefined) return {}
  if (!isObject(o.stop)) throw new Error('stop must be an object')
  return { stop: { id: str(o.stop, 'id'), ...time(o.stop, 'at'), ...(o.stop.run !== undefined && { run: str(o.stop, 'run') }) } }
}

function contract(raw: unknown): ManualContract {
  if (!isObject(raw)) throw new Error('contract must be an object')
  if (!Array.isArray(raw.objectives)) throw new Error('objectives must be an array')
  return {
    id: str(raw, 'id'),
    title: str(raw, 'title'),
    status: 'active',
    origin: 'user',
    acceptedAt: str(raw, 'acceptedAt'),
    reward: numOrNull(raw, 'reward'),
    maxBoxSize: numOrNull(raw, 'maxBoxSize'),
    objectives: raw.objectives.map(objective),
    rawPickup: strOrNull(raw, 'rawPickup'),
    provenance: {},
    conflicts: []
  }
}

function build(raw: unknown): Command {
  if (!isObject(raw)) throw new Error('command must be an object')
  const origin = 'user' as const
  switch (raw.type) {
    case 'contract.accepted':
      return { type: raw.type, origin, id: str(raw, 'id'), title: str(raw, 'title'), acceptedAt: str(raw, 'acceptedAt'), rawPickup: strOrNull(raw, 'rawPickup') }
    case 'objective.added':
      return {
        type: raw.type,
        origin,
        contractId: str(raw, 'contractId'),
        commodity: str(raw, 'commodity'),
        scuTotal: num(raw, 'scuTotal'),
        rawDestination: str(raw, 'rawDestination')
      }
    case 'contract.ended': {
      const status = str(raw, 'status')
      if (status !== 'completed' && status !== 'abandoned' && status !== 'failed') throw new Error('status must be completed, abandoned or failed')
      return { type: raw.type, origin, id: str(raw, 'id'), status }
    }
    case 'contract.remove':
    case 'contract.restore':
      return { type: raw.type, origin, id: str(raw, 'id') }
    case 'contract.reward':
      return { type: raw.type, origin, id: str(raw, 'id'), amount: num(raw, 'amount') }
    case 'contract.manual':
      return { type: raw.type, origin, contract: contract(raw.contract) }
    case 'field.edit': {
      const field = str(raw, 'field') as EditableField
      if (!EDITABLE_FIELDS.includes(field)) throw new Error(`field ${field} cannot be edited`)
      if (!('value' in raw)) throw new Error('value is required')
      if (raw.objectiveId !== null && typeof raw.objectiveId !== 'string') throw new Error('objectiveId must be a string or null')
      return { type: raw.type, origin, contractId: str(raw, 'contractId'), objectiveId: raw.objectiveId, field, value: raw.value, ...placeholderText(raw, 'rawText') }
    }
    case 'cargo.pickedUp': {
      const legId = raw.legId === undefined ? {} : { legId: str(raw, 'legId') }
      const cmd: Command = { type: raw.type, origin, objectiveId: str(raw, 'objectiveId'), scu: num(raw, 'scu'), ...boxIds(raw), ...legId, ...stopTag(raw) }
      if (raw.placements === undefined) return cmd
      if (!Array.isArray(raw.placements)) throw new Error('placements must be an array')
      return { ...cmd, placements: raw.placements.map(placement) }
    }
    case 'cargo.delivered':
      return { type: raw.type, origin, objectiveId: str(raw, 'objectiveId'), scu: num(raw, 'scu'), ...boxIds(raw), ...stopTag(raw) }
    case 'stop.done': {
      if (raw.start !== undefined && typeof raw.start !== 'boolean') throw new Error('start must be a boolean')
      return { type: raw.type, origin, id: str(raw, 'id'), place: str(raw, 'place'), ...time(raw, 'at'), ...(raw.start === true && { start: true }), ...(raw.run !== undefined && { run: str(raw, 'run') }) }
    }
    case 'stop.run':
      return { type: raw.type, origin, run: str(raw, 'run') }
    case 'departure.dismiss':
      return { type: raw.type, origin, place: str(raw, 'place') }
    case 'route.setManualOrder': {
      const order = raw.order
      if (order !== null && !(Array.isArray(order) && order.every((id) => typeof id === 'string'))) throw new Error('order must be a list of ids or null')
      return { type: raw.type, origin, order: order === null ? null : [...(order as string[])] }
    }
    case 'location.setCurrent':
      return { type: raw.type, origin, id: strOrNull(raw, 'id') }
    case 'location.setElevatorOverride': {
      if (raw.value !== null && typeof raw.value !== 'boolean') throw new Error('value must be a boolean or null')
      return { type: raw.type, origin, id: str(raw, 'id'), value: raw.value }
    }
    case 'box.placeConfirmed':
      if (!Array.isArray(raw.placements)) throw new Error('placements must be an array')
      return { type: raw.type, origin, placements: raw.placements.map(placement) }
    case 'box.move':
      return { type: raw.type, origin, placement: placement(raw.placement) }
    case 'box.release':
      return { type: raw.type, origin, boxIds: idList(raw, 'boxIds') }
    case 'cargo.setAboard':
    case 'cargo.setDelivered':
      return { type: raw.type, origin, objectiveId: str(raw, 'objectiveId'), scu: num(raw, 'scu') }
    case 'ship.select':
      return { type: raw.type, origin, name: strOrNull(raw, 'name') }
    case 'leg.setScu':
      return { type: raw.type, origin, objectiveId: str(raw, 'objectiveId'), legId: str(raw, 'legId'), scu: numOrNull(raw, 'scu') }
    case 'leg.setLocation':
      return { type: raw.type, origin, objectiveId: str(raw, 'objectiveId'), legId: str(raw, 'legId'), location: strOrNull(raw, 'location'), ...placeholderText(raw, 'rawLocation') }
    case 'leg.add':
      return { type: raw.type, origin, objectiveId: str(raw, 'objectiveId'), location: strOrNull(raw, 'location'), ...placeholderText(raw, 'rawLocation') }
    case 'leg.remove':
      return { type: raw.type, origin, objectiveId: str(raw, 'objectiveId'), legId: str(raw, 'legId') }
    case 'box.setOffGrid':
      if (typeof raw.offGrid !== 'boolean') throw new Error('offGrid must be a boolean')
      return { type: raw.type, origin, boxIds: idList(raw, 'boxIds'), offGrid: raw.offGrid }
    case 'log.completionHandled':
      if (raw.quiet !== undefined && raw.quiet !== true) throw new Error('quiet must be true when given')
      return { type: raw.type, origin, key: str(raw, 'key'), ...(raw.quiet === true && { quiet: true }) }
    case 'run.archive':
      return { type: raw.type, origin }
    case 'parse.warnings.dismiss':
      // the cutoff is the server's clock: a client's `at` is never carried
      return { type: raw.type, origin }
    default:
      // parse.warning, log completions and log locations and anything unknown: only the log produces those
      throw new Error(`unknown command type: ${String(raw.type)}`)
  }
}
