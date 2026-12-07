// Pure content of the 3D route map's zoom-level cards: a planet system's card (every body with FOCUS
// and its stops) and a body's card (its stations and outposts, stops first). No React.
import type { StopRecord } from '@core/model/types'
import { stopCargoText } from '../manifest/runsModel'
import { logClock } from '../route/routeModel'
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
  /** the run's done stops here (past stops P10), in completion order: OPEN rows under the place */
  done: DoneRow[]
}

/** a done stop's row in a place card: its run.stops index and `✓ 13:21 · DROP 32 SCU · PICK 64 SCU` (no number, P8) */
export interface DoneRow {
  index: number
  text: string
}

/** a done stop's row in a place card: `✓ 13:21 · DROP 32 SCU` (the place is the card's own row) */
export function doneCardText(stop: StopRecord): string {
  const cargo = stopCargoText(stop)
  return `✓ ${logClock(stop.at)}${cargo ? ` · ${cargo}` : ''}`
}

/** a done stop's words by its run.stops index */
export type DoneText = (index: number) => string

/** the done rows of a place (by location id); none without the words */
export function doneRowsAt(model: MapModel, locationId: string, doneText?: DoneText): DoneRow[] {
  if (!doneText) return []
  const stops = model.done?.find((d) => d.locationId === locationId)?.stops ?? []
  return stops.map((index) => ({ index, text: doneText(index) }))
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
  /** the root (planet) first, then its moons; each with only its stops and its done places (past stops P10) */
  bodies: (Omit<BodyCardModel, 'places'> & { stops: CardPlace[] })[]
}

const firstStop = (p: CardPlace): number => p.stopNumbers[0] ?? Infinity

/** A planet's or moon's card: the stations around it and the outposts on it. */
export function bodyCard(model: MapModel, bodyId: string, doneText?: DoneText): BodyCardModel | null {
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
      approx: m.approx,
      done: doneRowsAt(model, m.locationId, doneText)
    }))
  const outposts: CardPlace[] = body.outposts.map((o) => ({
    locationId: o.locationId,
    name: o.name,
    kind: 'surface',
    stopNumbers: o.stopNumbers,
    color: o.color,
    hasElevator: o.hasElevator,
    approx: false,
    done: doneRowsAt(model, o.locationId, doneText)
  }))
  // a stable sort: the stops by their first visit, the other places keep their order
  const places = [...stations, ...outposts].sort((a, b) => firstStop(a) - firstStop(b) || 0)
  return { id: body.id, name: body.name, kind: body.kind, approx: body.approx, places }
}

/** A planet system's card: the planet and each of its moons, every one with its stops and its places run stops were done at. */
export function systemCard(model: MapModel, root: string, doneText?: DoneText): SystemCardModel | null {
  const rootBody = model.bodies.find((b) => b.id === root)
  if (!rootBody) return null
  const members = [rootBody, ...model.bodies.filter((b) => b.kind === 'moon' && b.parent === root)]
  return {
    root,
    name: rootBody.name,
    bodies: members.flatMap((b) => {
      const card = bodyCard(model, b.id, doneText)
      return card ? [{ id: card.id, name: card.name, kind: card.kind, approx: card.approx, stops: card.places.filter((p) => p.stopNumbers.length > 0 || p.done.length > 0) }] : []
    })
  }
}
