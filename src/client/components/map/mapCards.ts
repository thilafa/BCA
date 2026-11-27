// Pure content of the 3D route map's zoom-level cards: a planet system's card (every body with FOCUS
// and its stops) and a body's card (its stations and outposts, stops first). No React.
import { markerKind, type MapKind } from './mapKinds'
import type { MapBody, MapModel } from './mapModel'

export interface CardPlace {
  locationId: string
  name: string
  /** a station or gateway around the body, or a place on its surface (§11: its icon and label) */
  kind: MapKind
  /** 1-based plan positions of the stops here, in plan order (empty: not a stop) */
  stopNumbers: number[]
  /** palette hex of the place's color; null = outside the run */
  color: string | null
  /** an elevator is on site; null = unknown here */
  hasElevator: boolean | null
  /** a station placed by its body's estimated position (≈ on its row, as in its tooltip); a surface place says so on its body's row */
  approx: boolean
}

export interface BodyCardModel {
  id: string
  name: string
  kind: MapBody['kind']
  approx: boolean
  /** its orbital stations and surface outposts: stops first in plan order, then the rest in the data's order */
  places: CardPlace[]
}

export interface SystemCardModel {
  root: string
  name: string
  /** the root (planet) first, then its moons; each with only its stops */
  bodies: (Omit<BodyCardModel, 'places'> & { stops: CardPlace[] })[]
}

const firstStop = (p: CardPlace): number => p.stopNumbers[0] ?? Infinity

/** A planet's or moon's card: the stations around it and the outposts on it. */
export function bodyCard(model: MapModel, bodyId: string): BodyCardModel | null {
  const body = model.bodies.find((b) => b.id === bodyId)
  if (!body) return null
  const stations: CardPlace[] = model.markers
    .filter((m) => m.body === bodyId && m.kind !== 'outpost')
    .map((m) => ({
      locationId: m.locationId,
      name: m.name,
      kind: markerKind(m.kind),
      stopNumbers: m.stopNumbers,
      color: m.color,
      hasElevator: m.hasElevator ?? null,
      approx: m.approx
    }))
  const outposts: CardPlace[] = body.outposts.map((o) => ({
    locationId: o.locationId,
    name: o.name,
    kind: 'surface',
    stopNumbers: o.stopNumbers,
    color: o.color,
    hasElevator: o.hasElevator,
    approx: false
  }))
  // a stable sort: the stops by their first visit, the other places keep their order
  const places = [...stations, ...outposts].sort((a, b) => firstStop(a) - firstStop(b) || 0)
  return { id: body.id, name: body.name, kind: body.kind, approx: body.approx, places }
}

/** A planet system's card: the planet and each of its moons, every one with its stops. */
export function systemCard(model: MapModel, root: string): SystemCardModel | null {
  const rootBody = model.bodies.find((b) => b.id === root)
  if (!rootBody) return null
  const members = [rootBody, ...model.bodies.filter((b) => b.kind === 'moon' && b.parent === root)]
  return {
    root,
    name: rootBody.name,
    bodies: members.flatMap((b) => {
      const card = bodyCard(model, b.id)
      return card ? [{ id: card.id, name: card.name, kind: card.kind, approx: card.approx, stops: card.places.filter((p) => p.stopNumbers.length > 0) }] : []
    })
  }
}
