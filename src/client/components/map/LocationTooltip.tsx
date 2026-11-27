import type { ReactNode } from 'react'
import { ElevatorBadge } from '../ElevatorBadge'

export interface LocationTooltipProps {
  name: string
  hasElevator: boolean
  /** drawn at a body whose position is estimated */
  approx: boolean
  /** the body the place belongs to (MC-R15: its FOCUS and places) */
  children?: ReactNode
}

/** A place without a stop on the 3D route map: its name, the small elevator icon, and ≈ for an estimate. */
export function LocationTooltip({ name, hasElevator, approx, children }: LocationTooltipProps): React.JSX.Element {
  return (
    <span className="map-tooltip">
      <span className="map-tooltip-line">
        <span>{name.toUpperCase()}</span>
        <ElevatorBadge has={hasElevator} compact />
      </span>
      {approx && <span className="map-tooltip-est amber">≈ POSITION ESTIMATED</span>}
      {children}
    </span>
  )
}
