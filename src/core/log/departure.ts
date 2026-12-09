// The departure card (spec stop-advance §4): when the game log shows the ship moved — a quantum arrival, or a log
// location at another place — the stop visit it was working at with work not recorded raises `stop.left`. Pure: the
// main process asks it on live log lines only (never the startup pass or a resync). It never records anything itself.
import type { Command } from '../model/commands'
import type { AppState, LogCompletion } from '../model/types'
import type { CargoLine, PlanStop, PlanView } from '../plan/buildPlan'
import { soleLeg } from '../model/legs'
import { visitKey, visitPlace } from '../plan/stopVisit'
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
 * The SCU of a plan stop that can be done there now (SA-R15): every pickup, and the drops of cargo already aboard (a
 * drop of cargo picked up at a later stop belongs to a later visit).
 */
export function workableScu(state: Pick<AppState, 'aboard'>, stop: Pick<PlanStop, 'picks' | 'drops'>): number {
  const left = new Map<string, number>()
  let scu = stop.picks.reduce((n, l) => n + l.scu, 0)
  for (const d of stop.drops) {
    const aboard = left.get(d.objectiveId) ?? state.aboard[d.objectiveId] ?? 0
    const take = Math.min(aboard, d.scu)
    left.set(d.objectiveId, aboard - take)
    scu += take
  }
  return scu
}

/** a plan line's STOP DONE row key: `pick:<legId>` (a one-pickup objective's sole leg when the line names none), `drop:<objectiveId>` */
export function lineKey(state: Pick<AppState, 'contracts'>, line: Pick<CargoLine, 'objectiveId' | 'legId'>, side: 'pick' | 'drop'): string | null {
  if (side === 'drop') return `drop:${line.objectiveId}`
  if (line.legId !== null) return `pick:${line.legId}`
  for (const c of Object.values(state.contracts)) {
    const o = c.objectives.find((x) => x.id === line.objectiveId)
    if (o) return soleLeg(o) ? `pick:${soleLeg(o)!.id}` : null
  }
  return null
}

/**
 * The STOP DONE row keys of a plan stop's work that can be done there now (SA-R24): every pickup, and the drops of
 * cargo aboard. The card asks about these only, as they were when it was raised.
 */
export function workableParts(state: Pick<AppState, 'aboard' | 'contracts'>, stop: Pick<PlanStop, 'picks' | 'drops'>): string[] {
  const picks = stop.picks.flatMap((l) => lineKey(state, l, 'pick') ?? [])
  const drops = stop.drops.filter((l) => (state.aboard[l.objectiveId] ?? 0) > 0).flatMap((l) => lineKey(state, l, 'drop') ?? [])
  return [...new Set([...picks, ...drops])]
}
/** when the latest visit finished at `place` was recorded (its record's time); null: none */
function lastFinishedAt(state: AppState, place: string): number | null {
  const done = new Set(state.run?.doneStops ?? [])
  const times = (state.run?.stops ?? []).filter((s) => s.id !== undefined && done.has(s.id) && visitPlace(s.id) === place).map((s) => Date.parse(s.at))
  return times.length > 0 ? Math.max(...times) : null
}

/**
 * The `stop.left` commands for a move from `from` (START before the line) to `to` (null: not known, a quantum
 * arrival), with `plan` the plan before the move (SA-R15):
 * - the place the ship was at, when its visit is the route's next stop (the stop the ship was working at, not a later
 *   visit to the same place);
 * - the places of open GAME LOG completions logged since START was last set (the ship worked there);
 * each with work that can be done there now, never `to`, and not when a visit there was finished after the ship
 * arrived (a deliberate ADJUST leaves its LEFT AT line instead) or a card is open for the same stay.
 * `since`: when the ship was placed there (START's time, else the earliest such completion).
 */
export function departureCommands(state: AppState, plan: Pick<PlanView, 'stops'>, from: string | null, to: string | null, at: string): Command[] {
  const set = state.currentLocationSet
  const since = new Map<string, string | null>()
  if (from !== null && plan.stops[0]?.locationId === from) since.set(from, state.currentLocation === from && set ? set.at : null)
  const setAt = set ? Date.parse(set.at) : -Infinity
  for (const c of Object.values(state.logCompletions ?? {})) {
    if (c.handled || state.contracts[c.missionId]?.status !== 'active' || Date.parse(c.at) < setAt) continue
    for (const place of completionPlaces(state, c)) {
      const known = since.get(place)
      if (known == null || Date.parse(c.at) < Date.parse(known)) since.set(place, c.at)
    }
  }
  const out: Command[] = []
  for (const [place, when] of since) {
    if (place === to) continue
    const card = state.departures?.find((d) => d.place === place)
    if (card && !(when !== null && Date.parse(when) > Date.parse(card.at))) continue
    const finished = lastFinishedAt(state, place)
    if (finished !== null && (when === null || finished >= Date.parse(when))) continue
    const index = plan.stops.findIndex((s) => s.locationId === place)
    const stop = plan.stops[index]
    const scu = stop ? workableScu(state, stop) : 0
    if (scu <= 0) continue
    const visit = visitKey(state, plan, index)
    out.push({ type: 'stop.left', origin: 'log', place, at, scu, since: when, ...(visit !== null && { visit }), parts: workableParts(state, stop!) })
  }
  return out
}
