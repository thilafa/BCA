import type { Command } from '../model/commands'
import type { AppState } from '../model/types'
import { pickupMarkers, soleMarker } from './markerResolve'
import { EPOCH, looksLikeContractEvent, parseLine, parseTimestamp, type MarkerEntry, type MarkerPoint, type ParsedLine } from './parser'

/** Mutable state carried across lines; create one per pass over a log. */
export interface LogContext {
  lastCompletedId: string | null
  /** mission ids accepted as hauling contracts; everything else is ignored */
  haulingIds: Set<string>
  /** marker lines seen so far, so live tailing and resync share one mechanism */
  markers: Map<string, MarkerEntry>
  /** most recent line timestamp; stands in for lines that carry none */
  lastTimestamp: string | null
}

export function createLogContext(): LogContext {
  return { lastCompletedId: null, haulingIds: new Set(), markers: new Map(), lastTimestamp: null }
}

/**
 * A fresh context that already knows every log contract in `state`, so objective, end and reward
 * lines for contracts accepted in an earlier game session (an earlier Game.log) still apply.
 */
export function logContextFor(state: AppState): LogContext {
  const ctx = createLogContext()
  for (const c of Object.values(state.contracts)) if (c.origin === 'log') ctx.haulingIds.add(c.id)
  return ctx
}

const positionOf = ({ x, y, z }: MarkerPoint) => ({ x, y, z })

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
      const dropoff = marker ? soleMarker(marker, 'dropoff') : null
      const pickups = marker ? pickupMarkers(marker) : []
      return [
        {
          type: 'objective.added',
          origin: 'log',
          contractId: event.missionId,
          commodity: event.commodity,
          scuTotal: event.scuAmount,
          rawDestination: event.destination,
          ...(dropoff && { destPos: positionOf(dropoff) }),
          ...(pickups.length > 0 && { pickupLegs: pickups.map((p) => ({ index: p.index, pos: positionOf(p.point) })) })
        }
      ]
    }
    case 'ended': {
      ctx.lastCompletedId = null
      const { event } = parsed
      if (!ctx.haulingIds.has(event.missionId)) return []
      const status = event.completion === 'Complete' ? 'completed' : event.completion === 'Abandon' ? 'abandoned' : 'failed'
      return [{ type: 'contract.ended', origin: 'log', id: event.missionId, status }]
    }
    case 'completeNotice':
      // an Awarded line only counts when it directly follows the notice of a hauling contract
      ctx.lastCompletedId = ctx.haulingIds.has(parsed.missionId) ? parsed.missionId : null
      return []
    case 'awarded': {
      const id = ctx.lastCompletedId
      if (id === null) return []
      ctx.lastCompletedId = null
      return [{ type: 'contract.reward', origin: 'log', id, amount: parsed.amount }]
    }
    default:
      return []
  }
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
    } else if (looksLikeContractEvent(line)) {
      commands.push({ type: 'parse.warning', origin: 'log', line, at })
    }
  }
  return commands
}
