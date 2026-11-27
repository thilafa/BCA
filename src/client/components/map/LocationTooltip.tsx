import type { ReactNode } from 'react'
import { ElevatorBadge } from '../ElevatorBadge'

export interface LocationTooltipProps {
  name: string
  /** the largest box the place takes (SCU) */
  maxBox: number
  hasElevator: boolean
  /** drawn at a body whose position is estimated */
  approx: boolean
  /** the body the place belongs to (MC-R15: its FOCUS and places) */
  children?: ReactNode
}

/** A place without a stop on the 3D route map: NAME · NO STOP · MAX BOX n SCU, the elevator icon, and ≈ for an estimate. */
export function LocationTooltip({ name, maxBox, hasElevator, approx, children }: LocationTooltipProps): React.JSX.Element {
  return (
    <span className="map-tooltip">
      <span className="map-tooltip-line">
        <span>
          {name.toUpperCase()} · NO STOP · MAX BOX {maxBox} SCU
        </span>
        <ElevatorBadge has={hasElevator} />
      </span>
      {approx && <span className="map-tooltip-est amber">≈ POSITION ESTIMATED</span>}
      {children}
    </span>
  )
}
