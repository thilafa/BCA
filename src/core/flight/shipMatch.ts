// Which row of the speeds table the current ship is: the class telemetry reports first, then the class Game.log
// named. An exact match on the lower-cased class name only: a variant (`DRAK_Ironclad_Assault`) is its own row or no
// row, never its base ship's (global constraint: no guessing).
import type { ShipSpeeds } from '../data/reference'

export function matchShipSpeeds(telemetryClass: string | null, logClass: string | null, table: ReadonlyMap<string, ShipSpeeds>): ShipSpeeds | null {
  for (const cls of [telemetryClass, logClass]) {
    if (!cls) continue
    const row = table.get(cls.toLowerCase())
    if (row) return row
  }
  return null
}
