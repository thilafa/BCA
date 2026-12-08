// Stop visits (spec stop-advance §1): a plan stop has no id, since the plan is rebuilt from the work left, so one visit
// to a place is named `<place>#<n>` — n counts the visits to that place the run already finished (Run.doneStops) and
// the plan's stops there before it. Client and server compute it from the same state and plan.
import type { Command, StopTag } from '../model/commands'
import type { AppState } from '../model/types'
import { nextStopIndex, type PlanStop, type PlanView } from './buildPlan'

/** the place of a visit key */
export const visitPlace = (id: string): string => id.slice(0, Math.max(0, id.lastIndexOf('#')))

/** how many visits to `place` the run finished */
const finishedAt = (state: Pick<AppState, 'run'>, place: string): number => (state.run?.doneStops ?? []).filter((id) => visitPlace(id) === place).length

/** the visit key of plan stop `index`; null without that stop */
export function visitKey(state: Pick<AppState, 'run'>, plan: Pick<PlanView, 'stops'>, index: number): string | null {
  const stop = plan.stops[index]
  if (!stop) return null
  const earlier = plan.stops.slice(0, index).filter((s) => s.locationId === stop.locationId).length
  return `${stop.locationId}#${finishedAt(state, stop.locationId) + earlier + 1}`
}

/** the SCU a plan stop still moves (its picks and drops) */
export const stopScu = (stop: Pick<PlanStop, 'picks' | 'drops'>): number => [...stop.picks, ...stop.drops].reduce((n, l) => n + l.scu, 0)

/** One visit's batch data: its key, the work time (absent: the store's clock) and whether START may move (SA-R1). */
export interface StopVisit {
  id: string
  place: string
  at?: string
  start: boolean
}

/**
 * When the work at a stop really happened (SA-R2): the latest of the GAME LOG completions it records (`keys`); else,
 * for a stop the ship was seen leaving, when the log last placed it there, or when it left; else unknown (the store's
 * clock, i.e. now).
 */
export function workTime(state: Pick<AppState, 'logCompletions' | 'departures'>, place: string, keys: readonly string[] = []): string | undefined {
  const logged = keys.flatMap((k) => {
    const at = state.logCompletions?.[k]?.at
    return at !== undefined && !Number.isNaN(Date.parse(at)) ? [at] : []
  })
  if (logged.length > 0) return logged.reduce((a, b) => (Date.parse(b) > Date.parse(a) ? b : a))
  const left = state.departures?.find((d) => d.place === place)
  return left ? (left.since ?? left.at) : undefined
}

/**
 * The visit of plan stop `index`: its key, the work time, and `start` — only the route's next stop with no departure
 * seen from its place (the owner is there now). Null without that stop.
 */
export function stopVisit(state: AppState, plan: Pick<PlanView, 'stops' | 'nextStop'>, index: number, keys: readonly string[] = []): StopVisit | null {
  const id = visitKey(state, plan, index)
  const stop = plan.stops[index]
  if (id === null || !stop) return null
  const left = state.departures?.some((d) => d.place === stop.locationId) ?? false
  const at = workTime(state, stop.locationId, keys)
  return { id, place: stop.locationId, ...(at !== undefined && { at }), start: index === nextStopIndex(plan) && !left }
}

/** the tag a visit's cargo commands carry */
const tagOf = (visit: StopVisit): StopTag => ({ id: visit.id, ...(visit.at !== undefined && { at: visit.at }) })

/** A batch's cargo commands tagged with the visit; `finish`: `stop.done` closes it (last, so a refusal undoes it all). */
export function withVisit(batch: readonly Command[], visit: StopVisit, finish: boolean): Command[] {
  const tag = tagOf(visit)
  const tagged = batch.map((c): Command => (c.type === 'cargo.pickedUp' || c.type === 'cargo.delivered' ? { ...c, stop: tag } : c))
  if (!finish) return tagged
  return [...tagged, { type: 'stop.done', origin: 'user', id: visit.id, place: visit.place, ...(visit.at !== undefined && { at: visit.at }), start: visit.start }]
}
