import type { ShipSpeeds } from '@core/data/reference'

/** A reading that may be unknown: true, false, or null when the game did not send it. */
export type Tri = boolean | null
export type Deploy = 'retracted' | 'deploying' | 'deployed' | 'retracting'
export type WarnState = 'nominal' | 'off' | 'minor' | 'minorFlashing' | 'major' | 'majorFlashing'
export const WARNING_IDS = ['pwr', 'wpn', 'thr', 'shld', 'cool', 'qdrv', 'radr', 'prox', 'hit', 'misl'] as const
export type WarningId = (typeof WARNING_IDS)[number]

export interface ShipFrame {
  name: string | null
  className: string | null
  speed: number | null
  heading: number | null
  altitude: number | null
  radarAltitude: number | null
  verticalSpeed: number | null
  g: number | null
  gMax: number | null
  hydrogen: number | null
  quantumFuel: number | null
  boost: { engaged: boolean; reserves: number } | null
  landed: Tri
  gear: Deploy | null
  vtol: Deploy | null
  doorsOpen: Tri
  doorsLocked: Tri
  lights: Tri
  power: { all: Tri; shields: Tri; thrusters: Tri; weapons: Tri }
  assists: { decoupled: Tri; gSafe: Tri; proximity: Tri; esp: Tri }
  /** null when the annunciator is absent or changed; a lamp is null when its value is unspecified or unknown (I4) */
  warnings: Record<WarningId, WarnState | null> | null
  shields: { level: number; faces: number[] } | null
  hull: number | null
  masterMode: 'nav' | 'scm' | 'stealth' | null
  quantum: {
    state: 'off' | 'idle' | 'aligning' | 'traveling' | 'cooldown'
    spool: number
    calibration: number
    destination: string | null
    etaSeconds: number | null
  } | null
}

export interface ActorView {
  locomotion: 'onFoot' | 'eva' | 'seated' | null
  /** the player's crew station, only while seated */
  crewRole: 'pilot' | 'gunner' | 'crew' | null
  /** health, oxygen, hunger and thirst are current / max, 0..1 */
  health: number | null
  oxygen: number | null
  hunger: number | null
  thirst: number | null
  bodyTemperature: number | null
  heartRate: number | null
  /** the game's intoxication level (0 sober to 3 overdosed) over INTOXICATION_MAX, 0..1 */
  intoxication: number | null
  wallet: number | null
  /** the game's crime stat, 0 or more; null without an ActorState */
  crimeStat: number | null
  outside: {
    temperature: number | null
    radiation: number | null
    breathable: Tri
    gravity: number | null
    pressure: number | null
  }
  jurisdiction: string | null
  /** the innermost named place the game puts the player in (the local end of its star map hierarchy) */
  place: string | null
  armistice: Tri
}

/** `changed` names the message types whose bytes carried field numbers the schema does not declare. */
export interface TelemetryFrame {
  ship: ShipFrame | null
  actor: ActorView | null
  changed: string[]
}

export type FlightState = 'off' | 'waiting' | 'connected' | 'schema-mismatch' | 'error'
/** FlightStatus.error: no passphrase to send (none pasted, none in the game profile); nothing is dialled */
export const NO_PASSPHRASE = 'NO PASSPHRASE'
/** FlightStatus.error: the game refused the passphrase (wrong, or regenerated in the game) */
export const WRONG_PASSPHRASE = 'WRONG PASSPHRASE'
/** FlightStatus.error: the game has no passphrase yet (Game Telemetry was never turned on in its options) */
export const GAME_HAS_NO_PASSPHRASE = 'GAME HAS NO PASSPHRASE YET'
export interface FlightStatus {
  state: FlightState
  port: number | null
  build: string | null
  changed: string[]
  error: string | null
}

/**
 * The telemetry passphrase BCA sends: `manual` (pasted in Settings › FLIGHT, stored encrypted on this PC), `profile` (read
 * from the game profile of the Game.log's channel) or `none`. `profileMiss` says why the profile gave none; `unreadable`:
 * a stored passphrase cannot be decrypted on this PC.
 */
export interface PassphraseView {
  source: 'manual' | 'profile' | 'none'
  profileMiss: 'no-profile' | 'missing' | 'invalid' | null
  unreadable: boolean
}

/** What Game.log says about the current game session; every field starts unknown. */
export interface LogFlightState {
  armistice: Tri // Entering / Leaving Armistice Zone
  jurisdiction: string | null // "Rough & Ready" from "Entered Rough & Ready Jurisdiction: "
  monitored: Tri // Entered / Exited Monitored Space
  shipClass: string | null // "DRAK_Ironclad" from "DRAK_Ironclad_200000000002"
  quantum: { destination: string | null; calibrating: boolean; arrivedAt: string | null }
  hangarGrantedAt: string | null // ISO time of the last "Hangar Request Completed"
  crimeStatRaisedAt: string | null // ISO time of the last "CrimeStat Rating Increased"
}

/**
 * What clients show of the flight data: the telemetry connection, what Game.log says, and the current ship's speeds
 * (null for a ship the table does not know: the dial draws no scale).
 */
export interface FlightView {
  telemetry: FlightStatus
  /** where the telemetry passphrase comes from (never the passphrase itself) */
  passphrase: PassphraseView
  log: LogFlightState
  speeds: ShipSpeeds | null
  actions: FlightActions
}

/**
 * What clients may press (spec §5.6). `allowed`: the PC setting ALLOW BCA TO SEND ACTIONS TO THE GAME. `available`:
 * the controls whose actions the game listed (empty while the setting is off or the list is unknown). `pending`: the
 * controls with an action in flight, drawn amber until telemetry reports the new state or 3 s pass.
 */
export interface FlightActions {
  allowed: boolean
  available: ControlId[]
  pending: ControlId[]
}

/**
 * One press in the action log (the last 200, readable in Settings): when it was pressed, the control, the action it
 * resolved to ('' when refused before one was chosen), the result (the game's status name such as `OK`, a transport
 * failure, or the refusal), and where it came from. `id` is a ControlId, or the raw id (cut to 40 characters) a
 * client sent that is not one.
 */
export interface ActionLogEntry {
  at: string
  id: string
  action: string
  result: string
  from: 'pc' | 'lan'
}

/** What clients receive of a telemetry frame: the ship and the actor, without the schema bookkeeping. */
export interface HudFrame {
  ship: ShipFrame | null
  actor: ActorView | null
}

export type FlightSkin = 'keycaps' | 'tiles'

export const KEY_IDS = ['all', 'shld', 'thr', 'wpn', 'gear', 'vtol', 'doors', 'locks', 'lights', 'dcpl', 'gsafe', 'prox', 'esp'] as const
export type KeyId = (typeof KEY_IDS)[number]

/** The on-foot emotes in their four groups of five: Greetings, Signals, Reactions, Fun. Each sends `emote_<id>`. */
export const EMOTE_IDS = [
  'wave', 'greet', 'salute', 'bow', 'whistle',
  'agree', 'disagree', 'come', 'wait', 'point',
  'cheer', 'clap', 'laugh', 'cry', 'gasp',
  'dance', 'flex', 'sit', 'sleep', 'taunt'
] as const
export type EmoteId = (typeof EMOTE_IDS)[number]

/**
 * Every control a client may press: the keys, then the mode rocker, the requests, ENGAGE, the guarded pair and the
 * emotes.
 */
export const CONTROL_IDS = [...KEY_IDS, 'mode', 'fltready', 'atc', 'dock', 'hail', 'ping', 'engage', 'eject', 'exit', ...EMOTE_IDS] as const
export type ControlId = (typeof CONTROL_IDS)[number]
/** The half of a split control that was pressed: `on` / `off` on a key, `nav` / `scm` on the mode rocker. */
export type Half = 'on' | 'off' | 'nav' | 'scm'

export const CELL_IDS = ['landed', 'gearDown', 'doorsOpen', 'qtActive', 'armistice'] as const
export type CellId = (typeof CELL_IDS)[number]

export type FlightContext = 'ship' | 'foot'

/** The on-foot cells, 6×2 in this order: EVA and ARMISTICE are status cells, the rest warnings. */
export const FOOT_CELL_IDS = ['eva', 'armistice', 'noAir', 'radiation', 'tooHot', 'tooCold', 'lowOxygen', 'hungry', 'thirsty', 'drunk', 'wanted', 'downed'] as const
export type FootCellId = (typeof FOOT_CELL_IDS)[number]
/** `on` only for the status cells; `minor` / `major` only for the warnings; `na` when the input is unknown. */
export type FootCellState = 'off' | 'on' | 'minor' | 'major' | 'na'
