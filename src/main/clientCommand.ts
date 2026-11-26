import type { Command, EditableField } from '../core/model/commands'
import type { BoxPlacement } from '../core/hold/types'
import type { Contract, Objective } from '../core/model/types'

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

function objective(raw: unknown): Objective {
  if (!isObject(raw)) throw new Error('objectives must be objects')
  const commodity = str(raw, 'commodity')
  return {
    id: str(raw, 'id'),
    commodity,
    rawCommodity: raw.rawCommodity === undefined ? commodity : str(raw, 'rawCommodity'),
    scuTotal: num(raw, 'scuTotal'),
    pickup: strOrNull(raw, 'pickup'),
    rawPickup: strOrNull(raw, 'rawPickup'),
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

function contract(raw: unknown): Contract {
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
    case 'contract.reward':
      return { type: raw.type, origin, id: str(raw, 'id'), amount: num(raw, 'amount') }
    case 'contract.manual':
      return { type: raw.type, origin, contract: contract(raw.contract) }
    case 'field.edit': {
      const field = str(raw, 'field') as EditableField
      if (!EDITABLE_FIELDS.includes(field)) throw new Error(`field ${field} cannot be edited`)
      if (!('value' in raw)) throw new Error('value is required')
      if (raw.objectiveId !== null && typeof raw.objectiveId !== 'string') throw new Error('objectiveId must be a string or null')
      return { type: raw.type, origin, contractId: str(raw, 'contractId'), objectiveId: raw.objectiveId, field, value: raw.value }
    }
    case 'cargo.pickedUp': {
      const cmd: Command = { type: raw.type, origin, objectiveId: str(raw, 'objectiveId'), scu: num(raw, 'scu'), ...boxIds(raw) }
      if (raw.placements === undefined) return cmd
      if (!Array.isArray(raw.placements)) throw new Error('placements must be an array')
      return { ...cmd, placements: raw.placements.map(placement) }
    }
    case 'cargo.delivered':
      return { type: raw.type, origin, objectiveId: str(raw, 'objectiveId'), scu: num(raw, 'scu'), ...boxIds(raw) }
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
    default:
      // parse.warning and anything unknown: only the log produces those
      throw new Error(`unknown command type: ${String(raw.type)}`)
  }
}
