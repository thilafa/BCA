import type { Command } from '../model/commands'
import { completionKey, type AppState } from '../model/types'
import { pickupMarkers, soleMarker } from './markerResolve'
import { EPOCH, deliverObjectiveMissionId, looksLikeContractEvent, parseLine, parseTimestamp, type MarkerEntry, type MarkerPoint, type ObjectiveEvent, type ParsedLine } from './parser'

/** Mutable state carried across lines; create one per pass over a log. */
export interface LogContext {
  lastCompletedId: string | null
  /** mission ids accepted as hauling contracts; everything else is ignored */
  haulingIds: Set<string>
  /** marker lines seen so far, so live tailing and resync share one mechanism */
  markers: Map<string, MarkerEntry>
  /** most recent line timestamp; stands in for lines that carry none */
  lastTimestamp: string | null
  /** objectives already turned into commands, per mission, with the marker positions they carried */
  sent: Map<string, { objectives: ObjectiveEvent[]; sig: string }>
  /** completion keys already sent: the game often logs the same completion line twice */
  completed: Set<string>
  /** the last inventory location code, until a QT route line says the player is leaving */
  lastInventory: { code: string; at: string } | null
}

/** an inventory code this recent before a completion says where the player is */
export const INVENTORY_CODE_MAX_MS = 5 * 60_000

export function createLogContext(): LogContext {
  return { lastCompletedId: null, haulingIds: new Set(), markers: new Map(), lastTimestamp: null, sent: new Map(), completed: new Set(), lastInventory: null }
}

/**
 * A fresh context that already knows every log contract in `state`, so objective, end and reward
 * lines for contracts accepted in an earlier game session (an earlier Game.log) still apply.
 */
export function logContextFor(state: AppState): LogContext {
  const ctx = createLogContext()
  for (const c of Object.values(state.contracts)) if (c.origin === 'log') ctx.haulingIds.add(c.id)
  // Polish 4: archived contracts too, so a payment logged after the archive still reaches its history entry
  for (const run of state.history) for (const c of run.contracts) ctx.haulingIds.add(c.id)
  return ctx
}

const positionOf = ({ x, y, z }: MarkerPoint) => ({ x, y, z })

/** The marker positions an objective command carries; a change means a late marker arrived. */
const markerSignature = (marker: MarkerEntry | undefined): string =>
  marker ? JSON.stringify([soleMarker(marker, 'dropoff')?.index ?? null, pickupMarkers(marker).map((p) => p.index)]) : ''

function objectiveCommand(event: ObjectiveEvent, marker: MarkerEntry | undefined): Command {
  const dropoff = marker ? soleMarker(marker, 'dropoff') : null
  const pickups = marker ? pickupMarkers(marker) : []
  return {
    type: 'objective.added',
    origin: 'log',
    contractId: event.missionId,
    commodity: event.commodity,
    scuTotal: event.scuAmount,
    rawDestination: event.destination,
    ...(event.logIndex !== undefined && { logIndex: event.logIndex }),
    ...(dropoff && { destPos: positionOf(dropoff) }),
    ...(pickups.length > 0 && { pickupLegs: pickups.map((p) => ({ index: p.index, pos: positionOf(p.point) })) })
  }
}

/** Maps one parsed line to commands. Only hauling contracts produce any. */
export function toCommands(parsed: ParsedLine, ctx: LogContext): Command[] {
  if (!parsed) return []
  switch (parsed.kind) {
    case 'accepted': {
      ctx.lastCompletedId = null
      if (!parsed.isHauling) return []
      const { event } = parsed
      ctx.haulingIds.add(event.missionId)
      return [
        {
          type: 'contract.accepted',
          origin: 'log',
          id: event.missionId,
          title: event.title,
          acceptedAt: event.acceptedAt,
          rawPickup: event.pickup || null
        }
      ]
    }
    case 'objective': {
      ctx.lastCompletedId = null
      const { event } = parsed
      if (!ctx.haulingIds.has(event.missionId)) return []
      const marker = ctx.markers.get(event.missionId)
      const known = ctx.sent.get(event.missionId)?.objectives ?? []
      ctx.sent.set(event.missionId, { objectives: [...known.filter((o) => o.commodity !== event.commodity || o.destination !== event.destination), event], sig: markerSignature(marker) })
      return [objectiveCommand(event, marker)]
    }
    case 'marker': {
      // a marker that arrives after its contract's objectives adds its legs and fills its positions now
      const sent = ctx.sent.get(parsed.missionId)
      const marker = ctx.markers.get(parsed.missionId)
      if (!sent || !marker || sent.sig === markerSignature(marker)) return []
      sent.sig = markerSignature(marker)
      return sent.objectives.map((o) => objectiveCommand(o, marker))
    }
    case 'ended': {
      ctx.lastCompletedId = null
      const { event } = parsed
      if (!ctx.haulingIds.has(event.missionId)) return []
      const status = event.completion === 'Complete' ? 'completed' : event.completion === 'Abandon' ? 'abandoned' : 'failed'
      return [{ type: 'contract.ended', origin: 'log', id: event.missionId, status, ...(ctx.lastTimestamp && { at: ctx.lastTimestamp }) }]
    }
    case 'completeNotice':
      // an Awarded line only counts when it directly follows the notice of a hauling contract
      ctx.lastCompletedId = ctx.haulingIds.has(parsed.missionId) ? parsed.missionId : null
      return []
    case 'awarded': {
      const id = ctx.lastCompletedId
      if (id === null) return []
      ctx.lastCompletedId = null
      return [{ type: 'contract.reward', origin: 'log', id, amount: parsed.amount, ...(ctx.lastTimestamp && { at: ctx.lastTimestamp }) }]
    }
    case 'objectiveCompleted': {
      const { missionId, side, index, at } = parsed.event
      if (!ctx.haulingIds.has(missionId)) return []
      const key = completionKey(missionId, side, index)
      if (ctx.completed.has(key)) return []
      ctx.completed.add(key)
      // the inventory code just before it, with no QT route in between (a route means the player flew elsewhere)
      const inv = ctx.lastInventory
      const age = inv ? Date.parse(at) - Date.parse(inv.at) : NaN
      const fresh = inv && age >= 0 && age <= INVENTORY_CODE_MAX_MS ? { inventoryCode: inv.code } : {}
      return [{ type: 'log.objectiveCompleted', origin: 'log', missionId, side, index, at, ...fresh }]
    }
    case 'location': {
      const { event } = parsed
      ctx.lastInventory = event.source === 'inventory' ? { code: event.code, at: event.at } : null
      return [event.source === 'inventory' ? { type: 'location.fromLog', origin: 'log', at: event.at, code: event.code } : { type: 'location.fromLog', origin: 'log', at: event.at, name: event.name }]
    }
    default:
      return []
  }
}

/**
 * Whether a line `parseLine` did not understand is worth a parse warning: any contract event, except a
 * "Deliver" objective of a mission that is not a tracked hauling contract (a data drive, a package, ...).
 * A Deliver objective naming no mission still warns, and so does an unparsed Accepted, Complete or
 * EndMission line whatever its mission (an unparsed Accepted line is the format change this is here for).
 */
function warnsUnparsed(line: string, ctx: LogContext): boolean {
  if (!looksLikeContractEvent(line)) return false
  const missionId = deliverObjectiveMissionId(line)
  return missionId === undefined || missionId === null || ctx.haulingIds.has(missionId)
}

/** Parses lines in order and returns every resulting command; markers and timestamps live in `ctx`. */
export function linesToCommands(lines: string[], ctx: LogContext): Command[] {
  const commands: Command[] = []
  for (const line of lines) {
    const stamp = parseTimestamp(line)
    if (stamp) ctx.lastTimestamp = stamp
    const at = ctx.lastTimestamp ?? EPOCH
    const parsed = parseLine(line, ctx.markers, at)
    if (parsed) {
      commands.push(...toCommands(parsed, ctx))
    } else if (warnsUnparsed(line, ctx)) {
      commands.push({ type: 'parse.warning', origin: 'log', line, at })
    }
  }
  return commands
}
