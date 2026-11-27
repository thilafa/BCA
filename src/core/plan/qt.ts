// Quantum travel time per route leg (Polish 3). A jump takes about a fixed overhead (plotting, spool, calibration,
// acceleration) plus its distance times seconds per Gm. Both are fitted per ship from the owner's own jumps in
// Game.log (src/core/log/qtJumps.ts, src/main/qtLearning.ts), robustly (Theil–Sen); until a ship has
// QT_MIN_SAMPLES jumps the global default of data/reference/qt-defaults.json applies. A leg between systems is a
// jump to the gateway, the gateway traversal (a fixed estimate) and a jump from the other gateway.
import type { Location, Ship } from '../data/reference'

export interface QtParams {
  /** seconds every jump takes whatever its length */
  overheadS: number
  /** seconds per Gm of the jump */
  sPerGm: number
}

export interface QtDefaults extends QtParams {
  /** the fixed estimate for passing through a gateway between systems */
  gatewayS: number
}

/** a fit: its overhead, and its speed when the jumps could tell it (else the fallback speed) */
export interface QtFitted extends QtParams {
  /** false: the jumps' lengths could not tell the speed (too close together, or a speed outside the plausible band) */
  speedLearned: boolean
}

/** a ship's fit and how many of its jumps it stands on */
export interface QtFit extends QtFitted {
  samples: number
}

/** one learned jump: when it arrived (its identity: a re-read log adds nothing), its length and duration */
export interface QtSample {
  at: string
  gm: number
  s: number
}

/** what the PC sends its clients: the default and each ship's fit (by BCA ship name, or the log's vehicle class) */
export interface QtView {
  defaults: QtDefaults
  ships: Record<string, QtFit>
}

/** the parameters one ship's legs use; `learned` false: still the default */
export interface QtResolved extends QtDefaults {
  learned: boolean
}

export interface QtEstimate {
  seconds: number
  /** from the ship's own jumps; false while it is the default (the ≈ is amber) */
  learned: boolean
}

/** a ship's fit overrides the default from this many jumps on */
export const QT_MIN_SAMPLES = 5

/**
 * Only jumps whose lengths differ by at least this (Gm) vote on the speed: a jump's duration varies by minutes
 * (the overhead includes the owner's time between plotting and engaging), so two jumps a few Gm apart give
 * slopes of ±100 s/Gm (fix round 1, I1).
 */
const MIN_SPREAD_GM = 10
/** the speed is learned only from at least this many such pairs */
const MIN_SPEED_PAIRS = 3
/** a learned speed must lie within this band around the default's (else it is not learned) */
const SPEED_BAND: readonly [number, number] = [0.3, 3]

const median = (xs: number[]): number => {
  const s = [...xs].sort((a, b) => a - b)
  const m = s.length >> 1
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2
}

/**
 * Theil–Sen: the speed is the median of the slopes between every two jumps at least MIN_SPREAD_GM apart in length,
 * the overhead the median of what each jump leaves after it. A few wild jumps (a misnamed arrival, an interrupted
 * jump) move neither. Fewer than MIN_SPEED_PAIRS such pairs, or a speed outside SPEED_BAND x the fallback's, learn
 * only the overhead, with the fallback speed (`speedLearned` false). The overhead is never negative.
 */
export function fitQt(samples: QtSample[], fallback: QtParams): QtFitted {
  if (samples.length === 0) return { overheadS: fallback.overheadS, sPerGm: fallback.sPerGm, speedLearned: false }
  const slopes: number[] = []
  for (let i = 0; i < samples.length; i++) {
    for (let j = i + 1; j < samples.length; j++) {
      const dx = samples[j]!.gm - samples[i]!.gm
      if (Math.abs(dx) >= MIN_SPREAD_GM) slopes.push((samples[j]!.s - samples[i]!.s) / dx)
    }
  }
  const slope = slopes.length >= MIN_SPEED_PAIRS ? median(slopes) : null
  const speedLearned = slope !== null && slope >= SPEED_BAND[0] * fallback.sPerGm && slope <= SPEED_BAND[1] * fallback.sPerGm
  const sPerGm = speedLearned ? slope : fallback.sPerGm
  const overheadS = Math.max(0, median(samples.map((p) => p.s - sPerGm * p.gm)))
  return { overheadS, sPerGm, speedLearned }
}

/**
 * The parameters for `ship`'s legs. From QT_MIN_SAMPLES jumps on, its own overhead, and its own speed when that was
 * learned (`learned` true); with the speed not learned, the default speed and `learned` false (the ≈ stays amber).
 * Below that, the default.
 */
export function qtFor(view: QtView, ship: string | null): QtResolved {
  const fit = ship !== null ? view.ships[ship] : undefined
  const { gatewayS } = view.defaults
  if (fit && fit.samples >= QT_MIN_SAMPLES) {
    if (fit.speedLearned) return { overheadS: fit.overheadS, sPerGm: fit.sPerGm, gatewayS, learned: true }
    return { overheadS: fit.overheadS, sPerGm: view.defaults.sPerGm, gatewayS, learned: false }
  }
  return { overheadS: view.defaults.overheadS, sPerGm: view.defaults.sPerGm, gatewayS, learned: false }
}

/** the jumps of one leg (their lengths, Gm) and the gateways it passes through */
export interface QtLeg {
  jumpsGm: number[]
  gateways: number
}

type Placed = Location & { pos: NonNullable<Location['pos']>; system: NonNullable<Location['system']> }
const placed = (l: Location | null | undefined): l is Placed => !!l && l.pos !== null && l.system !== null
const gm = (a: Placed, b: Placed): number => Math.hypot(a.pos.x - b.pos.x, a.pos.y - b.pos.y, a.pos.z - b.pos.z) / 1e9

/** the gateway of `from`'s system that leads to `to` ("Stanton Gateway (Pyro)" leads to Stanton), as travel.ts */
const gatewayTo = (all: Location[], from: string, to: string): Placed | undefined =>
  all.find((l): l is Placed => l.isGateway && placed(l) && l.system === from && l.name.toLowerCase().startsWith(`${to} gateway`))

/**
 * The jumps from `from` to `to`: one inside a system, or to the gateway, through it, and on from the other one.
 * Null when there is nothing to estimate: no start, a place without a map position, the same place, or no
 * gateway between the two systems.
 */
export function qtLeg(from: Location | null | undefined, to: Location | null | undefined, all: Location[]): QtLeg | null {
  if (!placed(from) || !placed(to) || from.id === to.id) return null
  if (from.system === to.system) return { jumpsGm: [gm(from, to)], gateways: 0 }
  const out = gatewayTo(all, from.system, to.system)
  const inn = gatewayTo(all, to.system, from.system)
  if (!out || !inn) return null
  return { jumpsGm: [gm(from, out), gm(inn, to)], gateways: 1 }
}

/** a leg's seconds: each jump's overhead and length, and each gateway's traversal */
export const qtSeconds = (leg: QtLeg, p: QtDefaults): number =>
  leg.jumpsGm.reduce((s, g) => s + p.overheadS + p.sPerGm * g, 0) + leg.gateways * p.gatewayS

/** whole minutes; under one minute reads "< 1 MIN" */
export const qtText = (seconds: number, atLeast = false): string => {
  const plus = atLeast ? '+' : ''
  return seconds < 60 ? `< 1${plus} MIN` : `${Math.round(seconds / 60)}${plus} MIN`
}

/**
 * Each stop's leg from the one before it (the first from `start`), and the remaining route's total: the sum of the
 * legs that have an estimate (null when none has; `partial` when some leg has none, so the total is a lower bound).
 */
export function routeQt(
  stops: { locationId: string }[],
  start: string | null,
  locations: Location[],
  p: QtResolved
): { legs: (QtEstimate | null)[]; total: QtEstimate | null; partial: boolean } {
  const byId = new Map(locations.map((l) => [l.id, l]))
  let from = start
  const legs: (QtEstimate | null)[] = []
  for (const s of stops) {
    const leg = qtLeg(from !== null ? byId.get(from) : null, byId.get(s.locationId), locations)
    from = s.locationId
    legs.push(leg ? { seconds: qtSeconds(leg, p), learned: p.learned } : null)
  }
  const known = legs.filter((l): l is QtEstimate => l !== null)
  // M9: a leg without an estimate (no START, a place off the map) makes the total a lower bound
  const partial = known.length > 0 && known.length < legs.length
  return { legs, total: known.length > 0 ? { seconds: known.reduce((n, l) => n + l.seconds, 0), learned: p.learned } : null, partial }
}

const words = (s: string): string[] => s.toLowerCase().split(/[\s_]+/).filter(Boolean)

/**
 * The BCA ship a Game.log vehicle class stands for ("DRAK_Ironclad" → "Drake Ironclad",
 * "CRUS_Starlifter_C2" → "Crusader C2 Hercules Starlifter"): every model word (after the maker code) is a word of
 * the ship's name; of several, the one with the fewest other words. Null when none matches.
 */
export function shipForVehicle(vehicle: string, ships: Pick<Ship, 'name'>[]): string | null {
  const model = words(vehicle).slice(1)
  if (model.length === 0) return null
  let best: { name: string; extra: number } | null = null
  for (const ship of ships) {
    const name = words(ship.name)
    if (!model.every((w) => name.includes(w))) continue
    const extra = name.length - model.length
    if (!best || extra < best.extra) best = { name: ship.name, extra }
  }
  return best?.name ?? null
}
