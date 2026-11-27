// Pure rules of the 3D route map's zoom levels: which hover/tap targets the map offers at the camera's
// current distance, and which one a pointer means. No React, no three.
//
// The level is never a mode. Each planet system (a planet, its moons and the places around them) and
// each body (a planet or moon and its places) is split or kept whole by its own extent on screen,
// which is its size relative to the camera's distance: flying toward a planet splits its system into
// bodies, then a body into its stations and outposts. Each split has hysteresis, so a group at the
// boundary does not flap. Places that belong to no planet or moon (Lagrange stations, gateways) are
// always targets of their own.
import type { Px } from './mapPointer'
import type { MapBody, V3 } from './mapModel'

/** a group splits when its extent on screen reaches this (CSS px)… */
export const SPLIT_PX = 140
/** …and joins again only below this */
export const MERGE_PX = 100

/** A group's next split state from its extent on screen; a group seen for the first time splits at the midpoint. */
export function nextSplit(prev: boolean | undefined, extentPx: number): boolean {
  if (prev === undefined) return extentPx >= (SPLIT_PX + MERGE_PX) / 2
  return prev ? extentPx >= MERGE_PX : extentPx >= SPLIT_PX
}

export type MapLevel = 'system' | 'body' | 'close'

export interface LevelBody {
  id: string
  kind: MapBody['kind']
  parent: string | null
  world: V3
  /** true radius, world units */
  r: number
}

export interface LevelMarker {
  id: string
  world: V3
  /** the planet or moon the place belongs to; a collapsed `body:<id>` marker belongs to that body */
  body?: string | null
  stop: boolean
}

/** a planet system: its root (a planet, or a moon drawn without its planet) and its moons */
export interface SystemGroup {
  key: string
  root: string
  bodies: string[]
  center: V3
  /** how far its moons and places reach from the root's centre (world units, at least the root's radius) */
  extent: number
}

/** a planet or moon and the places that belong to it */
export interface BodyGroup {
  key: string
  id: string
  root: string
  markers: number[]
  center: V3
  /** how far its places reach from its centre (world units, at least its radius) */
  extent: number
}

export interface TargetTree {
  systems: SystemGroup[]
  bodies: BodyGroup[]
  /** marker index → the body group it belongs to, or null (a place of its own) */
  markerBody: (string | null)[]
  /** body id → its system's root */
  rootOf: Map<string, string>
}

const dist = (a: V3, b: V3): number => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])
const focusable = (b: LevelBody): boolean => b.kind === 'planet' || b.kind === 'moon'
export const systemKey = (root: string): string => `s:${root}`
export const bodyKey = (id: string): string => `b:${id}`
export const placeKey = (markerId: string): string => `p:${markerId}`

/** the body a marker belongs to: its own `body`, or the one a collapsed `body:<id>` marker stands on */
const bodyOfMarker = (m: LevelMarker): string | null => m.body ?? (m.id.startsWith('body:') ? m.id.slice('body:'.length) : null)

/** The planet systems and bodies of a view, with the places of each. */
export function buildTargetTree(bodies: LevelBody[], markers: LevelMarker[]): TargetTree {
  const byId = new Map(bodies.filter(focusable).map((b) => [b.id, b]))
  const rootOf = new Map<string, string>()
  for (const b of byId.values()) rootOf.set(b.id, b.kind === 'moon' && b.parent !== null && byId.has(b.parent) ? b.parent : b.id)
  const markerBody = markers.map((m) => {
    const id = bodyOfMarker(m)
    return id !== null && byId.has(id) ? id : null
  })
  const groups = new Map<string, BodyGroup>()
  for (const b of byId.values()) groups.set(b.id, { key: bodyKey(b.id), id: b.id, root: rootOf.get(b.id)!, markers: [], center: b.world, extent: b.r })
  markerBody.forEach((id, i) => {
    if (id === null) return
    const g = groups.get(id)!
    g.markers.push(i)
    g.extent = Math.max(g.extent, dist(markers[i]!.world, g.center))
  })
  const systems = new Map<string, SystemGroup>()
  for (const g of groups.values()) {
    const root = byId.get(g.root)!
    const s = systems.get(g.root) ?? { key: systemKey(g.root), root: g.root, bodies: [], center: root.world, extent: root.r }
    if (g.id === g.root) s.bodies.unshift(g.id)
    else s.bodies.push(g.id)
    s.extent = Math.max(s.extent, dist(g.center, s.center) + g.extent)
    systems.set(g.root, s)
  }
  return { systems: [...systems.values()], bodies: [...groups.values()], markerBody, rootOf }
}

/** split state per group key: true = the group's members are targets of their own */
export type Splits = ReadonlyMap<string, boolean>

/** Every group's split state now, from its extent on screen (`perPx`: world units per CSS px at a point). */
export function resolveSplits(tree: TargetTree, perPx: (p: V3) => number, prev: Splits): Map<string, boolean> {
  const next = new Map<string, boolean>()
  for (const g of [...tree.systems, ...tree.bodies]) next.set(g.key, nextSplit(prev.get(g.key), g.extent / Math.max(perPx(g.center), 1e-12)))
  return next
}

export const sameSplits = (a: Splits, b: Splits): boolean => a.size === b.size && [...a].every(([k, v]) => b.get(k) === v)

/** what the pointer is over: a marker (by index) or a planet's or moon's pick sphere */
export type Hit = { marker: number } | { body: string }

/** a pick candidate resolved to the target it stands for at the current level */
export interface Target {
  key: string
  level: MapLevel
  /** the marker it stands for (a place target), or the body (a body or system target) */
  marker?: number
  body?: string
}

/** The target a hit stands for at the current splits. */
export function targetOf(hit: Hit, tree: TargetTree, splits: Splits, markerIds: string[]): Target | null {
  const bodyId = 'marker' in hit ? tree.markerBody[hit.marker] : hit.body
  if (bodyId === undefined) return null
  if (bodyId === null) return 'marker' in hit ? { key: placeKey(markerIds[hit.marker]!), level: 'close', marker: hit.marker } : null
  const root = tree.rootOf.get(bodyId)
  if (root === undefined) return null
  if (!splits.get(systemKey(root))) return { key: systemKey(root), level: 'system', body: root }
  if ('marker' in hit && splits.get(bodyKey(bodyId))) return { key: placeKey(markerIds[hit.marker]!), level: 'close', marker: hit.marker }
  return { key: bodyKey(bodyId), level: 'body', body: bodyId }
}

/**
 * I1 (controller ruling B): the stop a click or tap selects outright, at any level, when exactly one stop
 * marker is under the pointer; null when there is none or several (the level card then lets the owner
 * choose). Bodies and places without a stop under the pointer do not count.
 */
export function soleStop(hits: Hit[], isStop: readonly boolean[]): number | null {
  const stops = new Set<number>()
  for (const h of hits) if ('marker' in h && isStop[h.marker]) stops.add(h.marker)
  return stops.size === 1 ? [...stops][0]! : null
}

/**
 * The target the pointer means among what it is over: a place wins over a body or a system (it is drawn
 * on top, and is the smaller target); among equals the one nearest the pointer on screen.
 */
export function pickTarget(cands: { target: Target; screen: Px }[], pointer: Px | null): Target | null {
  let best: { target: Target; score: number; place: boolean } | null = null
  for (const c of cands) {
    const place = c.target.level === 'close'
    const score = pointer ? Math.hypot(c.screen[0] - pointer[0], c.screen[1] - pointer[1]) : 0
    if (!best || (place && !best.place) || (place === best.place && score < best.score)) best = { target: c.target, score, place }
  }
  return best?.target ?? null
}
