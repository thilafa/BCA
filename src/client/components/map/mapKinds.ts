// Pure look of each kind of place on the 3D route map (Polish 1 §11): its colour, its name in the cards
// and the legend, and the procedural model a place is drawn with. No React, no three.
import { STEEL, type MapBody, type MapMarker } from './mapModel'

export type MapKind = 'planet' | 'moon' | 'station' | 'gateway' | 'surface'

/** matte, muted kind colours: none is cyan (actions) or magenta (the route) */
export const KIND_COLOR: Record<MapKind, string> = {
  planet: '#b89b6a',
  moon: '#7f97a6',
  station: '#d8dee0',
  gateway: '#9b8ec4',
  /** a city or outpost, drawn at its planet or moon */
  surface: '#a3abae'
}

export const KIND_LABEL: Record<MapKind, string> = { planet: 'PLANET', moon: 'MOON', station: 'STATION', gateway: 'GATEWAY', surface: 'SURFACE' }

/** the kind a planet or moon shows in the cards; the star and jump points have none */
export const bodyKind = (kind: MapBody['kind']): MapKind | null => (kind === 'planet' || kind === 'moon' ? kind : null)

/** the kind of a place; a collapsed outpost marker stands for the surface places of its body */
export const markerKind = (kind: MapMarker['kind']): MapKind => (kind === 'outpost' ? 'surface' : kind)

/** a planet's or moon's sphere colour; a jump point stays neutral steel (the star is drawn on its own) */
export const bodyColor = (kind: MapBody['kind']): string => (kind === 'planet' || kind === 'moon' ? KIND_COLOR[kind] : STEEL)

export type MarkerModel = 'station' | 'gateway' | 'pin'

/** each model's size on screen (CSS px): a route stop, any other place */
export const MODEL_PX: Record<MarkerModel, { stop: number; place: number }> = {
  station: { stop: 22, place: 14 },
  gateway: { stop: 28, place: 24 },
  // the flat chamfered square of a surface stop collapsed onto its body
  pin: { stop: 22, place: 12 }
}

const MODEL_OF: Record<MapMarker['kind'], MarkerModel> = { station: 'station', gateway: 'gateway', outpost: 'pin' }

/**
 * How a place is drawn: its kind's model; a place of the run (every route stop) in its location colour,
 * any other in its kind colour; a stop larger.
 */
export function markerLook(m: { kind: MapMarker['kind']; color: string | null; stop: boolean }): { model: MarkerModel; color: string; px: number } {
  const model = MODEL_OF[m.kind]
  return { model, color: m.color ?? KIND_COLOR[markerKind(m.kind)], px: m.stop ? MODEL_PX[model].stop : MODEL_PX[model].place }
}
