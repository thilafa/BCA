# Flight Slice 4: Actions Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The FLIGHT tab's keys and buttons send their game actions when the owner presses them — only with the PC-only setting on, only actions the game lists, never twice, never `v_self_destruct` — with the pending/confirm feedback, the guarded 2 s hold, sound on the PC and an action log in Settings.

**Architecture:** A pure action table in `src/core/flight/actions.ts` maps each control id (never an action name) to its game action(s). The main process owns an action gate (`src/main/telemetry/actionGate.ts`) that checks the setting, the game's list of triggerable actions, the control table, guarding, pending and spacing, then calls `TriggerGameAction` through a unary gRPC call on BCA's own `node:http2` client, logs the result and tells the PC window which sound to play. Clients send `flight.action { id, half?, holdMs? }` and draw availability and pending from the `FlightView`.

**Tech Stack:** Electron main (`node:http2`, `protobufjs`), React, TypeScript, Web Audio, Vitest, the fake game server (`scripts/fake-game-server.mjs`, which already implements both action RPCs with every status).

**Spec:** `docs/superpowers/specs/2026-12-04-flight-hud-design.md` — read §2 (anti-goals), §4, §5.2 (slice 4), §5.6 in full, §6.3–§6.4, §9 and §10 before any task. Prototype interactions (press motion, pending, ring, guarded hold, ping charge, sound recipes): `docs/design/flight-hud/prototype.html` script lines 523–712 — never read lines 540 or 545 whole; to extract one sound, grep line 545 for its key only.

## Global Constraints

- **Anti-goals (§2), each pinned by a test:** BCA never sends an action the owner did not press, never sends one twice, and `v_self_destruct` is unreachable from any screen or message.
- **Setting `ALLOW BCA TO SEND ACTIONS TO THE GAME`: off by default, PC only** (`FLIGHT_LOCAL_ONLY` for LAN patches). Off, or with `ListTriggerableActions` unavailable (LIVE 4.10 answers UNIMPLEMENTED): every key shows state, is drawn unavailable and nothing is sent.
- **Clients never send action names.** `flight.action` carries a control id from the closed table, an optional half (`on`/`off`, or `nav`/`scm`) and an optional `holdMs`. Main refuses any id not in its table.
- **Explicit over toggle (§5.6):** with a known state, main sends the explicit action opposite to the reported state; with an unknown state the pressed half chooses; `v_ifcs_toggle_esp` and `v_toggle_qdrive_engagement` are sent once as toggles.
- **One action in flight per control:** pending from the press until telemetry reports the new state or **3 s**; presses on a pending control are ignored; main spaces actions at least **250 ms** apart (FIFO, at most 4 waiting, more are refused); never retried. On timeout or a refusal status the control returns to the reported state.
- **Guarded (EJECT, EXIT):** sent only after a **2 s** hold on the client, accepted by main only from the PC window.
- **Ping:** tap sends once without `hold_ms`; a hold sends `hold_ms` = held time, capped at **2000**.
- **ENGAGE** sends only when the quantum key is green (ready) or when its state is unavailable (single request form, §5.6).
- **ListTriggerableActions** is called once per telemetry connection; only listed actions enable their controls.
- **Action log:** the last **200** entries in memory (time, control, action, result, PC or LAN), readable in Settings; nothing about it on the HUD.
- **Sound (§9):** key press `click1` (Kenney UI Audio, CC0 — add to THIRD_PARTY_NOTICES.md), release silent, confirmed = synth relay, request = synth soft, new warning = synth chime (recipes in the prototype). Main tells the PC window to play for every accepted press and every new warning, whichever client caused it; a tablet plays nothing unless its own per-device switch is on. Setting `FLIGHT SOUNDS: ON / OFF` (shared, default on).
- **README** "read-only toward the game" statement is rewritten: BCA reads, and sends only the actions the owner presses, only when the setting is on (§4).
- Motion as in the prototype (keys sink while held, pending pulses amber, request ring and cyan flash), off under `prefers-reduced-motion`.
- Do not start the Electron app; manual checks use the preview page and the fake game server, headless only. Tests reach this PC only.
- Each task ends with `npm run typecheck` and its tests green; the last task runs `npm test` and `npm run build`.
- Commits `feat(flight): …`, ending with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

1. **A double tap, or a tablet and the PC pressing together:** exactly one action is sent; the second press is ignored while pending. Pinned in Task 3.
2. **A modified or stale client** sends an unknown id, a guarded id from the LAN, an action name as id, or `self_destruct`: refused, logged, nothing sent. Pinned in Tasks 2 and 3.
3. **The stream drops or the setting is switched off while actions are pending or queued:** queued actions are dropped (not sent later), pending clears, keys return to unavailable. Pinned in Task 3.
4. **The game never confirms** (state field not sent, e.g. doors on 5.0 if unfilled): the key leaves pending after 3 s and is not retried. Pinned in Task 3.
5. **LIVE 4.10 or an old 5.0 without ListTriggerableActions:** no `TriggerGameAction` call is ever made; keys show state, drawn unavailable. Pinned in Tasks 1 and 3.

---

### Task 1: Unary gRPC call

**Files:** Create `src/main/telemetry/grpcUnary.ts`, `tests/main/grpcUnary.test.ts`. Read `src/main/telemetry/grpcStream.ts` (framing, timeouts, error mapping) and reuse its helpers rather than duplicating them (extract a shared helper if needed).

**Interfaces:**
- Produces: `callGrpcUnary(opts: { port: number; path: string; request: Uint8Array; timeoutMs?: number /* 2000 */ }): Promise<{ ok: true; response: Uint8Array } | { ok: false; error: 'refused' | 'timeout' | 'unimplemented' | 'protocol'; message: string }>` — `127.0.0.1` only; never throws.
- [ ] **Step 1: Failing tests** against the fake game server (`startFakeGame` from `scripts/fake-game-server.mjs`): ListTriggerableActions returns the default list (decode with `messageType('ListTriggerableActionsResponse')`); TriggerGameAction `v_lights_on` returns status OK and the server's `triggered` has it once; a `--live` fake answers `unimplemented`; a closed port gives `refused`; a server that never answers gives `timeout` within the bound.
- [ ] **Step 2–4:** run (FAIL), implement, run + typecheck (PASS).
- [ ] **Step 5: Commit** `feat(flight): unary gRPC call for the action RPCs`.

### Task 2: Control table (pure)

**Files:** Create `src/core/flight/actions.ts`, `tests/core/flight/actions.test.ts`; modify `src/shared/telemetry.ts` (ids).

**Interfaces:**
- Produces in `src/shared/telemetry.ts`: `CONTROL_IDS = [...KEY_IDS, 'mode', 'fltready', 'atc', 'dock', 'hail', 'ping', 'engage', 'eject', 'exit'] as const`, `type ControlId`, `type Half = 'on' | 'off' | 'nav' | 'scm'`.
- Produces in `actions.ts`:
  - `CONTROLS: Record<ControlId, Control>` where `Control = { kind: 'explicit'; on: string; off: string } | { kind: 'mode' } | { kind: 'toggle'; action: string } | { kind: 'request'; action: string; holdable?: true }` and `guarded?: true` for `eject`/`exit`. Values from spec §5.6's key table: ALL `v_power_set_on/off`; SHLD/THR/WPN `v_power_set_shields_on/off`, `…_thrusters_…`, `…_weapons_…`; GEAR `v_deploy_landing_system`/`v_retract_landing_system` (on = deploy); VTOL `v_vtol_on/off`; DOORS `v_open_all_doors`/`v_close_all_doors`; LOCKS `v_lock_all_doors`/`v_unlock_all_doors`; LIGHTS `v_lights_on/off`; DCPL `v_ifcs_vector_decoupling_on/off`; G-SAFE `v_ifcs_gsafe_on/off`; PROX `v_ifcs_proximity_assist_on/off`; ESP toggle `v_ifcs_toggle_esp`; mode `v_master_mode_set_nav` / `v_master_mode_set_scm`; fltready `v_flightready`; atc `v_atc_request`; dock `v_toggle_docking_request`; hail `v_target_hail`; ping `v_invoke_ping` (holdable); engage toggle `v_toggle_qdrive_engagement`; eject `v_eject` (guarded); exit `v_emergency_exit` (guarded).
  - `actionFor(id: string, state: Tri | 'nav' | 'scm' | null, half?: Half): string | null` — unknown id → null; explicit with known state → the opposite; explicit with null state → the half's action, null without a half; mode → the half (`nav`/`scm`), null without; toggle/request → its action. Half labels map: `on`↔`on` action (GEAR DOWN = `on`, DOORS OPEN = `on`, LOCKS LOCK = `on`).
  - `expectedState(id, action): Tri | 'nav' | 'scm' | null` — what telemetry should report after it (for leaving pending), null for toggles/requests.
  - `ALL_ACTIONS: ReadonlySet<string>` — every action name in the table.
- [ ] **Step 1: Failing tests:** each explicit key with state true/false/null+half; mode halves; `actionFor('self_destruct', …)`, `actionFor('v_lights_on', …)` and `actionFor('__proto__', …)` → null; no value in `ALL_ACTIONS` contains `self_destruct`; `CONTROLS` keys equal `CONTROL_IDS`; guarded only on eject/exit; only ping holdable.
- [ ] **Step 2–4**, **Step 5: Commit** `feat(flight): the closed table of controls and their game actions`.

### Task 3: The action gate (main)

**Files:** Create `src/main/telemetry/actionGate.ts`, `tests/main/actionGate.test.ts`; modify `src/shared/telemetry.ts` (`FlightView.actions`), `src/main/settings.ts`, `settingsController.ts`, `server.ts` (`localOnlyError` for `allowActions`), `src/shared/protocol.ts`, `src/main/index.ts`, client fixtures.

**Interfaces:**
- Settings: `PublicSettings.flight` gains `allowActions: boolean` (default false, PC only) and `sounds: boolean` (default true, any device).
- `FlightView.actions: { allowed: boolean; available: ControlId[]; pending: ControlId[] }` — `available` = controls whose action(s) are all in the game's list (explicit keys need both, mode needs both), empty while the setting is off or the list is unknown.
- `ClientMsg { type: 'flight.action'; requestId; id: string; half?: string; holdMs?: number }` → ack `ok` when accepted (queued or sent) or an error constant: `ACTIONS_OFF`, `ACTION_UNAVAILABLE`, `ACTION_PENDING`, `ACTION_GUARDED_LOCAL_ONLY`, `ACTION_QUEUE_FULL`, `ACTION_UNKNOWN` (exported from `protocol.ts`, UI copy in capitals).
- `ClientMsg { type: 'flight.actionLog'; requestId }` → `ServerMsg { type: 'flight.actionLog'; requestId; entries: ActionLogEntry[] }`, `ActionLogEntry = { at: string; id: ControlId; action: string; result: string; from: 'pc' | 'lan' }`.
- `ServerMsg { type: 'flight.sound'; sound: 'press' | 'confirm' | 'request' | 'warning' }` sent to local (PC) sockets only.
- `createActionGate(deps: { trigger(action: string, holdMs: number | null): Promise<string /* status name or error */>; listActions(): Promise<string[] | null>; now(); setTimer; clearTimer; onChange(): void; onSound(s): void }): { press(req: { id: string; half?: string; holdMs?: number; local: boolean }, allowed: boolean, frame: HudFrame | null): ActionError | null; connected(): Promise<void> /* calls listActions once */; disconnected(): void; frame(frame: HudFrame | null): void /* clears pending whose expected state arrived */; view(allowed: boolean): FlightView['actions']; log(): ActionLogEntry[] }`.
- Rules exactly as Global Constraints. `holdMs` honoured only for ping (capped 2000), dropped otherwise. Status names are the proto enum names without prefix (`OK`, `RATE_LIMITED`, …). A press `onSound('press')`; an OK reply on a request/toggle control `onSound('request')`; a pending cleared by telemetry `onSound('confirm')`. New warnings: in `index.ts`, compare each frame's warnings with the previous ones; a warning going from `nominal`/`off` to `minor`/`major` (or their flashing forms) sends `onSound('warning')` once.
- [ ] **Step 1: Failing tests** (fake timers, fake trigger): setting off → `ACTIONS_OFF`, no trigger; list null → `ACTION_UNAVAILABLE`, no trigger ever (Review Focus 5); unknown id / action-name id / `self_destruct` → `ACTION_UNKNOWN` (Review Focus 2); eject from LAN → `ACTION_GUARDED_LOCAL_ONLY`; gear known retracted → `v_deploy_landing_system` once; second press while pending → `ACTION_PENDING`, still one trigger (Review Focus 1); telemetry reports deployed → pending cleared, `confirm` sound; no confirmation → pending cleared at 3 s, no retry (Review Focus 4); two different keys 100 ms apart → second sent at 250 ms; fifth queued → `ACTION_QUEUE_FULL`; `disconnected()` with a queued action → it is never sent, pending cleared (Review Focus 3); refusal status → pending cleared at once, logged; log keeps 200 entries; ping hold 3500 → `hold_ms` 2000, tap → null; lights hold → `hold_ms` null. Server tests: LAN patch `allowActions` refused; `flight.action` routed with `local` set from the socket; `flight.sound` reaches only local sockets; `flight.actionLog` answers.
- [ ] **Step 2–4.** In `index.ts`: `connected()` when the telemetry status becomes `connected`, `disconnected()` when it leaves it; the setting turning off also calls `disconnected()`-like clearing; `trigger` encodes `TriggerGameActionRequest` and calls `callGrpcUnary` on the reader's current port.
- [ ] **Step 5: Commit** `feat(flight): the action gate`.

### Task 4: Pressable controls in the HUD

**Files:** Modify `src/client/components/flight/Key.tsx`, `MasterModeKey.tsx`, `PowerPanel.tsx`, `RoundButton.tsx`, `QuantumPanel.tsx`, `GuardedKeys.tsx`, `ShipView.tsx`, `src/client/connection.ts` (`flightAction(id, half?, holdMs?)`), `src/client/flight.css` (only the press/pending/ring/guarded rules not yet active); tests `tests/client/flightActions.test.tsx`.

**Interfaces:**
- A control is enabled when `flight.actions.allowed` and `available` includes its id (and, for ENGAGE, the quantum key is green or in its unavailable form; for guarded, only on the PC — `useBca().local`). Otherwise it stays as slice 2 drew it (D5).
- Pending ids from `flight.actions.pending` draw the key amber and pulsing (prototype `.pend`), and ignore presses.
- Press motion: keys sink while held (`.down`), request buttons emit the ring and cyan flash on an accepted send (prototype `.sent`), guarded keys fill over 2 s and send on completion, release before 2 s cancels; ping tap vs hold charge (prototype `charging`/`strong`).
- Every press calls `flightAction(controlId, half?, holdMs?)` — never an action name.
- [ ] **Step 1: Failing tests:** allowed+available → GEAR enabled, click sends `flight.action {id:'gear'}` once; split GEAR half `DOWN` sends `{id:'gear', half:'on'}`; NAV half sends `{id:'mode', half:'nav'}`; not allowed → disabled, nothing sent; pending id → amber, click ignored; eject: tablet disabled; PC hold 1999 ms sends nothing, 2000 ms sends once; ping tap → no holdMs, 800 ms hold → holdMs 800; ENGAGE in amber state → disabled.
- [ ] **Step 2–4**, **Step 5: Commit** `feat(flight): keys and buttons send their actions`.

### Task 5: Sound

**Files:** Create `src/client/flight/sound.ts`, `src/client/public/sounds/click1.wav` (decoded from the prototype's `SFX.click1` base64, grep line 545 for `"click1":"` only), `tests/client/flightSound.test.ts`; modify `src/client/connection.ts` (handle `flight.sound`), `SettingsScreen.tsx` (FLIGHT SOUNDS shared toggle; LOCAL SOUND per-device switch on tablets stored in `localStorage` with try/catch), `THIRD_PARTY_NOTICES.md` (Kenney UI Audio, CC0).

**Interfaces:**
- `createFlightSound(audioContextFactory?): { play(s: 'press' | 'confirm' | 'request' | 'warning'): void }` — `press` plays the sample, the others the prototype's `SYN.relay`, `SYN.soft`, `SYN.chime` recipes; fails silently without Web Audio.
- The PC window plays every `flight.sound` when FLIGHT SOUNDS is on; a tablet ignores them unless its LOCAL SOUND switch is on, in which case it plays its own presses locally.
- [ ] **Step 1: Failing tests** with a fake AudioContext: `press` decodes and starts a buffer source; `warning` creates oscillators; sounds off → nothing; tablet without local sound → nothing; no AudioContext → no throw.
- [ ] **Step 2–4**, **Step 5: Commit** `feat(flight): sounds on the PC`.

### Task 6: Settings: allow actions and the action log

**Files:** Modify `src/client/screens/SettingsScreen.tsx` (FlightSection), `src/client/connection.ts` (`actionLog()` request), `src/client/help/helpText.ts` if tips are required; tests in `tests/client/settingsFlight.test.tsx`.
- `ALLOW BCA TO SEND ACTIONS TO THE GAME` toggle (PC only, with the CHANGE ON THE PC note like telemetry), `FLIGHT SOUNDS` toggle, and an `ACTION LOG` list (newest first, time · control · action · result · PC/LAN) refreshed when the section opens and by a REFRESH button.
- [ ] Tests: default off; tablet sees it disabled; toggling calls `updateSettings({ flight: { allowActions: true } })`; log renders entries from a fake `actionLog()`.
- [ ] **Commit** `feat(flight): settings to allow actions and read the action log`.

### Task 7: End to end, README and spec

**Files:** Create `tests/main/flightActions.e2e.test.ts`; modify `README.md`, the spec (§5.2 slice 4 built, calls recorded), `scripts/flight-preview/*` (allowed/pending/available query switches).
- [ ] **Step 1:** End-to-end test with the real gate, the real unary call and the fake game server: setting on, telemetry connected (fake stream), press GEAR → the fake's `triggered` has exactly `v_deploy_landing_system` once; with `--live` fake → no `TriggerGameAction` received at all; setting off → nothing.
- [ ] **Step 2:** README: rewrite the read-only statement (§4) and describe the setting, the guarded keys and the action log. Spec §5.2 slice 4 "built, awaiting the owner's approval".
- [ ] **Step 3:** Preview screenshots (headless) of keys enabled, one pending, guarded filling, both skins; compare with the prototype.
- [ ] **Step 4:** `npm test`, `npm run typecheck`, `npm run build`.
- [ ] **Commit** `docs(flight): actions in the README and spec`.
