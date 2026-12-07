// Words for an open done stop on the Route screen (spec 2026-12-07-past-stops §5.1, P8): its movement lines and what
// became of the cargo picked up there. Pure; done stops carry no stop number, only their place and clock.
import type { Location } from '@core/data/reference'
import type { PastAfter, PastLine } from '@core/model/pastStops'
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
 * `AG STILL ABOARD`. Empty when neither applies.
 */
export function afterText(after: PastAfter, mark: string, locationById: ReadonlyMap<string, Location>): string {
  if (after.delivered.length === 0) return after.aboardScu > 0 ? `${mark} STILL ABOARD` : ''
  return after.delivered
    .map((d) => {
      const where = `DELIVERED AT ${placeName(d.place, locationById)} ${logClock(d.at)}`
      return d.scu === after.pickedTotalScu ? `${mark} ${where}` : `${mark}: ${d.scu} OF ${after.pickedTotalScu} SCU ${where}`
    })
    .join(' · ')
}
