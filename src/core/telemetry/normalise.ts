import { messageType } from './schema'
import { unknownMessages } from './unknownFields'
import { WARNING_IDS } from '@shared/telemetry'
import type { ActorView, Deploy, ShipFrame, TelemetryFrame, Tri, WarnState, WarningId } from '@shared/telemetry'

type Obj = { readonly [key: string]: unknown }

const DEPLOY: Record<string, Deploy> = {
  VEHICLE_COMPONENT_DEPLOYMENT_STATE_RETRACTED: 'retracted',
  VEHICLE_COMPONENT_DEPLOYMENT_STATE_DEPLOYING: 'deploying',
  VEHICLE_COMPONENT_DEPLOYMENT_STATE_DEPLOYED: 'deployed',
  VEHICLE_COMPONENT_DEPLOYMENT_STATE_RETRACTING: 'retracting'
}
const WARN: Record<string, WarnState> = {
  ANNUNCIATOR_STATE_NOMINAL: 'nominal',
  ANNUNCIATOR_STATE_OFF: 'off',
  ANNUNCIATOR_STATE_MINOR_ON: 'minor',
  ANNUNCIATOR_STATE_MINOR_FLASHING: 'minorFlashing',
  ANNUNCIATOR_STATE_MAJOR_ON: 'major',
  ANNUNCIATOR_STATE_MAJOR_FLASHING: 'majorFlashing'
}
const MASTER_MODE = {
  VEHICLE_MASTER_MODE_NAVIGATION: 'nav',
  VEHICLE_MASTER_MODE_SCM: 'scm',
  VEHICLE_MASTER_MODE_STEALTH: 'stealth'
} as const
const QUANTUM = {
  QUANTUM_TRAVEL_STATE_OFF: 'off',
  QUANTUM_TRAVEL_STATE_IDLE: 'idle',
  QUANTUM_TRAVEL_STATE_ALIGNING: 'aligning',
  QUANTUM_TRAVEL_STATE_TRAVELING: 'traveling',
  QUANTUM_TRAVEL_STATE_COOLDOWN: 'cooldown'
} as const
/**
 * The highest intoxication level the game sends. The SDK schema: 0 = sober, 1 = mildly intoxicated, 2 = intoxicated,
 * 3 = overdosed. BCA reads the level as a 0..1 ratio of this.
 */
export const INTOXICATION_MAX = 3
/** At or below this the game is not reporting a real outside temperature: it sends −273.15 °C in vacuum and in the first frames after spawning. */
const NO_TEMPERATURE_C = -273

const LOCOMOTION = {
  ACTOR_LOCOMOTION_STATE_ON_FOOT: 'onFoot',
  ACTOR_LOCOMOTION_STATE_EVA: 'eva',
  ACTOR_LOCOMOTION_STATE_SEATED: 'seated'
} as const

const CREW_ROLE = {
  ACTOR_CREW_ROLE_PILOT: 'pilot',
  ACTOR_CREW_ROLE_GUNNER: 'gunner',
  ACTOR_CREW_ROLE_CREW: 'crew'
} as const

/**
 * The message types whose fields `normalise` reads. Only these can make a reading unavailable, so only these are
 * reported as changed: an unknown field in any other message (the response wrapper, debug info, weapons…) changes no
 * reading. `Reader.own` takes only these names, so a message read there must be listed here.
 */
export const READ_MESSAGES = [
  'Availability',
  'ActorEnvironment',
  'ActorLocation',
  'ActorState',
  'ActorVitals',
  'Gauge',
  'LocationName',
  'VehicleAnnunciator',
  'VehicleDoorState',
  'VehicleFlightInstruments',
  'VehicleFlightSettings',
  'VehicleFlightState',
  'VehicleMasterModeState',
  'VehiclePowerState',
  'VehicleQuantumTravel',
  'VehicleShields',
  'VehicleState',
  'VehicleThrusterBoost'
] as const
type ReadMessage = (typeof READ_MESSAGES)[number]

const obj = (v: unknown): Obj | undefined => (typeof v === 'object' && v !== null ? (v as Obj) : undefined)
const sub = (o: Obj | undefined, key: string): Obj | undefined => (o ? obj(o[key]) : undefined)

/** A float the game really sent: not NaN, not infinite, not a sentinel near the float maximum. Float32 noise is trimmed. */
function fl(v: unknown): number | null {
  if (typeof v !== 'number' || !Number.isFinite(v) || Math.abs(v) > 1e30) return null
  return Number(v.toPrecision(7))
}

function lookup<T>(table: Record<string, T>, v: unknown): T | null {
  return typeof v === 'string' && Object.hasOwn(table, v) ? table[v] : null
}

const text = (v: unknown): string | null => (typeof v === 'string' && v !== '' ? v : null)

/** Reads of one decoded frame; `changed` holds the message types that arrived with unknown field numbers. */
class Reader {
  /** message types read here that carried an enum value the schema does not declare (a schema change too) */
  readonly unknownEnums = new Set<ReadMessage>()

  constructor(private readonly changed: ReadonlySet<string>) {}

  /** The message, or undefined when it is absent or changed. */
  own(o: Obj | undefined, type: ReadMessage): Obj | undefined {
    return o && !this.changed.has(type) ? o : undefined
  }

  /** A plain float scalar of a message; a missing field in a present message is the proto3 default 0. */
  num(o: Obj | undefined, key: string): number | null {
    return o ? fl(o[key] ?? 0) : null
  }

  /** An `optional` float of a message: null when the game left it out (the SDK schema declares its presence). */
  opt(o: Obj | undefined, key: string): number | null {
    return o && o[key] !== undefined ? fl(o[key]) : null
  }

  /** A plain bool scalar of a message. */
  flag(o: Obj | undefined): (key: string) => Tri {
    return (key) => (o ? Boolean(o[key]) : null)
  }

  /**
   * `enabled` of an Availability (the setting), or null when it is absent or changed. Not `active`: that drops while
   * the setting stays on, for example ESP and G-SAFE during a quantum jump (reported by community projects).
   */
  avail(o: Obj | undefined): Tri {
    const a = this.own(o, 'Availability')
    return a ? Boolean(a.enabled) : null
  }

  /** current / max of a Gauge clamped to 0..1; null when absent, changed, malformed or max <= 0. */
  ratio(g: Obj | undefined): number | null {
    const gauge = this.own(g, 'Gauge')
    const cur = this.num(gauge, 'current')
    const max = this.num(gauge, 'max')
    if (cur === null || max === null || max <= 0) return null
    return Math.min(1, Math.max(0, cur / max))
  }

  ship(state: Obj): ShipFrame {
    const own = this.own(state, 'VehicleState')
    const flight = sub(state, 'flight')
    const instruments = this.own(sub(flight, 'instruments'), 'VehicleFlightInstruments')
    // A reading is nulled only when the message that directly holds it changed, so both are read from the raw container.
    const gauge = this.own(sub(sub(flight, 'instruments'), 'g_meter'), 'Gauge')
    const boost = this.own(sub(sub(flight, 'instruments'), 'boost'), 'VehicleThrusterBoost')
    const flightState = this.own(sub(flight, 'state'), 'VehicleFlightState')
    const settings = this.own(sub(flight, 'settings'), 'VehicleFlightSettings')
    const doors = this.own(sub(state, 'doors'), 'VehicleDoorState')
    const power = this.own(sub(state, 'power'), 'VehiclePowerState')
    const powered = this.flag(power)
    const reserves = this.num(boost, 'reserves')
    const coupled = this.avail(sub(settings, 'ifcs_coupled'))
    return {
      name: own ? text(own.name) : null,
      className: own ? text(own.class_name) : null,
      speed: this.num(instruments, 'speed'),
      heading: this.num(instruments, 'heading'),
      altitude: this.opt(instruments, 'altitude'), // only set near a planet
      radarAltitude: this.num(instruments, 'radar_altitude'),
      verticalSpeed: this.num(instruments, 'vertical_speed_indicator'),
      g: this.num(gauge, 'current'),
      gMax: this.num(gauge, 'max'),
      hydrogen: this.num(instruments, 'hydrogen_fuel'),
      quantumFuel: this.opt(instruments, 'quantum_fuel'), // not set without quantum fuel capacity
      boost: boost && reserves !== null ? { engaged: Boolean(boost.engaged), reserves } : null,
      landed: flightState ? Boolean(flightState.is_landed) : null,
      gear: lookup(DEPLOY, flightState?.gear),
      vtol: lookup(DEPLOY, flightState?.vtol),
      doorsOpen: doors ? this.pair(doors.open_state, 'DOOR_OPEN_STATE_OPENED', 'DOOR_OPEN_STATE_CLOSED') : null,
      doorsLocked: doors ? this.pair(doors.lock_state, 'DOOR_LOCK_STATE_LOCKED', 'DOOR_LOCK_STATE_UNLOCKED') : null,
      lights: own ? Boolean(own.lights_enabled) : null,
      power: {
        all: powered('powerplants'),
        shields: powered('shield_generators'),
        thrusters: powered('engines'),
        weapons: powered('weapons')
      },
      assists: {
        decoupled: coupled === null ? null : !coupled,
        gSafe: this.avail(sub(settings, 'ifcs_g_safe')),
        proximity: this.avail(sub(settings, 'ifcs_proximity_assist')),
        esp: this.avail(sub(settings, 'ifcs_esp'))
      },
      warnings: this.warnings(sub(state, 'annunciators')),
      shields: this.shields(sub(state, 'shields')),
      hull: this.opt(own, 'health'), // not set when the game has no health source for the vehicle
      masterMode: lookup(MASTER_MODE, this.own(sub(state, 'master_mode'), 'VehicleMasterModeState')?.mode),
      quantum: this.quantum(sub(state, 'quantum_travel'))
    }
  }

  /** `yes` is true, `no` is false, anything else (unspecified) is null. */
  private pair(v: unknown, yes: string, no: string): Tri {
    return v === yes ? true : v === no ? false : null
  }

  /**
   * The lamps of an annunciator. Only the OFF value reads as off: an unspecified (or absent, the proto3 default) lamp
   * is unavailable, and so is a value the schema does not declare, which also reports the message as changed (I4).
   */
  private warnings(a: Obj | undefined): Record<WarningId, WarnState | null> | null {
    const lamps = this.own(a, 'VehicleAnnunciator')
    if (!lamps) return null
    const out = {} as Record<WarningId, WarnState | null>
    for (const id of WARNING_IDS) {
      // with `enums: String`, protobufjs leaves a value the schema does not declare as its number
      if (typeof lamps[id] === 'number') this.unknownEnums.add('VehicleAnnunciator')
      out[id] = lookup(WARN, lamps[id])
    }
    return out
  }

  private shields(s: Obj | undefined): ShipFrame['shields'] {
    const shields = this.own(s, 'VehicleShields')
    const level = this.num(shields, 'level')
    if (!shields || level === null) return null
    const faces = Array.isArray(shields.faces) ? shields.faces.map(fl) : []
    return faces.every((f) => f !== null) ? { level, faces: faces as number[] } : null
  }

  private quantum(q: Obj | undefined): ShipFrame['quantum'] {
    const travel = this.own(q, 'VehicleQuantumTravel')
    const state = lookup(QUANTUM, travel?.state)
    const spool = this.num(travel, 'spool_ratio')
    const calibration = this.num(travel, 'calibration_ratio')
    if (!travel || !state || spool === null || calibration === null) return null
    return {
      state,
      spool,
      calibration,
      destination: this.place(sub(travel, 'destination')),
      etaSeconds: travel.eta_seconds === undefined ? null : fl(travel.eta_seconds)
    }
  }

  /** The outside temperature in °C; the vacuum / first-frames sentinel (−273.15) is unknown. */
  private temperature(env: Obj | undefined): number | null {
    const t = this.num(env, 'external_temperature')
    return t !== null && t <= NO_TEMPERATURE_C ? null : t
  }

  private place(p: Obj | undefined): string | null {
    return text(this.own(p, 'LocationName')?.display_name)
  }

  /** the local end of the star map hierarchy (outermost first): a station, city or outpost, or a body when that is all */
  private innermost(location: Obj | undefined): string | null {
    const hierarchy = location?.hierarchy
    if (!Array.isArray(hierarchy) || hierarchy.length === 0) return null
    return this.place(hierarchy[hierarchy.length - 1] as Obj)
  }

  actor(actor: Obj): ActorView {
    const vitals = this.own(sub(actor, 'vitals'), 'ActorVitals')
    const state = this.own(sub(actor, 'state'), 'ActorState')
    const env = this.own(sub(actor, 'environment'), 'ActorEnvironment')
    const location = this.own(sub(sub(actor, 'state'), 'location'), 'ActorLocation')
    const body = this.own(sub(vitals, 'body_temperature'), 'Gauge')
    return {
      locomotion: lookup(LOCOMOTION, state?.locomotion),
      crewRole: lookup(CREW_ROLE, state?.crew_role),
      health: this.ratio(sub(vitals, 'health')),
      oxygen: this.ratio(sub(vitals, 'oxygen')),
      hunger: this.ratio(sub(vitals, 'hunger')),
      thirst: this.ratio(sub(vitals, 'thirst')),
      bodyTemperature: this.num(body, 'current'),
      heartRate: this.num(vitals, 'heart_rate'),
      intoxication: vitals ? Math.min(1, Math.max(0, Number(vitals.intoxication_level ?? 0) / INTOXICATION_MAX)) : null,
      wallet: state ? Number(state.uec_balance ?? 0) : null,
      crimeStat: state ? Number(state.crime_stat ?? 0) : null, // proto3: a missing crime stat is 0
      outside: {
        temperature: this.temperature(env),
        radiation: this.num(env, 'ambient_radiation_rate'),
        breathable: env ? Boolean(env.breathable_atmosphere) : null,
        gravity: this.num(vitals, 'gravity'),
        pressure: this.num(vitals, 'pressure')
      },
      jurisdiction: this.place(sub(location, 'jurisdiction')),
      place: this.innermost(location),
      armistice: location ? Boolean(location.armistice_zone) : null
    }
  }
}

let frameType: ReturnType<typeof messageType> | undefined

/**
 * Bytes of one TelemetryStreamResponse to BCA's own frame. A reading the game did not send, or whose message
 * carried unknown field numbers, is null rather than zero. Throws `NOT A TELEMETRY FRAME` for bytes that do not decode.
 */
export function normalise(bytes: Uint8Array): TelemetryFrame {
  const type = (frameType ??= messageType('TelemetryStreamResponse'))
  const changed = unknownMessages(bytes, type).filter((name) => (READ_MESSAGES as readonly string[]).includes(name))
  let decoded: Obj
  try {
    decoded = type.toObject(type.decode(bytes), { defaults: false, enums: String, longs: Number }) as Obj
  } catch {
    throw new Error('NOT A TELEMETRY FRAME')
  }
  const reader = new Reader(new Set(changed))
  const state = sub(sub(decoded, 'vehicle'), 'state')
  const actor = sub(decoded, 'actor')
  const ship = state ? reader.ship(state) : null
  const actorView = actor ? reader.actor(actor) : null
  return { ship, actor: actorView, changed: [...new Set([...changed, ...reader.unknownEnums])].sort() }
}
