// Words for runs, earnings and history (Polish 4): pure, shared by the Manifest's summary and history and the
// Route screen's done stops.
import type { Location } from '@core/data/reference'
import type { ArchivedContract, ArchivedRun, Contract, RunSummary, StopRecord } from '@core/model/types'
import { logClock } from '../route/routeModel'

/** aUEC with thousands separators: 12,000 */
export const auecText = (n: number): string => Math.round(n).toLocaleString('en-US')

/** a span: < 1 MIN, 45 MIN, 2 H 05 MIN */
export function durationText(ms: number): string {
  const min = Math.floor(ms / 60_000)
  if (min < 1) return '< 1 MIN'
  if (min < 60) return `${min} MIN`
  return `${Math.floor(min / 60)} H ${String(min % 60).padStart(2, '0')} MIN`
}

/** SCU picked or dropped at a stop: `DROP 32 SCU · PICK 149 SCU` (drops first, as at the terminal) */
export function stopCargoText(stop: StopRecord): string {
  const sum = (side: 'pick' | 'drop'): number => stop.cargo.filter((c) => c.side === side).reduce((a, c) => a + c.scu, 0)
  const parts: string[] = []
  const drop = sum('drop')
  const pick = sum('pick')
  if (drop > 0) parts.push(`DROP ${drop} SCU`)
  if (pick > 0) parts.push(`PICK ${pick} SCU`)
  return parts.join(' · ')
}

/** a done stop's row: `✓ 13:02 · RAT'S NEST — PICK 149 SCU` */
export function doneStopText(stop: StopRecord, locationById: ReadonlyMap<string, Location>): string {
  // an unmatched pickup or destination (Polish 4 M1)
  const name = stop.place === null ? 'UNKNOWN PLACE' : (locationById.get(stop.place)?.name ?? stop.place).toUpperCase()
  const cargo = stopCargoText(stop)
  return `✓ ${logClock(stop.at)} · ${name}${cargo ? ` — ${cargo}` : ''}`
}

/** what a finished contract's status reads in the Manifest and history */
export const finishedText = (status: Contract['status']): string =>
  status === 'completed' ? 'DELIVERED ✓' : status === 'failed' ? 'FAILED' : status === 'abandoned' ? 'ABANDONED' : status.toUpperCase()

const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC']

/** a date on this device: 27 NOV 2026 · 13:02 */
export function dateText(at: string): string {
  const d = new Date(at)
  if (Number.isNaN(d.getTime())) return at
  return `${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()} · ${logClock(at)}`
}

/** an archived run's short label: its systems and contract count, `STANTON · PYRO · 3 CONTRACTS` */
export function runLabel(run: Pick<RunSummary, 'systems' | 'totals'>): string {
  const n = run.totals.contracts
  return [...run.systems.map((s) => s.toUpperCase()), `${n} ${n === 1 ? 'CONTRACT' : 'CONTRACTS'}`].join(' · ')
}

/** history newest first */
export const newestFirst = <T>(history: readonly T[]): T[] => [...history].reverse()

/** a run also holds stops of contracts it did not archive (they stayed active and carried over; M8) */
export const hasCarriedStops = (run: Pick<ArchivedRun, 'stops' | 'contracts'>): boolean => {
  const own = new Set(run.contracts.map((c) => c.id))
  return run.stops.some((s) => s.cargo.some((c) => !own.has(c.contractId)))
}

/** an archived contract's commodities, for its row in a run's detail */
export const archivedCargoText = (c: ArchivedContract): string => c.objectives.map((o) => `${o.commodity} ${o.delivered}/${o.scu} SCU`).join(' · ')
