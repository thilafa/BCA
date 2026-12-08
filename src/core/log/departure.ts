// The departure card (spec stop-advance §4): when the game log shows the ship moved — a quantum arrival, or a log
// location at another place — the stops it was working at with work not recorded raise `stop.left`. Pure: the main
// process asks it on live log lines only (never the startup pass or a resync). It never records anything itself.
import type { Command } from '../model/commands'
import type { AppState, LogCompletion } from '../model/types'
import type { PlanView } from '../plan/buildPlan'
import { stopScu } from '../plan/stopVisit'
import { completionMapping } from './completionParts'

/** where a completion's work was: its parts' pickup places or destinations, else the stop it was bound to */
function completionPlaces(state: AppState, c: LogCompletion): string[] {
  const parts = completionMapping(state, c)?.parts
  if (!parts) return c.stop ? [c.stop] : []
  return parts.flatMap((p) => {
    for (const contract of Object.values(state.contracts)) {
      const o = contract.objectives.find((x) => x.id === p.objectiveId)
      if (!o) continue
      const place = c.side === 'dropoff' ? o.destination : (o.pickups.find((l) => l.id === p.legId)?.location ?? null)
      return place ? [place] : []
    }
    return []
  })
}

/**
 * The `stop.left` commands for a move from `from` (START before the line) to `to` (null: not known, a quantum
 * arrival): the place the ship was at, and the places of open GAME LOG completions logged since START was last set
 * (the ship worked there), each when the plan still has work there and no card is open for it yet; never `to`.
 * `since`: when the log last placed the ship there (START from the log, else the earliest such completion).
 */
export function departureCommands(state: AppState, plan: Pick<PlanView, 'stops'>, from: string | null, to: string | null, at: string): Command[] {
  const since = new Map<string, string | null>()
  if (from !== null) since.set(from, state.currentLocationSet?.origin === 'log' && state.currentLocation === from ? state.currentLocationSet.at : null)
  const setAt = state.currentLocationSet ? Date.parse(state.currentLocationSet.at) : -Infinity
  for (const c of Object.values(state.logCompletions ?? {})) {
    if (c.handled || state.contracts[c.missionId]?.status !== 'active' || Date.parse(c.at) < setAt) continue
    for (const place of completionPlaces(state, c)) {
      const known = since.get(place)
      if (known == null || Date.parse(c.at) < Date.parse(known)) since.set(place, c.at)
    }
  }
  const out: Command[] = []
  for (const [place, when] of since) {
    if (place === to || state.departures?.some((d) => d.place === place)) continue
    const stop = plan.stops.find((s) => s.locationId === place)
    const scu = stop ? stopScu(stop) : 0
    if (scu <= 0) continue
    out.push({ type: 'stop.left', origin: 'log', place, at, scu, since: when })
  }
  return out
}
