import type { Body } from '@core/data/bodies'
import type { Location, SystemId } from '@core/data/reference'
import type { AppState } from '@core/model/types'
import type { CargoLine, PlanView } from '@core/plan/buildPlan'
import { LOCATION_PALETTE } from '../locationColors'

export type V3 = [number, number, number]

/** neutral steel: a place outside the run */
export const STEEL = '#6b7479'

export type MapView = { mode: 'system'; system: SystemId } | { mode: 'focus'; system: SystemId; bodyId: string } | { mode: 'all' }

export interface MapMarker {
  /** the location id; a marker that collapses surface outposts onto their body is `body:<bodyId>` */
  locationId: string
  /** `<BODY> · <OUTPOST>` on a collapsed marker */
  name: string
  pos: V3
  kind: 'station' | 'outpost' | 'gateway'
  /** 1-based plan positions of the stops here, in plan order */
  stopNumbers: number[]
  /** palette hex of the location's server-assigned color (AppState.locationColors); null = outside the run, neutral steel */
  color: string | null
  approx: boolean
  /** collapsed marker: the outposts it stands for that have stops */
  members?: string[]
  /** the planet or moon the place belongs to (orbital station or collapsed place, MC-R14), for its body section (MC-R15) */
  body?: string | null
  /** a place of its own (not a collapsed marker): an elevator is on site (the owner's override applied) */
  hasElevator?: boolean
}

export interface MapOutpost {
  locationId: string
  name: string
  /** 1-based plan positions of the stops here, in plan order (empty: not a stop) */
  stopNumbers: number[]
  /** an elevator is on site (the owner's override applied): the boxes icon */
  hasElevator: boolean
  /** palette hex of the location's server-assigned color; null = outside the run */
  color: string | null
}

export interface MapBody {
  id: string
  name: string
  pos: V3
  radius: number
  kind: Body['kind']
  /** the parent body's id (moon -> planet); null for a planet, the star or a jump point */
  parent: string | null
  approx: boolean
  /** surface places collapsed onto this body (MC-R1/MC-R4/MC-R14), stops first in plan order, for the body card */
  outposts: MapOutpost[]
}

export interface MapSegment {
  from: V3
  to: V3
  stopFrom: number
  stopTo: number
}

export interface MapExit {
  gatewayId: string
  toSystem: SystemId
  pos: V3
}

export interface MapCluster {
  system: SystemId
  offset: V3
  summary: string
}

/** where the route starts (AppState.currentLocation), drawn as the START badge (Polish 3) */
export interface MapStart {
  locationId: string
  name: string
  pos: V3
}

export interface MapModel {
  /** the START, when one is set and the view shows its place */
  start?: MapStart | null
  /** the leg from the START to the first stop on the map: dashed, not flown yet (through gateways like the route) */
  startSegments?: { from: V3; to: V3 }[]
  /** Polish 4: the path the run has flown between its done stops (through gateways like the route): a faded trail */
  trail?: { from: V3; to: V3 }[]
  /** Polish 4: the run's done stops the view shows, each place once: a small check */
  done?: { locationId: string; name: string; pos: V3 }[]
  markers: MapMarker[]
  bodies: MapBody[]
  routeSegments: MapSegment[]
  exits: MapExit[]
  clusters?: MapCluster[]
  lanes?: { from: V3; to: V3 }[]
  /** stop numbers whose location has no map position */
  unplaced: number[]
  bounds: { min: V3; max: V3 }
}

/** ALL mode: schematic left to right, every cluster scaled to CLUSTER_SIZE scene units */
const ALL_ORDER: SystemId[] = ['stanton', 'pyro', 'nyx']
export const CLUSTER_SIZE = 1000
const CLUSTER_GAP = 3 * CLUSTER_SIZE

const SURFACE_RATIO = 1.05
/** UEX places some outposts far off their body (MC-R4): beyond 2 x radius + this they are drawn at the body */
const DATA_ERROR_SLACK_M = 100_000
/** MC-R14: a place UEX gives no body belongs to a planet or moon within max(3 x radius, radius + this) of its centre */
const INFER_RADII = 3
const INFER_SLACK_M = 2_000_000

const dist = (a: V3, b: V3): number => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])
const lc = (s: string): string => s.toLowerCase()
const colorHex = (index: number | null | undefined): string | null => (index ? (LOCATION_PALETTE[(index - 1) % LOCATION_PALETTE.length] ?? null) : null)

interface Placed {
  loc: Location
  system: SystemId
  pos: V3
  body: Body | null
  /** drawn at its body: a surface outpost, or a location UEX put implausibly far from it */
  surface: boolean
}

const isPlanetOrMoon = (b: Body): boolean => b.kind === 'planet' || b.kind === 'moon'

/** MC-R14: the nearest planet or moon of the system within max(3 r, r + 2,000 km) of `p`, else null */
function nearestBody(system: SystemId, p: V3, bodies: Body[]): Body | null {
  let best: Body | null = null
  let bestD = Infinity
  for (const b of bodies) {
    if (b.system !== system || !isPlanetOrMoon(b)) continue
    const d = dist(p, [b.x, b.y, b.z])
    if (d <= Math.max(INFER_RADII * b.radius, b.radius + INFER_SLACK_M) && d < bestD) {
      best = b
      bestD = d
    }
  }
  return best
}

function place(l: Location, bodies: Body[]): Placed | null {
  if (!l.system) return null
  const bodyName = l.body
  const body =
    l.isGateway || !bodyName ? null : (bodies.find((b) => b.system === l.system && isPlanetOrMoon(b) && lc(b.name) === lc(bodyName)) ?? null)
  // MC-R7: no coordinates but a known body: drawn at the body, like a surface outpost
  if (!l.pos) return body ? { loc: l, system: l.system, pos: [body.x, body.y, body.z], body, surface: true } : null
  const own: V3 = [l.pos.x, l.pos.y, l.pos.z]
  if (!body) {
    // most cities and orbital stations come without a body (MC-R14): the nearest planet or moon takes them
    const near = l.isGateway || bodyName ? null : nearestBody(l.system, own, bodies)
    if (!near) return { loc: l, system: l.system, pos: own, body: null, surface: false }
    const surface = dist(own, [near.x, near.y, near.z]) <= SURFACE_RATIO * near.radius
    return { loc: l, system: l.system, pos: surface ? [near.x, near.y, near.z] : own, body: near, surface }
  }
  const d = dist(own, [body.x, body.y, body.z])
  const surface = d <= SURFACE_RATIO * body.radius || d > 2 * body.radius + DATA_ERROR_SLACK_M
  return { loc: l, system: l.system, pos: surface ? [body.x, body.y, body.z] : own, body, surface }
}

/** the gateway of `from` that leads to `to`: matched on its name ("Stanton Gateway (Pyro)" leads to Stanton) */
const gatewayTo = (locations: Location[], from: SystemId, to: SystemId): Location | null =>
  locations.find((l) => l.isGateway && l.system === from && l.pos !== null && lc(l.name).startsWith(to)) ?? null

/** SYSTEM · N STOPS · M SCU DROP, or SYSTEM · — when the route does not touch it */
export function systemSummary(plan: PlanView, system: SystemId, locations: Location[]): string {
  const systemOf = new Map(locations.map((l) => [l.id, l.system]))
  const here = plan.stops.filter((s) => systemOf.get(s.locationId) === system)
  const name = system.toUpperCase()
  if (here.length === 0) return `${name} · —`
  const scu = here.reduce((n, s) => n + s.drops.reduce((m, l) => m + l.scu, 0), 0)
  return `${name} · ${here.length} ${here.length === 1 ? 'STOP' : 'STOPS'} · ${scu} SCU DROP`
}

/**
 * The map of a plan in one view. `colors` are the server-assigned location colors
 * (AppState.locationColors); `elevators` the owner's elevator overrides (AppState.elevatorOverrides);
 * `start` where the route starts (AppState.currentLocation): its START badge and dashed leg to stop 1.
 * `flown` the places of the run's done stops in completion order (Polish 4): the faded trail and the checks; an
 * unknown place (null) is left out.
 */
export function buildMapModel(
  plan: PlanView,
  locations: Location[],
  bodies: Body[],
  view: MapView,
  colors: Record<string, number> = {},
  elevators: Record<string, boolean> = {},
  start: string | null = null,
  flown: readonly (string | null)[] = []
): MapModel {
  const placedById = new Map<string, Placed>()
  for (const l of locations) {
    const p = place(l, bodies)
    if (p) placedById.set(l.id, p)
  }
  const stopNumbers = new Map<string, number[]>()
  plan.stops.forEach((s, i) => {
    stopNumbers.set(s.locationId, [...(stopNumbers.get(s.locationId) ?? []), i + 1])
  })
  const unplaced = plan.stops.flatMap((s, i) => (placedById.has(s.locationId) ? [] : [i + 1]))

  // ---- the view: which places are shown, and how positions map into the scene
  let transform = (_: SystemId, p: V3): V3 => p
  let radiusScale = (_: SystemId): number => 1
  let inScope = (p: Placed): boolean => view.mode !== 'all' && p.system === view.system
  let bodyScope = (b: Body): boolean => view.mode !== 'all' && b.system === view.system
  let clusters: MapCluster[] | undefined
  if (view.mode === 'focus') {
    const focus = bodies.find((b) => b.id === view.bodyId && b.system === view.system)
    const ids = new Set(focus ? [focus.id, ...bodies.filter((b) => b.parent === focus.id).map((b) => b.id)] : [])
    const origin: V3 = focus ? [focus.x, focus.y, focus.z] : [0, 0, 0]
    transform = (_, p) => [p[0] - origin[0], p[1] - origin[1], p[2] - origin[2]]
    bodyScope = (b) => ids.has(b.id)
    inScope = (p) => p.system === view.system && p.body !== null && ids.has(p.body.id)
  } else if (view.mode === 'all') {
    const reach = new Map<SystemId, number>()
    const grow = (s: SystemId, r: number): void => void reach.set(s, Math.max(reach.get(s) ?? 0, r))
    for (const b of bodies) if (b.kind !== 'star') grow(b.system, Math.hypot(b.x, b.y, b.z) + b.radius)
    for (const p of placedById.values()) grow(p.system, Math.hypot(...p.pos))
    const scale = (s: SystemId): number => ((reach.get(s) ?? 0) > 0 ? CLUSTER_SIZE / reach.get(s)! : 1)
    const offsets = new Map(ALL_ORDER.map((s, i): [SystemId, V3] => [s, [(i - 1) * CLUSTER_GAP, 0, 0]]))
    transform = (s, p) => {
      const o = offsets.get(s)!
      const k = scale(s)
      return [o[0] + p[0] * k, o[1] + p[1] * k, o[2] + p[2] * k]
    }
    radiusScale = scale
    inScope = () => true
    bodyScope = (b) => b.kind !== 'moon'
    clusters = ALL_ORDER.map((system) => ({ system, offset: offsets.get(system)!, summary: systemSummary(plan, system, locations) }))
  }

  // ---- bodies and the surface outposts collapsed onto them
  const outpostsOf = new Map<string, MapOutpost[]>()
  for (const p of placedById.values()) {
    if (!p.surface || !p.body) continue
    const list = outpostsOf.get(p.body.id) ?? []
    list.push({
      locationId: p.loc.id,
      name: p.loc.name,
      stopNumbers: stopNumbers.get(p.loc.id) ?? [],
      hasElevator: elevators[p.loc.id] ?? p.loc.hasElevator,
      color: colorHex(colors[p.loc.id])
    })
    outpostsOf.set(p.body.id, list)
  }
  // the card lists the stops first, in plan order; the other places keep the data's order
  const firstStop = (o: MapOutpost): number => o.stopNumbers[0] ?? Infinity
  for (const list of outpostsOf.values()) list.sort((a, b) => firstStop(a) - firstStop(b) || 0)
  // a jump point whose gateway is a marker is not drawn twice (the gateway is the marker)
  const covered = (b: Body): boolean => {
    if (b.kind !== 'jumppoint') return false
    const target = ALL_ORDER.find((s) => lc(b.name).endsWith(`→ ${s}`))
    return target !== undefined && gatewayTo(locations, b.system, target) !== null
  }
  const mapBodies: MapBody[] = bodies.filter((b) => bodyScope(b) && !covered(b)).map((b) => ({
    id: b.id,
    name: b.name,
    pos: transform(b.system, [b.x, b.y, b.z]),
    radius: b.radius * radiusScale(b.system),
    kind: b.kind,
    parent: b.parent,
    approx: b.approx,
    outposts: outpostsOf.get(b.id) ?? []
  }))

  // ---- markers
  const markers: MapMarker[] = []
  const collapsed = new Map<string, Placed[]>()
  for (const p of placedById.values()) {
    if (!inScope(p)) continue
    const numbers = stopNumbers.get(p.loc.id) ?? []
    if (p.surface && p.body) {
      // an outpost only shows up through its body, and only when the route stops there
      if (numbers.length > 0) collapsed.set(p.body.id, [...(collapsed.get(p.body.id) ?? []), p])
      continue
    }
    if (view.mode === 'all' && numbers.length === 0 && !p.loc.isGateway) continue
    markers.push({
      locationId: p.loc.id,
      name: p.loc.name,
      pos: transform(p.system, p.pos),
      kind: p.loc.isGateway ? 'gateway' : 'station',
      stopNumbers: numbers,
      color: colorHex(colors[p.loc.id]),
      approx: p.body?.approx ?? false,
      body: p.body?.id ?? null,
      hasElevator: elevators[p.loc.id] ?? p.loc.hasElevator
    })
  }
  for (const [bodyId, members] of collapsed) {
    const first = members[0]!
    const body = first.body!
    const colored = members.find((m) => colors[m.loc.id] !== undefined)
    markers.push({
      locationId: `body:${bodyId}`,
      name: members.length === 1 ? `${body.name} · ${first.loc.name}` : `${body.name} · ${members.length} OUTPOSTS`,
      pos: transform(body.system, [body.x, body.y, body.z]),
      kind: 'outpost',
      stopNumbers: members.flatMap((m) => stopNumbers.get(m.loc.id) ?? []).sort((a, b) => a - b),
      color: colored ? colorHex(colors[colored.loc.id]) : null,
      approx: body.approx,
      members: members.map((m) => m.loc.id),
      body: bodyId
    })
  }

  // ---- the route: consecutive placed stops (an unplaced stop is skipped, its neighbours join)
  const route = plan.stops.flatMap((s, i) => {
    const p = placedById.get(s.locationId)
    return p ? [{ n: i + 1, p }] : []
  })
  /** the drawn pieces of one leg from `a` to `b` in this view (through the gateways between systems), and its exits */
  const legOf = (a: Placed, b: Placed): { lines: [V3, V3][]; exits: MapExit[] } => {
    const lines: [V3, V3][] = []
    const legExits: MapExit[] = []
    const add = (from: V3, to: V3): void => void (dist(from, to) > 0 && lines.push([from, to]))
    if (a.system === b.system) {
      if (inScope(a) && inScope(b)) add(transform(a.system, a.pos), transform(b.system, b.pos))
      return { lines, exits: legExits }
    }
    if (view.mode === 'focus') return { lines, exits: legExits }
    const out = gatewayTo(locations, a.system, b.system)
    const inn = gatewayTo(locations, b.system, a.system)
    const outPlaced = out && placedById.get(out.id)
    const innPlaced = inn && placedById.get(inn.id)
    if (view.mode === 'all') {
      const aPos = transform(a.system, a.pos)
      const bPos = transform(b.system, b.pos)
      if (outPlaced && innPlaced) {
        const o = transform(outPlaced.system, outPlaced.pos)
        const n = transform(innPlaced.system, innPlaced.pos)
        add(aPos, o)
        add(o, n)
        add(n, bPos)
      } else add(aPos, bPos)
      return { lines, exits: legExits }
    }
    if (a.system === view.system && out && outPlaced) {
      add(a.pos, outPlaced.pos)
      legExits.push({ gatewayId: out.id, toSystem: b.system, pos: outPlaced.pos })
    }
    if (b.system === view.system && inn && innPlaced) {
      add(innPlaced.pos, b.pos)
      legExits.push({ gatewayId: inn.id, toSystem: a.system, pos: innPlaced.pos })
    }
    return { lines, exits: legExits }
  }
  const routeSegments: MapSegment[] = []
  const exits = new Map<string, MapExit>()
  for (let i = 0; i + 1 < route.length; i++) {
    const a = route[i]!
    const b = route[i + 1]!
    const leg = legOf(a.p, b.p)
    for (const [from, to] of leg.lines) routeSegments.push({ from, to, stopFrom: a.n, stopTo: b.n })
    for (const x of leg.exits) exits.set(x.gatewayId, x)
  }

  // ---- the START (Polish 3): its badge where the view shows its place, and the dashed leg to the first stop on
  // the map; the leg's gateways add no exit arrows (those belong to the route)
  const startPlaced = start !== null ? placedById.get(start) : undefined
  const mapStart: MapStart | null =
    startPlaced && inScope(startPlaced) ? { locationId: startPlaced.loc.id, name: startPlaced.loc.name, pos: transform(startPlaced.system, startPlaced.pos) } : null
  const first = route[0]
  const startSegments = startPlaced && first ? legOf(startPlaced, first.p).lines.map(([from, to]) => ({ from, to })) : []

  // ---- the flown trail and the done checks (Polish 4): the run's done stops in completion order
  const flownPlaced = flown.flatMap((id) => {
    const p = id === null ? undefined : placedById.get(id)
    return p ? [p] : []
  })
  const trail: { from: V3; to: V3 }[] = []
  for (let i = 0; i + 1 < flownPlaced.length; i++) {
    for (const [from, to] of legOf(flownPlaced[i]!, flownPlaced[i + 1]!).lines) trail.push({ from, to })
  }
  const done = [...new Map(flownPlaced.filter(inScope).map((p) => [p.loc.id, { locationId: p.loc.id, name: p.loc.name, pos: transform(p.system, p.pos) }])).values()]

  // ---- lanes between the clusters (ALL)
  let lanes: { from: V3; to: V3 }[] | undefined
  if (view.mode === 'all') {
    lanes = []
    for (let i = 0; i < ALL_ORDER.length; i++) {
      for (let j = i + 1; j < ALL_ORDER.length; j++) {
        const a = gatewayTo(locations, ALL_ORDER[i]!, ALL_ORDER[j]!)
        const b = gatewayTo(locations, ALL_ORDER[j]!, ALL_ORDER[i]!)
        const pa = a && placedById.get(a.id)
        const pb = b && placedById.get(b.id)
        if (pa && pb) lanes.push({ from: transform(pa.system, pa.pos), to: transform(pb.system, pb.pos) })
      }
    }
  }

  // ---- bounds
  const min: V3 = [Infinity, Infinity, Infinity]
  const max: V3 = [-Infinity, -Infinity, -Infinity]
  const take = (p: V3, r = 0): void => {
    for (let k = 0; k < 3; k++) {
      min[k] = Math.min(min[k]!, p[k]! - r)
      max[k] = Math.max(max[k]!, p[k]! + r)
    }
  }
  for (const m of markers) take(m.pos)
  for (const b of mapBodies) take(b.pos, b.kind === 'star' ? 0 : b.radius)
  if (mapStart) take(mapStart.pos)
  if (!Number.isFinite(min[0])) {
    min.fill(0)
    max.fill(0)
  }

  return { start: mapStart, startSegments, trail, done, markers, bodies: mapBodies, routeSegments, exits: [...exits.values()], ...(clusters ? { clusters, lanes } : {}), unplaced, bounds: { min, max } }
}

export interface CardLine {
  commodity: string
  scu: number
  /** the destination's palette hex; null = unknown or outside the run (steel) */
  color: string | null
  /** the SCU is an estimate */
  estimated: boolean
}

export interface WaypointCardModel {
  /** 1-based plan position */
  number: number
  locationId: string
  title: string
  /** an elevator is on site: shown as the boxes icon, no text chip */
  hasElevator: boolean
  /** travel from the previous stop, Gm */
  legGm: number
  drops: CardLine[]
  picks: CardLine[]
  /** pickups that load an estimate, for the SCU HERE? button */
  unknownLegs: { legId: string; commodity: string; est: number }[]
  mayNotFit: boolean
  loadRange: { min: number; max: number }
}

export function stopCard(plan: PlanView, stopIndex: number, state: AppState, locations: Location[] = []): WaypointCardModel {
  const stop = plan.stops[stopIndex]!
  const colorOf = (id: string | null): string | null => (id ? colorHex(state.locationColors[id]) : null)
  const destinationOf = (l: CargoLine): string | null => state.contracts[l.contractId]?.objectives.find((o) => o.id === l.objectiveId)?.destination ?? null
  const dropLine = (l: CargoLine): CardLine => ({ commodity: l.commodity, scu: l.scu, color: colorOf(stop.locationId), estimated: l.estimated })
  const pickLine = (l: CargoLine): CardLine => ({ commodity: l.commodity, scu: l.scu, color: colorOf(destinationOf(l)), estimated: l.estimated })
  return {
    number: stopIndex + 1,
    locationId: stop.locationId,
    title: locations.find((l) => l.id === stop.locationId)?.name ?? stop.locationId,
    hasElevator: stop.hasElevator,
    legGm: stop.legGm,
    drops: stop.drops.map(dropLine),
    picks: stop.picks.map(pickLine),
    unknownLegs: stop.picks.flatMap((l) => (l.legId !== null && l.estimated ? [{ legId: l.legId, commodity: l.commodity, est: l.scu }] : [])),
    mayNotFit: stop.mayNotFit,
    loadRange: stop.loadRange
  }
}

/** Greedy by priority: the ids whose label is kept, none within `minPx` of a higher-priority kept one. */
export function cullLabels(items: { id: string; priority: number; screen: [number, number] }[], minPx: number): Set<string> {
  const kept: { id: string; screen: [number, number] }[] = []
  for (const it of [...items].sort((a, b) => b.priority - a.priority)) {
    if (kept.every((k) => Math.hypot(k.screen[0] - it.screen[0], k.screen[1] - it.screen[1]) >= minPx)) kept.push(it)
  }
  return new Set(kept.map((k) => k.id))
}
