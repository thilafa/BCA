# Flight Slice 1: Telemetry Reader Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Note (execution):** the reader transport was changed during execution to BCA's own `node:http2` client (`@grpc/grpc-js` stays a devDependency for the fake server and tests) and the feature flag was dropped; the tasks below are kept as originally written.

**Goal:** BCA gains its flight data layer: a flight state read from `Game.log` that works today, and a telemetry reader (off by default until 5.0) that connects to Star Citizen's local service, decodes the stream into BCA's own frame type and reports its connection state; both can be developed and tested without the game.

**Change of 2026-12-04 (owner):** no hidden feature flag. The system ships enabled with what the log provides; what needs telemetry simply stays unavailable until 5.0. See the spec's §5.2.

**Architecture:** A pure core (`src/core/telemetry/`) owns the vendored schema, a wire-level scan for unknown fields, and the normaliser that turns raw bytes into a `TelemetryFrame`. A main-process reader (`src/main/telemetry/`) owns the gRPC connection, retry and status; it hands raw bytes to the core. A fake game server built from the same schema stands in for the game in tests and development. Nothing is sent to clients yet except a status; frame fan-out and the tab are slice 2.

**Tech Stack:** Electron 45, TypeScript, `@grpc/grpc-js` (cleartext HTTP/2), `protobufjs` 7 (schema parsing, encode/decode), Vitest (project `node`).

**Spec:** `docs/superpowers/specs/2026-12-04-flight-hud-design.md` — read §3, §3.1, §4, §5.2 and §5.3 before any task; section numbers below (§) refer to it. The LIVE schema dump is `docs/design/flight-hud/schema-live-4.10.3.txt`.

## Global Constraints

- **Enabled, log first.** The flight state read from `Game.log` is always on and needs no setting. The telemetry connection is a setting, **off by default**; while it is off no socket is opened. There is no hidden flag.
- **Loopback only.** The reader connects to `127.0.0.1` and nothing else. Default port `2942`.
- **Read-only in this slice.** No action RPC is called by BCA. The fake server implements them so later slices can.
- **No game capture exists.** Fixtures are frames encoded by tests from the vendored schema.
- **Unavailable is `null`, never zero.** A reading whose message is absent, or whose message arrived with unknown field numbers, is `null`.
- **No game files are written.** BCA does not touch `user.cfg` or environment variables.
- Schema sources allowed: BCA's own extraction from the exe and the MIT-licensed ROBdk97 reconstruction. Never the GPL or unlicensed ones.
- Repository content and UI copy in English; UI copy in capitals like the rest of the app.
- New runtime packages go in `dependencies` (the main bundle loads them); `tests/main/dependencies.test.ts`, `bundledLicenses.test.ts` and `THIRD_PARTY_NOTICES.md` must stay green and follow their own instructions when they fail.
- Tests may reach this PC only (`tests/setup/noNetwork.ts`); the fake server binds `127.0.0.1` on port `0`.
- Each task ends with `npm run typecheck` and the task's tests green; the last task runs `npm test` whole.
- Commit messages follow the repo's style (`feat(flight): …`, `test(flight): …`) and end with `Co-Authored-By: Claude <noreply@anthropic.com>`.

## Review Focus

1. **Telemetry off means no socket, and the log state still works.** With GAME TELEMETRY off (the default, and what an old `settings.json` gains) nothing connects to port 2942, yet the log-fed flight state keeps updating; and a log replay (startup, RESYNC) must end in the state of the current game session, not a mix of sessions. Pinned in Tasks 6 and 7.
2. **The game closes or the service is not running.** Connection refused, and a stream that ends mid-flight, must lead to `waiting` and a retry, never an unhandled rejection, a crash, or a log line per attempt. Pinned in Task 4.
3. **Something else listens on the port.** Bytes that are not gRPC, or a gRPC service that is not telemetry (`UNIMPLEMENTED`), give `error` with a short reason and keep retrying at the backoff rate. Pinned in Task 4.
4. **A patched game changes a message.** A frame whose `VehicleFlightInstruments` carries an unknown field number must null that message's readings, report `schema-mismatch` naming it, and leave readings from unchanged messages intact. Pinned in Tasks 2 and 4.
5. **Out-of-range and missing values.** Altitude sent as a huge sentinel, NaN or Infinity in any float, a `Gauge` with `max` 0, and a frame with no `vehicle` at all must produce `null` readings, not zero, NaN or a throw. Pinned in Task 2.

## File Structure

| File | Responsibility |
|---|---|
| `src/core/telemetry/sc_telemetry.proto` (new) | The vendored schema: LIVE 4.10.3 as extracted, plus the 5.0 additions. |
| `src/core/telemetry/schema.ts` (new) | Parses the proto once; exposes the root, type lookups and the RPC paths. |
| `src/core/telemetry/unknownFields.ts` (new) | Walks raw message bytes against a type and reports which messages carry unknown field numbers. Pure. |
| `src/core/telemetry/normalise.ts` (new) | Raw bytes → `TelemetryFrame`. Pure. |
| `src/shared/telemetry.ts` (new) | `TelemetryFrame`, `FlightStatus` and their unions, shared with the client. |
| `src/core/log/servicesLine.ts` (new) | Parses the "Local services server" line and the `ProductVersion` line. Pure. |
| `src/core/log/flightLog.ts` (new) | Reduces `Game.log` lines into the log-fed flight state. Pure. |
| `src/main/telemetry/reader.ts` (new) | gRPC connection, retry, status, recorder hook. |
| `src/main/telemetry/recorder.ts` (new) | Dev-only JSON-lines recorder and its reader. |
| `scripts/fake-game-server.mjs` + `.d.mts` (new) | The fake game: serves frames and the action RPCs. Library and CLI. |
| `scripts/extract-telemetry-schema.mjs` (moved) | From `docs/design/flight-hud/tools/extract-telemetry-schema.js`. |
| `tests/builders/telemetry.ts` (new) | Builds encoded frames for tests. |
| `src/main/settings.ts`, `settingsController.ts`, `server.ts`, `index.ts`, `logPipeline.ts`, `src/shared/protocol.ts`, `src/client/screens/SettingsScreen.tsx` (modified) | Flag-gated setting, status and wiring. |

---

### Task 1: Vendored schema

**Files:**
- Create: `src/core/telemetry/sc_telemetry.proto`, `src/core/telemetry/schema.ts`, `src/core/telemetry/proto.d.ts`
- Move: `docs/design/flight-hud/tools/extract-telemetry-schema.js` → `scripts/extract-telemetry-schema.mjs` (convert `require` to `import`; behaviour unchanged)
- Modify: `package.json` (add `protobufjs` and `@grpc/grpc-js` to `dependencies`; script `"extract:telemetry": "node scripts/extract-telemetry-schema.mjs"`), `THIRD_PARTY_NOTICES.md`
- Test: `tests/core/telemetry/schema.test.ts`

**Interfaces:**
- Produces:
  - `telemetryRoot(): protobuf.Root` (parsed once, cached)
  - `messageType(name: string): protobuf.Type` — `name` without the package, e.g. `'TelemetryStreamResponse'`
  - `RPC = { stream: '/sc.game.telemetry.v1.GameTelemetryService/TelemetryStream', trigger: '/sc.game.telemetry.v1.GameTelemetryService/TriggerGameAction', list: '/sc.game.telemetry.v1.GameTelemetryService/ListTriggerableActions' } as const`
  - `SCHEMA_BUILDS = ['4.10.201.48085', '5.0.203.46557'] as const`

- [ ] **Step 1: Write the failing test**

```ts
// every message, field name and field number of the LIVE dump exists unchanged in the vendored schema
it('contains LIVE 4.10.3 exactly', () => {
  const dump = readFileSync('docs/design/flight-hud/schema-live-4.10.3.txt', 'utf8')
  for (const { message, field, number } of parseDump(dump)) {
    expect(messageType(message).fields[field]?.id, `${message}.${field}`).toBe(number)
  }
})
it('adds the 5.0 fields without renumbering', () => {
  expect(messageType('VehicleState').fields['quantum_travel']!.id).toBe(13)
  expect(messageType('VehicleState').fields['shields']!.id).toBe(10)
  expect(messageType('VehicleState').fields['health']!.id).toBe(11)
  expect(messageType('VehicleState').fields['master_mode']!.id).toBe(12)
  expect(messageType('ActorState').fields['location']!.id).toBe(6)
  expect(messageType('ActorState').fields['crime_stat']!.id).toBe(8)
  expect(messageType('TelemetryStreamResponse').fields['header']!.id).toBe(1)
  expect(messageType('TelemetryStreamResponse').fields['game']!.id).toBe(9)
})
it('round-trips a frame', () => {
  const T = messageType('TelemetryStreamResponse')
  const bytes = T.encode(T.fromObject({ vehicle: { state: { name: 'C2', flight: { instruments: { speed: 217 } } } } })).finish()
  expect(T.toObject(T.decode(bytes)).vehicle.state.flight.instruments.speed).toBeCloseTo(217)
})
```

`parseDump` lives in the test file: a line `message X` opens a message (nested ones are indented; qualify as the dump prints them), a line ending `name = N` is a field. Skip `enum`, `service`, `rpc` and `===` lines. protobufjs is loaded with `keepCase: true` so field names stay snake_case.

- [ ] **Step 2: Run it** — `npx vitest run tests/core/telemetry/schema.test.ts` — Expected: FAIL, module not found.

- [ ] **Step 3: Write `sc_telemetry.proto`**

`syntax = "proto3"; package sc.game.telemetry.v1;` Transcribe every message and enum of `schema-live-4.10.3.txt` with its numbers (enum value names as the dump's header lines give them in full, e.g. `VEHICLE_TYPE_SPACESHIP`; for nested enums use the full generated name such as `ANNUNCIATOR_STATE_NOMINAL`). Keep `optional` where the dump shows it. Then add exactly these, from §3:

```proto
enum QuantumTravelState { QUANTUM_TRAVEL_STATE_UNSPECIFIED = 0; QUANTUM_TRAVEL_STATE_OFF = 1; QUANTUM_TRAVEL_STATE_IDLE = 2; QUANTUM_TRAVEL_STATE_ALIGNING = 3; QUANTUM_TRAVEL_STATE_TRAVELING = 4; QUANTUM_TRAVEL_STATE_COOLDOWN = 5; }
enum VehicleMasterMode { VEHICLE_MASTER_MODE_UNSPECIFIED = 0; VEHICLE_MASTER_MODE_NAVIGATION = 1; VEHICLE_MASTER_MODE_SCM = 2; VEHICLE_MASTER_MODE_STEALTH = 3; }
enum ActorOperatorMode { ACTOR_OPERATOR_MODE_UNSPECIFIED = 0; ACTOR_OPERATOR_MODE_INACTIVE = 1; ACTOR_OPERATOR_MODE_FLIGHT = 2; ACTOR_OPERATOR_MODE_COMBAT = 3; ACTOR_OPERATOR_MODE_TURRET = 4; ACTOR_OPERATOR_MODE_MISSILE = 5; ACTOR_OPERATOR_MODE_SCANNING = 6; ACTOR_OPERATOR_MODE_MINING = 7; ACTOR_OPERATOR_MODE_QUANTUM_NAVIGATION = 8; ACTOR_OPERATOR_MODE_REFUEL = 9; ACTOR_OPERATOR_MODE_SALVAGE = 11; reserved 10; }
enum GameState { GAME_STATE_UNSPECIFIED = 0; GAME_STATE_FRONT_END = 1; GAME_STATE_LOADING = 2; GAME_STATE_IN_GAME = 3; }
enum TriggerGameActionStatus { TRIGGER_GAME_ACTION_STATUS_UNSPECIFIED = 0; TRIGGER_GAME_ACTION_STATUS_OK = 1; TRIGGER_GAME_ACTION_STATUS_UNKNOWN_ACTION = 2; TRIGGER_GAME_ACTION_STATUS_MAP_INACTIVE = 3; TRIGGER_GAME_ACTION_STATUS_RATE_LIMITED = 4; TRIGGER_GAME_ACTION_STATUS_FAILED = 5; TRIGGER_GAME_ACTION_STATUS_HOLD_NOT_ALLOWED = 6; TRIGGER_GAME_ACTION_STATUS_FILTERED = 7; }
message VehicleShields { float level = 1; repeated float faces = 2; }
message VehicleMasterModeState { VehicleMasterMode mode = 1; bool spooled = 2; }
message LocationName { string id = 1; string display_name = 2; }
message VehicleQuantumTravel { QuantumTravelState state = 1; float spool_ratio = 2; float calibration_ratio = 3; optional LocationName destination = 4; optional float eta_seconds = 5; optional double remaining_distance_m = 6; }
message ActorLocation { repeated LocationName hierarchy = 1; optional LocationName jurisdiction = 2; bool armistice_zone = 3; }
message ContractObjective { string text = 1; }
message ContractDetails { string contract_id = 1; string title = 2; string giver_name = 3; optional ContractObjective current_objective = 4; uint32 objectives_completed = 5; uint32 objectives_total = 6; optional int64 ends_at_unix_ms = 7; }
message ActorContract { uint32 revision = 1; optional ContractDetails details = 2; }
message FrameHeader { uint64 sequence = 1; int64 game_time_unix_ms = 2; }
message VideoMemory { uint32 used_mb = 1; uint32 budget_mb = 2; }
message NetworkStats { float ping_ms = 1; float packet_loss_percent = 2; uint32 bits_per_second_in = 3; uint32 bits_per_second_out = 4; }
message ServerPerformance { float fps = 1; float min_frame_time_ms = 2; float max_frame_time_ms = 3; uint32 hitch_count = 4; }
message GameDebugInfo { float fps = 1; float frame_time_ms = 2; float main_thread_ms = 3; float render_thread_ms = 4; optional float gpu_ms = 5; optional VideoMemory vram = 6; optional NetworkStats network = 7; optional ServerPerformance server = 8; int64 universe_time_unix_ms = 9; optional string shard_id = 10; optional string shard_name = 11; }
message GameFrame { GameState state = 1; bool menu_open = 2; string game_mode = 3; optional GameDebugInfo debug = 5; reserved 4; }
message TriggerGameActionRequest { string action_name = 1; optional uint32 hold_ms = 2; }
message TriggerGameActionResponse { TriggerGameActionStatus status = 1; string message = 2; }
message ListTriggerableActionsRequest {}
message TriggerableAction { string action_name = 1; string category = 2; bool holdable = 3; }
message ListTriggerableActionsResponse { repeated TriggerableAction actions = 1; }
```

and these fields on LIVE messages: `VehicleState`: `optional VehicleShields shields = 10; optional float health = 11; optional VehicleMasterModeState master_mode = 12; optional VehicleQuantumTravel quantum_travel = 13;`. `ActorState`: `optional ActorOperatorMode operator_mode = 5; optional ActorLocation location = 6; optional ActorContract tracked_contract = 7; uint32 crime_stat = 8; string player_name = 9;`. `TelemetryStreamResponse`: `FrameHeader header = 1; GameFrame game = 9; reserved 2;`. Service: add the two action RPCs. Head the file with a comment naming both builds, how each part was obtained, and the MIT attribution for the 5.0 part.

- [ ] **Step 4: Implement `schema.ts`** — `import source from './sc_telemetry.proto?raw'` (declare the module in `proto.d.ts`), `protobuf.parse(source, { keepCase: true }).root`, cached.

- [ ] **Step 5: Run the test and `npm run typecheck`** — Expected: PASS. Then `npx vitest run tests/main/dependencies.test.ts tests/main/bundledLicenses.test.ts` and follow what they ask (notices for `protobufjs`, `@grpc/grpc-js` and their runtime dependencies).

- [ ] **Step 6: Commit** — `feat(flight): vendored telemetry schema`

---

### Task 2: Frame type, unknown-field scan, normaliser

**Files:**
- Create: `src/shared/telemetry.ts`, `src/core/telemetry/unknownFields.ts`, `src/core/telemetry/normalise.ts`, `tests/builders/telemetry.ts`
- Test: `tests/core/telemetry/unknownFields.test.ts`, `tests/core/telemetry/normalise.test.ts`

**Interfaces:**
- Consumes: `messageType`, `telemetryRoot` (Task 1).
- Produces, in `src/shared/telemetry.ts`:

```ts
export type Tri = boolean | null
export type Deploy = 'retracted' | 'deploying' | 'deployed' | 'retracting'
export type WarnState = 'nominal' | 'off' | 'minor' | 'minorFlashing' | 'major' | 'majorFlashing'
export const WARNING_IDS = ['pwr', 'wpn', 'thr', 'shld', 'cool', 'qdrv', 'radr', 'prox', 'hit', 'misl'] as const
export type WarningId = (typeof WARNING_IDS)[number]
export interface ShipFrame {
  name: string | null; className: string | null
  speed: number | null; heading: number | null; altitude: number | null; radarAltitude: number | null; verticalSpeed: number | null
  g: number | null; gMax: number | null; hydrogen: number | null; quantumFuel: number | null
  boost: { engaged: boolean; reserves: number } | null
  landed: Tri; gear: Deploy | null; vtol: Deploy | null
  doorsOpen: Tri; doorsLocked: Tri; lights: Tri
  power: { all: Tri; shields: Tri; thrusters: Tri; weapons: Tri }
  assists: { decoupled: Tri; gSafe: Tri; proximity: Tri; esp: Tri }
  warnings: Record<WarningId, WarnState> | null
  shields: { level: number; faces: number[] } | null
  hull: number | null
  masterMode: 'nav' | 'scm' | 'stealth' | null
  quantum: { state: 'off' | 'idle' | 'aligning' | 'traveling' | 'cooldown'; spool: number; calibration: number; destination: string | null; etaSeconds: number | null } | null
}
export interface ActorView {
  locomotion: 'onFoot' | 'eva' | 'seated' | null
  health: number | null; oxygen: number | null; hunger: number | null; thirst: number | null   // current / max, 0..1
  bodyTemperature: number | null; heartRate: number | null; intoxication: number | null
  wallet: number | null; crimeStat: number | null
  outside: { temperature: number | null; radiation: number | null; breathable: Tri; gravity: number | null; pressure: number | null }
  jurisdiction: string | null; armistice: Tri
}
export interface TelemetryFrame { ship: ShipFrame | null; actor: ActorView | null; changed: string[] }
export type FlightState = 'off' | 'waiting' | 'connected' | 'schema-mismatch' | 'error'
export interface FlightStatus { state: FlightState; port: number | null; build: string | null; changed: string[]; error: string | null }
```

  - `unknownMessages(bytes: Uint8Array, type: protobuf.Type): string[]` — sorted, distinct message names (no package) that contain a field number their type does not declare, searched through known message-typed fields.
  - `normalise(bytes: Uint8Array): TelemetryFrame` — never throws for bytes that decode; throws `Error('NOT A TELEMETRY FRAME')` when they do not.
  - `tests/builders/telemetry.ts`: `encodeFrame(obj: Record<string, unknown>): Uint8Array` (snake_case object → bytes) and `withUnknownField(bytes, path: string[], fieldNumber: number): Uint8Array` (re-encodes with an extra varint field inside the message at `path`).

Mapping rules the tests pin (field paths are in §3.1 and §5.4):
- A sub-message that is absent gives `null` for every reading taken from it. A plain scalar inside a present message takes its proto3 default. A field declared `optional` and absent gives `null`.
- Every reading taken from a message named in `changed` is `null`.
- `power.all` = `powerplants`, `power.shields` = `shield_generators`, `power.thrusters` = `engines`, `power.weapons` = `weapons`.
- `assists.decoupled` = not `ifcs_coupled.active`; `gSafe`, `proximity`, `esp` = the `active` of `ifcs_g_safe`, `ifcs_proximity_assist`, `ifcs_esp`.
- `doorsOpen` = `open_state` OPENED → true, CLOSED → false, UNSPECIFIED → null; `doorsLocked` likewise from `lock_state`.
- Enum `UNSPECIFIED` always gives `null`.
- A float that is NaN, infinite or above `1e30` in magnitude gives `null`. A `Gauge` with `max <= 0` gives `null`; vitals are `current / max` clamped to 0..1; `g` and `gMax` are the g-meter's `current` and `max` as sent.
- `ship` is `null` when there is no `vehicle.state`; `actor` is `null` when there is no `actor`.
- `quantum.destination` = `display_name`, or `null` when absent or empty. `jurisdiction` likewise.

- [ ] **Step 1: Write the failing tests**

```ts
// unknownFields.test.ts
it('reports nothing for a frame that matches the schema', () => {
  expect(unknownMessages(encodeFrame(FLYING), messageType('TelemetryStreamResponse'))).toEqual([])
})
it('names the message that carries an unknown field number', () => {
  const bytes = withUnknownField(encodeFrame(FLYING), ['vehicle', 'state', 'flight', 'instruments'], 42)
  expect(unknownMessages(bytes, messageType('TelemetryStreamResponse'))).toEqual(['VehicleFlightInstruments'])
})
it('survives truncated bytes', () => {
  expect(() => unknownMessages(encodeFrame(FLYING).subarray(0, 9), messageType('TelemetryStreamResponse'))).not.toThrow()
})

// normalise.test.ts
it('maps a flying ship', () => {
  const f = normalise(encodeFrame(FLYING))
  expect(f.ship).toMatchObject({ className: 'CRUS_Starlifter_C2', speed: 217, heading: 66, gear: 'retracted', lights: true,
    power: { all: true, shields: true, thrusters: true, weapons: false }, assists: { decoupled: false, gSafe: true } })
  expect(f.ship!.warnings!.thr).toBe('minor'); expect(f.ship!.warnings!.hit).toBe('major')
  expect(f.changed).toEqual([])
})
it('gives null, not zero, for what LIVE does not send', () => {
  const f = normalise(encodeFrame(FLYING))            // FLYING has no shields, health, master_mode, quantum_travel
  expect(f.ship).toMatchObject({ shields: null, hull: null, masterMode: null, quantum: null })
})
it('nulls a changed message and keeps the rest', () => {
  const f = normalise(withUnknownField(encodeFrame(FLYING), ['vehicle', 'state', 'flight', 'instruments'], 42))
  expect(f.changed).toEqual(['VehicleFlightInstruments'])
  expect(f.ship).toMatchObject({ speed: null, heading: null, hydrogen: null, lights: true, gear: 'retracted' })
})
it('treats sentinels and bad floats as unavailable', () => {
  const f = normalise(encodeFrame(over(FLYING, { altitude: 3.4e38, radar_altitude: NaN, speed: Infinity })))
  expect(f.ship).toMatchObject({ altitude: null, radarAltitude: null, speed: null })
})
it('handles a frame with no vehicle and a gauge with max 0', () => {
  const f = normalise(encodeFrame({ actor: { vitals: { health: { current: 5, max: 0 }, oxygen: { current: 80, max: 100 } }, state: { locomotion: 1, uec_balance: 1284500 } } }))
  expect(f.ship).toBeNull()
  expect(f.actor).toMatchObject({ health: null, oxygen: 0.8, locomotion: 'onFoot', wallet: 1284500, armistice: null, jurisdiction: null })
})
it('maps the 5.0 additions', () => {
  const f = normalise(encodeFrame(FLYING_50))
  expect(f.ship).toMatchObject({ hull: 0.87, masterMode: 'scm', shields: { level: 0.8, faces: [1, 0.86, 1, 0.41] },
    quantum: { state: 'idle', spool: 0, calibration: 0, destination: 'Everus Harbor', etaSeconds: null } })
})
it('rejects bytes that are not a frame', () => {
  expect(() => normalise(new Uint8Array([0xff, 0xff, 0xff, 0xff]))).toThrow('NOT A TELEMETRY FRAME')
})
```

`FLYING` (LIVE-shaped) and `FLYING_50` are fixture objects exported by `tests/builders/telemetry.ts`, with the values the assertions above use; `over(obj, instruments)` returns a copy with `flight.instruments` fields replaced.

- [ ] **Step 2: Run them** — `npx vitest run tests/core/telemetry` — Expected: FAIL, modules not found.

- [ ] **Step 3: Implement `unknownMessages`** — a protobuf wire walker: read tag varints; for wire type 2 on a field whose resolved type is a message, recurse (for `repeated` too); a field number not in `type.fieldsById` adds `type.name`; skip by wire type (0 varint, 1 eight bytes, 2 length, 5 four bytes); stop quietly on a length that runs past the buffer or on wire types 3, 4, 6, 7.

- [ ] **Step 4: Implement `normalise`** — `unknownMessages` first, then `Type.decode` and `toObject({ defaults: false, enums: String, longs: Number })` so absent stays absent; apply the mapping rules. Wrap `decode` errors as `NOT A TELEMETRY FRAME`.

- [ ] **Step 5: Run the tests and `npm run typecheck`** — Expected: PASS.

- [ ] **Step 6: Commit** — `feat(flight): telemetry frame type, schema-change scan and normaliser`

---

### Task 3: Fake game server

**Files:**
- Create: `scripts/fake-game-server.mjs`, `scripts/fake-game-server.d.mts`
- Modify: `package.json` (script `"fake:game": "node scripts/fake-game-server.mjs"`)
- Test: `tests/main/fakeGame.test.ts`

**Interfaces:**
- Produces:

```ts
export interface FakeGame {
  readonly port: number
  /** sends this frame object (snake_case, as encodeFrame takes) to every open stream */
  push(frame: Record<string, unknown>): void
  /** sends raw bytes as one stream message */
  pushRaw(bytes: Uint8Array): void
  /** ends every open stream, as the game does when it closes */
  endStreams(): void
  /** action names received, in order */
  readonly triggered: { action: string; holdMs: number | null }[]
  /** the status the next trigger of `action` answers (default OK); `live410: true` makes both action RPCs answer UNIMPLEMENTED */
  setReply(action: string, status: number): void
  stop(): Promise<void>
}
export function startFakeGame(opts?: { port?: number; live410?: boolean; actions?: { action_name: string; category: string; holdable: boolean }[] }): Promise<FakeGame>
```

  The CLI (`npm run fake:game`) listens on `127.0.0.1:2942`, prints the port line the game prints (`Local services server is running on 127.0.0.1:2942`), and streams a slowly changing 5.0-shaped flying frame every 50 ms. `--live` serves a LIVE-shaped frame and `UNIMPLEMENTED` actions. `--replay <file>` plays a recorder file (Task 4) in a loop.

- [ ] **Step 1: Write the failing test**

```ts
it('streams pushed frames to a client', async () => {
  const game = await startFakeGame()
  const frames: Uint8Array[] = []
  const call = rawStream(game.port, (b) => frames.push(b))      // helper in the test: grpc.Client.makeServerStreamRequest with identity (de)serialisers
  await until(() => game.streams === 1); game.push(FLYING); await until(() => frames.length === 1)
  expect(normalise(frames[0]!).ship!.speed).toBe(217)
  call.cancel(); await game.stop()
})
it('records triggers and answers the status set for them', async () => {
  const game = await startFakeGame(); game.setReply('v_eject', 3)
  expect(await trigger(game.port, 'v_lights_on')).toMatchObject({ status: 'TRIGGER_GAME_ACTION_STATUS_OK' })
  expect(await trigger(game.port, 'v_eject')).toMatchObject({ status: 'TRIGGER_GAME_ACTION_STATUS_MAP_INACTIVE' })
  expect(game.triggered.map((t) => t.action)).toEqual(['v_lights_on', 'v_eject']); await game.stop()
})
it('answers UNIMPLEMENTED for actions as LIVE 4.10 does', async () => {
  const game = await startFakeGame({ live410: true })
  await expect(trigger(game.port, 'v_lights_on')).rejects.toMatchObject({ code: grpc.status.UNIMPLEMENTED }); await game.stop()
})
```

Add `readonly streams: number` (open stream count) to `FakeGame`.

- [ ] **Step 2: Run it** — `npx vitest run tests/main/fakeGame.test.ts` — Expected: FAIL.

- [ ] **Step 3: Implement** with `@grpc/grpc-js` `Server`, a service definition built by hand from `RPC` paths with protobufjs encode/decode as (de)serialisers; the proto is read from `src/core/telemetry/sc_telemetry.proto` with `fs` (the script is plain Node, not bundled). Bind `127.0.0.1:${port ?? 0}` with `ServerCredentials.createInsecure()`.

- [ ] **Step 4: Run the test, then `npm run fake:game` once by hand** — Expected: PASS; the CLI prints the port line and stays up until Ctrl+C.

- [ ] **Step 5: Commit** — `feat(flight): fake game server for telemetry development`

---

### Task 4: Reader

**Files:**
- Create: `src/main/telemetry/reader.ts`, `src/main/telemetry/recorder.ts`
- Test: `tests/main/telemetryReader.test.ts`, `tests/main/telemetryRecorder.test.ts`

**Interfaces:**
- Consumes: `normalise`, `RPC`, `FlightStatus`, `TelemetryFrame`; `startFakeGame` in tests.
- Produces:

```ts
export const DEFAULT_TELEMETRY_PORT = 2942
export const RETRY_MS = 5_000
export const BACKOFF_MS = 30_000
export const BACKOFF_AFTER = 6            // consecutive failed attempts before retrying every BACKOFF_MS
export interface TelemetryReaderOptions {
  port?: number                            // default DEFAULT_TELEMETRY_PORT
  onFrame(frame: TelemetryFrame): void
  onStatus(status: FlightStatus): void
  /** raw bytes of every stream message, before decoding (the recorder) */
  onRaw?(bytes: Uint8Array): void
  retryMs?: number; backoffMs?: number     // tests pass small values
}
export interface TelemetryReader {
  readonly status: FlightStatus
  start(): void
  stop(): void                             // closes the channel, cancels timers, status 'off'
  /** the port from Game.log: reconnects at once on a new value and resets the backoff */
  setPort(port: number): void
  setBuild(build: string | null): void     // shown in the status only
}
export function createTelemetryReader(opts: TelemetryReaderOptions): TelemetryReader
// recorder.ts
export function createRecorder(file: string): { write(bytes: Uint8Array): void; close(): void }   // one JSON line per frame: {"t": <ms since first>, "b": "<base64>"}
export function readRecording(file: string): { t: number; b: Uint8Array }[]                       // skips lines that do not parse
```

Status rules: `off` before `start` and after `stop`. `waiting` while no stream is open (initially, after a refused connection, after the stream ends). `connected` on the first decoded frame with `changed` empty. `schema-mismatch` (with `changed` = the union seen on this connection) once any frame reports changed messages; frames keep flowing. `error` with `error` set to a short reason when the peer answers but is not telemetry: gRPC `UNIMPLEMENTED` → `NOT A TELEMETRY SERVICE`; bytes that fail `normalise` → `UNREADABLE FRAMES`; then the stream is dropped and retried. Connection refused is `waiting`, not `error`, and sets no `error`. `onStatus` fires only when the status object changes. The reader never logs per attempt. The address is always `127.0.0.1:<port>`. This slice does not detect the game process (§5.3 mentions it): it retries on the timer alone. [plan decision]

- [ ] **Step 1: Write the failing tests**

```ts
const fast = { retryMs: 30, backoffMs: 120 }
it('goes waiting → connected and delivers frames', async () => {
  const game = await startFakeGame(); const seen: FlightStatus[] = []; const frames: TelemetryFrame[] = []
  const r = createTelemetryReader({ port: game.port, onFrame: (f) => frames.push(f), onStatus: (s) => seen.push(s), ...fast }); r.start()
  await until(() => game.streams === 1); game.push(FLYING); await until(() => frames.length === 1)
  expect(seen.map((s) => s.state)).toEqual(['waiting', 'connected']); expect(frames[0]!.ship!.speed).toBe(217)
  r.stop(); expect(r.status.state).toBe('off'); await game.stop()
})
it('waits quietly when nothing listens, then connects when the game appears', async () => {
  const port = await freePort(); const seen: FlightStatus[] = []
  const r = createTelemetryReader({ port, onFrame() {}, onStatus: (s) => seen.push(s), ...fast }); r.start()
  await sleep(150); expect(seen.map((s) => s.state)).toEqual(['waiting']); expect(r.status.error).toBeNull()
  const game = await startFakeGame({ port }); await until(() => game.streams === 1); game.push(FLYING)
  await until(() => r.status.state === 'connected'); r.stop(); await game.stop()
})
it('returns to waiting when the game ends the stream, and reconnects', async () => {
  // connect, push, game.endStreams() → 'waiting'; then streams === 1 again → push → 'connected'
})
it('reports schema-mismatch, names the message, and keeps delivering', async () => {
  // game.pushRaw(withUnknownField(encodeFrame(FLYING), ['vehicle','state','flight','instruments'], 42))
  // → status { state: 'schema-mismatch', changed: ['VehicleFlightInstruments'] }; frame delivered with speed null, lights true
})
it('reports an error for a port that is not telemetry', async () => {
  // a plain net.createServer that writes 'HTTP/1.1 400\r\n\r\n' and closes → state 'error' or 'waiting' but never a throw;
  // a grpc server without the service → state 'error', error 'NOT A TELEMETRY SERVICE'
})
it('reports UNREADABLE FRAMES for garbage stream messages', async () => { /* game.pushRaw(new Uint8Array([255,255,255,255])) */ })
it('backs off after BACKOFF_AFTER failures and setPort resets it', async () => {
  // count connection attempts with a net server that accepts and destroys; after 6 attempts the gap is >= backoffMs;
  // r.setPort(otherPort) connects within retryMs
})
it('stop cancels a pending retry', async () => { /* start on a dead port, stop, wait 3 × retryMs: no attempt after stop */ })
// telemetryRecorder.test.ts
it('writes and reads back frames in order with their offsets', () => { /* write 3 frames, readRecording → same bytes, t non-decreasing */ })
it('skips a broken line', () => { /* append 'not json\n' between frames */ })
```

- [ ] **Step 2: Run them** — `npx vitest run tests/main/telemetryReader.test.ts tests/main/telemetryRecorder.test.ts` — Expected: FAIL.

- [ ] **Step 3: Implement** — `new grpc.Client(address, grpc.credentials.createInsecure())` and `makeServerStreamRequest(RPC.stream, identity, identity, new Uint8Array(0))` so messages arrive as raw bytes; one channel at a time, closed before each new attempt; `'error'` and `'end'` on the call both schedule the next attempt. Attach an `'error'` listener to every call so no error is unhandled.

- [ ] **Step 4: Run the tests and `npm run typecheck`** — Expected: PASS, and the reader file's tests finish in under 5 s.

- [ ] **Step 5: Commit** — `feat(flight): telemetry reader with retry, status and recorder`

---

### Task 5: Port and build from Game.log

**Files:**
- Create: `src/core/log/servicesLine.ts`
- Modify: `src/main/logPipeline.ts`
- Test: `tests/core/log/servicesLine.test.ts`, `tests/main/logPipeline.telemetry.test.ts`

**Interfaces:**
- Produces:
  - `parseServicesPort(line: string): number | null` — the port of a line containing `Local services server is running on 127.0.0.1:<port>`; `null` for any other line, another host, or a port outside 1–65535.
  - `parseProductVersion(line: string): string | null` — `4.10.201.48085` from `<…> ProductVersion: 4.10.201.48085`.
  - `LogPipelineOptions.onTelemetryInfo?: (info: { port?: number; build?: string }) => void` — called for matching lines in the startup pass, a resync and live, in file order, through the pipeline's existing `signal()` wrapper so a throwing listener never stops the log.

- [ ] **Step 1: Write the failing tests**

```ts
it('reads the port', () => {
  expect(parseServicesPort('<2026-11-20T10:00:00.000Z> [Notice] <GameTelemetry> Local services server is running on 127.0.0.1:2942')).toBe(2942)
  expect(parseServicesPort('… Local services server is running on 127.0.0.1:50051 [Team]')).toBe(50051)
})
it('ignores other hosts, bad ports and other lines', () => {
  expect(parseServicesPort('Local services server listens on 0.0.0.0:2942: other computers…')).toBeNull()
  expect(parseServicesPort('Local services server is running on 127.0.0.1:99999')).toBeNull()
  expect(parseServicesPort('<…> [Notice] <Join PU> address[1.2.3.4] port[64300]')).toBeNull()
})
it('reads the build', () => { expect(parseProductVersion('<2026-12-04T19:02:12.251Z> ProductVersion: 4.10.201.48085')).toBe('4.10.201.48085') })
// logPipeline.telemetry.test.ts, with the fake watcher the other logPipeline tests use
it('reports the build and the last port of the startup pass, then a live port', () => { /* file has ProductVersion, port 2942, later port 2950; then a live line with 2951 → calls: {build}, {port:2942}, {port:2950}, {port:2951} */ })
it('keeps the log flowing when the listener throws', () => { /* listener throws; a following accept line is still dispatched */ })
```

- [ ] **Step 2: Run them** — Expected: FAIL.
- [ ] **Step 3: Implement** the two parsers and the pipeline hook (check each line once, before the existing parsing; no store command is dispatched).
- [ ] **Step 4: Run** `npx vitest run tests/core/log tests/main/logPipeline` and `npm run typecheck` — Expected: PASS, with every existing logPipeline test still green.
- [ ] **Step 5: Commit** — `feat(flight): read the telemetry port and game build from Game.log`

---

### Task 6: Flight state from Game.log

**Files:**
- Create: `src/core/log/flightLog.ts`
- Modify: `src/shared/telemetry.ts`, `src/main/logPipeline.ts`
- Test: `tests/core/log/flightLog.test.ts`, `tests/main/logPipeline.flight.test.ts`

**Interfaces:**
- Produces, in `src/shared/telemetry.ts`:

```ts
/** What Game.log says about the current game session; every field starts unknown. */
export interface LogFlightState {
  armistice: Tri                    // Entering / Leaving Armistice Zone
  jurisdiction: string | null       // "Rough & Ready" from "Entered Rough & Ready Jurisdiction: "
  monitored: Tri                    // Entered / Exited Monitored Space
  shipClass: string | null          // "DRAK_Ironclad" from "DRAK_Ironclad_200000000002"
  quantum: { destination: string | null; calibrating: boolean; arrivedAt: string | null }
  hangarGrantedAt: string | null    // ISO time of the last "Hangar Request Completed"
  crimeStatRaisedAt: string | null  // ISO time of the last "CrimeStat Rating Increased"
}
```

  - `initialLogFlight(): LogFlightState` — all `null`, `quantum: { destination: null, calibrating: false, arrivedAt: null }`.
  - `reduceLogFlight(state: LogFlightState, line: string): LogFlightState` — returns the **same reference** when the line changes nothing.
  - `LogPipelineOptions.onLogFlight?: (state: LogFlightState) => void` — called once at the end of the startup pass and of a resync (which start again from `initialLogFlight()`), and after each live line that changed the state; through the existing `signal()` wrapper.
  - `LogPipeline.logFlight: LogFlightState` (readonly, current value).

Rules:
- A HUD notification counts only on its `<SHUDEvent_OnNotification> Added notification "…"` line; the indented echo line that follows it is ignored.
- `Entering Armistice Zone` → `armistice: true`; `Leaving Armistice Zone` → `false`.
- `Entered <name> Jurisdiction: ` → `jurisdiction: <name>` (trimmed).
- `Entered Monitored Space` → `monitored: true`; `Exited Monitored Space` → `false`.
- `Hangar Request Completed` → `hangarGrantedAt` = the line's timestamp. `CrimeStat Rating Increased` → `crimeStatRaisedAt` likewise.
- `<Player Selected Quantum Target - Local>` with `Player has selected point <id> as their destination` → `quantum.destination: <id>`, `arrivedAt: null`.
- `Quantum Travel Calibration Started By …` → `calibrating: true`; `… Complete By …` → `false`.
- `<Quantum Drive Arrived - Arrived at Final Destination>` → `destination: null`, `calibrating: false`, `arrivedAt` = the line's timestamp.
- `shipClass` is set from the vehicle name on the quantum lines (`| NOT AUTH | <Class>_<digits>[`) and on `<Vehicle Control Flow>` lines (`for '<Class>_<digits>'`); it is not cleared when control is released.
- A `ProductVersion:` line (a new game start) and a `<SystemQuit>` line reset the state to `initialLogFlight()`.

- [ ] **Step 1: Write the failing tests** (the lines are real ones from the owner's log)

```ts
const N = (text: string, at = '2026-12-04T19:03:50.332Z') => `<${at}> [Notice] <SHUDEvent_OnNotification> Added notification "${text}: " [0] to queue. New queue size: 1, MissionId: [00000000-0000-0000-0000-000000000000], ObjectiveId: [] [Team_CoreGameplayFeatures][Missions][Comms]`
const feed = (...lines: string[]) => lines.reduce(reduceLogFlight, initialLogFlight())
it('tracks armistice, jurisdiction and monitored space', () => {
  expect(feed(N('Entering Armistice Zone - Combat Prohibited'), N('Entered Rough & Ready Jurisdiction'), N('Entered Monitored Space')))
    .toMatchObject({ armistice: true, jurisdiction: 'Rough & Ready', monitored: true })
  expect(feed(N('Entering Armistice Zone - Combat Prohibited'), N('Leaving Armistice Zone - Caution Advised')).armistice).toBe(false)
})
it('ignores the echo line of a notification', () => {
  expect(feed('<2026-12-04T19:03:50.332Z>    "Entering Armistice Zone - Combat Prohibited: " [0]').armistice).toBeNull()
})
it('follows a quantum jump and reads the ship class', () => {
  const sel = "<2026-12-04T19:17:22.448Z> [Notice] <Player Selected Quantum Target - Local> [ItemNavigation][CL][40004] | NOT AUTH | DRAK_Ironclad_200000000002[200000000002]|CSCItemNavigation::OnPlayerSelectedQuantumTarget|Player has selected point rs_ext_pyro-nyx_jp as their destination, routing locally [Team_CGP4][QuantumTravel]"
  const arr = '<2026-12-04T19:22:49.704Z> [Notice] <Quantum Drive Arrived - Arrived at Final Destination> [ItemNavigation][CL][40004] | NOT AUTH | DRAK_Ironclad_200000000002[200000000002]|CSCItemNavigation::OnQuantumDriveArrived|Quantum Drive has arrived at final destination [Team_CGP4][QuantumTravel]'
  expect(feed(sel)).toMatchObject({ shipClass: 'DRAK_Ironclad', quantum: { destination: 'rs_ext_pyro-nyx_jp', arrivedAt: null } })
  expect(feed(sel, N('Quantum Travel Calibration Started By Drake Ironclad')).quantum.calibrating).toBe(true)
  expect(feed(sel, arr).quantum).toEqual({ destination: null, calibrating: false, arrivedAt: '2026-12-04T19:22:49.704Z' })
})
it('reads the ship class from a control line and keeps it after release', () => {
  expect(feed("<2026-12-04T19:37:31.528Z> [Notice] <Vehicle Control Flow> CVehicleMovementBase::ClearDriver: Local client node [100000000001] releasing control token for 'ARGO_MOLE_300000000003' [300000000003] [Team_CGP4][Vehicle]").shipClass).toBe('ARGO_MOLE')
})
it('stamps hangar and crime stat notifications', () => {
  expect(feed(N('Hangar Request Completed', '2026-12-04T19:16:41.337Z'), N('CrimeStat Rating Increased', '2026-12-04T19:22:49.014Z')))
    .toMatchObject({ hangarGrantedAt: '2026-12-04T19:16:41.337Z', crimeStatRaisedAt: '2026-12-04T19:22:49.014Z' })
})
it('starts over on a new game session and on quit', () => {
  expect(feed(N('Entering Armistice Zone - Combat Prohibited'), '<2026-12-04T21:00:00.000Z> ProductVersion: 4.10.201.48085')).toEqual(initialLogFlight())
  expect(feed(N('Entered UEE Jurisdiction'), '<2026-12-04T21:30:00.000Z> [Notice] <SystemQuit> CSystem::Quit invoked [Team_CoreTech]')).toEqual(initialLogFlight())
})
it('returns the same object for an unrelated line', () => {
  const s = initialLogFlight(); expect(reduceLogFlight(s, '<2026-12-04T19:03:50.000Z> [Notice] <Join PU> address[1.2.3.4]')).toBe(s)
})
// logPipeline.flight.test.ts
it('reports once after the startup pass with the session state, then per live change', () => { /* file: armistice enter, jurisdiction; onLogFlight called once with both; live Leaving line → called again with armistice false; an unrelated live line → not called */ })
it('a resync starts from unknown', () => { /* after live changes, replace the file content with a new session and resync → state reflects only the new file */ })
```

- [ ] **Step 2: Run them** — `npx vitest run tests/core/log/flightLog.test.ts tests/main/logPipeline.flight.test.ts` — Expected: FAIL.
- [ ] **Step 3: Implement** `flightLog.ts` and the pipeline hook (feed every line of every pass; no store command is dispatched).
- [ ] **Step 4: Run** `npx vitest run tests/core/log tests/main/logPipeline` and `npm run typecheck` — Expected: PASS, every existing logPipeline test still green.
- [ ] **Step 5: Commit** — `feat(flight): flight state from Game.log`

---

### Task 7: Setting, flight message and wiring

**Files:**
- Modify: `src/shared/protocol.ts`, `src/shared/telemetry.ts`, `src/main/settings.ts`, `src/main/settingsController.ts`, `src/main/server.ts`, `src/main/index.ts`, `src/client/BcaProvider.tsx`, `src/client/screens/SettingsScreen.tsx`, `src/client/guide/guideModel.ts` (only if `SettingsSection` must gain `'FLIGHT'`), `README.md`
- Test: `tests/main/settings.flight.test.ts`, `tests/main/server.flight.test.ts`, `tests/client/settingsFlight.test.tsx`

**Interfaces:**
- Consumes: `createTelemetryReader`, `createRecorder`, `onTelemetryInfo`, `onLogFlight`, `FlightStatus`, `LogFlightState`.
- Produces:
  - `export interface FlightView { telemetry: FlightStatus; log: LogFlightState }` in `src/shared/telemetry.ts`.
  - `Settings.flight: { telemetry: boolean }`, default `{ telemetry: false }`, merged field by field like the other sections so an old `settings.json` gains it.
  - `PublicSettings.flight: { telemetry: boolean }` and `SettingsPatch.flight?: { telemetry?: boolean }`; the patch is accepted from this PC only, refusal text `FLIGHT_LOCAL_ONLY = 'FLIGHT SETTINGS CAN ONLY BE CHANGED ON THIS PC'`.
  - `ServerMsg` gains `{ type: 'flight'; flight: FlightView }`, sent to each connection after the `view` message and to everyone on every change.
  - `ServerOptions.flight: { view(): FlightView }` and `ServerHandle.flightChanged(): void` (rebroadcasts the `flight` message).
  - The client provider exposes `flight: FlightView | null` from that message.

Wiring in `index.ts`: one reader, `onStatus` → `server.flightChanged()`; it is started when `settings.flight.telemetry` is true and stopped when it turns false (the settings controller's change hook), and stopped on quit. `startLogPipeline` gets `onTelemetryInfo` → `reader.setPort` / `reader.setBuild` and `onLogFlight` → `server.flightChanged()`. When `process.env.BCA_FLIGHT_RECORD` names a file, `onRaw` → recorder. `onFrame` keeps the latest frame in a variable and does nothing else in this slice (frames reach clients in slice 2).

Settings UI: a **FLIGHT** section, visible on every device, changed on this PC only.

- Toggle **GAME TELEMETRY** (ON / OFF), with a `Tip`: `Reads the game's local telemetry service. It needs Star Citizen 5.0 with the service enabled; until then BCA uses the game log only.`
- Telemetry state line from `flight.telemetry`:

| `state` | Text |
|---|---|
| `off` | `OFF` |
| `waiting` | `WAITING FOR THE GAME · PORT <port>` |
| `connected` | `CONNECTED · PORT <port>` |
| `schema-mismatch` | `CONNECTED · GAME DATA CHANGED: <changed joined by ", "> · THOSE READINGS ARE OFF` |
| `error` | `<error> · PORT <port>` |

  followed, when `build` is known, by `GAME BUILD <build>`.
- A line **FROM THE GAME LOG** built from `flight.log`, listing only what is known, joined by ` · `: `SHIP <shipClass>`, `ARMISTICE YES|NO`, `JURISDICTION <name in capitals>`, `QUANTUM TO <destination>` or `QUANTUM CALIBRATING`; when nothing is known: `NOTHING YET`.

README: in *What BCA does* / privacy, say that BCA can optionally read the game's local telemetry service on this PC (off by default, loopback only, sends nothing); in *For developers*, one paragraph on `npm run fake:game` and `BCA_FLIGHT_RECORD`.

- [ ] **Step 1: Write the failing tests**

```ts
// settings.flight.test.ts
it('an old settings file gains telemetry off', () => { /* load settings without the key → flight: { telemetry: false } */ })
it('keeps a saved value and rejects a non-boolean', () => { /* { flight: { telemetry: 'yes' } } → false; patch { telemetry: 1 } throws; unknown key throws */ })
// server.flight.test.ts (start the server as the other server tests do)
it('sends the flight view after the view message and on flightChanged', async () => {
  // a new connection receives { type: 'flight', flight: { telemetry: { state: 'off', … }, log: initialLogFlight() } };
  // change what view() returns, call flightChanged() → every client receives the new one
})
it('only this PC changes the telemetry setting', async () => {
  // a LAN client's patch { flight: { telemetry: true } } → ack ok:false FLIGHT_LOCAL_ONLY; a loopback patch → ok, snapshot.settings.flight.telemetry === true
})
// settingsFlight.test.tsx
it.each([/* one row per state of the table above */])('renders the telemetry state %s', () => {})
it('summarises the log state and says NOTHING YET when empty', () => {
  // log { shipClass: 'DRAK_Ironclad', armistice: true, jurisdiction: 'Rough & Ready', quantum: { destination: 'rs_ext_pyro-nyx_jp' } }
  // → 'SHIP DRAK_IRONCLAD · ARMISTICE YES · JURISDICTION ROUGH & READY · QUANTUM TO RS_EXT_PYRO-NYX_JP'
})
it('disables the toggle on a second screen', () => {})
```

Add to `tests/main/telemetryReader.test.ts`: with telemetry never started, no connection is attempted on the port (a `net` server on it counts zero connections after 3 × `retryMs`); and reader + fake game + `setPort` from a parsed log line → `connected`.

- [ ] **Step 2: Run them** — Expected: FAIL.
- [ ] **Step 3: Implement** in the order: settings + controller, protocol + server, provider, Settings section, `index.ts` wiring, README.
- [ ] **Step 4: Run `npm run typecheck` and `npm test`** — Expected: PASS, whole suite.
- [ ] **Step 5: Try it by hand**

`npm run dev`. Settings › FLIGHT shows GAME TELEMETRY OFF and, with the game's `Game.log` present, a FROM THE GAME LOG line. Run `npm run fake:game` in another terminal and turn GAME TELEMETRY on: `CONNECTED · PORT 2942`. Stop the fake game: within 5 s `WAITING FOR THE GAME · PORT 2942`. Start it again: back to `CONNECTED`. Turn the toggle off: `OFF`.

- [ ] **Step 6: Commit** — `feat(flight): telemetry setting, flight view message and Settings section`
