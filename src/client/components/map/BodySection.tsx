import { ElevatorBadge } from '../ElevatorBadge'
import { STEEL, type MapBody } from './mapModel'

/**
 * A planet's or moon's card content: its name with FOCUS, and the surface places collapsed onto it
 * (MC-R1/MC-R14), stops first with their badge, each with the elevator icon when it has one. A plain
 * function (no hooks): the FOCUS chip on the canvas and the body section of a station's tooltip or a
 * stop's card (MC-R15) share it.
 */
export function bodyPlaces(body: Pick<MapBody, 'name' | 'approx' | 'outposts'>, onFocus: () => void): React.JSX.Element {
  return (
    <>
      <span className="map-focus-head">
        <span className="map-focus-name">{body.name}</span>
        {body.approx && <span className="map-focus-est amber">≈ POSITION ESTIMATED</span>}
        <button type="button" className="map-focus" onClick={onFocus}>
          FOCUS
        </button>
      </span>
      {body.outposts.length > 0 && (
        <ul className="map-focus-places" aria-label={`${body.name} surface places`}>
          {body.outposts.map((o) => (
            <li key={o.locationId} className={`map-focus-place${o.stopNumbers.length > 0 ? ' stop' : ''}`}>
              {o.stopNumbers.length > 0 && (
                <span className="map-badge" style={{ background: o.color ?? STEEL }}>
                  {o.stopNumbers.join('·')}
                </span>
              )}
              <span className="map-focus-place-name">{o.name}</span>
              <ElevatorBadge has={o.hasElevator} />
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
