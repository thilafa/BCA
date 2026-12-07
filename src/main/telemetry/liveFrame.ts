// The frame clients may show: one received while the stream is live, never one kept from before a drop.
import type { FlightState, HudFrame, TelemetryFrame } from '../../shared/telemetry'

export interface LiveFrame {
  frame(frame: TelemetryFrame): void
  status(state: FlightState): void
  current(): HudFrame | null
}

const isLive = (state: FlightState): boolean => state === 'connected' || state === 'schema-mismatch'

export function createLiveFrame(): LiveFrame {
  let state: FlightState = 'off'
  let latest: HudFrame | null = null
  return {
    frame(f) {
      latest = { ship: f.ship, actor: f.actor }
    },
    status(next) {
      state = next
      if (!isLive(next)) latest = null
    },
    current: () => (isLive(state) ? latest : null)
  }
}
