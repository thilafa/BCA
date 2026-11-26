import type { Location, SystemId } from '@core/data/reference'
import type { Command } from '@core/model/commands'
import type { AppState } from '@core/model/types'
import type { PlanStop, PlanView } from '@core/plan/buildPlan'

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

/**
 * Commands that complete one stop in one batch. The reducer moves delivered SCU out of what is aboard,
 * so drops of cargo already aboard come first, then pickups, then drops of cargo picked up here.
 * In manual mode the stop's first visit also leaves the manual order, so even a stop where nothing
 * happens advances the route (null once the order is used up).
 */
export function stopDoneCommands(stop: PlanStop, manualOrder: string[] | null = null): Command[] {
  const pickedHere = new Set(stop.picks.map((l) => l.objectiveId))
  const drop = (l: PlanStop['drops'][number]): Command => ({ type: 'cargo.delivered', origin: 'user', objectiveId: l.objectiveId, scu: l.scu })
  const commands: Command[] = [
    ...stop.drops.filter((l) => !pickedHere.has(l.objectiveId)).map(drop),
    ...stop.picks.map((l): Command => ({ type: 'cargo.pickedUp', origin: 'user', objectiveId: l.objectiveId, scu: l.scu })),
    ...stop.drops.filter((l) => pickedHere.has(l.objectiveId)).map(drop),
    { type: 'location.setCurrent', origin: 'user', id: stop.locationId }
  ]
  if (manualOrder !== null) {
    const at = manualOrder.indexOf(stop.locationId)
    const rest = at < 0 ? manualOrder : [...manualOrder.slice(0, at), ...manualOrder.slice(at + 1)]
    commands.push({ type: 'route.setManualOrder', origin: 'user', order: rest.length > 0 ? rest : null })
  }
  return commands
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
    add(u.objectiveId, commodityOf(u.contractId, u.objectiveId), u.raw ? `${what}: ${u.raw}` : what)
  }
  for (const l of plan.unfittable) add(l.objectiveId, l.commodity, `UNFITTABLE ${l.scu} SCU`)
  return [...byId.values()]
}

export const sumScu = (lines: { scu: number }[]): number => lines.reduce((a, l) => a + l.scu, 0)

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
