// The current ship's speeds for the flight view, and whether the ship just changed: the main process asks after every
// frame, status change and log update, and broadcasts the view only when `update` says the matched ship is another.
import type { ShipSpeeds } from '../../core/data/reference'
import { matchShipSpeeds } from '../../core/flight/shipMatch'

export interface FlightSpeeds {
  /** rematches the ship from the classes now known; true when the matched row's className differs (including to or from none) */
  update(telemetryClass: string | null, logClass: string | null): boolean
  current(): ShipSpeeds | null
}

export function createFlightSpeeds(table: ReadonlyMap<string, ShipSpeeds>): FlightSpeeds {
  let speeds: ShipSpeeds | null = null
  return {
    update(telemetryClass, logClass) {
      const next = matchShipSpeeds(telemetryClass, logClass, table)
      if ((next?.className ?? null) === (speeds?.className ?? null)) return false
      speeds = next
      return true
    },
    current: () => speeds
  }
}
