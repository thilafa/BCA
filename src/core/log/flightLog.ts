import type { LogFlightState } from '../../shared/telemetry'
import { parseTimestamp } from './parser'
import { parseProductVersion } from './servicesLine'

// What Game.log says about the flight situation: HUD notifications, the quantum lines and vehicle control lines.

const NOTIFICATION = /<SHUDEvent_OnNotification> Added notification "([^"]*)"/
const JURISDICTION = /^Entered (.+?) Jurisdiction\b/
const CALIBRATION = /^Quantum Travel Calibration (Started|Complete) By /
const QT_VEHICLE = /\| NOT AUTH \| ([A-Za-z0-9_]+?)_\d+\[\d+\]\|/
const CONTROL_VEHICLE = /<Vehicle Control Flow>.* for '([A-Za-z0-9_]+?)_\d+'/
const SELECTED = /Player has selected point (\S+) as their destination/

export function initialLogFlight(): LogFlightState {
  return {
    armistice: null,
    jurisdiction: null,
    monitored: null,
    shipClass: null,
    quantum: { destination: null, calibrating: false, arrivedAt: null },
    hangarGrantedAt: null,
    crimeStatRaisedAt: null
  }
}

const same = (a: LogFlightState, b: LogFlightState): boolean =>
  a.armistice === b.armistice &&
  a.jurisdiction === b.jurisdiction &&
  a.monitored === b.monitored &&
  a.shipClass === b.shipClass &&
  a.quantum.destination === b.quantum.destination &&
  a.quantum.calibrating === b.quantum.calibrating &&
  a.quantum.arrivedAt === b.quantum.arrivedAt &&
  a.hangarGrantedAt === b.hangarGrantedAt &&
  a.crimeStatRaisedAt === b.crimeStatRaisedAt

/** Applies one Game.log line; returns the same reference when the line changes nothing. */
export function reduceLogFlight(state: LogFlightState, line: string): LogFlightState {
  const next = apply(state, line)
  return next === null || same(state, next) ? state : next
}

function apply(state: LogFlightState, line: string): LogFlightState | null {
  if (parseProductVersion(line) !== null || line.includes('<SystemQuit>')) return initialLogFlight()

  const notification = NOTIFICATION.exec(line)
  if (notification) {
    const text = notification[1]!
    const at = parseTimestamp(line)
    if (text.startsWith('Entering Armistice Zone')) return { ...state, armistice: true }
    if (text.startsWith('Leaving Armistice Zone')) return { ...state, armistice: false }
    const jurisdiction = JURISDICTION.exec(text)
    if (jurisdiction) return { ...state, jurisdiction: jurisdiction[1]!.trim() }
    if (text.startsWith('Entered Monitored Space')) return { ...state, monitored: true }
    if (text.startsWith('Exited Monitored Space')) return { ...state, monitored: false }
    if (text.startsWith('Hangar Request Completed') && at) return { ...state, hangarGrantedAt: at }
    if (text.startsWith('CrimeStat Rating Increased') && at) return { ...state, crimeStatRaisedAt: at }
    const calibration = CALIBRATION.exec(text)
    if (calibration) return { ...state, quantum: { ...state.quantum, calibrating: calibration[1] === 'Started' } }
    return null
  }

  if (line.includes('<Player Selected Quantum Target - Local>')) {
    const point = SELECTED.exec(line)
    if (!point) return null
    return { ...withShip(state, QT_VEHICLE.exec(line)?.[1]), quantum: { ...state.quantum, destination: point[1]!, arrivedAt: null } }
  }

  if (line.includes('<Quantum Drive Arrived - Arrived at Final Destination>')) {
    return {
      ...withShip(state, QT_VEHICLE.exec(line)?.[1]),
      quantum: { destination: null, calibrating: false, arrivedAt: parseTimestamp(line) }
    }
  }

  if (line.includes('<Vehicle Control Flow>')) return withShip(state, CONTROL_VEHICLE.exec(line)?.[1])
  return null
}

function withShip(state: LogFlightState, shipClass: string | undefined): LogFlightState {
  return shipClass === undefined ? state : { ...state, shipClass }
}
