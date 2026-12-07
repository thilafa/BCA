import type { DoneRow } from './mapCards'
import type { MapBody } from './mapModel'
import { BodyRow, PlaceRow } from './MapTargetCards'

export interface BodySectionActions {
  onFocus: () => void
  /** zoom the map's camera to a surface place (by location id); it lands at the body */
  onZoomTo: (locationId: string) => void
  /** a surface stop's row also selects that stop (its card opens) */
  onSelectStop: (stop: number) => void
  /** the run's done stops at a surface place (past stops P10), and OPEN on one; without them no done rows */
  doneRows?: (locationId: string) => DoneRow[]
  onOpenDone?: (index: number) => void
}

/**
 * A planet's or moon's card content: its row (the whole row is its FOCUS, §11), and the surface places
 * collapsed onto it (MC-R1/MC-R14), stops first with their badge. Each place is a row like the zoom-level
 * cards' (fix round 1): it zooms the map to the place (at its body), a stop's also selects it. A plain
 * function (no hooks): the body section of a station's tooltip or a stop's card (MC-R15) uses it.
 */
export function bodyPlaces(body: Pick<MapBody, 'id' | 'name' | 'kind' | 'approx' | 'outposts'>, { onFocus, onZoomTo, onSelectStop, doneRows, onOpenDone }: BodySectionActions): React.JSX.Element {
  return (
    <>
      <BodyRow body={body} onFocus={onFocus} />
      {body.outposts.length > 0 && (
        <ul className="map-target-places" aria-label={`${body.name} surface places`}>
          {body.outposts.map((o) => (
            <li key={o.locationId}>
              <PlaceRow
                place={{ ...o, kind: 'surface', approx: false, done: doneRows?.(o.locationId) ?? [] }}
                elevator
                onZoomTo={onZoomTo}
                onSelectStop={onSelectStop}
                onOpenDone={onOpenDone}
              />
            </li>
          ))}
        </ul>
      )}
    </>
  )
}

/**
 * MC-R15: the body a station orbits, or a stop's place belongs to, inside that place's tooltip or card.
 * An orbital station's pick square covers its planet at system zoom: this keeps the body reachable.
 */
export function BodySection({ body, ...actions }: { body: MapBody } & BodySectionActions): React.JSX.Element {
  return (
    <div className="map-body-section" role="group" aria-label={body.name}>
      {bodyPlaces(body, actions)}
    </div>
  )
}
