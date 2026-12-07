import type { ReactNode } from 'react'
import { ElevatorBadge } from '../ElevatorBadge'
import type { DoneRow } from './mapCards'
import { DoneRows } from './MapTargetCards'

export interface LocationTooltipProps {
  name: string
  hasElevator: boolean
  /** drawn at a body whose position is estimated */
  approx: boolean
  /** the body the place belongs to (MC-R15: its FOCUS and places) */
  children?: ReactNode
  /** the run's done stops here (past stops P10), and OPEN on one */
  done?: DoneRow[]
  onOpenDone?: (index: number) => void
}

/**
 * A place without a stop on the 3D route map: its name, the small elevator icon, ≈ for an estimate, and the run's done
 * stops there (past stops P10).
 */
export function LocationTooltip({ name, hasElevator, approx, children, done = [], onOpenDone }: LocationTooltipProps): React.JSX.Element {
  return (
    <span className="map-tooltip">
      <span className="map-tooltip-line">
        <span>{name.toUpperCase()}</span>
        <ElevatorBadge has={hasElevator} compact />
      </span>
      {approx && <span className="map-tooltip-est amber">≈ POSITION ESTIMATED</span>}
      {onOpenDone && <DoneRows rows={done} onOpenDone={onOpenDone} />}
      {children}
    </span>
  )
}
