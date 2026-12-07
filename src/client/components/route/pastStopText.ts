// Words for an open done stop on the Route screen (spec 2026-12-07-past-stops §5.1, P8): its movement lines and what
// became of the cargo picked up there; and for SHOW IN HOLD's bar and side panel (§5.3). Pure; done stops carry no
// stop number, only their place and clock.
import type { Location } from '@core/data/reference'
import type { PastAfter, PastDelivery, PastLine, PastStopView } from '@core/model/pastStops'
import { logClock } from './routeModel'

const placeName = (id: string | null, locationById: ReadonlyMap<string, Location>): string =>
  id === null ? 'UNKNOWN PLACE' : (locationById.get(id)?.name ?? id).toUpperCase()

const boxesText = (n: number): string => `${n} ${n === 1 ? 'BOX' : 'BOXES'}`

/** a movement: pick `32 SCU · 2 BOXES → PORT TRESSLER`, drop `32 SCU · 2 BOXES · FROM EVERUS HARBOR` */
export function lineText(line: PastLine, locationById: ReadonlyMap<string, Location>): string {
  const amount = `${line.scu} SCU · ${boxesText(line.boxes)}`
  const other = placeName(line.other, locationById)
  return line.side === 'pick' ? `${amount} → ${other}` : `${amount} · FROM ${other}`
}

/**
 * What became of an objective picked up here: each later delivery, `AG DELIVERED AT PORT TRESSLER 13:44` when it took
 * the whole objective, else `AG: 32 OF 64 SCU DELIVERED AT …`; with nothing delivered yet and cargo aboard,
 * `AG STILL ABOARD`; with neither (an abandoned contract, cargo cleared by ADJUST ABOARD), `AG NO LONGER ABOARD`. A
 * partial delivery with cargo still aboard ends with `· 32 SCU STILL ABOARD`.
 */
export function afterText(after: PastAfter, mark: string, locationById: ReadonlyMap<string, Location>): string {
  if (after.delivered.length === 0) return after.aboardScu > 0 ? `${mark} STILL ABOARD` : `${mark} NO LONGER ABOARD`
  const deliveries = after.delivered.map((d) => {
    const where = `DELIVERED AT ${placeName(d.place, locationById)} ${logClock(d.at)}`
    return d.scu === after.pickedTotalScu ? `${mark} ${where}` : `${mark}: ${d.scu} OF ${after.pickedTotalScu} SCU ${where}`
  })
  if (after.aboardScu > 0) deliveries.push(`${after.aboardScu} SCU STILL ABOARD`)
  return deliveries.join(' · ')
}

/** the Hold's SHOW IN HOLD bar (P8: place and clock, no stop number): `BOXES LOADED AT HDMS-EDMOND · 13:21` */
export const loadedAtText = (view: Pick<PastStopView, 'place' | 'at'>, locationById: ReadonlyMap<string, Location>): string =>
  `BOXES LOADED AT ${placeName(view.place, locationById)} · ${logClock(view.at)}`

/**
 * a SHOW IN HOLD side panel line for boxes still aboard: `4 BOXES ABOARD → BAIJINI POINT`; with no box counted (no hold
 * plan for them), by SCU: `32 SCU ABOARD → BAIJINI POINT`
 */
export const aboardText = (boxes: number, scu: number, destination: string | null, locationById: ReadonlyMap<string, Location>): string =>
  `${boxes > 0 ? boxesText(boxes) : `${scu} SCU`} ABOARD → ${placeName(destination, locationById)}`

/** an objective picked up at more than one stop (P2): `PART LOADED HERE (32 OF 64 SCU)`; empty when it all came from here */
export const partText = (after: PastAfter): string =>
  after.pickedTotalScu > after.pickedHereScu ? `PART LOADED HERE (${after.pickedHereScu} OF ${after.pickedTotalScu} SCU)` : ''

/** a SHOW IN HOLD side panel line for boxes gone: `2 BOXES · DELIVERED AT PORT TRESSLER 13:44` */
export const deliveredText = (d: PastDelivery, locationById: ReadonlyMap<string, Location>): string =>
  `${boxesText(d.boxes)} · DELIVERED AT ${placeName(d.place, locationById)} ${logClock(d.at)}`
