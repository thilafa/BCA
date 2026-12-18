import type { ActorView, FootCellId, FootCellState, LogFlightState, Tri } from '@shared/telemetry'

// The on-foot cell thresholds (builder's call, spec §7). Ratios are current / max, temperatures °C.
export const RADIATION_MAJOR = 1 // radiation rate: above 0 minor, from this major
export const BODY_HOT_MINOR = 38.5
export const BODY_HOT_MAJOR = 40
export const BODY_COLD_MINOR = 35
export const BODY_COLD_MAJOR = 33
export const LOW_MINOR = 0.25 // oxygen, food and water left: below this minor
export const LOW_MAJOR = 0.1 // below this major
export const DRUNK_MINOR = 0.5 // intoxication from this minor

type Grade = (v: number) => FootCellState

/** A reading the game did not send, or not a number, is `na`; never a warning. */
function graded(v: number | null | undefined, grade: Grade): FootCellState {
  return typeof v === 'number' && Number.isFinite(v) ? grade(v) : 'na'
}

const status = (t: Tri): FootCellState => (t === null ? 'na' : t ? 'on' : 'off')

const low: Grade = (v) => (v < LOW_MAJOR ? 'major' : v < LOW_MINOR ? 'minor' : 'off')

/** The actor's jurisdiction, else the log's (LIVE sends no location). */
export function footJurisdiction(actor: ActorView | null, log: LogFlightState): string | null {
  return actor?.jurisdiction ?? log.jurisdiction
}

/** The actor's armistice reading, else the log's. */
export function footArmistice(actor: ActorView | null, log: LogFlightState): Tri {
  return actor?.armistice != null ? actor.armistice : log.armistice
}

/** 1 − intoxication, clamped to 0..1; null when unknown. */
export function sobriety(intoxication: number | null): number | null {
  if (intoxication === null || !Number.isFinite(intoxication)) return null
  return Math.min(1, Math.max(0, 1 - intoxication))
}

/**
 * WANTED (R30): the telemetry crime stat when the game sends one (5.0: 0 means clear, even after a logged increase,
 * since a paid fine leaves the log's line behind); else a CrimeStat increase in this session's log (LIVE); else off
 * with an actor, unknown without one.
 */
function wanted(actor: ActorView | null, log: LogFlightState): FootCellState {
  const crime = actor?.crimeStat ?? null
  if (crime !== null) return crime > 0 ? 'major' : 'off'
  if (log.crimeStatRaisedAt !== null) return 'major'
  return actor ? 'off' : 'na'
}

export function footCells(actor: ActorView | null, log: LogFlightState): Record<FootCellId, FootCellState> {
  const out = actor?.outside
  const temp = actor?.bodyTemperature
  return {
    eva: actor?.locomotion ? (actor.locomotion === 'eva' ? 'on' : 'off') : 'na',
    armistice: status(footArmistice(actor, log)),
    noAir: out?.breathable == null ? 'na' : out.breathable ? 'off' : 'major',
    radiation: graded(out?.radiation, (v) => (v >= RADIATION_MAJOR ? 'major' : v > 0 ? 'minor' : 'off')),
    tooHot: graded(temp, (v) => (v >= BODY_HOT_MAJOR ? 'major' : v >= BODY_HOT_MINOR ? 'minor' : 'off')),
    tooCold: graded(temp, (v) => (v <= BODY_COLD_MAJOR ? 'major' : v <= BODY_COLD_MINOR ? 'minor' : 'off')),
    lowOxygen: graded(actor?.oxygen, low),
    hungry: graded(actor?.hunger, low),
    thirsty: graded(actor?.thirst, low),
    drunk: graded(actor?.intoxication, (v) => (v >= DRUNK_MINOR ? 'minor' : 'off')),
    wanted: wanted(actor, log),
    // no reliable clear signal in the SDK schema: only the ACTOR_DOWNED event says it, nothing says when it ends
    downed: 'na'
  }
}
