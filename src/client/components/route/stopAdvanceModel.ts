// Stop advance (spec 2026-12-08) on Route and Hold: the open departure cards, the LEFT AT lines and the FINISH
// check's batch. Pure.
import { lineKey, workableScu } from '@core/log/departure'
import type { Command } from '@core/model/commands'
import type { Departure, AppState } from '@core/model/types'
import type { PlanView } from '@core/plan/buildPlan'
import { liveCard, stopScu, visitPlace } from '@core/plan/stopVisit'

/** a departure card to show: the place left with work still pending in the plan, at its plan stop */
export interface OpenDeparture extends Departure {
  /** the plan stop at that place (the first) */
  index: number
  /** the SCU still pending there now */
  pending: number
  /** of it, what can be recorded there now (SA-R15): 0 offers no DONE, only PARTIAL and NOT DONE */
  workable: number
}

/**
 * The departure cards still open: one per place left whose plan still has work there and whose stay is not over (the
 * ship placed back there since); else it is stale and hidden (SA-R16).
 */
export function openDepartures(state: Pick<AppState, 'departures' | 'aboard' | 'contracts' | 'currentLocation' | 'currentLocationSet'>, plan: Pick<PlanView, 'stops'>): OpenDeparture[] {
  return (state.departures ?? []).flatMap((d) => {
    const index = plan.stops.findIndex((s) => s.locationId === d.place)
    const stop = plan.stops[index]
    if (!stop || d.notDone || !liveCard(state, d)) return []
    // only the work the card asked about when it was raised (SA-R24): a contract accepted since is not in it
    const asked = d.parts
    const sub = asked ? { picks: stop.picks.filter((l) => asked.includes(lineKey(state, l, 'pick') ?? '')), drops: stop.drops.filter((l) => asked.includes(lineKey(state, l, 'drop') ?? '')) } : stop
    const pending = stopScu(sub)
    return pending > 0 ? [{ ...d, index, pending, workable: workableScu(state, sub) }] : []
  })
}

/**
 * A refused STOP ALREADY DONE is nothing wrong only when the visit this batch finishes really is finished now (another
 * device was first); any other refusal is shown (SA-R14).
 */
export function finishedAlready(batch: readonly Command[], state: Pick<AppState, 'run'> | null): boolean {
  const done = batch.find((c) => c.type === 'stop.done')
  return done?.type === 'stop.done' && (state?.run?.doneStops ?? []).includes(done.id)
}

/** `YOU LEFT CHECKMATE` and `459 SCU NOT RECORDED` */
export const departureText = (place: string, scu: number): { title: string; note: string } => ({
  title: `YOU LEFT ${place.toUpperCase()}`,
  note: `${scu} SCU NOT RECORDED`
})

/** a finished visit's work left at its place (SA-R7): a later plan stop there moving the same legs or objectives */
export interface LeftAt {
  place: string
  scu: number
}

/**
 * The LEFT AT lines: for each place with a finished visit in this run, the SCU its next plan stop there still moves
 * of the same pickup legs (or the same objectives' drops) the finished visit recorded. A new contract's work at the
 * place is a visit of its own, not something left.
 */
export function leftAtLines(state: Pick<AppState, 'run'>, plan: Pick<PlanView, 'stops'>): LeftAt[] {
  const run = state.run
  if (!run?.doneStops?.length) return []
  const done = new Set(run.doneStops)
  const out: LeftAt[] = []
  for (const place of new Set(run.doneStops.map(visitPlace))) {
    const moves = run.stops.filter((s) => s.id !== undefined && done.has(s.id) && s.place === place).flatMap((s) => s.moves ?? [])
    const legs = new Set(moves.filter((m) => m.side === 'pick' && m.legId !== null).map((m) => m.legId!))
    const drops = new Set(moves.filter((m) => m.side === 'drop').map((m) => m.objectiveId))
    const stop = plan.stops.find((s) => s.locationId === place)
    if (!stop) continue
    const scu = stop.picks.filter((l) => l.legId !== null && legs.has(l.legId)).reduce((n, l) => n + l.scu, 0) + stop.drops.filter((l) => drops.has(l.objectiveId)).reduce((n, l) => n + l.scu, 0)
    if (scu > 0) out.push({ place, scu })
  }
  return out
}

/** `LEFT AT CHECKMATE · 120 SCU` */
export const leftAtText = (place: string, scu: number): string => `LEFT AT ${place.toUpperCase()} · ${scu} SCU`
