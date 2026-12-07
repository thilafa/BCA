import type { CellId, Deploy, FlightContext, HudFrame, KeyId, LogFlightState, ShipFrame, Tri, WarnState } from '@shared/telemetry'
import { KEY_IDS, WARNING_IDS } from '@shared/telemetry'

export const CONTEXT_HOLD_MS = 2000

function deployed(d: Deploy | null | undefined): Tri {
  if (d === null || d === undefined) return null
  return d === 'deployed' || d === 'deploying'
}

function allOf(parts: Tri[]): Tri {
  if (parts.every((p) => p === true)) return true
  if (parts.some((p) => p === null)) return null
  return false
}

export function keyStates(ship: ShipFrame | null): Record<KeyId, Tri> {
  if (!ship) return Object.fromEntries(KEY_IDS.map((k) => [k, null])) as Record<KeyId, Tri>
  const { power, assists } = ship
  return {
    all: allOf([power.shields, power.thrusters, power.weapons]),
    shld: power.shields,
    thr: power.thrusters,
    wpn: power.weapons,
    gear: deployed(ship.gear),
    vtol: deployed(ship.vtol),
    doors: ship.doorsOpen,
    locks: ship.doorsLocked,
    lights: ship.lights,
    dcpl: assists.decoupled,
    gsafe: assists.gSafe,
    prox: assists.proximity,
    esp: assists.esp
  }
}

/** Stealth has no lit half, so it reads as unavailable. */
export function masterMode(ship: ShipFrame | null): 'nav' | 'scm' | null {
  const m = ship?.masterMode
  return m === 'nav' || m === 'scm' ? m : null
}

/**
 * ENGAGE may be sent: the drive is aligned with spool and calibration full (the green key). Without a ship or a
 * quantum reading (absent, or its message changed) it never is: the toggle could disengage a jump (spec §5.6).
 */
export function engageReady(ship: ShipFrame | null): boolean {
  const q = ship?.quantum
  if (!q) return false
  return q.state === 'aligning' && q.spool >= 1 && q.calibration >= 1
}

const QUIET: readonly WarnState[] = ['nominal', 'off']

/**
 * A warning went from nominal or off to minor or major (flashing or not) between two frames: the new-warning chime.
 * An unavailable lamp (null) is unknown on either side, so it never chimes (I4).
 */
export function warningRaised(prev: ShipFrame['warnings'], next: ShipFrame['warnings']): boolean {
  if (!prev || !next) return false
  return WARNING_IDS.some((id) => {
    const was = prev[id]
    const now = next[id]
    return was !== null && now !== null && QUIET.includes(was) && !QUIET.includes(now)
  })
}

export function quantumDestination(ship: ShipFrame | null, log: LogFlightState): string | null {
  return ship?.quantum?.destination ?? log.quantum.destination
}

export function statusCells(frame: HudFrame | null, log: LogFlightState): Record<CellId, Tri> {
  const ship = frame?.ship ?? null
  const actor = frame?.actor ?? null
  return {
    landed: ship ? ship.landed : null,
    gearDown: ship ? deployed(ship.gear) : null,
    doorsOpen: ship ? ship.doorsOpen : null,
    qtActive: ship?.quantum ? ship.quantum.state === 'traveling' : log.quantum.destination !== null,
    armistice: actor?.armistice != null ? actor.armistice : log.armistice
  }
}

export interface ContextState {
  shown: FlightContext
  candidate: FlightContext
  since: number
}

export function initialContext(): ContextState {
  return { shown: 'ship', candidate: 'ship', since: 0 }
}

/** The context the actor implies, or null when the frame has no opinion. */
export function wantedContext(frame: HudFrame | null): FlightContext | null {
  const loco = frame?.actor?.locomotion
  if (loco === 'seated') return frame!.ship !== null ? 'ship' : null
  if (loco === 'onFoot' || loco === 'eva') return 'foot'
  return null
}

/** Switches the shown context only after the other one has been wanted without a break for CONTEXT_HOLD_MS. */
export function stepContext(s: ContextState, frame: HudFrame | null, nowMs: number): ContextState {
  const wanted = wantedContext(frame)
  if (wanted === null) return { ...s, candidate: s.shown, since: nowMs }
  const candidate = wanted
  const since = candidate === s.candidate ? s.since : nowMs
  const shown = candidate !== s.shown && nowMs - since >= CONTEXT_HOLD_MS ? candidate : s.shown
  return { shown, candidate, since }
}

/** Equal signatures mean nothing a client shows discretely has changed. */
export function discreteSignature(frame: HudFrame | null): string {
  const ship = frame?.ship ?? null
  return JSON.stringify([
    ship ? ship.warnings : 'no-ship',
    keyStates(ship),
    masterMode(ship),
    ship?.gear ?? null,
    ship?.vtol ?? null,
    ship?.landed ?? null,
    ship?.doorsOpen ?? null,
    ship?.quantum?.state ?? null,
    frame?.actor?.locomotion ?? null,
    ship !== null,
    frame?.actor?.armistice ?? null,
    ship?.quantum?.destination ?? null
  ])
}
