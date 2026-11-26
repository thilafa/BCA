import type { Command } from '../model/commands'
import { looksLikeContractEvent, parseLine, parseTimestamp, type MarkerEntry, type ParsedLine } from './parser'

/** Mutable state carried across lines; create one per pass over a log. */
export interface LogContext {
  lastCompletedId: string | null
  /** mission ids accepted as hauling contracts; everything else is ignored */
  haulingIds: Set<string>
}

export function createLogContext(): LogContext {
  return { lastCompletedId: null, haulingIds: new Set() }
}

/** Maps one parsed line to commands. Only hauling contracts produce any. */
export function toCommands(parsed: ParsedLine, ctx: LogContext): Command[] {
  if (!parsed) return []
  switch (parsed.kind) {
    case 'accepted': {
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
      const { event } = parsed
      if (!ctx.haulingIds.has(event.missionId)) return []
      return [
        {
          type: 'objective.added',
          origin: 'log',
          contractId: event.missionId,
          commodity: event.commodity,
          scuTotal: event.scuAmount,
          rawDestination: event.destination
        }
      ]
    }
    case 'ended': {
      const { event } = parsed
      if (!ctx.haulingIds.has(event.missionId)) return []
      const status = event.completion === 'Complete' ? 'completed' : event.completion === 'Abandon' ? 'abandoned' : 'failed'
      return [{ type: 'contract.ended', origin: 'log', id: event.missionId, status }]
    }
    case 'completeNotice':
      if (ctx.haulingIds.has(parsed.missionId)) ctx.lastCompletedId = parsed.missionId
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

/** Parses lines in order and returns every resulting command. One markers map spans the batch. */
export function linesToCommands(lines: string[], ctx: LogContext, markers = new Map<string, MarkerEntry>()): Command[] {
  const commands: Command[] = []
  for (const line of lines) {
    const parsed = parseLine(line, markers)
    if (parsed) {
      commands.push(...toCommands(parsed, ctx))
    } else if (looksLikeContractEvent(line)) {
      commands.push({ type: 'parse.warning', origin: 'log', line, at: parseTimestamp(line) ?? new Date().toISOString() })
    }
  }
  return commands
}
