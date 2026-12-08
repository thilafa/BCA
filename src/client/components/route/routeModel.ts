import type { Location, SystemId } from '@core/data/reference'
import type { HoldStep } from '@core/hold/types'
import type { LogHint } from '@core/log/stopConfirm'
import type { Command } from '@core/model/commands'
import type { AppState } from '@core/model/types'
import { DESTINATION_NOT_NAMED, isDestinationPlaceholder } from '@core/reader/normalize'
import type { CargoLine, PlanStop, PlanView } from '@core/plan/buildPlan'
import { allChecked, stopCompleteCommands, type StopContext } from '../hold/holdModel'

export const SYSTEM_TABS: SystemId[] = ['stanton', 'pyro', 'nyx']
export const DEFAULT_SYSTEM: SystemId = 'pyro'

/** System the chart opens on: the next stop's system, else the current location's, else pyro. */
export function defaultSystem(plan: PlanView | null, locations: Location[], currentLocation: string | null = null): SystemId {
  const systemOf = (id: string | null | undefined): SystemId | null => (id ? (locations.find((l) => l.id === id)?.system ?? null) : null)
  return systemOf(plan?.nextStop?.locationId) ?? systemOf(currentLocation) ?? DEFAULT_SYSTEM
}

/** Moves one entry; out-of-range indices return the list unchanged. */
export function reorder<T>(items: T[], from: number, to: number): T[] {
  if (from === to || from < 0 || to < 0 || from >= items.length || to >= items.length) return items
  const next = [...items]
  const [moved] = next.splice(from, 1)
  next.splice(to, 0, moved as T)
  return next
}

/** The sequence of stop locations to send as the manual order after moving a card. */
export const reorderedLocationIds = (plan: PlanView, from: number, to: number): string[] =>
  reorder(
    plan.stops.map((s) => s.locationId),
    from,
    to
  )

/** Plan 1's STOP DONE: completes the next stop as planned, every box checked (see stopCompleteCommands). */
export const stopDoneCommands = (step: HoldStep, stop: PlanStop, context: StopContext): Command[] =>
  stopCompleteCommands(step, stop, allChecked(step), stop.locationId, context)

/**
 * A GAME LOG line's words: what the game log reports done at the stop, then CONFIRM, with the commodities under
 * it. A line the log does not tie to a part names the contract in the line (the commodities then tell two
 * contracts with one title apart); a specific one names the contract after its commodities.
 */
export function logHintText(hint: Pick<LogHint, 'side' | 'specific' | 'title' | 'commodities'>): { text: string; detail: string } {
  const what = hint.side === 'pickup' ? 'PICKUP' : 'DROP-OFF'
  if (!hint.specific) return { text: `GAME LOG: ${what} DONE FOR ${hint.title} — CONFIRM`, detail: hint.commodities.join(' · ') }
  return { text: `GAME LOG: ${what} DONE ✓ — CONFIRM`, detail: [...hint.commodities, hint.title].join(' · ') }
}

/** A GAME LOG note's words: the log reports a part of the contract done, but not where (nothing to confirm). */
export const logNoteText = (note: { side: 'pickup' | 'dropoff'; title: string }): string =>
  `GAME LOG: A ${note.side === 'pickup' ? 'PICKUP' : 'DROP-OFF'} FOR ${note.title} FINISHED`

const pad2 = (n: number): string => String(n).padStart(2, '0')

/** A log timestamp as this device's local HH:MM (FROM GAME LOG · 01:30). */
export function logClock(at: string): string {
  const d = new Date(at)
  return Number.isNaN(d.getTime()) ? at : `${pad2(d.getHours())}:${pad2(d.getMinutes())}`
}

/** a START the game log set this many minutes ago or more is worth a look: amber, CHECK START (Polish 3) */
export const START_CHECK_MIN = 30

/** where the START came from (AppState.currentLocationSet) and, for the game log's, how old it is */
export interface StartSource {
  origin: 'log' | 'user'
  /** a log start's age ("12 MIN AGO"); null for a start set by hand, or a log time this device cannot read */
  age: string | null
  /** a log start older than START_CHECK_MIN minutes: the owner may have flown on since */
  stale: boolean
}

/** whole minutes as relative time: JUST NOW, 12 MIN AGO, 1 H 15 MIN AGO, 2 D AGO */
export function agoText(minutes: number): string {
  if (minutes < 1) return 'JUST NOW'
  if (minutes < 60) return `${minutes} MIN AGO`
  const h = Math.floor(minutes / 60)
  if (h >= 24) return `${Math.floor(h / 24)} D AGO`
  const m = minutes % 60
  return m > 0 ? `${h} H ${m} MIN AGO` : `${h} H AGO`
}

/** the START's source at `now` (ms); a log time ahead of this device's clock reads JUST NOW */
export function startSource(set: { origin: 'log' | 'user'; at: string } | null | undefined, now: number): StartSource | null {
  if (!set) return null
  if (set.origin === 'user') return { origin: 'user', age: null, stale: false }
  const at = Date.parse(set.at)
  if (Number.isNaN(at)) return { origin: 'log', age: null, stale: false }
  const ms = Math.max(0, now - at)
  return { origin: 'log', age: agoText(Math.floor(ms / 60_000)), stale: ms > START_CHECK_MIN * 60_000 }
}

export interface UnroutedObjective {
  objectiveId: string
  commodity: string
  /** why it is not routed, e.g. "NO DESTINATION MATCH: Stanton System" */
  reasons: string[]
}

/** Objectives the plan cannot route (unmatched pickup/destination, unfittable cargo), in plan order. */
export function unroutedObjectives(plan: PlanView, state: AppState): UnroutedObjective[] {
  const byId = new Map<string, UnroutedObjective>()
  const commodityOf = (contractId: string, objectiveId: string): string =>
    state.contracts[contractId]?.objectives.find((o) => o.id === objectiveId)?.commodity ?? objectiveId
  const add = (objectiveId: string, commodity: string, reason: string): void => {
    const entry = byId.get(objectiveId) ?? { objectiveId, commodity, reasons: [] }
    entry.reasons.push(reason)
    byId.set(objectiveId, entry)
  }
  for (const u of plan.unmatched) {
    const what = u.field === 'destination' ? 'NO DESTINATION MATCH' : 'NO PICKUP MATCH'
    // the game's own placeholder names no place: say so, not the template words (RRF-R3)
    const unnamed = u.field === 'destination' && isDestinationPlaceholder(u.raw)
    add(u.objectiveId, commodityOf(u.contractId, u.objectiveId), unnamed ? `${DESTINATION_NOT_NAMED} — SET IT` : u.raw ? `${what}: ${u.raw}` : what)
  }
  // only boxes larger than the hold are unfittable; cargo the route leaves out has its own notice (leftOutCargo)
  for (const l of plan.unfittable) {
    const scu = oversizedScu(plan, l)
    if (scu > 0) add(l.objectiveId, l.commodity, `UNFITTABLE ${scu} SCU`)
  }
  return [...byId.values()]
}

/** the SCU of a line's boxes larger than the hold: those no route can carry */
const oversizedScu = (plan: Pick<PlanView, 'capacity'>, l: CargoLine): number =>
  plan.capacity === null ? 0 : sumOf(l.boxes.filter((b) => b > plan.capacity!))
const sumOf = (xs: number[]): number => xs.reduce((a, b) => a + b, 0)

/** Cargo that fits the hold but the route leaves out: never silently (RRF-R6). */
export interface LeftOutCargo {
  objectiveId: string
  legId: string | null
  /** e.g. "NOT IN ROUTE · 222 SCU POTASSIUM AT GASLIGHT" */
  text: string
  /** why, in plain words */
  reason: string
  /** AUTO-ORDER fixes it: the owner's manual order leaves it out */
  autoOrder: boolean
}

/**
 * The pickups the plan leaves out although their boxes fit the hold (`plan.unfittable` less the oversized boxes): a
 * manual order that cannot load them on its way, or no room left on the route. Each names its SCU, commodity and
 * pickup place.
 */
export function leftOutCargo(plan: PlanView, state: AppState, locationById: Map<string, Location>): LeftOutCargo[] {
  const manual = plan.method === 'manual'
  return plan.unfittable.flatMap((l) => {
    const scu = l.scu - oversizedScu(plan, l)
    if (scu <= 0) return []
    const leg = state.contracts[l.contractId]?.objectives.find((o) => o.id === l.objectiveId)?.pickups.find((p) => p.id === l.legId)
    const place = leg ? (leg.location !== null ? (locationById.get(leg.location)?.name ?? leg.location) : leg.rawLocation) : null
    const text = `NOT IN ROUTE · ${scu} SCU ${l.commodity.toUpperCase()}${place ? ` AT ${place.toUpperCase()}` : ''}`
    const reason = manual ? 'YOUR MANUAL ORDER CANNOT LOAD IT ON THE WAY' : 'NO ROOM IN THE HOLD ON THIS ROUTE'
    return [{ objectiveId: l.objectiveId, legId: l.legId, text, reason, autoOrder: manual }]
  })
}

/** The lines of `plan.unfittable` with boxes larger than the hold, with that part's SCU (the rest is left-out cargo). */
export const oversizedCargo = (plan: PlanView): (CargoLine & { oversized: number })[] =>
  plan.unfittable.flatMap((l) => {
    const oversized = oversizedScu(plan, l)
    return oversized > 0 ? [{ ...l, oversized }] : []
  })

export const sumScu = (lines: { scu: number }[]): number => lines.reduce((a, l) => a + l.scu, 0)

/** a stop's place name, its id when the place is unknown (the Route header and the CARGO strip) */
export const stopName = (s: Pick<PlanStop, 'locationId'>, locationById: Map<string, Location>): string => locationById.get(s.locationId)?.name ?? s.locationId

/** a stop's `PICK n (SCU)` and `DROP n (SCU)`: what the Route header and the CARGO strip show for the next stop */
export const pickDropText = (s: Pick<PlanStop, 'picks' | 'drops'>): { pick: string; drop: string } => ({
  pick: `PICK ${s.picks.length} (${sumScu(s.picks)} SCU)`,
  drop: `DROP ${s.drops.length} (${sumScu(s.drops)} SCU)`
})

/** what a stop moves on one side (its picks or its drops) */
export interface StopSide {
  scu: number
  /** the boxes of the plan's box split (CargoLine.boxes), not the number of legs */
  boxes: number
  /** an amount on this side is an estimate (CargoLine.estimated) */
  estimated: boolean
}

const sideOf = (lines: CargoLine[]): StopSide | null =>
  lines.length === 0 ? null : { scu: sumScu(lines), boxes: lines.reduce((n, l) => n + l.boxes.length, 0), estimated: lines.some((l) => l.estimated) }

/** the stop card's PICK and DROP blocks; a side is null when nothing moves there */
export const stopSides = (s: Pick<PlanStop, 'picks' | 'drops'>): { pick: StopSide | null; drop: StopSide | null } => ({ pick: sideOf(s.picks), drop: sideOf(s.drops) })

/** estimates are involved in the load leaving a stop: its range is open (PlanStop.loadRange) */
export const ranged = (s: Pick<PlanStop, 'loadRange'>): boolean => s.loadRange.max > s.loadRange.min

/** the load leaving a stop: its range ("224–310") when estimates are involved, else the planned load */
export const loadText = (s: Pick<PlanStop, 'loadAfter' | 'loadRange'>): string => (ranged(s) ? `${s.loadRange.min}–${s.loadRange.max}` : String(s.loadAfter))

export interface ChartPoint {
  id: string
  name: string
  x: number
  y: number
}

export interface Projection {
  points: Map<string, ChartPoint>
}

export const CHART_SIZE = { width: 600, height: 420, pad: 48 }

/** Projects (x, y) metres of every located place in `system` onto the SVG with one uniform scale. */
export function projectSystem(locations: Location[], system: SystemId, size = CHART_SIZE): Projection {
  const placed = locations.filter((l) => l.system === system && l.pos !== null)
  const points = new Map<string, ChartPoint>()
  if (placed.length === 0) return { points }
  const xs = placed.map((l) => l.pos!.x)
  const ys = placed.map((l) => l.pos!.y)
  const [minX, maxX, minY, maxY] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)]
  const innerW = size.width - 2 * size.pad
  const innerH = size.height - 2 * size.pad
  const spanX = maxX - minX
  const spanY = maxY - minY
  const scale = Math.min(spanX > 0 ? innerW / spanX : Infinity, spanY > 0 ? innerH / spanY : Infinity)
  const k = Number.isFinite(scale) ? scale : 0
  const offX = (size.width - spanX * k) / 2
  const offY = (size.height - spanY * k) / 2
  for (const l of placed) {
    // metres y grows upward on the orbital plane, SVG y grows downward
    points.set(l.id, { id: l.id, name: l.name, x: offX + (l.pos!.x - minX) * k, y: offY + (maxY - l.pos!.y) * k })
  }
  return { points }
}

export interface ChartStop {
  /** 1-based plan position */
  number: number
  point: ChartPoint
}

export interface GateMarker {
  point: ChartPoint
  /** "→ PYRO" */
  label: string
}

export interface ChartModel {
  stops: ChartStop[]
  /** runs of plan-consecutive stops inside the system, each drawn as one polyline */
  segments: ChartStop[][]
  gates: GateMarker[]
  current: ChartPoint | null
}

/** Gateway of `system` that leads to `other`: matched on the name, else the first gateway. */
function gatewayTo(locations: Location[], system: SystemId, other: SystemId): Location | null {
  const gates = locations.filter((l) => l.isGateway && l.system === system)
  return gates.find((l) => l.name.toLowerCase().startsWith(other)) ?? gates[0] ?? null
}

export function buildChartModel(plan: PlanView, locations: Location[], system: SystemId, currentLocation: string | null): ChartModel {
  const { points } = projectSystem(locations, system)
  const byId = new Map(locations.map((l) => [l.id, l]))
  const systemOf = (stop: PlanStop | undefined): SystemId | null => (stop ? (byId.get(stop.locationId)?.system ?? null) : null)
  const stops: ChartStop[] = []
  const segments: ChartStop[][] = []
  let run: ChartStop[] = []
  const gateIds = new Map<string, GateMarker>()
  const closeRun = (): void => {
    if (run.length > 1) segments.push(run)
    run = []
  }
  plan.stops.forEach((stop, i) => {
    const sys = systemOf(stop)
    const point = points.get(stop.locationId)
    if (sys === system && point) {
      const entry = { number: i + 1, point }
      stops.push(entry)
      run.push(entry)
    } else closeRun()
    // the route crosses a gate between two adjacent stops in different known systems
    const nextSys = systemOf(plan.stops[i + 1])
    if (sys && nextSys && sys !== nextSys && (sys === system || nextSys === system)) {
      const other = sys === system ? nextSys : sys
      const gate = gatewayTo(locations, system, other)
      const gp = gate && points.get(gate.id)
      if (gate && gp) gateIds.set(gate.id, { point: gp, label: `→ ${other.toUpperCase()}` })
    }
  })
  closeRun()
  return { stops, segments, gates: [...gateIds.values()], current: (currentLocation && points.get(currentLocation)) || null }
}
