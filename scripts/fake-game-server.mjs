// A small gRPC server that behaves like Star Citizen's local telemetry service, for tests and development.
//
//   npm run fake:game                       listens on 127.0.0.1:2942, streams a slowly changing flying frame every 50 ms
//   npm run fake:game -- --passphrase <p>   the passphrase it takes (default FAKE_PASSPHRASE); paste it in Settings › FLIGHT
//   npm run fake:game -- --replay <file>    plays a recorder file in a loop: one JSON object per line, {"t": <ms since the first frame>, "b": "<base64 of the stream message>"}
//
// Like the game (Star Citizen SDK, docs/telemetry-service.md), every call must carry `authorization: Bearer <passphrase>`:
// a missing or wrong one is UNAUTHENTICATED, a burst of wrong ones is RESOURCE_EXHAUSTED for a second, and a game with no
// passphrase (`passphrase: null`) answers UNAVAILABLE. `regenerate` closes open streams with UNAUTHENTICATED.
//
// The schema is read from src/core/telemetry/proto with fs (this file is plain Node, never bundled).
import * as grpc from '@grpc/grpc-js'
import { readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import protobuf from 'protobufjs'

const SELF = fileURLToPath(import.meta.url)
const PROTO = join(dirname(SELF), '..', 'src', 'core', 'telemetry', 'proto', 'sc', 'game', 'telemetry', 'v1')
const PACKAGE = 'sc.game.telemetry.v1'
const SERVICE = `${PACKAGE}.GameTelemetryService`
const DEFAULT_PORT = 2942
const FRAME_INTERVAL_MS = 50
const STOP_GRACE_MS = 1000
const STATUS_OK = 1
const STATUS_UNKNOWN_ACTION = 2
/** the passphrase a fake game takes unless told otherwise */
export const FAKE_PASSPHRASE = 'fake-game-passphrase'
/** wrong passphrases within BURST_WINDOW_MS that lock every call out for LOCKOUT_MS */
const BURST_WRONG = 3
const BURST_WINDOW_MS = 1000
const LOCKOUT_MS = 1000

const root = new protobuf.Root()
protobuf.parse(readFileSync(join(PROTO, 'types.proto'), 'utf8'), root, { keepCase: true })
protobuf.parse(readFileSync(join(PROTO, 'api.proto'), 'utf8'), root, { keepCase: true })
root.resolveAll()
const type = (name) => root.lookupType(`${PACKAGE}.${name}`)
const frameType = type('TelemetryStreamResponse')

const DEFAULT_ACTIONS = [
  { action_name: 'v_lights_on', category: 'Vehicle - Lights', holdable: false },
  { action_name: 'v_lights_off', category: 'Vehicle - Lights', holdable: false },
  { action_name: 'v_deploy_landing_system', category: 'Vehicle - Flight', holdable: false },
  { action_name: 'v_retract_landing_system', category: 'Vehicle - Flight', holdable: false },
  { action_name: 'v_atc_request', category: 'Vehicle - Comms', holdable: false },
  { action_name: 'v_invoke_ping', category: 'Vehicle - Scanning', holdable: true },
  { action_name: 'v_eject', category: 'Vehicle - Emergency', holdable: false }
]

const identity = (bytes) => Buffer.from(bytes)
const encode = (t, obj) => Buffer.from(t.encode(t.fromObject(obj)).finish())

/** a unary or server-streaming method definition; a null type passes bytes through untouched */
function method(name, requestType, responseType, responseStream) {
  return {
    path: `/${SERVICE}/${name}`,
    requestStream: false,
    responseStream,
    requestSerialize: requestType ? (obj) => encode(requestType, obj) : identity,
    requestDeserialize: requestType ? (bytes) => requestType.toObject(requestType.decode(bytes)) : identity,
    responseSerialize: responseType ? (obj) => encode(responseType, obj) : identity,
    responseDeserialize: responseType ? (bytes) => responseType.toObject(responseType.decode(bytes)) : identity
  }
}

// The stream's messages are sent as the raw bytes given, so pushRaw can send what the schema would not encode.
const streamDef = method('TelemetryStream', null, null, true)
const triggerDef = method('TriggerGameAction', type('TriggerGameActionRequest'), type('TriggerGameActionResponse'), false)
const listDef = method('ListTriggerableActions', type('ListTriggerableActionsRequest'), type('ListTriggerableActionsResponse'), false)

/**
 * Starts a fake game on 127.0.0.1 (port 0 picks a free one). `passphrase` defaults to FAKE_PASSPHRASE; null is a game
 * that has none yet. `noActionRpcs` leaves the action RPCs out, so they answer UNIMPLEMENTED.
 */
export function startFakeGame(opts = {}) {
  const actions = opts.actions ?? DEFAULT_ACTIONS
  const listed = new Set(actions.map((a) => a.action_name))
  const replies = new Map()
  const triggered = []
  const calls = new Set()
  const authorizations = []
  const server = new grpc.Server()
  let passphrase = opts.passphrase === undefined ? FAKE_PASSPHRASE : opts.passphrase
  let wrong = []
  let lockedUntil = 0

  /** the gRPC error for a call's metadata, or null when it may go on */
  const refusal = (metadata) => {
    const sent = metadata.get('authorization')[0]
    authorizations.push(sent === undefined ? null : String(sent))
    const now = Date.now()
    if (now < lockedUntil) return { code: grpc.status.RESOURCE_EXHAUSTED, details: 'too many wrong passphrases' }
    if (passphrase === null) return { code: grpc.status.UNAVAILABLE, details: 'no passphrase yet' }
    if (sent === `Bearer ${passphrase}`) return null
    wrong = [...wrong.filter((t) => now - t < BURST_WINDOW_MS), now]
    if (wrong.length >= BURST_WRONG) {
      wrong = []
      lockedUntil = now + LOCKOUT_MS
    }
    return { code: grpc.status.UNAUTHENTICATED, details: 'wrong or missing passphrase' }
  }

  server.addService(
    { TelemetryStream: streamDef },
    {
      TelemetryStream: (call) => {
        const refused = refusal(call.metadata)
        if (refused) return void call.emit('error', refused)
        calls.add(call)
        const forget = () => calls.delete(call)
        call.on('cancelled', forget)
        call.on('close', forget)
        call.on('error', forget)
      }
    }
  )

  // leaving the action RPCs unregistered makes the server answer UNIMPLEMENTED
  if (!opts.noActionRpcs) {
    server.addService(
      { TriggerGameAction: triggerDef, ListTriggerableActions: listDef },
      {
        TriggerGameAction: (call, callback) => {
          const refused = refusal(call.metadata)
          if (refused) return callback(refused)
          const action = call.request.action_name ?? ''
          triggered.push({ action, holdMs: call.request.hold_ms ?? null })
          callback(null, { status: replies.get(action) ?? (listed.has(action) ? STATUS_OK : STATUS_UNKNOWN_ACTION) })
        },
        ListTriggerableActions: (call, callback) => {
          const refused = refusal(call.metadata)
          if (refused) return callback(refused)
          callback(null, { actions })
        }
      }
    )
  }

  const send = (bytes) => {
    for (const call of calls) call.write(Buffer.from(bytes))
  }
  const endStreams = () => {
    for (const call of [...calls]) call.end()
    calls.clear()
  }

  return new Promise((resolvePromise, reject) => {
    server.bindAsync(`127.0.0.1:${opts.port ?? 0}`, grpc.ServerCredentials.createInsecure(), (err, port) => {
      if (err) return reject(err)
      resolvePromise({
        port,
        get streams() {
          return calls.size
        },
        triggered,
        /** the authorization metadata of every call, in order (null when a call sent none) */
        authorizations,
        /** a new passphrase, as Regenerate in the game: open streams end with UNAUTHENTICATED */
        regenerate: (next) => {
          passphrase = next
          for (const call of [...calls]) call.emit('error', { code: grpc.status.UNAUTHENTICATED, details: 'passphrase regenerated' })
          calls.clear()
        },
        push: (frame) => send(encode(frameType, frame)),
        pushRaw: send,
        endStreams,
        setReply: (action, status) => void replies.set(action, status),
        stop: () =>
          new Promise((done) => {
            endStreams()
            const timer = setTimeout(() => {
              server.forceShutdown()
              done()
            }, STOP_GRACE_MS)
            server.tryShutdown(() => {
              clearTimeout(timer)
              done()
            })
          })
      })
    })
  })
}

const SHIP = {
  name: 'Starlifter C2',
  class_name: 'CRUS_Starlifter_C2',
  lights_enabled: true,
  doors: { open_state: 'DOOR_OPEN_STATE_CLOSED', lock_state: 'DOOR_LOCK_STATE_LOCKED' },
  annunciators: {
    pwr: 'ANNUNCIATOR_STATE_NOMINAL',
    wpn: 'ANNUNCIATOR_STATE_NOMINAL',
    thr: 'ANNUNCIATOR_STATE_NOMINAL',
    shld: 'ANNUNCIATOR_STATE_NOMINAL',
    cool: 'ANNUNCIATOR_STATE_NOMINAL',
    qdrv: 'ANNUNCIATOR_STATE_OFF',
    radr: 'ANNUNCIATOR_STATE_NOMINAL',
    prox: 'ANNUNCIATOR_STATE_NOMINAL',
    hit: 'ANNUNCIATOR_STATE_NOMINAL',
    misl: 'ANNUNCIATOR_STATE_NOMINAL'
  },
  power: { powerplants: true, engines: true, weapons: false, shield_generators: true }
}

/** A flying frame whose speed and heading drift with `seconds`. */
function demoFrame(seconds) {
  const state = {
    ...SHIP,
    flight: {
      state: { is_landed: false, gear: 'VEHICLE_COMPONENT_DEPLOYMENT_STATE_RETRACTED' },
      settings: {
        ifcs_coupled: { enabled: true, active: true },
        ifcs_esp: { enabled: true, active: false },
        ifcs_g_safe: { enabled: true, active: true },
        ifcs_proximity_assist: { enabled: true, active: false }
      },
      instruments: {
        speed: 200 + 60 * Math.sin(seconds / 4),
        hydrogen_fuel: 0.75,
        quantum_fuel: 0.5,
        g_meter: { current: 1.5, max: 12 },
        boost: { engaged: false, output: 0, reserves: 1 },
        altitude: 1200,
        radar_altitude: 800,
        vertical_speed_indicator: -2,
        heading: 180 + 170 * Math.sin(seconds / 10)
      }
    }
  }
  Object.assign(state, {
    shields: { level: 0.8, faces: [1, 0.86, 1, 0.41] },
    health: 0.87,
    master_mode: { mode: 'VEHICLE_MASTER_MODE_SCM', spooled: true },
    quantum_travel: { state: 'QUANTUM_TRAVEL_STATE_IDLE', spool_ratio: 0, calibration_ratio: 0, destination: { id: 'everus', display_name: 'Everus Harbor' } }
  })
  return { vehicle: { state } }
}

/** Recorder lines ({"t": ms, "b": base64}) as {at, bytes}; lines that do not parse are skipped. */
export function readReplay(text) {
  const frames = []
  for (const line of text.split(/\r?\n/)) {
    try {
      const { t, b } = JSON.parse(line)
      if (typeof t === 'number' && typeof b === 'string') frames.push({ at: t, bytes: Buffer.from(b, 'base64') })
    } catch {
      // not a frame line
    }
  }
  return frames
}

async function main(argv) {
  const passAt = argv.indexOf('--passphrase')
  const passphrase = passAt >= 0 ? argv[passAt + 1] : FAKE_PASSPHRASE
  if (passAt >= 0 && !passphrase) throw new Error('--passphrase needs a value')
  const replayAt = argv.indexOf('--replay')
  const replayFile = replayAt >= 0 ? argv[replayAt + 1] : undefined
  if (replayAt >= 0 && !replayFile) throw new Error('--replay needs a file')
  const replay = replayFile ? readReplay(readFileSync(replayFile, 'utf8')) : null
  if (replay && replay.length === 0) throw new Error(`no frames in ${replayFile}`)

  const game = await startFakeGame({ port: DEFAULT_PORT, passphrase })
  console.log(`Local services server is running on 127.0.0.1:${game.port}`)
  console.log(`Telemetry passphrase: ${passphrase} (paste it in BCA under Settings › FLIGHT)`)

  let timer
  if (replay) {
    const play = (i) => {
      game.pushRaw(replay[i].bytes)
      const next = (i + 1) % replay.length
      const wait = next === 0 ? FRAME_INTERVAL_MS : Math.max(0, replay[next].at - replay[i].at)
      timer = setTimeout(() => play(next), wait)
    }
    play(0)
  } else {
    const started = Date.now()
    timer = setInterval(() => game.push(demoFrame((Date.now() - started) / 1000)), FRAME_INTERVAL_MS)
  }
  process.on('SIGINT', () => {
    clearTimeout(timer)
    clearInterval(timer)
    void game.stop().then(() => process.exit(0))
  })
}

if (process.argv[1] && resolve(process.argv[1]) === SELF) {
  main(process.argv.slice(2)).catch((e) => {
    console.error(e instanceof Error ? e.message : e)
    process.exit(1)
  })
}
