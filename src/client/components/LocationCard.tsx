import { locationColorVar } from './locationColors'
import { ElevatorBadge } from './ElevatorBadge'

export interface LocationCardProps {
  name: string
  system?: string | null
  /** location id: picks the swatch color; omitted (an unmatched place) the swatch is amber */
  locationId?: string | null
  /** the external elevator icon is drawn when true; the slot stays reserved either way */
  elevator?: boolean
  /** the owner is at or heading to this place */
  next?: boolean
  /** the place matched no known location: amber */
  unmatched?: boolean
  /** the name is a level-2 heading (a manifest group header) */
  heading?: boolean
}

/**
 * One line, fixed columns: [color swatch | name | system | elevator slot]. The name is truncated
 * with an ellipsis and carries its full text in `title`.
 */
export function LocationCard({ name, system = null, locationId = null, elevator = false, next = false, unmatched = false, heading = false }: LocationCardProps): React.JSX.Element {
  const nameClass = ['loc-name', 'ellipsis', heading ? 'dest-name' : '', unmatched ? 'amber' : '', next ? 'next' : ''].filter(Boolean).join(' ')
  return (
    <span className="location-card">
      <span className="loc-swatch" style={{ background: locationId && !unmatched ? locationColorVar(locationId) : 'var(--amber)' }} aria-hidden="true" />
      {heading ? (
        <h2 className={nameClass} title={name}>
          {name}
        </h2>
      ) : (
        <span className={nameClass} title={name}>
          {name}
        </span>
      )}
      <span className="loc-system label ellipsis">{system ?? ''}</span>
      <span className="loc-elev-slot">
        <ElevatorBadge has={elevator} />
      </span>
    </span>
  )
}
