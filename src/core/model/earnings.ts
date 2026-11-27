// The Manifest's earnings summary (Polish 4): what was earned, is still to earn, was delivered and flown, and the
// time it took, in four scopes. Pure: the client computes it from the state, the clock and its QT estimate.
import { qtSeconds, type QtDefaults } from '../plan/qt'
import { contractEarning, deliveredOf, isFinished, runSummary } from './run'
import type { AppState, RunSummary, RunTotals, StopRecord } from './types'

export type EarnScope = 'run' | 'opened' | 'today' | 'all'

export const EARN_SCOPES: readonly { scope: EarnScope; label: string }[] = [
  { scope: 'run', label: 'THIS RUN' },
  { scope: 'opened', label: 'SINCE BCA OPENED' },
  { scope: 'today', label: 'TODAY' },
  { scope: 'all', label: 'ALL TIME' }
]

export interface EarnClock {
  /** ms */
  now: number
  /** when BCA (the PC's app) started, ms; null: unknown (the scope then starts when this page did) */
  openedAt: number | null
  /** local midnight, ms */
  dayStart: number
}

export interface Earnings {
  /** aUEC paid, plus completed rewards without a payment */
  earned: number
  /** some of it is a reward without a payment: shown ≈ in amber */
  earnedEstimated: boolean
  /** the active contracts' known rewards */
  toEarn: number
  /** active contracts without a known reward */
  toEarnUnknown: number
  scu: number
  boxes: number
  /** run time inside the scope, ms */
  ms: number
  /** aUEC per hour over that time; null under a minute */
  perHour: number | null
  gm: number
  /** ≈ quantum travel time of the flown legs, s; null without a QT estimate or legs */
  qtS: number | null
  stops: number
}

/** the part of [from, to] inside [start, end] */
const overlap = (from: number, to: number, start: number, end: number): number => Math.max(0, Math.min(to, end) - Math.max(from, start))

const msOf = (iso: string): number => {
  const t = Date.parse(iso)
  return Number.isNaN(t) ? 0 : t
}

/**
 * The summary for one scope. THIS RUN: the current run (its contracts, stops and span); with no run, the last
 * archived run's totals (`index`'s last). SINCE BCA OPENED and TODAY: the current run and the archived runs in
 * `state.history`, counting what happened inside the window (payments at their time, stops at theirs, each run's span
 * clipped to it): clients get those runs in full (run.historyForClients). ALL TIME: the current run, every archived
 * run's totals (`index`, by default from `state.history`) and the folded oldest runs. STILL TO EARN is the active
 * contracts' rewards in every scope.
 */
export function earningsFor(
  state: AppState,
  scope: EarnScope,
  clock: EarnClock,
  qt: QtDefaults | null = null,
  index: readonly RunSummary[] = state.history.map(runSummary)
): Earnings {
  const now = clock.now
  const from = scope === 'opened' ? (clock.openedAt ?? now) : scope === 'today' ? clock.dayStart : -Infinity
  const inWindow = (iso: string): boolean => msOf(iso) >= from
  const run = state.run
  const last = index[index.length - 1]
  /** THIS RUN between runs: the last archived run */
  const lastRun = scope === 'run' && !run && last !== undefined
  const history = scope === 'opened' || scope === 'today' ? state.history : []
  const runContracts = run ? new Set(run.contractIds) : new Set<string>()
  const current = lastRun ? [] : Object.values(state.contracts).filter((c) => scope !== 'run' || runContracts.has(c.id) || !run)

  let earned = 0
  let estimated = false
  const earn = (e: ReturnType<typeof contractEarning>): void => {
    if (!e || !inWindow(e.at)) return
    earned += e.amount
    if (e.estimated) estimated = true
  }
  for (const c of current) earn(contractEarning(c))
  for (const h of history) for (const c of h.contracts) earn(contractEarning(c))

  const stops: StopRecord[] = [...history.flatMap((h) => h.stops), ...(run?.stops ?? [])].filter((s) => inWindow(s.at))
  const { scu, boxes } = deliveredOf(stops)
  let gm = 0
  let qtS = 0
  let legs = 0
  for (const s of stops) {
    if (!s.leg) continue
    legs++
    gm += s.leg.jumpsGm.reduce((a, g) => a + g, 0)
    if (qt) qtS += qtSeconds(s.leg, qt)
  }

  let ms = run ? overlap(from, now, msOf(run.startedAt), now) : 0
  for (const h of history) ms += overlap(from, now, msOf(h.startedAt), msOf(h.endedAt))

  let stopCount = stops.length
  // totals counted whole: every archived run and the folded ones (ALL TIME), or the last run (THIS RUN between runs)
  const whole: RunTotals[] =
    scope === 'all' ? [...index.map((r) => r.totals), ...(state.historyFolded ? [state.historyFolded] : [])] : lastRun ? [last.totals] : []
  const delivered = { scu, boxes }
  for (const t of whole) {
    earned += t.earned
    if (t.earnedEstimated > 0) estimated = true
    stopCount += t.stops
    gm += t.gm
    ms += t.ms
    delivered.scu += t.scu
    delivered.boxes += t.boxes
  }

  const active = Object.values(state.contracts).filter((c) => c.status === 'active')
  const toEarn = active.reduce((a, c) => a + (c.reward ?? 0), 0)
  const toEarnUnknown = active.filter((c) => c.reward === null).length

  return {
    earned,
    earnedEstimated: estimated,
    toEarn,
    toEarnUnknown,
    ...delivered,
    ms,
    perHour: ms >= 60_000 ? earned / (ms / 3_600_000) : null,
    gm,
    qtS: qt && legs > 0 ? qtS : null,
    stops: stopCount
  }
}

/** the finished contracts still in the Manifest (until archived), in the order they ended */
export function finishedContracts(state: AppState): AppState['contracts'][string][] {
  return Object.values(state.contracts)
    .filter(isFinished)
    .sort((a, b) => (a.endedAt ?? '').localeCompare(b.endedAt ?? ''))
}
