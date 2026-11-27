import { ElevatorBadge } from '../ElevatorBadge'
import { KindIcon } from './KindIcon'
import { KIND_LABEL } from './mapKinds'
import { STEEL, type MapBody } from './mapModel'
import { BodyRow } from './MapTargetCards'

/**
 * A planet's or moon's card content: its row (the whole row is its FOCUS, §11), and the surface places
 * collapsed onto it (MC-R1/MC-R14), stops first with their badge, each with its kind icon and the
 * elevator icon when it has one. A plain function (no hooks): the body section of a station's tooltip
 * or a stop's card (MC-R15) uses it.
 */
export function bodyPlaces(body: Pick<MapBody, 'id' | 'name' | 'kind' | 'approx' | 'outposts'>, onFocus: () => void): React.JSX.Element {
  return (
    <>
      <BodyRow body={body} onFocus={onFocus} />
      {body.outposts.length > 0 && (
        <ul className="map-target-places" aria-label={`${body.name} surface places`}>
          {body.outposts.map((o) => (
            <li key={o.locationId} className={`map-place-line${o.stopNumbers.length > 0 ? ' stop' : ''}`}>
              <KindIcon kind="surface" />
              {o.stopNumbers.length > 0 && (
                <span className="map-badge" style={{ background: o.color ?? STEEL }}>
                  {o.stopNumbers.join('·')}
                </span>
              )}
              <span className="map-row-name">{o.name}</span>
              <ElevatorBadge has={o.hasElevator} />
              <span className="map-row-kind">{KIND_LABEL.surface}</span>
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
export function BodySection({ body, onFocus }: { body: MapBody; onFocus: () => void }): React.JSX.Element {
  return (
    <div className="map-body-section" role="group" aria-label={body.name}>
      {bodyPlaces(body, onFocus)}
    </div>
  )
}
