# BCA — Beskar Cargo Assistant: Design

Date: 2026-11-26 · Status: draft for approval

Companion documents:
[prior-art research](../../research/2026-11-26-prior-art.md) ·
[visual direction](../../design/visual-direction.md) ·
[open topics](../../design/open-topics.md) ·
round-1 mockups in `docs/design/mockups/round-1/`.

Marking convention: **[decided]** = chosen by the owner in conversation; **[proposal]** = the
designer's call, open to correction; **[builder]** = left to the builder.

---

## 1. Intent

BCA is a personal Star Citizen hauling assistant. The owner stacks up to ~10 hauling
contracts per run and needs to:

1. get the best **delivery route** across all of them (the main value),
2. get a **load distribution** for the ship's hold that respects that route,
3. keep a live **manifest** of where every box is, so at each stop it is obvious what to pull
   out — shown in a **3D hold view**.

**Why it exists:** existing tools (SuperCargo, CargoVector) cover this, but when they capture
a contract wrong or a cargo amount needs changing, the correction flow is awkward and the plan
does not simply recalculate. The owner cannot fix those tools. BCA is a codebase we control.

**Who uses it:** first the owner, single player, on Windows, with a tablet as a second screen
beside the keyboard while playing. Later, possibly **other members of the owner's
organization**, each running their own install with their own settings and their own AI
provider credentials. [decided]

## 2. Goals, non-goals, anti-goals

### Goals (v1)
- **G1 — Correct in place, recalculate instantly.** Any value on screen (contract fields, SCU
  picked up, box sizes, destinations, stop order) can be edited where it is shown. Route, hold
  plan and manifest recalculate immediately, with an **impact preview** before applying
  significant edits (see mockup 4). [decided]
- **G2 — Route first, as a continuous delivery cycle.** The owner works in cycles: takes a
  batch of contracts, keeps accepting more along the way, delivers continuously. The route is
  a **rolling plan** re-solved from the current state (where I am, what is aboard, what is
  active) every time something changes, always answering "what is the best next stop?".
  It minimizes travel and **number of stops**, keeps the hold well used, respects capacity and
  pickup-before-delivery, and shows whether each stop has an **external freight elevator**.
  Manual reordering by drag overrides it. [decided]
- **G3 — Hold plan + 3D unload view.** Boxes placed so each stop's cargo is reachable without
  digging; the stop view highlights this stop's boxes in unload order. [decided]
- **G4 — Automatic capture.** Contracts tracked from `Game.log`; missing fields (max box size,
  reward) filled by reading the contract screen. [decided]
- **G5 — Tablet as a first-class screen.** Same UI on the desktop window and a tablet browser
  on the same Wi-Fi; edits on either appear on both. [decided]

### Non-goals (v1)
- Planner mode (choosing which offered contracts to accept), crew/multiplayer sharing, run
  history and earnings analytics, the in-game overlay, the 5.0 telemetry API, Linux/macOS,
  trade/mining/other gameplay loops. Planner mode, overlay and telemetry are wanted later
  (§9). [proposal for the cut; "later" for those three is decided]

### Anti-goals (failure even if it technically works)
- **Silent wrong data.** Anything read with doubt (log mismatch, low-confidence screen read,
  unmatched location name) must be visibly flagged (amber), never silently accepted.
- **Edits that need navigation.** If fixing a number means leaving the current screen or a
  multi-step modal flow, it failed G1.
- **A second-class tablet.** The tablet must not be a reduced or lagging mirror.
- **Touching the game.** No injection, memory reading, input automation, or game file
  modification. Read-only: log file, screen capture, (later) the game's own local API.

## 3. Constraints

- **Platform:** Windows 11, Star Citizen LIVE (also PTU/EPTU channels). Screen capture and
  the future overlay require the game in **borderless windowed** mode; exclusive fullscreen
  returns black frames.
- **Language:** all code, UI text, docs, commits in English. [decided]
- **Distribution:** private GitHub repo `thilafa/BCA`; personal use first, with possible
  distribution to organization members later — so nothing user-specific (paths, keys, ship)
  is hard-coded, and a fresh install must be configurable from Settings alone. Windows
  installer (unsigned is acceptable). [decided: org distribution possible; proposal: installer]
- **Auto-update** [decided]: the app updates itself from GitHub Releases
  (electron-updater). The owner has agreed to make the repository public when needed for
  this; before that happens, confirm the history holds no secrets or personal data
  (raw logs, keys, player names). Reference data refreshes at runtime without an app
  update (bundled snapshot + refresh from our repo's data files and public upstream sources,
  subject to their terms).
- **Real data available:** the owner's machine has a LIVE install with the current `Game.log`
  and 129 `logbackups` files, 69 of which contain hauling objectives. These are the source
  for parser fixtures (anonymize player names/IDs before committing any fixture). No
  contract-screen captures exist yet; the first build that captures should store them so the
  reader evaluation set (§6.4) grows from real play.
- **Licensing:** SuperCargo is MIT — code we port keeps attribution in
  `THIRD_PARTY_NOTICES.md`. Reference data comes from third parties (UEXcorp, sc-cargo.space,
  Ratjack, scunpacked); the builder must check each source's terms before bundling or syncing
  its data. [proposal]
- **Network:** the app works fully offline except the AI reader (falls back to local OCR) and
  data refresh.
- **Privacy:** no usage telemetry is sent anywhere (SuperCargo sends anonymous pings; BCA
  does not). Only the cropped contract image goes to the AI provider, and only when a read is
  triggered. [proposal]

## 4. Approaches considered

### 4.1 Application architecture [decided: B]
- **A. Local Node service + web app.** Lightest; overlay, hotkeys and screen capture would
  each need extra pieces.
- **B. Electron app that also serves the UI on the LAN.** Installer, auto-update, tray,
  global hotkeys, `desktopCapturer` and a future overlay window come built in. Costs ~100–150
  MB install, ~200–300 MB RAM. **Chosen**, with the rule that the desktop window talks to the
  core through the **same WebSocket API** as the tablet, so no client is privileged.
- **C. Cloud-hosted web app + local agent.** Works anywhere but adds accounts and a backend for
  a single user. Rejected.

### 4.2 Screen reading [decided: C primary + A fallback]
- **A. PaddleOCR (PP-OCR) via ONNX, local** — free, offline, much stronger than Tesseract on
  stylized UI text; still needs a text-to-field parser.
- **B. Windows built-in OCR** — free; Windows-only; Electron integration unverified.
- **C. Vision LLM (Claude)** — returns structured fields directly; tolerant of layout
  changes; needs internet + API key; ~1–3 s; estimated $0.0003 (Haiku 5.5) to $0.012 (Opus
  5.5) per scan.
- **D. Train our own model (SuperCargo approach)** — highest effort, least benefit.
- **Chosen:** C as primary, A as the always-available baseline, behind one `Reader` interface.
  C's provider (Claude by default, OpenAI/Codex as alternative) is a user setting. Model choice
  after measurement (§6.4).

### 4.3 Route optimization engine [proposal: deterministic solver; AI not in the loop]
- **A. Deterministic solver in the app.** The problem is a capacitated pickup-and-delivery
  route with at most ~10 contracts (≈ 20–30 stops). That size is solvable exactly in
  milliseconds with dynamic programming over capacity-feasible states, with local search
  (or-opt / 2-opt) as a fallback past the exact limit. SuperCargo already does exactly this
  (`src/shared/route.ts`: Held-Karp exact search up to 30 nodes, greedy seed + local search
  heuristic, multi-pass mode, and a "fewer stops beats distance" merge pass). Fast enough to
  re-solve on every edit, free, offline, and provably consistent. **Recommended.**
- **B. Ask an LLM for the order.** Slower (seconds), costs per call, needs internet, and
  language models are unreliable at exact combinatorial optimization — it would need the
  deterministic checker anyway to catch infeasible answers. Rejected for routing.
- **C. Hybrid later.** If a judgment-heavy question appears that a formula cannot capture
  (e.g. explaining trade-offs in Planner mode, §9), AI can comment on solver output. Not v1.

### 4.4 Starting point [proposal: new repo, port selectively]
- **Fork SuperCargo:** fastest start, but inherits its structure (a 3.5k-line grid page,
  Supabase dependency, telemetry, OCR stack) that we would mostly rewrite.
- **New repo, port selected modules with attribution:** **recommended.** Port and adapt the
  log tail/parser patterns, install detection, ship/location/commodity datasets and their
  generator scripts, and use the route/packing/hold logic (`src/shared/route.ts`, `packer.ts`,
  `hold.ts`, `walkPack.ts`, `cargoGrids.ts`) as the starting reference.
- **Pure scratch:** discards solved problems (log rotation, grid geometry). Rejected.

## 5. System overview

```
                 ┌──────────────────── Electron main process ─────────────────────┐
 Game.log ──────►│ LogWatcher ─► LogParser ─┐                                      │
 Screen (hotkey)►│ Capture ─► Reader (AI | PaddleOCR) ─┐                           │
                 │                          ▼          ▼                           │
                 │                 Command bus ─► Store (authoritative state)      │
                 │                                   │                             │
                 │                          Planner (route + hold), pure functions │
                 │                                   │                             │
                 │                 WebSocket/HTTP server (localhost + opt. LAN)    │
                 └────────────────────────┬──────────────────────┬────────────────┘
                                          │                      │
                              Desktop window (renderer)     Tablet browser
                              — same web client, same API —
```

- **Store** is the single source of truth: active contracts, objectives, boxes, ship, stop
  order overrides, per-box physical status. Persisted locally and restored on restart.
- **Every change is a command** (from log, reader, or a user edit). Commands are validated,
  applied, persisted, and broadcast as a new state snapshot (or patch) to all clients.
  This gives undo and makes the impact preview a dry run: apply the command to a copy, run the
  planner, diff the results. [proposal]
- **Planner** is pure, deterministic code shared by core and tests: input = state, output =
  stop order + per-stop pick/drop lists + box placements + per-stop unload order.
- **Clients** are one web app (React) that renders state and sends commands; no client-side
  business logic beyond presentation.

## 6. Components

### 6.1 Log ingestion
- Auto-detect the install and channel (port SuperCargo's `installDetect.ts`); allow a manual
  path.
- Tail `Game.log` with rotation handling; parse contract accepted, objectives ("Deliver N/M SCU
  of X to Y"), end/complete/abandon, awarded amount, shared/joined/left, and marker positions
  (patterns in SuperCargo `logParser.ts`).
- **Resync:** a user action re-reads the whole current log and reconciles with stored state
  (does not wipe user edits; conflicts are flagged). [decided: must be forceable]
- **Parser resilience:** when a line that looks like a contract event fails to parse, record
  it and surface a warning instead of dropping it silently (anti-goal: silent wrong data).
  Parser tested against real log fixtures. [proposal]
- **User edits win:** a value the user edited is not overwritten by later log events; the
  conflict is shown as amber with both values. [proposal]

### 6.2 Screen capture
- Global hotkey (configurable) and a button: capture the Star Citizen window, crop to a
  calibrated contract-screen region. [decided: forceable capture]
- Calibration screen to set the crop region per resolution. [builder: UX details]
- Captures stored locally (opt-out setting) to build an evaluation set (§6.4).

### 6.3 Reader
- Interface: `read(image) → { fields, perFieldConfidence, rawText?, engine }` for contract
  title/issuer, objectives (commodity, SCU, pickup, destination), max box size, reward.
- **AI engine, provider chosen in Settings** [decided]:
  - **Claude (default).** By default it uses the Claude API credentials already configured on
    the machine (the Anthropic SDK resolves `ANTHROPIC_API_KEY` or an `ant auth login`
    profile automatically; the owner's machine has `ANTHROPIC_API_KEY` set at Windows user
    level); Settings can override with a key entered in the app.
  - **OpenAI / Codex** as an alternative provider for users who have that instead.
  - **API-key billing only.** Signing in with a ChatGPT/Codex or Claude consumer subscription
    is out of scope. [proposal]
  - Keys entered in the app are stored encrypted (Electron `safeStorage`), never in the repo or
    in plain-text config. [proposal]
  - Same contract for every provider: structured output schema; the known location/commodity
    names are given so the model can match them; the model is told to flag rather than guess.
  - Model per provider is configurable; the default Claude model is picked after measurement
    (§6.4).
- **Local engine — always available baseline:** PaddleOCR via ONNX runtime in the main
  process + a field parser. Used when no AI provider is configured, when offline, or when the
  AI call fails or times out. The app must be fully usable with OCR alone. [decided]
- Every read lands in the **Quick Fix** drawer for confirmation; low-confidence or unmatched
  fields are amber. Reads merge with log data by contract id; disagreements are flagged.
- Names are normalized against the location/commodity datasets with fuzzy matching (port
  SuperCargo `fuzzy.ts` as reference).

### 6.4 Reader evaluation [proposal]
- A small script runs both engines over the stored captures with hand-confirmed labels and
  reports per-field accuracy and cost. Used to pick the Claude model and to catch regressions
  after game patches.

### 6.5 Planner
- **Rolling plan.** The plan is always solved from *now*: current location, cargo physically
  aboard, active contracts. Accepting a contract mid-cycle inserts its pickup and drop into the
  existing plan (merging with stops already planned at the same place); completing or
  abandoning one removes its stops. The top of the Route screen always shows the **next
  stop** and what to do there. [decided]
- **Objective:** minimize estimated travel time **and** number of stops. Each stop carries a
  fixed cost (docking/landing, loading time) on top of travel time, so the solver prefers
  fewer stops even at a small distance cost; planetary/city stops cost more than stations;
  stops without an external freight elevator can carry an extra (configurable) cost.
  Travel time = distance-based estimate; crossing a jump gate adds a gate-traversal cost.
  [decided intent; proposal: exact weights are settings with sensible defaults]
- **Constraints:** never exceed hold capacity at any point; pickup before delivery; respect
  user-fixed order and cargo already aboard. When the active contracts cannot all be carried
  at once, the solver **sequences** them so pickups wait until earlier deliveries free space
  (fill, empty, fill again) rather than splitting into separate trips. A contract whose boxes
  can never fit is flagged, not dropped. [decided]
- **Engine:** deterministic (§4.3). Scale: up to ~10 active contracts, ~20–30 stops, across
  Stanton, Pyro and Nyx including gate crossings. [decided scope; builder: algorithm details,
  SuperCargo `route.ts` is the reference]
- **Hold fill timeline:** for the planned sequence, the hold load at each stop is shown as a
  bar that fills and empties along the route; warnings when a stop leaves the hold nearly full
  or nearly empty (thresholds are settings). [decided]
- **Hold plan:** place boxes into the selected ship's cargo grid so each stop's boxes are
  reachable without moving later stops' boxes (delivery order nearest the exit). Box sizes
  limited by the contract's max box size and the ship's supported container sizes.
  [builder: algorithm; SuperCargo `packer.ts`/`hold.ts`/`walkPack.ts` are references]
- **Unload order per stop:** derived from the hold plan (nearest the ramp first).
- **Performance target:** a full recalculation for 10 contracts completes fast enough that an
  edit feels instant on the tablet (target < 200 ms on the owner's PC). [proposal]
- **Partial reality:** the user can mark boxes as actually loaded/unloaded, override a box's
  position by dragging in 3D, and record partial pickups/turn-ins; the plan re-solves around
  confirmed facts. [decided intent: "edit what I picked up and recalc"; UX details builder]

### 6.6 Reference data
- Ships (capacity, container sizes, cargo grids), locations (with distances), commodities.
- Start from SuperCargo's `data/uex/*.json` snapshots and generator scripts; refresh at
  runtime from a source we control (our repo or the upstream APIs, subject to their terms).
  [proposal; builder verifies terms]
- **Systems:** Stanton, Pyro and Nyx, plus jump-gate connections between them. The owner
  mostly hauls in **Pyro**, so Pyro data quality comes first. [decided]
- **External freight elevator** per location: SuperCargo's dataset already carries a
  `hasElevator` flag derived from UEX terminal fields (`has_freight_elevator`,
  `has_loading_dock`). Shown as a clear badge on every stop in Manifest, Route and Stop view.
  The user can correct the flag per location in place (same "edit what's wrong" rule as G1);
  corrections persist locally. [decided: visibility; proposal: user override]
- **Ships:** support every ship with a mapped grid. Priority for verification against the
  game (bays, exits, max container per bay, modules): **Drake Ironclad, Gatac Railen,
  Crusader C2 Hercules, MISC Hull B, MISC Hull C** — all five exist in SuperCargo's grid data.
  Hull C's external cargo loads differently from an internal hold; the builder confirms how
  it should be modeled before building its 3D view. Additional grid references: sc-cargo.space,
  Ratjack's cargo grids, scunpacked datamine. [decided: ships; builder: verification]
- Ships without a mapped grid fall back to a simple box-volume layout with a visible warning.

### 6.7 LAN access
- Server listens on localhost always; **LAN access is off by default**. When enabled, the app
  shows a QR code with a URL containing a pairing token; the token is required for every
  connection; the QR/IP stays hidden until revealed (safe when streaming). [proposal; prior
  art: SC Telemetry Deck]
- Multiple clients at once; all receive the same state; commands from any client apply.

### 6.8 Client UI
- Visual system: [visual-direction.md](../../design/visual-direction.md). Tablet landscape is
  the primary layout; desktop window is the same app at a larger size.
- The Route chart must handle multiple systems (a system schematic per system with gate links
  between them), not only the single-system polar chart in mockup 2; Pyro is the default view.
  [decided: multi-system; builder: chart form]
- v1 screens: **Manifest**, **Route**, **Hold / Stop view** (3D, three.js), **Quick Fix**
  drawer, **Settings** (log path, ship selection, hotkey, crop calibration, API key, LAN
  pairing). Navigation: top function band (MANIFEST · ROUTE · HOLD · RUNS); RUNS is a v1
  placeholder or hidden. [proposal]
- Touch-first: ≥ 56 px targets, steppers for numbers, no hover-only affordances.

### 6.9 Persistence
- Local, in the app's user-data folder. State survives app restart and game restart; a run is
  closed explicitly or when all contracts end. [builder: storage format]

## 7. Stack [proposal]

TypeScript throughout · Electron + electron-vite · React · three.js via react-three-fiber ·
`ws` (or equivalent) for the WebSocket server · `@anthropic-ai/sdk` (and the OpenAI SDK for
the alternative provider) for the AI reader ·
ONNX runtime + PaddleOCR models for the local reader · electron-builder for the installer ·
Vitest for unit tests. The planner and parser live in a framework-free shared package.

## 8. Verification

- Unit tests for parser (real log fixtures), planner (capacity, precedence, reachability,
  determinism), and command/undo logic.
- Reader evaluation script (§6.4) on stored captures.
- Manual end-to-end check per release: a real hauling run with tablet connected.
- Owner preference: when the owner says they will test manually, run the build only and
  report that boundary.

## 9. Later (designed for, not built in v1)

- **Planner mode (next after v1).** A separate screen: the owner screenshots every contract
  offered on the board; BCA reads them all as *candidate* contracts and recommends which set
  (e.g. up to 10) to accept, scoring reward per estimated time, number of stops, keeping hold
  use high (owner's example target: ~70%), and optionally restricting to stations with an
  external freight elevator. v1's data model must already allow a contract to exist as a
  candidate before it is accepted, and the reader must handle reading before acceptance;
  candidates bind to the log's accepted event by matching title/commodity/destination.
  [decided: wanted; proposal: timing]

- **Overlay:** transparent, always-on-top, click-through Electron window rendering a compact
  route of the same client (next jump, what to drop off). Requires borderless windowed.
- **Telemetry API (Alpha 5.0):** optional input source next to the log once its data and
  stability are known (location could replace manual "current position").
- Run history and earnings, crew sharing.

## 10. Left to the builder

Route and packing algorithms (within §6.5 constraints), storage format, WebSocket message
format, crop calibration UX, exact component library choices, project folder layout, and the
split of v1 into implementation milestones.
