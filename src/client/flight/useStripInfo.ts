import { useBca } from '../BcaProvider'
import { telemetryStateText } from './statusText'
import { useTelemetrySelector } from './useTelemetry'

/**
 * What the FLIGHT strip says, in either layout: the next stop's name, the ship (the game's name, else the class
 * Game.log saw, D6) and the connection state while GAME TELEMETRY is on and not connected (§5.5).
 */
export function useStripInfo(): { nextName: string | null; ship: string | null; state: string | null } {
  const { plan, locations, flight, settings, local } = useBca()
  const next = plan?.nextStop ?? null
  const nextName = next ? (locations.find((l) => l.id === next.locationId)?.name ?? next.locationId) : null
  const shipName = useTelemetrySelector((f) => f?.ship?.name ?? null)
  const ship = shipName ?? flight?.log.shipClass ?? null
  // a second screen gets the readings only when the owner shares them, and only over HTTPS (server.ts hudAllowed)
  const notShared = !local && settings?.flight.telemetry === true && (!settings.flight.lanTelemetry || window.location.protocol !== 'https:')
  const state = notShared
    ? settings.flight.lanTelemetry
      ? 'TELEMETRY NEEDS HTTPS ON THIS SCREEN'
      : 'TELEMETRY NOT SHARED WITH SECOND SCREENS · SETTINGS › FLIGHT ON THE PC'
    : settings?.flight.telemetry && flight && flight.telemetry.state !== 'connected'
      ? telemetryStateText(flight.telemetry)
      : null
  return { nextName, ship, state }
}
