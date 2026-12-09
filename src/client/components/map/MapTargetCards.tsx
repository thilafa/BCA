import type { ReactNode } from 'react'
import { ElevatorBadge } from '../ElevatorBadge'
import { KindIcon, TargetIcon } from './KindIcon'
import type { BodyCardModel, CardPlace, DoneRow, SystemCardModel } from './mapCards'
import { KIND_COLOR, KIND_LABEL, bodyKind, type MapKind } from './mapKinds'
import type { MapBody } from './mapModel'

export interface MapRowProps {
  kind: MapKind
  name: string
  /** what the row does, for its accessible name: `FOCUS ARCCORP`, `ZOOM TO BAIJINI POINT`… */
  label: string
  onClick: () => void
  /** a stop's numbered badge, before the name */
  badge?: ReactNode
  /** the position is estimated: `≈ POSITION ESTIMATED` on the row, in amber */
  approx?: boolean
  /** an elevator is on site (null: unknown here) */
  hasElevator?: boolean | null
  /** a route stop's row (brighter than a place outside the run) */
  stop?: boolean
}

/**
 * One row of a zoom-level card or a body section (Polish 1 §11): the whole full-width row is the button
 * that focuses or zooms there, every row the same height. The kind icon, the badge of a stop, the name,
 * `≈ POSITION ESTIMATED` in amber, the elevator icon, the muted kind label and the cyan target icon.
 */
export function MapRow({ kind, name, label, onClick, badge, approx = false, hasElevator = null, stop = false }: MapRowProps): React.JSX.Element {
  return (
    <button type="button" className={`map-row${stop ? ' stop' : ''}`} aria-label={label} onClick={onClick}>
      <KindIcon kind={kind} />
      {badge}
      <span className="map-row-name" title={name}>
        {name}
      </span>
      {approx && <span className="map-row-est amber">≈ POSITION ESTIMATED</span>}
      {hasElevator !== null && <ElevatorBadge has={hasElevator} compact />}
      <span className="map-row-kind">{KIND_LABEL[kind]}</span>
      <span className="map-row-go">
        <TargetIcon />
      </span>
    </button>
  )
}

/** a stop's badge in its location colour; with none, its kind colour, as on the map (markerLook) */
const stopBadge = (place: Pick<CardPlace, 'stopNumbers' | 'color' | 'kind'>): ReactNode =>
  place.stopNumbers.length > 0 ? (
    <span className="map-badge" style={{ background: place.color ?? KIND_COLOR[place.kind] }}>
      {place.stopNumbers.join('·')}
    </span>
  ) : null

/** a planet's or moon's row: the whole row focuses it (the star and a jump point have none) */
export function BodyRow({ body, onFocus }: { body: Pick<MapBody, 'id' | 'name' | 'kind' | 'approx'>; onFocus: (bodyId: string) => void }): React.JSX.Element | null {
  const kind = bodyKind(body.kind)
  return kind && <MapRow kind={kind} name={body.name} label={`FOCUS ${body.name.toUpperCase()}`} approx={body.approx} onClick={() => onFocus(body.id)} />
}

export interface TargetCardActions {
  onFocus: (bodyId: string) => void
  onSelectStop: (stop: number) => void
  /** zoom the camera to a place (by location id), the view unchanged */
  onZoomTo: (locationId: string) => void
  /** OPEN on a done stop's row (past stops P10): its run.stops index; the Route list opens it */
  onOpenDone: (index: number) => void
}

/**
 * The run's done stops at a place (past stops P10), under its row: `✓ 13:21 · DROP 32 SCU` and OPEN, which opens
 * the stop in the Route list. No stop number (P8).
 */
export function DoneRows({ rows, onOpenDone }: { rows: DoneRow[]; onOpenDone: (index: number) => void }): React.JSX.Element | null {
  if (rows.length === 0) return null
  return (
    <ul className="map-done-rows" aria-label="Done stops here">
      {rows.map((r) => (
        <li key={r.index} className="map-done-row">
          <span className="map-done-text mono">{r.text}</span>
          <button type="button" className="map-done-open touch-target" aria-label={`OPEN ${r.text}`} onClick={() => onOpenDone(r.index)}>
            OPEN
          </button>
        </li>
      ))}
    </ul>
  )
}

/**
 * A place's row: a stop opens its own card and the camera zooms there; another place is zoomed to. The run's
 * done stops there follow it (the remaining stop first, P10), when OPEN has somewhere to go.
 */
export function PlaceRow({
  place,
  onSelectStop,
  onZoomTo,
  onOpenDone,
  elevator
}: { place: CardPlace; elevator: boolean } & Omit<TargetCardActions, 'onFocus' | 'onOpenDone'> & { onOpenDone?: (index: number) => void }): React.JSX.Element {
  const stop = place.stopNumbers.length > 0
  const row = (
    <MapRow
      kind={place.kind}
      name={place.name}
      label={stop ? `STOP ${place.stopNumbers.join(' · ')} ${place.name.toUpperCase()}` : `ZOOM TO ${place.name.toUpperCase()}`}
      badge={stopBadge(place)}
      approx={place.approx}
      stop={stop}
      hasElevator={elevator ? place.hasElevator : null}
      onClick={() => {
        onZoomTo(place.locationId)
        if (stop) onSelectStop(place.stopNumbers[0]!)
      }}
    />
  )
  if (!onOpenDone || place.done.length === 0) return row
  return (
    <>
      {row}
      <DoneRows rows={place.done} onOpenDone={onOpenDone} />
    </>
  )
}

/** Zoomed out: one planet system's card, the planet then each moon, each body's row with its stops' rows. */
export function SystemCard({ card, onFocus, onSelectStop, onZoomTo, onOpenDone }: { card: SystemCardModel } & TargetCardActions): React.JSX.Element {
  return (
    <section className="map-target-card" aria-label={`${card.name.toUpperCase()} SYSTEM`}>
      {card.bodies.map((b) => (
        <div key={b.id} className="map-target-body" role="group" aria-label={b.name}>
          <BodyRow body={b} onFocus={onFocus} />
          {b.stops.length > 0 && (
            <ul className="map-target-stops" aria-label={`${b.name} stops`}>
              {b.stops.map((s) => (
                <li key={s.locationId}>
                  <PlaceRow place={s} elevator={false} onSelectStop={onSelectStop} onZoomTo={onZoomTo} onOpenDone={onOpenDone} />
                </li>
              ))}
            </ul>
          )}
        </div>
      ))}
    </section>
  )
}

/** A planet's or moon's card: its row, then its stations and outposts, stops first (a stop opens its card). */
export function BodyCard({ card, onFocus, onSelectStop, onZoomTo, onOpenDone }: { card: BodyCardModel } & TargetCardActions): React.JSX.Element {
  return (
    <section className="map-target-card" aria-label={card.name.toUpperCase()}>
      <BodyRow body={card} onFocus={onFocus} />
      {card.places.length > 0 && (
        <ul className="map-target-places" aria-label={`${card.name} places`}>
          {card.places.map((p) => (
            <li key={p.locationId}>
              <PlaceRow place={p} elevator onSelectStop={onSelectStop} onZoomTo={onZoomTo} onOpenDone={onOpenDone} />
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
