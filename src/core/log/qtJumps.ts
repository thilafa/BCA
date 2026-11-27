// The owner's quantum jumps in Game.log (Polish 3). These navigation lines are the game client's own (its local
// vehicle: `| NOT AUTH | <CLASS>_<entity id>[<id>]|`), so they are always the owner's. A jump runs from the last
// `<Calculate Route>` before a `<Quantum Drive Arrived>` (its "Projected Start Location" is where it starts) to
// the arrival; where it arrived is named by the next projected start of the same vehicle, within 30 minutes.
// Route, arrival and naming route must be the same vehicle entity (class and entity id): riding in someone else's
// ship logs an arrival without its route, and a stale plot of the owner's own ship never pairs with it (fix round 1,
// I2). The owner's own "Quantum Travel Calibration Complete By <handle>" notification, when there is one, starts the
// jump instead of the route line (other players' calibrations, and the two echoes the game logs of each
// notification, are ignored). That start is rare (3 in the owner's 133 logs) and a few seconds later than the route
// line; both are kept in one ship's samples, as the robust fit absorbs the difference.
import { parseIdentity, parseTimestamp } from './parser'

export type QtLineEvent =
  | { kind: 'route'; vehicle: string; entity: string; start: string; at: string }
  | { kind: 'arrived'; vehicle: string; entity: string; at: string }
  | { kind: 'calibration'; phase: 'Started' | 'Complete'; by: string; at: string }

/** one measured jump; `from` and `to` are the game's place names, not yet BCA locations */
export interface QtJump {
  /** the vehicle class, its entity id dropped ("DRAK_Ironclad") */
  vehicle: string
  from: string
  to: string
  seconds: number
  /** the arrival time */
  at: string
}

const VEHICLE = /\| NOT AUTH \| ([A-Za-z0-9_]+?)_(\d+)\[\d+\]\|/
const ROUTE_START = /<Calculate Route>.*?Projected Start Location is (.+?) for route to /
const ARRIVED = /<Quantum Drive Arrived - Arrived at Final Destination>/
// only the notification itself; its echoes (the indented copy, UpdateNotificationItem) are not events
const CALIBRATION = /<SHUDEvent_OnNotification> Added notification "Quantum Travel Calibration (Started|Complete) By ([^:"]+):/

/** where the next projected start may still name the arrival */
const ARRIVAL_NAMED_WITHIN_MS = 30 * 60_000

/** A QT event in one log line, or null. */
export function parseQtLine(line: string): QtLineEvent | null {
  const at = parseTimestamp(line)
  if (at === null) return null
  let m: RegExpExecArray | null
  if ((m = CALIBRATION.exec(line))) return { kind: 'calibration', phase: m[1] as 'Started' | 'Complete', by: m[2]!.trim(), at }
  const v = VEHICLE.exec(line)
  if (!v) return null
  const [, vehicle, entity] = v as unknown as [string, string, string]
  if ((m = ROUTE_START.exec(line))) return { kind: 'route', vehicle, entity, start: m[1]!.trim(), at }
  if (ARRIVED.test(line)) return { kind: 'arrived', vehicle, entity, at }
  return null
}

export interface QtTracker {
  /** feeds one log line, in order; a jump when this line completes one */
  push(line: string): QtJump | null
}

/** Follows the log's QT lines (from the start of a log, or a resync: a new tracker) and measures the jumps. */
export function createQtTracker(): QtTracker {
  const me = new Set<string>()
  let route: { vehicle: string; entity: string; start: string; at: number } | null = null
  let calibratedAt: number | null = null
  let arrived: { vehicle: string; entity: string; from: string; startedAt: number; at: number; iso: string } | null = null
  /** the same vehicle: class and entity id */
  const same = (a: { vehicle: string; entity: string }, b: { vehicle: string; entity: string }): boolean => a.vehicle === b.vehicle && a.entity === b.entity
  return {
    push(line) {
      const identity = parseIdentity(line)
      if (identity) {
        me.add(identity.handle)
        return null
      }
      const e = parseQtLine(line)
      if (!e) return null
      const at = Date.parse(e.at)
      if (e.kind === 'calibration') {
        // the first of the owner's own completes after the route starts the jump
        if (e.phase === 'Complete' && me.has(e.by) && route && calibratedAt === null) calibratedAt = at
        return null
      }
      if (e.kind === 'arrived') {
        // a duplicate arrival (or one without a route before it) is no new jump; another vehicle's arrival ends the
        // pending route without a jump (the owner rode in another ship: that plot was never flown)
        if (!route) return null
        arrived = same(route, e) ? { vehicle: route.vehicle, entity: route.entity, from: route.start, startedAt: calibratedAt ?? route.at, at, iso: e.at } : null
        route = null
        calibratedAt = null
        return null
      }
      const done = arrived
      arrived = null
      route = { vehicle: e.vehicle, entity: e.entity, start: e.start, at }
      calibratedAt = null
      if (!done || !same(done, e) || at - done.at > ARRIVAL_NAMED_WITHIN_MS) return null
      return { vehicle: done.vehicle, from: done.from, to: e.start, seconds: (done.at - done.startedAt) / 1000, at: done.iso }
    }
  }
}
