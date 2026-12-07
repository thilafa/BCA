# Flight tab (game telemetry HUD) — design (2026-12-04)

Status: design agreed with the owner in conversation over a working prototype; awaiting the owner's approval of this
document. Nothing is built in the app. Each rule is tagged **[owner]** (the owner decided it) or **[call]** (the
designer's call, open to correction).

Reference material, both in the repo:

- [docs/design/flight-hud/prototype.html](../../design/flight-hud/prototype.html): the working HTML/CSS prototype the
  owner approved (open it in a browser; simulated data). It is the visual and behavioural reference for §6 to §9.
  Where this document and the prototype disagree, this document wins.
- [docs/design/flight-hud/telemetry-catalogue.html](../../design/flight-hud/telemetry-catalogue.html): every field
  and action the community has documented, with sources.

## 1. Intent

Star Citizen hosts a local service that streams the state of the ship and the character and, in Alpha 5.0, accepts a
fixed list of actions. The owner wants BCA to grow beyond hauling: a new **FLIGHT** tab that works as a ship HUD he
leaves on (on the PC, the tablet, later the overlay), showing instruments and warnings and giving quick access to the
actions he uses on every flight (power, landing gear, doors, ATC, quantum). When he leaves the seat it becomes an
on-foot screen by itself.

He liked the instrument look of Citadel Companion and chose a physical "backlit keycap" look after several rounds.

## 2. Goals, non-goals, anti-goals

**Goals**

- G1. A FLIGHT tab that shows live ship telemetry: speed, heading, altitude, shields, hull, fuel, boost, warnings.
- G2. One-tap ship actions from that tab, grouped by kind, each showing the state the game reports. [owner]
- G3. An ON FOOT context that replaces the ship view when the player is not seated, with body readings and emotes.
  EVA is a state of on-foot, not a third screen. [owner]
- G4. Two switchable skins on the same components: **Keycaps** (default) and **Tiles**. [owner]
- G5. Sound and motion feedback for presses and new warnings; sound plays on the PC even for a press on the tablet.
  [owner]
- G6. The speed dial's scale is fixed per ship and master mode, so numbers do not move while accelerating. [owner]

**Non-goals (this project)**

- Checking the quantum destination against BCA's next stop. The owner deferred it. [owner]
- Feeding telemetry into the route/hold planner (location, tracked contract, wallet as payment confirmation). Wanted
  later; the reader module must not block it. [call]
- The FLIGHT view inside the in-game overlay. Later. [call]
- Power distribution and shield-face steering: the game exposes no action for them. [verified from sources]
- Operator-mode keys (mining, salvage, scanning), remote turrets, weapons, countermeasures, performance readouts.
- Tracked contract, "ship as you left it", "where you are", "cargo here" panels on the on-foot screen. The owner
  rejected them. [owner]
- Any text of instruction, clock, or action feedback on the panels. [owner]

**Anti-goals** — it fails, even if it works technically, when:

- BCA sends an action the owner did not press, or sends one twice;
- `v_self_destruct` is reachable from any BCA screen;
- anything on the game side is modified without the owner doing it or explicitly confirming it;
- a schema change in a game patch shows wrong numbers instead of "unavailable";
- the FLIGHT tab costs noticeable FPS in the game or lags a second screen;
- the keycap look survives only in the prototype and the shipped tab looks like a different, flatter thing (the owner
  named this risk).

## 3. What is known, and how

Three kinds of evidence, in order of strength.

**Read from the owner's own install on 2026-12-04** (LIVE 4.10.3, `StarCitizen.exe` file version 4.10.201.48085; no PTU
is installed). The telemetry schema is embedded in the exe as protobuf descriptors; a read-only script extracted it.
The full dump is in [schema-live-4.10.3.txt](../../design/flight-hud/schema-live-4.10.3.txt) and the script in
[scripts/extract-telemetry-schema.mjs](../../../scripts/extract-telemetry-schema.mjs).

- Service `sc.game.telemetry.v1.GameTelemetryService` with **one** RPC on LIVE: `TelemetryStream` (empty request,
  server-streaming). No action RPCs exist in this build.
- `TelemetryStreamResponse`: `vehicle = 3`, `weapons = 4`, `events = 5`, `actor = 6`, `force_feedback = 7`,
  `turret = 8`.
- `VehicleState`: name, class_name, manufacturer, type, lights_enabled, doors (open_state, lock_state),
  annunciators (10 lamps, 6 states), flight (state: is_landed, gear, vtol, transformation; settings: 12 IFCS
  `Availability{enabled, active}` items and 7 bools; instruments: speed, hydrogen_fuel, quantum_fuel, g_meter, boost,
  altitude, radar_altitude, vertical_speed_indicator, atmospheric_density, heading), power (9 bools).
- `ActorFrame`: vitals (health, oxygen, hunger, thirst, body_temperature, heart_rate, gravity, pressure,
  intoxication_level), state (locomotion, crew_role, seat_name, uec_balance), environment (external_temperature,
  ambient_radiation_rate, breathable_atmosphere).
- `GameEvent` types: ACTOR_SPAWN, ACTOR_DEAD, ACTOR_ENTER_SEAT, ACTOR_LEAVE_SEAT, ACTOR_RESPAWN, ACTOR_DOWNED.
- **Not in LIVE:** shields, hull health, master mode, quantum travel, location, tracked contract, crime stat, player
  name, frame header, game/performance frame.
- The owner's `user.cfg` holds only `g_language`, the `GRPC_CLIENT_SERVER_ENABLED` variable is not set, and his
  `Game.log` has no "Local services server" line: the service has never run on this PC.
- His `Game.log` does contain these state-bearing lines today: `Entering/Leaving Armistice Zone`, `Entered <name>
  Jurisdiction`, `CrimeStat Rating Increased`, `Hangar Request Completed`, `Player Selected Quantum Target`,
  `Quantum Drive Arrived`, `Vehicle Control Flow` (carries the ship class, for example `DRAK_Ironclad`),
  `RequestLocationInventory`.

**Reconstructed by the community from a 5.0 exe** (ROBdk97's library, MIT, schema for PTU 5.0.203.46557; not read by
us from a binary). It keeps every LIVE field number and adds:

- `VehicleState`: `shields = 10` (level, faces[]), `health = 11`, `master_mode = 12` (mode: NAVIGATION / SCM /
  STEALTH; spooled), `quantum_travel = 13` (state: OFF / IDLE / ALIGNING / TRAVELING / COOLDOWN; spool_ratio;
  calibration_ratio; destination; eta_seconds; remaining_distance_m).
- `ActorState`: `operator_mode = 5`, `location = 6` (hierarchy[], jurisdiction, armistice_zone),
  `tracked_contract = 7`, `crime_stat = 8`, `player_name = 9`.
- `TelemetryStreamResponse`: `header = 1` (sequence, game time), `game = 9` (state, menu_open, game_mode, debug).
- RPCs `TriggerGameAction(action_name, optional hold_ms)` and `ListTriggerableActions`, with statuses OK,
  UNKNOWN_ACTION, MAP_INACTIVE, RATE_LIMITED, FAILED, HOLD_NOT_ALLOWED, FILTERED.

**Reported by community projects, not checked by us:**

- Transport: plaintext HTTP/2 on `127.0.0.1:2942`, no auth, no TLS, no reflection, no filters (the request is empty).
  Rate set by `server.game.telemetry.stream.interval.ms` (50 ≈ 20/s); observed **about 14 frames/s on LIVE 4.10.3**
  and **about 19 frames/s on 5.0.202.10025**. `Game.log` prints `Local services server is running on
  127.0.0.1:<port>`, reported for 5.0 only, so on LIVE the 2942 fallback is the normal path.
- Port settings: `grpc.client.server.address` (4.10, 5.0.201) was replaced in 5.0.202 by `grpc.client.server.port`
  (1024..65535); 5.0.202 adds `grpc.client.server.external`, which binds 0.0.0.0 with no authentication (BCA never asks
  for it, §4).
- Enabling, per build: **4.10** by the user environment variable `GRPC_CLIENT_SERVER_ENABLED=true`, then quitting the
  RSI Launcher completely (tray too) and starting it again: the game inherits the variable from the launcher, and the
  console command does nothing there. **5.0** by `server.game.telemetry.enabled = 1` in the channel's `USER.cfg`
  (5.0.202.10025 also ran with no line at all; 5.0.202.205 sent no frames either way); the 4.10 variable is not needed.
  Actions may also need `server.game.telemetry.trigger.actions.enabled = 1` (unverified).
- The PTU service did not start from build 5.0.202.35026 (24 Nov 2026) to at least 5.0.203.36261 (2 Dec 2026).
- **Frames come only after spawn**: none in the menus or while loading. "Connected, no frames yet" is a normal state,
  not an error.
- Actions: a fixed allow-list; 5.0.202.10025 listed **112 actions in 11 categories**, `player_emotes` 34 of them (the
  names were not published). Only `v_invoke_ping` is holdable. Debounce is the setting
  `server.game.telemetry.trigger.debounce.ms`, **per same action** (minimum interval between repeats of one action),
  default **unknown** (the earlier "200 ms" is unconfirmed). Weapons may not be excluded (a built-in test names
  `v_fire_weapon_group_1`). No source has fired an action in a live game, so no status has been observed.
- Readings: `active` of an IFCS `Availability` drops while the setting stays on (ESP and G-SAFE during a quantum
  jump), so BCA reads `enabled`. `quantum_fuel` never arrives on LIVE. A community copy of CIG's 5.0.202 descriptor
  declares `health` without presence (a hull of 0 is not sent; our vendored schema says `optional`, to verify against
  our own 5.0 extraction). BCA therefore reads a 5.0-shaped vehicle state (any of `shields`, `health`, `master_mode`,
  `quantum_travel` present) with no `health` as hull 0: a 5.0 state that carries the other markers but omits health
  shows HULL 0%. `external_temperature` is °C and reads −273.15 in vacuum and in the first frames after spawning. Low
  over a moon `radar_altitude` jumps to the absolute altitude for a frame or two; BCA holds the last good reading for
  up to 1.5 s when a reading lands within 1 m of the absolute altitude at least 200 m above the last good one. That
  rule misses a glitch over terrain less than 200 m above the datum (the jump is too small) and lets a glitch
  through when there is no previous good reading. At power-on THR, SHLD and WPN flash MAJOR for about 2 s, then
  settle; BCA mutes the warning chime for 3 s after the ship section appears or its power goes from off to on, and
  when the mute ends chimes once for a lamp lit then that was not lit in the frame before the mute (none when the
  ship section had just appeared). The stream carries the aUEC balance.
- Sources of the items above, read 2026-12-06: [pinadesignjp/sc-telemetry](https://github.com/pinadesignjp/sc-telemetry)
  @ `90fc9eb` (MIT) and [SpartanWolf723/sc-telemetry-api](https://github.com/SpartanWolf723/sc-telemetry-api) @
  `2e67b1d` (no licence), which credit Mallachi's *Star Citizen Telemetry* skill for Wingman AI
  (`Diftic/wingman-skills`) and ShipBit Wingman AI PR #521. Reported by community projects; facts only, no code or
  schema taken.
- Zero and false values are not sent (proto3); altitude arrives as a huge sentinel in space.
- Citadel states that door state "never comes back" although the field exists in both schemas. Whether the game
  fills it is the main open question about state.
- Ship speeds are not in the stream. The Star Citizen Wiki API returns `speed.scm`, `speed.boost_forward`,
  `speed.max` for 311 vehicles (tagged 4.10.3); FleetYards returns the same three. C2 Hercules: 160 / 320 / 950.
  Gladius: 226 / 520 / 1193. Terms of use not checked.

### 3.1 Where each state comes from

| State shown | LIVE 4.10.3 | 5.0 |
|---|---|---|
| Power ALL / SHLD / THR / WPN | `power.powerplants` / `shield_generators` / `engines` / `weapons` | same |
| GEAR, VTOL | `flight.state.gear`, `.vtol` (with DEPLOYING / RETRACTING) | same |
| DOORS, LOCKS | `doors.open_state`, `.lock_state` (field exists; filled? open) | same |
| LIGHTS | `lights_enabled` | same |
| DCPL, G-SAFE, PROX, ESP | `flight.settings.ifcs_coupled` (inverted), `ifcs_g_safe`, `ifcs_proximity_assist`, `ifcs_esp` (`enabled`; `active` drops during quantum travel) | same |
| NAV / SCM | none | `master_mode.mode` |
| Quantum state, spool, calibration, ETA | none | `quantum_travel.*` |
| Quantum destination | `Game.log`: Player Selected Quantum Target | `quantum_travel.destination` |
| Quantum arrival | `Game.log`: Quantum Drive Arrived | `quantum_travel.state` |
| Warnings (10) | `annunciators.*` | same |
| LANDED, GEAR DOWN, DOORS OPEN cells | `flight.state.is_landed`, `.gear`, `doors.open_state` | same |
| QT ACTIVE cell | `Game.log` (selected, then arrived) | `quantum_travel.state` |
| ARMISTICE cell | `Game.log`: Entering / Leaving Armistice Zone | `location.armistice_zone` |
| Jurisdiction | `Game.log`: Entered <name> Jurisdiction | `location.jurisdiction` |
| Shields, hull | none | `shields.*`, `health` |
| Speed, heading, altitude, G, fuel, boost | `flight.instruments.*` | same |
| Vitals, wallet, outside readings | `actor.vitals.*`, `actor.state.uec_balance`, `actor.environment.*` | same |
| WANTED cell | `Game.log`: CrimeStat Rating Increased (rises only) | `actor.state.crime_stat` |
| Context (ship / on foot / EVA) | `actor.state.locomotion`, seat events | same |
| Ship identity | `vehicle.state.class_name`, `name` | same |
| ATC request granted | `Game.log`: Hangar Request Completed | same |
| Action replies | none (no action RPCs) | `TriggerGameActionResponse.status` |

## 4. Constraints

- **Architecture as it is:** all state in the Electron main process; clients (PC window, tablets) get snapshots over
  the existing WebSocket; the FLIGHT tab is part of the same React client.
- **The tablet never talks to the game.** The game's port stays loopback-only; BCA never asks the game to listen on
  the LAN (`grpc.client.server.external`). A tablet press travels to BCA over the paired connection. [call]
- **BCA does not write game files in this project.** The Settings screen shows the exact line or command to enable
  the service, with a copy button and a detected/not-detected state. [call] (Citadel writes `user.cfg` for the user;
  BCA's README promises it never writes to game files. Changing that promise is the owner's decision and is not
  assumed here.)
- **Sending actions changes the README's "read-only toward the game" statement.** It must be rewritten when actions
  ship: BCA reads, and sends only the actions the owner presses, and only when the setting in §5.6 is on.
- Repository content and UI copy in English. Touch targets at least 48 px on the HUD (the app's general floor is 56;
  the owner approved 65 px keys and 52 to 54 px round buttons in the prototype). [owner, via prototype]
- No new runtime dependency beyond a gRPC client and a protobuf loader. Icons come from Phosphor and Tabler (MIT),
  bundled as SVG; one sound sample from Kenney's UI Audio pack (CC0). Add all three to `THIRD_PARTY_NOTICES.md`.

## 5. The how, as decided

### 5.1 Approaches

| | Approach | Trade-off |
|---|---|---|
| **Chosen** [owner] | **One telemetry module, delivered in slices.** A reader in the main process with recording and replay; the FLIGHT tab built on it; actions, on-foot and ship speeds as later slices. | Instruments arrive first and can be tested on LIVE 4.10 today. Replay lets development and tests run without the game. More up-front structure than a quick tab. |
| A | Instruments only, wired straight to the tab. | Smallest first release; throws away location, contract and action data and has to be reworked for them. |
| B | Planner inputs first (location, quantum, contract), dials later. | Biggest gain for hauling, but every field it needs is 5.0-only and the PTU service is off; nothing could be tested. |

For the look, three were compared in code: glass-cockpit tapes, a physical steam-gauge panel, and flat printed
instruments. The owner first preferred the flat one, then chose the physical **backlit keycap** direction once it was
drawn well, and asked to keep the flat **tiles** direction as a second skin.

### 5.2 Delivery slices

Each slice is planned and shipped on its own. Order agreed in principle; the owner can reorder.

1. **Flight data layer.** The log-fed flight state, and the telemetry reader: connect, decode, replay. The vendored schema is the descriptor set BCA's own script extracts
   from the game exe (LIVE today), extended with the 5.0 additions of §3 until a 5.0 exe can be read the same way.
   **There is no capture from the game**: 5.0 is not out and the owner cannot provide a recording. [owner] Fixtures
   are frames encoded by tests from the real descriptors, and a small **fake game server** in the repo serves such
   frames over gRPC for development, including the 5.0 fields and the two action RPCs with every documented status.
2. **Ship HUD, read-only.** The FLIGHT tab with instruments, warnings/status matrix, meters, both skins, motion.
   Action keys are drawn and show state but are inert and visibly unavailable when actions are off or unsupported.
   The SHIP / ON FOOT strip and pinning are built here. Until slice 5 exists, the ON FOOT context shows the ship
   panels with every reading unavailable. [call] May start on hand-written fixtures before a real capture exists.
   **Built (2026-12-05), awaiting the owner's visual approval**, on hand-written fixtures; checked against the
   prototype at 1280×800 in both skins with the dev-only preview page (`npm run preview:flight`). Builder calls
   taken, open to correction:
   - D1 The skin is shared by all clients and changeable from any device; only GAME TELEMETRY stays PC-only.
   - D2 A `TLM` chip sits by the LOG chip only while GAME TELEMETRY is on: green connected, amber waiting, red on an
     error or changed game data.
   - D3 Until slice 3 both skins show the speed as the number and `M/S` only: no needle, ticks, red line or band;
     Keycaps keeps its bezel and face.
   - D4 QT ACTIVE lights from the log between "Player Selected Quantum Target" and "Quantum Drive Arrived"; with
     `quantum` in the frame it follows `state === 'traveling'`.
   - D5 Inert keys keep the prototype's full look (lamp, legend), with no press motion and a default cursor; nothing
     dims the deck.
   - D6 The ship's name (`ship.name`, else the log's ship class) sits in the strip after NEXT STOP, in mono.
   - R2 The ship view was built as a skeleton of headed sections first, then filled. R3 `telemetryStateText` is a
     small client helper shared by Settings and the top band. R4 Discrete changes also cover `actor.armistice` and
     the shown quantum destination. R5 Repeated null frames are not re-sent. R6 The client ignores frames while no
     FLIGHT view holds a subscription, so a reopened tab never shows a stale reading. R7 `ShipView` lives in
     `components/flight/`. R8 Icon names are typed, so a typo fails the typecheck. R9 An empty `shields.faces` is
     unavailable (no NaN path). R10 (superseded, owner, 2026-12-05: keys stay the prototype's single keycap; unknown
     state = off look with a dimmer legend, inert; see §5.6 "State unavailable") A key whose state was unavailable
     was drawn as a split keycap, its two explicit actions as stacked unlit halves.
     R11 The quantum panel's discrete view carries the formatted ETA, re-rendered once a second, not the raw seconds.
   - R12 ON FOOT masks the telemetry: `ShipView` sees a null frame in the foot context, so every telemetry reading
     is unavailable while what the log says (ARMISTICE, QT ACTIVE, the destination) stays. (Superseded by slice 5:
     ON FOOT shows the on-foot view and the mask is gone.) R13 (superseded, owner, 2026-12-05: keys stay the
     prototype's single keycap; unknown state = off look with a dimmer legend, inert) A split keycap carried its
     key's legend as a small label above its halves. R14 A tape whose reading is unavailable dims its scale, so ticks resting on N / 0 m do not read as a value. R15 The top
     band below 900 px (the tablet): the fifth tab and the TLM chip overflowed 800 px, so there the TLM chip is not
     shown (GAME TELEMETRY is PC-only; Settings › FLIGHT states the connection) and the tabs' type tightens to 15 px
     — kept for now; **owner question**: the alternative is to hide the wordmark on the tablet instead (21 px of
     slack, tabs stay 18 px); the measurements are in the slice's Task 9 report.
3. **Ship speeds.** Reference data and the per-ship, per-mode dial scale. (Until then the dial shows the number with
   no scale, see §6.2.) **Built (2026-12-05), awaiting the owner's visual approval**: `data/reference/ship-speeds.json`
   generated by `scripts/fetch-ship-speeds.mjs` (credited in THIRD_PARTY_NOTICES.md and the README), the dial's
   scale, red line, band, needle / pointer arc and cross-fade in both skins, the inferred master mode of §5.7;
   checked against the prototype's dial at 1280×800 in both skins with the preview page (`?ship=`, `?mode=`,
   `?speed=`). Builder calls taken, open to correction:
   - R16 The "offer to set BCA's ship" of §5.7 is not built: the spec says "may" and the owner has not asked; a
     later small task if wanted.
   - R17 The README's unofficial-tool notice links to robertsspaceindustries.com; the About section does not
     (its test pins "no links in About", so the link would be a UI test change, left to the owner).
   - R18 The game's class name is matched to the table exactly, case-insensitively, and nothing else: no fuzzy
     match, no prefix match, no auto-ranging. A variant whose class the table lacks shows the number only.
   - R19 The Star Citizen Wiki API index is the sole source of the speeds (FleetYards served only as a cross-check
     in the research); the script runs by hand and the app never calls the API.
   - R20 The ship (speeds row) is taken from telemetry's class name first, else the log's ship class; a ship or
     mode change rebuilds the scale with a 300 ms cross-fade of the scale only (the prototype fades the whole dial).
4. **Actions.** The trigger pipeline, the setting, sound on the PC, the README change. Built and tested against the
   fake game server. **Built (2026-12-05), awaiting the owner's approval**: the action gate in main (§5.6), the two
   action RPCs, ALLOW BCA TO SEND ACTIONS TO THE GAME (PC only, off by default), the keys and buttons sending their
   control id, the guarded hold, FLIGHT SOUNDS on the PC, the action log (last 200) in Settings › FLIGHT and the
   README's rewritten statement; an end-to-end test drives the real gate and unary call against the fake game
   server; checked at 1280×800 in both skins with the preview page (`?actions=on`, `?pending=gear`; EJECT held mid-way).
   Builder calls taken, open to correction:
   - R22 Every press of a state-bearing control carries the half the owner meant, read from the lamp his screen
     showed: an explicit key the opposite of its shown state, the NAV / SCM rocker the pressed half, ESP with a
     reading the target on / off. Main requires the half on those controls, sends the half's own action (explicit)
     or the toggle, and refuses (logged with the pressed half's action) when the reported state already equals the
     target, so a stale or double press can never undo the first. Requests, and ENGAGE without a reading, carry no
     half.
   - R23 Requests and toggles, which no state confirms, stay pending the full 3 s (a ping repeats every 3 s at
     most). `ListTriggerableActions` is called once on every telemetry connection even with the setting off: it
     only reads, and the keys light the moment the setting is turned on. A schema-mismatch stream counts as live,
     as `liveFrame` already counts it.
   - R24 PING: a press released before 700 ms is a tap (sent without `hold_ms`); held 700 ms or more it sends the
     held time as `hold_ms`, capped at 2000 (the prototype's `strong` ping threshold).
   - R25 The app's button hover (a cyan border) leaves the FLIGHT tab out: once pressable, EJECT / EXIT, FLIGHT
     READY and PING turned cyan under the pointer, which the prototype does not do.
5. **On-foot context** and automatic switching. **Built (2026-12-05), awaiting the owner's approval**: ON FOOT
   shows the on-foot view of §7 in place of the ship view (the slice 2 mask, R12, is removed; each view reads only
   its own section of the frame), with Health (the 40-segment ring, the pulse trace following the heart rate, `bpm`),
   Body (oxygen, food, water and sobriety meters; body temperature and wallet), the 6×2 warnings · status matrix,
   Outside (temperature, gravity, pressure, radiation, air, jurisdiction) and the twenty emotes, which follow every
   slice 4 rule (the setting, the game's list, pending, the action log, sounds). Automatic switching and pinning are
   slice 2's, unchanged. Checked at 1280×800 in both skins against the prototype's ON FOOT view with the preview page
   (`?ctx=foot`, which sends a full on-foot actor; `&frame=none` for no actor; `&actions=on&pending=wave`). The
   wallet keeps to one line (the prototype's wraps) and steps down to the base size from ten million. Builder calls
   taken, open to correction:
   - R28 DOWNED is unavailable (`na`) in this slice: the schema has an ACTOR_DOWNED event but nothing that says when
     the player is back up, so a lit cell could not be cleared reliably. Verify on 5.0, then light it.
   - R29 The thresholds of the cells (§7), BCA's own, body temperature assumed in °C (verify on 5.0): EVA when the
     locomotion is `eva`; ARMISTICE from the actor, else the log; NO AIR (major) when the air is not breathable;
     RADIATION above 0 minor, from 1 major; TOO HOT from 38.5 °C minor, from 40 major; TOO COLD at or under 35 °C
     minor, at or under 33 major; LOW OXYGEN, HUNGRY and THIRSTY (oxygen, food and water left) under 25 % minor,
     under 10 % major; DRUNK from an intoxication of 0.5 (minor; a level of 50). Unknown inputs leave a cell `na`,
     never off. Units and ranges assumed, all to verify on 5.0: body temperature in °C; gravity shown as received, in
     g (the reader's test frames carry 9.5, which would be m/s², so the unit is open); the int32 intoxication level
     read over an assumed maximum of 100 (`INTOXICATION_MAX`) as a 0..1 ratio, clamped, so Sobriety is 1 − that.
   - R30 WANTED: proto3 cannot tell a crime stat of 0 from a field this build does not send, so the reader reports
     the crime stat as a number (0 allowed) when the ActorState carries any 5.0-only field (location, player name,
     tracked contract or operator mode) and as unknown otherwise (LIVE). WANTED (major) follows the telemetry crime
     stat when there is one (0 clears it, even after a logged increase); else a CrimeStat increase in this session's
     log; else off with an actor, `na` without one. A 5.0 ActorState with none of those fields falls back to the log.
   - R31 The emotes keep the prototype's layout, two by two groups of five ("one column grid" read as the HUD's
     shared column grid; §8 says port the prototype). **Owner question**: one column of four groups instead is one
     CSS rule. AIR and JURISDICTION use the 15 px label face so NOT BREATHABLE and a long jurisdiction fit.

**Enabled now, log first.** [owner, 2026-12-04, replacing an earlier feature-flag idea] There is no hidden flag. The
flight system ships enabled with what `Game.log` provides today (§3.1: armistice, jurisdiction, quantum target and
arrival, ship class, hangar request granted, crime stat raised). Everything that needs telemetry stays unavailable,
shown as such, until 5.0; that is acceptable. The telemetry connection is a setting, off by default, labelled as
needing 5.0. The reader keeps a dev-only recorder (`BCA_FLIGHT_RECORD`).

When 5.0 ships, a first session with the real game checks the open questions of §3 (door state, action replies,
enabling lines): record a capture and re-extract the schema from the 5.0 exe.

### 5.3 The reader (main process)

- A module under `src/main/telemetry/` with a pure decoding/normalising core under `src/core/telemetry/` so it can be
  unit-tested without Electron. [call]
- Client: BCA's own minimal gRPC-over-HTTP/2 client on `node:http2` (one server-streaming call), with `protobufjs` for
  decoding. `@grpc/grpc-js` is a devDependency used only by the fake game server and the tests. [call]
- Port: read from the `Game.log` line the log pipeline already sees; fall back to 2942. Connect when that line
  appears or on a 5 s retry while the game process is running; back off to 30 s after repeated failures; drop and
  retry when the stream ends. [call]
- Schema: vendored in the repo as described in slice 1 (own extraction from the exe, plus the MIT-licensed 5.0
  reconstruction). Never from the GPL or unlicensed reconstructions. The extraction script moves to `scripts/`. Decode with unknown fields ignored and every field optional. A
  missing section yields "unavailable" for the instruments that need it, never zero. [call]
- **Detecting a changed schema.** [call] The decoder keeps unknown fields. A message that BCA reads and that arrives
  with field numbers the vendored schema does not know is treated as changed: every reading taken from that message
  becomes unavailable and the status is `schema-mismatch`. This is per message, not whole-tab: an unchanged section
  keeps working. BCA also records the game build from `Game.log` and lists it in Settings next to the builds the
  schema was checked against, for information only; an unlisted build does not by itself disable anything. A key
  whose state comes from an unavailable reading follows §5.6 "state unavailable"; it is never treated as off.
- Normalising: one `TelemetryFrame` type owned by BCA, independent of the wire names, with `null` for unavailable.
  Sentinels (altitude in space) become `null`. Units are fixed in the type (m/s, m, degrees, 0..1). [call]
- Fan-out: the game sends about 14 frames/s on LIVE and 19 on 5.0 (§3). The main process keeps the latest frame and sends a trimmed frame to
  subscribed clients at **10 per second**, only to clients that have the FLIGHT tab open (a `telemetry.subscribe` /
  `telemetry.unsubscribe` client message). Discrete changes (warning state, key state, context) are sent at once.
  Telemetry frames travel as their own server message, not inside the state snapshot. [call]
- Record and replay: a dev-only switch records received frames to a JSON-lines file; a replay source feeds the same
  pipeline from such a file. Tests and UI development use replay fixtures. The recorder drops the aUEC balance
  (`actor.state.uec_balance`) and writes nothing for bytes that do not decode as a frame. A replayed recording therefore
  shows WALLET as 0 aUEC (proto3 reads the missing field as 0); dev-only. [call]
- Events: the game sends each event (spawn, dead, enter/leave seat, respawn, downed) in **one frame only**. The fan-out
  sends the latest frame at 10/s and normalising does not read events today; whoever first uses an event must latch it
  in main on receipt, never read it from the throttled frame. [call]
- Status: `off` (setting off), `waiting` (no service seen), `connected`, `schema-mismatch`, `error`. Shown as a
  small TELEMETRY chip beside LOG in the BCA menu (the top band is gone, module navigation 2026-12-06), in the BCA
  key's status dot, and in Settings. `connected` with no frames yet is normal before the player spawns (§3). [call]

### 5.4 Data used, by context

Ship (all optional; "5.0" means not expected on LIVE 4.10):

| Instrument | Field(s) |
|---|---|
| Speed, boost bar | `flight.instruments.speed`, `boost.reserves`, `boost.engaged` |
| Heading, altitude, above ground, vertical speed, G, peak G | `instruments.heading`, `altitude`, `radarAltitude`, `verticalSpeedIndicator`, `gMeter.current/max` |
| Warnings | `annunciators.{pwr,wpn,thr,shld,cool,qdrv,radr,prox,hit,misl}` |
| Status cells | `flight.state.isLanded`, `flight.state.gear`, `doors.openState`, `quantumTravel.state` (5.0), `location.armisticeZone` |
| Shields, hull | `shields.faces[]`, `shields.level`, `health` (5.0) |
| Fuel | `instruments.hydrogenFuel`, `quantumFuel` (5.0; LIVE never sends it, so it is unavailable there) |
| Power keys | `power.{shieldGenerators,engines,weapons}` and all three for ALL |
| Ship keys | `flight.state.gear`, `.vtol`, `doors.openState`, `doors.lockState`, `lightsEnabled` |
| Flight keys | `masterMode.mode` (5.0), `flight.settings.{ifcsCoupled,ifcsGSafe,ifcsProximityAssist,ifcsEsp}` |
| Quantum | `quantumTravel.{state,spoolRatio,calibrationRatio,destination,etaSeconds}` (5.0) |
| Ship identity | `vehicle.state.name`, `className` |

On foot: `actor.vitals.{health,oxygen,hunger,thirst,bodyTemperature,heartRate,intoxicationLevel}`,
`actor.environment.{externalTemperature,ambientRadiationRate,breathableAtmosphere}`, `actor.vitals.{gravity,pressure}`,
`actor.state.{locomotion,uecBalance,crimeStat}`, `location.{jurisdiction,armisticeZone}`.

Context: `actor.state.locomotion` (ON_FOOT, EVA, SEATED) and the presence of the vehicle section.

### 5.5 Context switching

- SHIP when `locomotion` is SEATED and a vehicle section is present; ON FOOT otherwise. A change must hold for **2 s**
  before the view switches, to ride out seat changes. [owner for the behaviour, call for the 2 s]
- The strip under the tabs shows SHIP and ON FOOT as two buttons; pressing one pins that context until the owner
  presses the lit one again (back to automatic). [call]
- No telemetry at all: the tab shows its panels with every reading unavailable and the connection state; it does not
  show simulated data. [call]

### 5.6 Actions

- **Setting, PC only, off by default:** *ALLOW BCA TO SEND ACTIONS TO THE GAME*. Tablets see it but cannot change
  it, like the other PC-only settings. With it off, or when `ListTriggerableActions` is unavailable (LIVE 4.10),
  every key still shows state but is drawn unavailable and does nothing. [call]
- On connect in 5.0, BCA calls `ListTriggerableActions` once and enables only the keys whose action names are in the
  reply. [call]
- A press travels `client → main (telemetry.action {id})`. Main maps the key id to the action name; clients never
  send action names. Main refuses anything not in its own key table, so `v_self_destruct` cannot be sent even by a
  modified client. [call]
- Explicit over toggle: where the game offers `set on` / `set off` (or deploy / retract, open / close, lock /
  unlock), main sends the explicit one opposite to the current reported state. Where only a toggle exists
  (`v_ifcs_toggle_esp`, `v_toggle_qdrive_engagement`) it sends the toggle once. [owner agreed in conversation]
- One action in flight per key: a key is **pending** (amber) from the press until telemetry reports the new state or
  3 s pass; presses on a pending key are ignored; main also spaces actions at least 250 ms apart. On timeout or a
  refusal status the key returns to the reported state. Actions are never retried. [call]
- Guarded keys (EJECT, EXIT): the client sends the action only after a 2 s hold; main accepts them only from the PC
  window. [owner for the hold; call for PC-only, following Citadel]
- Every action and its result goes to an in-memory log of the last 200 entries, readable from Settings. Nothing about
  it is drawn on the HUD. [owner]

Key table (id → state field → action):

| Group | Key | Action(s) |
|---|---|---|
| Power | ALL | `v_power_set_on` / `v_power_set_off` |
| Power | SHLD, THR, WPN | `v_power_set_shields_on/off`, `v_power_set_thrusters_on/off`, `v_power_set_weapons_on/off` |
| Power | Flight ready (button) | `v_flightready` |
| Ship | GEAR, VTOL | `v_deploy_/v_retract_landing_system`, `v_vtol_on/off` |
| Ship | DOORS, LOCKS | `v_open_/v_close_all_doors`, `v_lock_/v_unlock_all_doors` |
| Ship | LIGHTS | `v_lights_on/off` |
| Flight | NAV / SCM | `v_master_mode_set_nav`, `v_master_mode_set_scm` |
| Flight | DCPL, G-SAFE, PROX | `v_ifcs_vector_decoupling_on/off`, `v_ifcs_gsafe_on/off`, `v_ifcs_proximity_assist_on/off` |
| Flight | ESP | `v_ifcs_toggle_esp` |
| Requests | ATC, Docking, Hail | `v_atc_request`, `v_toggle_docking_request`, `v_target_hail` |
| Radar | Ping | `v_invoke_ping` (with `hold_ms` when held) |
| Quantum | ENGAGE | `v_toggle_qdrive_engagement` |
| Guarded | EJECT, EXIT | `v_eject`, `v_emergency_exit` |
| On foot | 20 emotes | `emote_<name>` |

**State unavailable.** [owner, 2026-12-05, replacing the request-button forms of R10 / R13] A key never guesses, and
it never changes form: every key stays the prototype's single keycap (icon, legend, lamp bar, in both skins). When
the reading behind a key is unavailable (not sent by this build, changed schema, stream down):

- a state key (ALL, SHLD, THR, WPN, GEAR, VTOL, DOORS, LOCKS, LIGHTS, DCPL, G-SAFE, PROX, ESP) shows its off look,
  lamp off, with its legend a little dimmer than a normal off key (`data-s="na"`), and is inert: disabled, no press
  motion, no sound, because BCA cannot know which explicit action the owner means. Disabled, it keeps the full
  keycap look otherwise (D5);
- the NAV / SCM rocker shows both halves unlit, as in the prototype; each half still sends its own explicit action
  when actions are allowed and available (it is already a two-sided key);
- ENGAGE without quantum data is the prototype's ENGAGE key in its off look (`data-s="na"`), inert; the spool and
  calibration bars are unavailable;
- ALL follows its three members: if any is unavailable it is unavailable too.

Main's action gate is unchanged: it already refuses a press of a state-bearing control that carries no half.

Per §3.1 this applies, as far as is known, to NAV / SCM and ENGAGE on LIVE only, and to DOORS / LOCKS if the game
turns out not to fill the door fields. In 5.0 every key has a state field. The same component serves every key, so
this is a property of the key, not a set of special cases.

**Guarding.** [owner, via prototype] Only EJECT and EXIT are guarded and PC-only. Power off, doors open and locks
unlock are one tap from any paired device once the setting is on; the owner approved the deck that way. The "hard to
undo" marks in the catalogue are the designer's notes and do not add guards.

### 5.7 Ship speeds

- Add `scm`, `boost`, `max` (m/s) to the ship reference data, fetched at build/data-refresh time, not at runtime.
  Source to be chosen in the slice after checking terms: the Wiki API first, FleetYards second. [call] Chosen in
  slice 3: the Star Citizen Wiki API index, alone (R19, §5.2).
- Match the game's `vehicle.state.className` / `name` to the reference ship; when the FLIGHT tab identifies the ship,
  it may also offer to set BCA's ship (not automatic in this project). [call]
- No match: the dial shows the number and unit with no scale, limit line or band. No auto-ranging. [owner raised the
  concern; call for the fallback]
- **Master mode not reported** (LIVE 4.10.3 has no `master_mode`, verified in §3). [owner, 2026-12-06: "pode usar o
  sinal do QDRV na escala"] The dial's scale takes its mode, in this order:
  1. the master mode the game reports (5.0);
  2. else, when the ship's warnings are present, the QDRV annunciator: `off` → SCM; any other known state (nominal,
     minor, major and their flashing forms) → NAV. An unavailable QDRV lamp (unspecified or unknown value) says
     nothing. A change between these is immediate (no hold); the scale still cross-fades. Community finding:
     SpartanWolf observed on 4.10.3 that NAV turns the shields off and QDRV NOMINAL and SCM reverses it, and
     pinadesign infers NAV from the `qdrv` annunciator not being OFF/UNSPECIFIED
     (.superpowers/sdd/sc-telemetry-research.md);
  3. else (no warnings) the speed, with hysteresis: the NAV scale when speed stays above the boosted speed for 1 s,
     back to the SCM scale when speed stays below the SCM speed for 2 s.

  The scale therefore still changes only at a mode change, never continuously. This rule is for the dial's scale
  only: the NAV / SCM key itself shows no lit half without a reported mode (state unavailable, §5.6).

## 6. Ship screen

Layout at 1280×800, top to bottom, as in the prototype: the app's top band; a strip with NEXT STOP and the context
buttons; an instrument row; a key row; a bottom row. [owner, via prototype]

### 6.1 Rules that apply everywhere

- **Colour.** On keys: green = on, dark = off, amber only while pending. Warnings keep the game's colours: amber =
  minor, red = major. Status cells light green. Cyan appears only on pointers and as the brief flash of a sent
  request. [owner]
- **Three families that must not look alike.** *Keys* (square, raised, press to flip). *Buttons* (round, raised
  metal, press to send once). *Cells* (square, flush in one frame, read-only). [owner]
- **No instruction text.** Panels carry names and values only. [owner]
- **Framing.** Every reading sits in a recessed window with its name printed above; every bar is a segmented meter in
  a recessed slot with a tick scale. [owner]
- **One key size and one baseline** across the key row; group titles top-left of each panel. [owner]

### 6.2 Instrument row

- **Speed.** Round dial, 270° sweep, needle (Keycaps) or pointer with central number (Tiles). Red line at the SCM
  speed, blue band from SCM to boosted speed; in NAV the scale runs to the maximum speed with the line there. Scale
  ends at a round number above the top value. The scale is rebuilt only when the ship or the master mode changes,
  with a short cross-fade; the needle eases to its value. Boost reserve is a segmented meter under the dial, no
  number. [owner]
- **Heading · altitude.** Heading tape with a boxed readout. Altitude as a narrow vertical tape that fades at its
  ends, ground level drawn in amber (altitude minus radar altitude). Beside it, four windows: Above ground, Vertical
  speed, G load, Peak G. [owner]
- **Warnings · status.** One 8×2 matrix of square cells: the ten warnings, a gap, then LANDED, GEAR DOWN, DOORS OPEN,
  QT ACTIVE, ARMISTICE. A cell is dark when normal, dimmer still when the system is off, and the whole cell lights
  when active. A newly lit warning flashes four times then holds; the game's own FLASHING states keep flashing. A
  status cell blooms once. [owner]
- **Shields · hull · fuel.** A large shield ring around a top-down ship glyph (faces in the game's order, a face
  under 50% in amber), with Hull as the leading meter and Hydrogen and Quantum as two smaller meters (amber under
  25%, red under 10%). [owner]

### 6.3 Key row

- **Power:** ALL, SHLD, THR, WPN keys and the Flight ready start button at the right. A yellow bus line runs under
  the keys from ALL to the other three. ALL is lit only when all three are on; pressing ALL switches the three.
  Flight ready is a round raised button with a muted yellow face and the neutral collar. [owner]
- **Ship:** GEAR, VTOL, DOORS, LOCKS, LIGHTS. [owner]
- **Flight:** master mode as one double-width two-sided key (NAV left, SCM right; the active half is sunk and lit,
  NAV in cyan, SCM in green), then DCPL, G-SAFE, PROX, ESP. [owner]

### 6.4 Bottom row

- **Requests:** ATC, Docking, Hail. Neutral raised round buttons; only the round button is pressable, not its label;
  a ring leaves the button and its face flashes cyan when sent. [owner]
- **Radar:** Ping, the same button with a muted green face. A tap sends one ping; a hold sends `hold_ms` equal to the
  held time, capped at 2 s. [owner for the look; call for the hold mapping, unverified]
- **Quantum:** Destination window, Spool and Calib bars, and a wide ENGAGE key. Dark outside NAV; amber and pulsing
  while spooling or calibrating; green when both are full; while travelling it shows the time left in cyan and QT
  ACTIVE lights; then Cooldown. ENGAGE sends only when green. [owner]
- **Guarded:** EJECT and EXIT, small red striped keys, 2 s hold with a fill bar. [owner] Each sits under a hinged
  guard cover that must be lifted first (§9, physicality pass). [owner, 2026-12-07]

## 7. On-foot screen

Same grid. [owner, via prototype]

- **Health:** a ring gauge with the percentage, and the pulse as a running trace whose speed follows the heart rate.
- **Body:** Oxygen (leading), Food, Water, Sobriety as meters; Body temp and Wallet as windows.
- **Warnings · status:** a 6×2 matrix: EVA, ARMISTICE, NO AIR, RADIATION, TOO HOT, TOO COLD, LOW OXYGEN, HUNGRY,
  THIRSTY, DRUNK, WANTED, DOWNED. Most are derived by BCA from thresholds on the readings; thresholds are the
  builder's to set and list in the plan. [owner for the cells, call for thresholds]
- **Outside:** Temperature, Gravity, Pressure, Radiation, Air, Jurisdiction as windows.
- **Emotes:** twenty round buttons in four groups of five, on one column grid:
  Greetings (Wave, Greet, Salute, Bow, Whistle), Signals (Agree, Disagree, Come, Wait, Point), Reactions (Cheer,
  Clap, Laugh, Cry, Gasp), Fun (Dance, Flex, Sit, Sleep, Taunt). Icons as in the prototype. [owner]

## 8. Skins

- One component tree; the skin is a `data-skin` attribute on the tab root and a block of CSS per skin. No component
  branches on the skin except to show or hide an icon or needle. [call]
- **Keycaps** (default): raised dark keys whose legend glows; panels as gunmetal plates with one screw; recessed
  black wells. Built from CSS gradients and shadows on ordinary buttons, as in the prototype. No raster assets are
  required; a brushed-metal texture may be added later. [owner]
- **Tiles:** flat chamfered panels, keys with an icon, a label and a lamp bar. [owner]
- A setting, stored with the other settings and shared by all clients: *FLIGHT SKIN: KEYCAPS / TILES*. [call]
- The prototype's CSS is the starting point and should be ported, not re-imagined; a visual check against the
  prototype at 1280×800 in both skins is part of the slice's acceptance. [owner's stated concern]

## 9. Sound and motion

- Sounds, chosen by the owner by ear: key press = `click1` (Kenney UI Audio, CC0, trimmed); key release = silent;
  confirmed by the game = synthesised relay; request button = synthesised soft tone; new warning = synthesised low
  two-note chime. The synthesised ones use the Web Audio recipes in the prototype. [owner]
- **Where it plays:** main tells the PC window to play the sound for every accepted press and every new warning,
  whichever client caused it. A tablet plays nothing by default; a per-client setting can turn local sound on.
  [owner for PC playback, call for the tablet default]
- One setting: *FLIGHT SOUNDS: ON / OFF*. [call]
- Motion as in the prototype: keys sink while held; pending pulses amber; the legend fades to its new state with a
  short bloom; request buttons emit a ring; dial scale cross-fades. All of it is disabled under
  `prefers-reduced-motion`. [owner]
- **Physicality pass.** [owner, 2026-12-07, "option A": the feel of ship hardware on the approved layout and look,
  nothing else changes; inspiration only, no art copied] Four additions, and no other new visual form:
  - *Travel.* Every pressable control (keycaps, rocker halves, ENGAGE, request, FLIGHT READY, PING and emote buttons)
    sinks about 2 px with a deeper inner shadow while the pointer, or Enter / Space, is down, and springs back on
    release (about 80 ms). A disabled or unknown control never travels.
  - *Guard cover.* A striped red/amber lid hinged on the top edge of EJECT and of EXIT, drawn exactly over the key.
    A tap on it (or Enter / Space) lifts it in about 150 ms and only then is the key reachable; the 2 s hold then
    sends as before. It closes by itself 5 s after it is lifted unless a hold is running, after a press is sent, when
    the window loses focus or is hidden, and when the key becomes disabled or pending; it cannot be lifted then (so
    never on a tablet). Its name is "Lift the EJECT guard" (or EXIT) and it reports its state (`aria-expanded`). It
    only adds a step: the hold, its cancels, the PC-only rule and main's gate are unchanged.
  - *Glass.* The Keycaps display windows (readout windows, wells, the matrices, the shield ring) and the two dial
    faces carry faint horizontal scanlines (under 4% opacity) and a slight inner vignette, still. Tiles stays flat.
  - *LED blink.* The pending pulses are stepped (two states, like an LED) instead of smooth fades, at the same
    periods; alarms already stepped.
  Under `prefers-reduced-motion` travel and the cover's hinge are instant and the blinking is off, as above.

## 10. Settings added

Under a new **FLIGHT** section: telemetry on/off and connection state with the enabling instructions for the detected
channel (§4); ALLOW BCA TO SEND ACTIONS (PC only, §5.6); skin; sounds; the action log viewer. [call]

## 11. Left to the builder

- File layout inside `src/main/telemetry/`, `src/core/telemetry/` and `src/client/screens/` / `components/flight/`.
- The exact wire shape of the trimmed frame and the new protocol messages, following `src/shared/protocol.ts`.
- How instruments update without re-rendering React ten times a second (the prototype writes to SVG nodes directly).
- Thresholds for the derived on-foot cells, and the amber/red limits where this document gives none.
- Test fixtures: recorded or hand-written frames for each context and for a schema with missing sections.
- Responsive behaviour below 1280 px wide (the prototype scales the whole stage; a phone layout is not designed).
