// Stop visits (spec stop-advance §1): a plan stop has no id, since the plan is rebuilt from the work left, so one visit
// to a place is named `<place>#<n>`. A number is allocated once and never reused in a run (SA-R14): the first plan stop
// at a place continues the visit still open there (work recorded, not finished, the ship not seen leaving), else takes
// the highest number used at the place + 1; later plan stops there the numbers after it. Client and server compute it
// from the same state and plan.
import type { Command, StopTag } from '../model/commands'
import type { AppState, Departure } from '../model/types'
import { nextStopIndex, type PlanStop, type PlanView } from './buildPlan'

/** the place of a visit key */
export const visitPlace = (id: string): string => id.slice(0, Math.max(0, id.lastIndexOf('#')))
/** the number of a visit key */
const visitNumber = (id: string): number => Number(id.slice(id.lastIndexOf('#') + 1)) || 0

/** the highest visit number used at `place` in this run: finished, closed or recorded */
function highestAt(state: Pick<AppState, 'run'>, place: string): number {
  const run = state.run
  const ids = [...(run?.doneStops ?? []), ...(run?.closedStops ?? []), ...(run?.stops ?? []).flatMap((s) => (s.id !== undefined ? [s.id] : []))]
  return ids.filter((id) => visitPlace(id) === place).reduce((n, id) => Math.max(n, visitNumber(id)), 0)
}

/**
 * The visit still open at `place`: work recorded under it, neither finished, closed nor left (`Run.leftStops`, a fact
 * the reducer records when the ship is placed elsewhere, so it replays the same on UNDO, REOPEN and restart) — except
 * the visit a live, unanswered YOU LEFT card asks about: its DONE finishes that same visit (SA-R17, SA-R22).
 */
export function openVisit(state: Pick<AppState, 'run' | 'currentLocation' | 'currentLocationSet' | 'departures'>, place: string): string | null {
  const run = state.run
  if (!run) return null
  const ended = new Set([...(run.doneStops ?? []), ...(run.closedStops ?? [])])
  const left = new Set(run.leftStops ?? [])
  const open = run.stops.filter((s) => s.id !== undefined && s.place === place && !ended.has(s.id))
  const last = open.sort((a, b) => visitNumber(b.id!) - visitNumber(a.id!))[0]
  if (!last) return null
  if (!left.has(last.id!)) return last.id!
  return state.departures?.some((d) => d.visit === last.id && !d.notDone && liveCard(state, d)) ? last.id! : null
}

/** the visit key of plan stop `index`; null without that stop */
export function visitKey(state: Pick<AppState, 'run' | 'currentLocation' | 'currentLocationSet' | 'departures'>, plan: Pick<PlanView, 'stops'>, index: number): string | null {
  const stop = plan.stops[index]
  if (!stop) return null
  const place = stop.locationId
  const earlier = plan.stops.slice(0, index).filter((s) => s.locationId === place).length
  const open = openVisit(state, place)
  if (open !== null && earlier === 0) return open
  return `${place}#${highestAt(state, place) + earlier + (open !== null ? 0 : 1)}`
}

/** the SCU a plan stop still moves (its picks and drops) */
export const stopScu = (stop: Pick<PlanStop, 'picks' | 'drops'>): number => [...stop.picks, ...stop.drops].reduce((n, l) => n + l.scu, 0)

/** One visit's batch data: its key, the work time (absent: the store's clock) and whether START may move (SA-R1). */
export interface StopVisit {
  id: string
  place: string
  at?: string
  start: boolean
  /** the run it belongs to (SA-R29); absent without a run */
  run?: string
}

/**
 * When the work at a stop really happened (SA-R2): the latest of the GAME LOG completions it records (`keys`); else,
 * for a stop the ship was seen leaving, when the log last placed it there, or when it left; else unknown (the store's
 * clock, i.e. now).
 */
export function workTime(state: Pick<AppState, 'logCompletions' | 'departures' | 'currentLocation' | 'currentLocationSet'>, place: string, keys: readonly string[] = [], visit?: string): string | undefined {
  const logged = keys.flatMap((k) => {
    const at = state.logCompletions?.[k]?.at
    return at !== undefined && !Number.isNaN(Date.parse(at)) ? [at] : []
  })
  if (logged.length > 0) return logged.reduce((a, b) => (Date.parse(b) > Date.parse(a) ? b : a))
  const left = state.departures?.find((d) => cardOf(d, place, visit) && liveCard(state, d))
  return left ? (left.since ?? left.at) : undefined
}

/**
 * A YOU LEFT card still about the current stay: not once the ship is placed back at its place after it (by the log or
 * the owner's START), when that card belongs to a stay that is over (SA-R16)
 */
export const liveCard = (state: Pick<AppState, 'currentLocation' | 'currentLocationSet'>, d: Pick<Departure, 'place' | 'at'>): boolean => {
  const set = state.currentLocationSet
  return !(state.currentLocation === d.place && set !== undefined && Date.parse(set.at) > Date.parse(d.at))
}

/** a YOU LEFT card about visit `visit` at `place` (a card saved before cards named their visit: by place alone) */
export const cardOf = (d: { place: string; visit?: string; notDone?: true }, place: string, visit?: string): boolean =>
  !d.notDone && d.place === place && (visit === undefined || d.visit === undefined || d.visit === visit)

/**
 * The visit of plan stop `index`: its key, the work time, and `start` — only the route's next stop with no departure
 * seen from its place (the owner is there now). Null without that stop.
 */
export function stopVisit(state: AppState, plan: Pick<PlanView, 'stops' | 'nextStop'>, index: number, keys: readonly string[] = []): StopVisit | null {
  const id = visitKey(state, plan, index)
  const stop = plan.stops[index]
  if (id === null || !stop) return null
  // only a card about this very visit says the ship left it (SA-R16): an old card at the place blocks nothing
  const left = state.departures?.some((d) => cardOf(d, stop.locationId, id) && liveCard(state, d)) ?? false
  const at = workTime(state, stop.locationId, keys, id)
  const run = state.run?.id
  return { id, place: stop.locationId, ...(at !== undefined && { at }), start: index === nextStopIndex(plan) && !left, ...(run !== undefined && { run }) }
}

/** the tag a visit's cargo commands carry */
const tagOf = (visit: StopVisit): StopTag => ({ id: visit.id, ...(visit.at !== undefined && { at: visit.at }), ...(visit.run !== undefined && { run: visit.run }) })

/** A batch's cargo commands tagged with the visit; `finish`: `stop.done` closes it (last, so a refusal undoes it all). */
export function withVisit(batch: readonly Command[], visit: StopVisit, finish: boolean): Command[] {
  const tag = tagOf(visit)
  // the batch-level run guard first (SA-R31): a batch of an archived run is refused before any of it applies, even one
  // with no cargo (a NONE HERE is only leg.setScu)
  const guard: Command[] = visit.run !== undefined ? [{ type: 'stop.run', origin: 'user', run: visit.run }] : []
  const body = batch.map((c): Command => (c.type === 'cargo.pickedUp' || c.type === 'cargo.delivered' ? { ...c, stop: tag } : c))
  // after a GAME LOG line's own completions (a second device still fails on those first, ALREADY CONFIRMED); the batch is
  // atomic, so nothing of it applies either way
  let at = 0
  while (at < body.length && body[at]!.type === 'log.completionHandled' && (body[at] as { quiet?: boolean }).quiet !== true) at++
  const tagged = [...body.slice(0, at), ...guard, ...body.slice(at)]
  if (!finish) return tagged
  return [...tagged, { type: 'stop.done', origin: 'user', id: visit.id, place: visit.place, ...(visit.at !== undefined && { at: visit.at }), start: visit.start, ...(visit.run !== undefined && { run: visit.run }) }]
}
