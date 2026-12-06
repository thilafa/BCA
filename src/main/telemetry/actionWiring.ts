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
   * before it chimes once. Null when the ship section just appeared: that first frame stays a baseline (until a
   * power-on within that mute, which takes the frame before it).
   */
  let muting = false
  let beforeMute: ShipFrame['warnings'] = null
  /** the mute running started with the ship section appearing (its baseline is none) */
  let appearedMute = false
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
        appearedMute = false
      }
      live = nowLive
    },
    frame(frame) {
      gate.frame(frame)
      const ship = frame?.ship ?? null
      const power = ship?.power.all ?? null
      const t = now()
      const appeared = ship !== null && !hadShip
      const poweredOn = power === true && lastPower === false
      if (appeared || poweredOn) {
        // a new ship section is a baseline (null). A power-on takes the frame before it, unless a power-on mute is
        // already running (it keeps its earlier baseline); a ship that appeared powered off and powers on within its
        // mute has none yet, so a lamp lit at power-on still chimes when the mute ends
        if (appeared) beforeMute = null
        else if (!muting || appearedMute) beforeMute = lastWarnings
        appearedMute = appeared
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
        appearedMute = false
      }
      lastWarnings = warnings
    },
    allowActions(on) {
      if (!on) gate.cancel()
    }
  }
}
