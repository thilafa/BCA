import { warningRaised } from '@core/flight/hudModel'
import type { FlightState, HudFrame, ShipFrame } from '@shared/telemetry'
import type { ActionGate } from './actionGate'

export interface ActionWiringDeps {
  /** a warning newly lit: the chime, once */
  onWarning(): void
  /** asking the game for its action list failed */
  onError(e: unknown): void
  /** the clock, in ms (Date.now when not given) */
  now?: () => number
}

/**
 * No warning chime for this long after the vehicle section appears or the ship's power goes from off to on: at
 * power-on the lamps flash MAJOR for about 2 s and then settle (reported by community projects). When the mute ends,
 * a lamp still lit that was quiet in the frame before the mute chimes once (T9).
 */
export const SETTLE_MS = 3000

export interface ActionWiring {
  /** the telemetry reader's state: the stream going live asks for the action list once, dropping forgets it */
  status(state: FlightState): void
  /** a frame as liveFrame shows it: its confirmations go to the gate, a newly lit warning chimes (after SETTLE_MS) */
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
  /** the last frame's ship (forgotten on a drop) and power; warnings stay silent until `quietUntil` */
  let hadShip = false
  let lastPower: boolean | null = null
  let quietUntil = -Infinity
  /**
   * While muted: the warnings of the frame before the mute started (T9). When the mute ends, a lamp lit then and quiet
   * before it chimes once. Null when the ship section just appeared: that first frame stays a baseline.
   */
  let muting = false
  let beforeMute: ShipFrame['warnings'] = null
  const now = deps.now ?? Date.now
  return {
    status(state) {
      const nowLive = isLive(state)
      if (nowLive && !live) gate.connected().catch(deps.onError)
      if (!nowLive && live) {
        gate.disconnected()
        lastWarnings = null
        hadShip = false
        lastPower = null
        muting = false
        beforeMute = null
      }
      live = nowLive
    },
    frame(frame) {
      gate.frame(frame)
      const ship = frame?.ship ?? null
      const power = ship?.power.all ?? null
      const t = now()
      const appeared = ship !== null && !hadShip
      if (appeared || (power === true && lastPower === false)) {
        // a mute already running keeps its earlier baseline, unless the ship section is new
        if (appeared || !muting) beforeMute = appeared ? null : lastWarnings
        muting = true
        quietUntil = t + SETTLE_MS
      }
      hadShip = ship !== null
      lastPower = power
      const warnings = ship?.warnings ?? null
      if (t >= quietUntil) {
        if (warningRaised(lastWarnings, warnings) || (muting && warningRaised(beforeMute, warnings))) deps.onWarning()
        muting = false
        beforeMute = null
      }
      lastWarnings = warnings
    },
    allowActions(on) {
      if (!on) gate.cancel()
    }
  }
}
