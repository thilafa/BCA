import type protobuf from 'protobufjs'
import { Type } from 'protobufjs'
import { messageType } from '@core/telemetry/schema'

/** A snake_case object (as the schema spells it) to wire bytes. */
export function encodeFrame(obj: Record<string, unknown>): Uint8Array {
  const type = messageType('TelemetryStreamResponse')
  return type.encode(type.fromObject(obj)).finish()
}

function varint(value: number): number[] {
  const out: number[] = []
  let v = value
  while (v >= 128) {
    out.push((v % 128) | 0x80)
    v = Math.floor(v / 128)
  }
  out.push(v)
  return out
}

function readVarint(bytes: Uint8Array, pos: number): { value: number; next: number } {
  let value = 0
  let scale = 1
  for (;;) {
    const b = bytes[pos++]
    value += (b & 0x7f) * scale
    if ((b & 0x80) === 0) return { value, next: pos }
    scale *= 128
  }
}

function concat(parts: ArrayLike<number>[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
  let at = 0
  for (const p of parts) {
    out.set(p, at)
    at += p.length
  }
  return out
}

/** Appends a varint field to the message at `path`, rewriting every enclosing length prefix. */
function append(bytes: Uint8Array, path: string[], extra: number[], type: protobuf.Type): Uint8Array {
  if (path.length === 0) return concat([bytes, extra])
  const field = type.fields[path[0]]
  if (!field) throw new Error(`no field ${path[0]} in ${type.name}`)
  const inner = field.resolve().resolvedType
  if (!(inner instanceof Type)) throw new Error(`${path[0]} is not a message`)
  const parts: ArrayLike<number>[] = []
  let pos = 0
  let rewritten = false
  while (pos < bytes.length) {
    const entry = pos
    const tag = readVarint(bytes, pos)
    pos = tag.next
    const wire = tag.value % 8
    if (wire === 0) {
      pos = readVarint(bytes, pos).next
    } else if (wire === 1) {
      pos += 8
    } else if (wire === 5) {
      pos += 4
    } else if (wire === 2) {
      const len = readVarint(bytes, pos)
      const payload = bytes.subarray(len.next, len.next + len.value)
      pos = len.next + len.value
      if (!rewritten && Math.floor(tag.value / 8) === field.id) {
        const body = append(payload, path.slice(1), extra, inner)
        parts.push(bytes.subarray(entry, tag.next), varint(body.length), body)
        rewritten = true
        continue
      }
    } else {
      throw new Error('unsupported wire type')
    }
    parts.push(bytes.subarray(entry, pos))
  }
  if (!rewritten) throw new Error(`${path[0]} is not in the bytes`)
  return concat(parts)
}

/** The same bytes with one extra varint field `fieldNumber` appended inside the message at `path` (field names). */
export function withUnknownField(bytes: Uint8Array, path: string[], fieldNumber: number): Uint8Array {
  return append(bytes, path, [...varint(fieldNumber * 8), 1], messageType('TelemetryStreamResponse'))
}

const STATE = {
  name: 'Starlifter C2',
  class_name: 'CRUS_Starlifter_C2',
  lights_enabled: true,
  doors: { open_state: 'DOOR_OPEN_STATE_CLOSED', lock_state: 'DOOR_LOCK_STATE_LOCKED' },
  annunciators: {
    pwr: 'ANNUNCIATOR_STATE_NOMINAL',
    wpn: 'ANNUNCIATOR_STATE_NOMINAL',
    thr: 'ANNUNCIATOR_STATE_MINOR_ON',
    shld: 'ANNUNCIATOR_STATE_NOMINAL',
    cool: 'ANNUNCIATOR_STATE_NOMINAL',
    qdrv: 'ANNUNCIATOR_STATE_OFF',
    radr: 'ANNUNCIATOR_STATE_NOMINAL',
    prox: 'ANNUNCIATOR_STATE_NOMINAL',
    hit: 'ANNUNCIATOR_STATE_MAJOR_ON',
    misl: 'ANNUNCIATOR_STATE_NOMINAL'
  },
  flight: {
    state: { is_landed: false, gear: 'VEHICLE_COMPONENT_DEPLOYMENT_STATE_RETRACTED' },
    settings: {
      ifcs_coupled: { enabled: true, active: true },
      ifcs_esp: { enabled: true, active: false },
      ifcs_g_safe: { enabled: true, active: true },
      ifcs_proximity_assist: { enabled: true, active: false }
    },
    instruments: {
      speed: 217,
      hydrogen_fuel: 0.75,
      quantum_fuel: 0.5,
      g_meter: { current: 1.5, max: 12 },
      boost: { engaged: false, output: 0, reserves: 1 },
      altitude: 1200,
      radar_altitude: 800,
      vertical_speed_indicator: -2,
      heading: 66
    }
  },
  power: { powerplants: true, engines: true, weapons: false, shield_generators: true }
}

/** A LIVE-shaped frame: no shields, health, master_mode or quantum_travel. */
export const FLYING: Record<string, unknown> = { vehicle: { state: STATE } }

/** The same ship as the 5.0 PTU reports it. */
export const FLYING_50: Record<string, unknown> = {
  vehicle: {
    state: {
      ...STATE,
      shields: { level: 0.8, faces: [1, 0.86, 1, 0.41] },
      health: 0.87,
      master_mode: { mode: 'VEHICLE_MASTER_MODE_SCM', spooled: true },
      quantum_travel: {
        state: 'QUANTUM_TRAVEL_STATE_IDLE',
        spool_ratio: 0,
        calibration_ratio: 0,
        destination: { id: 'everus', display_name: 'Everus Harbor' }
      }
    }
  }
}

/** A copy of `frame` with fields of `flight.instruments` replaced. */
export function over(frame: Record<string, unknown>, instruments: Record<string, unknown>): Record<string, unknown> {
  const copy = structuredClone(frame) as { vehicle: { state: { flight: { instruments: Record<string, unknown> } } } }
  Object.assign(copy.vehicle.state.flight.instruments, instruments)
  return copy as unknown as Record<string, unknown>
}
