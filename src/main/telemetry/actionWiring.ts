import { warningRaised } from '@core/flight/hudModel'
import type { FlightState, HudFrame, ShipFrame } from '@shared/telemetry'
import type { ActionGate } from './actionGate'

export interface ActionWiringDeps {
  /** a warning newly lit: the chime, once */
  onWarning(): void
  /** asking the game for its action list failed */
  onError(e: unknown): void
}

export interface ActionWiring {
  /** the telemetry reader's state: the stream going live asks for the action list once, dropping forgets it */
  status(state: FlightState): void
  /** a frame as liveFrame shows it: its confirmations go to the gate, a newly lit warning chimes */
  frame(frame: HudFrame | null): void
  /** ALLOW BCA TO SEND ACTIONS TO THE GAME changed: off drops what is queued and clears pending */
  allowActions(on: boolean): void
}

/** The stream is live as liveFrame counts it (R23: a schema mismatch counts). */
const isLive = (state: FlightState): boolean => state === 'connected' || state === 'schema-mismatch'

/** How main feeds the action gate from the telemetry reader and the setting (src/main/index.ts and its e2e test). */
export function createActionWiring(gate: ActionGate, deps: ActionWiringDeps): ActionWiring {
  let live = false
  /** the last frame's warnings; forgotten on a drop, so a reconnect's first frame is a baseline */
  let lastWarnings: ShipFrame['warnings'] = null
  return {
    status(state) {
      const nowLive = isLive(state)
      if (nowLive && !live) gate.connected().catch(deps.onError)
      if (!nowLive && live) {
        gate.disconnected()
        lastWarnings = null
      }
      live = nowLive
    },
    frame(frame) {
      gate.frame(frame)
      const warnings = frame?.ship?.warnings ?? null
      if (warningRaised(lastWarnings, warnings)) deps.onWarning()
      lastWarnings = warnings
    },
    allowActions(on) {
      if (!on) gate.cancel()
    }
  }
}
