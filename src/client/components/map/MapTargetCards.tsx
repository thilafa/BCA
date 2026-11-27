import { ElevatorBadge } from '../ElevatorBadge'
import type { BodyCardModel, CardPlace, SystemCardModel } from './mapCards'
import { STEEL } from './mapModel'

/** a stop in a zoom-level card: its badge and name, a button that opens the stop's own card */
function StopButton({ place, onSelectStop }: { place: CardPlace; onSelectStop: (stop: number) => void }): React.JSX.Element {
  return (
    <button type="button" className="map-target-stop touch-target" onClick={() => onSelectStop(place.stopNumbers[0]!)}>
      <span className="map-badge" style={{ background: place.color ?? STEEL }}>
        {place.stopNumbers.join('·')}
      </span>
      <span className="map-target-stop-name">{place.name}</span>
    </button>
  )
}

/** a body's name, ≈ for an estimated position, and its FOCUS button */
function BodyHead({ body, onFocus }: { body: { id: string; name: string; approx: boolean }; onFocus: (bodyId: string) => void }): React.JSX.Element {
  return (
    <span className="map-focus-head">
      <span className="map-focus-name">{body.name}</span>
      {body.approx && <span className="map-focus-est amber">≈ POSITION ESTIMATED</span>}
      <button type="button" className="map-focus" aria-label={`FOCUS ${body.name.toUpperCase()}`} onClick={() => onFocus(body.id)}>
        FOCUS
      </button>
    </span>
  )
}

export interface TargetCardActions {
  onFocus: (bodyId: string) => void
  onSelectStop: (stop: number) => void
}

/** Zoomed out: one planet system's card, the planet then each moon, every one with FOCUS and its stops. */
export function SystemCard({ card, onFocus, onSelectStop }: { card: SystemCardModel } & TargetCardActions): React.JSX.Element {
  return (
    <section className="map-target-card" aria-label={`${card.name.toUpperCase()} SYSTEM`}>
      {card.bodies.map((b) => (
        <div key={b.id} className="map-target-body" role="group" aria-label={b.name}>
          <BodyHead body={b} onFocus={onFocus} />
          {b.stops.length > 0 && (
            <ul className="map-target-stops" aria-label={`${b.name} stops`}>
              {b.stops.map((s) => (
                <li key={s.locationId}>
                  <StopButton place={s} onSelectStop={onSelectStop} />
                </li>
              ))}
            </ul>
          )}
        </div>
      ))}
    </section>
  )
}

/** A planet's or moon's card: FOCUS, and its stations and outposts, stops first (a stop opens its card). */
export function BodyCard({ card, onFocus, onSelectStop }: { card: BodyCardModel } & TargetCardActions): React.JSX.Element {
  return (
    <section className="map-target-card" aria-label={card.name.toUpperCase()}>
      <BodyHead body={card} onFocus={onFocus} />
      {card.places.length > 0 && (
        <ul className="map-focus-places" aria-label={`${card.name} places`}>
          {card.places.map((p) => (
            <li key={p.locationId} className={`map-focus-place${p.stopNumbers.length > 0 ? ' stop' : ''}`}>
              {p.stopNumbers.length > 0 ? <StopButton place={p} onSelectStop={onSelectStop} /> : <span className="map-focus-place-name">{p.name}</span>}
              {p.hasElevator !== null && <ElevatorBadge has={p.hasElevator} />}
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
