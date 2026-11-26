# BCA Plan 1 — Foundation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A running Electron app that tracks hauling contracts from `Game.log`, keeps a rolling optimized route (fewest stops, least travel time, capacity-safe, freight-elevator aware) across Stanton/Pyro/Nyx, and lets the owner correct any value in place from the desktop window or a tablet on the LAN, with an impact preview and undo.

**Architecture:** A framework-free core (`src/core`) holds the domain model, pure command reducer, route solver and log parser; it is unit-tested in isolation. The Electron main process (`src/main`) wires the core to the log file, disk persistence and an HTTP + WebSocket server. One React client (`src/client`) is served by that server and is loaded identically by the Electron window and the tablet browser — no client is privileged.

**Tech Stack:** TypeScript 5, Electron (current stable) + electron-vite, React 18, Vitest + @testing-library/react, `ws`, `qrcode`. Node 20+.

**Spec:** [docs/superpowers/specs/2026-11-26-bca-design.md](../specs/2026-11-26-bca-design.md) — read it before starting. Visual reference: [docs/design/visual-direction.md](../../design/visual-direction.md) and `docs/design/mockups/round-1/`.

**Porting source:** SuperCargo (MIT) at commit `665622d` (2026-11-21). Clone it outside the repo with `git clone https://github.com/AquatikJustice/SuperCargo.git ../SuperCargo-ref && git -C ../SuperCargo-ref checkout 665622d` and read from there. Every ported file starts with `// Adapted from SuperCargo (MIT) — <original path>` and is listed in `THIRD_PARTY_NOTICES.md`.

## Global Constraints

- All code, identifiers, UI copy, comments, docs and commit messages in English.
- Target: Windows 11, Star Citizen LIVE/PTU/EPTU channels.
- Read-only toward the game: no injection, memory reading, input automation or game-file writes.
- No usage telemetry or analytics of any kind.
- User edits win: a value with provenance `user` is never overwritten by `log` or `reader` input; the disagreement is stored as a conflict and shown amber.
- Anything uncertain (unmatched location, conflict, parse warning, unfittable cargo) is visible in amber/red, never silently accepted or dropped.
- Full recalculation for 10 active contracts completes in < 200 ms on the owner's PC.
- LAN access is off by default; when on, every non-localhost connection needs the pairing token.
- Touch targets ≥ 56 px; numbers edited with steppers; no hover-only affordances.
- Colors and type follow `docs/design/visual-direction.md` tokens; magenta (`#D946EF`) only for the active route.
- Ported SuperCargo code keeps MIT attribution (header line + `THIRD_PARTY_NOTICES.md`).
- Never commit raw game logs or player identifiers; only anonymized fixture lines.

## Review Focus

1. **Log destination that matches no known location** (new station, typo, StarStrings text) — contract is kept, the raw text shown amber, the objective excluded from the route with a visible warning; nothing is dropped. Test: Task 5 (`matchLocation` returns null) + Task 7 (`buildPlan` lists it in `unmatched`).
2. **Game restart / log rotation / app restart mid-cycle** — state survives, resync does not duplicate contracts or objectives. Test: Task 9 (`resync is idempotent`) + Task 10 (`round-trips state`).
3. **Nonsense edits** (SCU < 0, SCU above contract total, picked-up above total, box size not in 1/2/4/8/16/24/32) — rejected with a message, state unchanged. Test: Task 4 (`rejects invalid edits`).
4. **No ship selected, or a box larger than the ship allows** — plan still renders, cargo flagged `unfittable`, warning shown. Test: Task 7 (`flags unfittable cargo`).
5. **Tablet Wi-Fi drop and reconnect, or a command sent twice** — client reconnects and receives a fresh snapshot; a repeated `requestId` is applied once. Test: Task 11 (`deduplicates requestId`, `sends snapshot on connect`).

---

## File Structure

```
package.json, electron.vite.config.ts, tsconfig.json, tsconfig.node.json, tsconfig.web.json, vitest.config.ts
THIRD_PARTY_NOTICES.md
data/reference/locations.json   ships.json   commodities.json      (ported snapshots + sources)
scripts/extract-log-fixtures.mjs                                   (anonymized fixture extraction)
src/core/                       framework-free; imported by main, client (types only) and tests
  data/reference.ts             load + normalize datasets
  data/match.ts                 fuzzy location / commodity matching
  model/types.ts                domain types
  model/commands.ts             Command union, applyCommand reducer, validation
  model/store.ts                Store: state, undo, preview, subscribe
  plan/boxes.ts                 splitIntoBoxes
  plan/travel.ts                travel-cost matrix + cost settings
  plan/route.ts                 capacitated pickup-and-delivery solver (port)
  plan/buildPlan.ts             AppState -> PlanView
  plan/diff.ts                  PlanView diff for impact preview
  log/parser.ts                 Game.log line parser (port)
  log/toCommands.ts             ParsedLine -> Command[]
src/shared/protocol.ts          WebSocket message types (main <-> client)
src/main/
  index.ts                      boot + BrowserWindow
  installDetect.ts              (port)
  logWatcher.ts                 tail + rotation + resync
  persistence.ts                atomic JSON state file
  settings.ts                   settings file
  server.ts                     HTTP static + WebSocket + LAN pairing
src/client/
  index.html, main.tsx, App.tsx, theme.css
  connection.ts                 WS client with reconnect
  components/ TopBand.tsx Stepper.tsx ElevatorBadge.tsx HoldTimeline.tsx QuickFix.tsx
  screens/ ManifestScreen.tsx RouteScreen.tsx SettingsScreen.tsx
  route/SystemChart.tsx
tests/                          mirrors src/core and src/main; fixtures in tests/fixtures/
```

---

### Task 1: Project scaffold

**Files:**
- Create: `package.json`, `electron.vite.config.ts`, `tsconfig*.json`, `vitest.config.ts`, `src/main/index.ts`, `src/client/index.html`, `src/client/main.tsx`, `src/client/App.tsx`, `THIRD_PARTY_NOTICES.md`, `tests/smoke.test.ts`
- Modify: `.gitignore` (add `out/`, `coverage/`)

**Interfaces:**
- Produces: npm scripts `dev`, `build`, `test` (`vitest run`), `typecheck`; path alias `@core/*` → `src/core/*`, `@shared/*` → `src/shared/*` in Vite, Vitest and tsconfig.

- [ ] **Step 1:** Scaffold electron-vite with the renderer root at `src/client` (not the default `src/renderer`); React + TypeScript; Vitest with jsdom environment for `tests/client/**` and node for the rest.
- [ ] **Step 2:** Write `tests/smoke.test.ts`: `expect(1 + 1).toBe(2)`.
- [ ] **Step 3:** Run `npm test` → PASS; `npm run typecheck` → no errors; `npm run dev` → a window titled `BCA` opens.
- [ ] **Step 4:** `THIRD_PARTY_NOTICES.md` contains SuperCargo's MIT license text with "Copyright (c) 2026 Travis" and a list header "Files adapted from SuperCargo" (filled by later tasks).
- [ ] **Step 5:** Commit `chore: scaffold Electron + React + Vitest project`.

---

### Task 2: Reference data

**Files:**
- Create: `data/reference/locations.json`, `data/reference/ships.json`, `data/reference/commodities.json`, `src/core/data/reference.ts`
- Test: `tests/core/data/reference.test.ts`

**Interfaces:**
- Produces:
  ```ts
  type SystemId = 'stanton' | 'pyro' | 'nyx'
  interface Location { id: string; name: string; system: SystemId | null; pos: { x: number; y: number; z: number } | null;
    body: string | null; maxContainerSize: number; hasElevator: boolean; isCity: boolean; isGateway: boolean; aliases: string[] }
  interface Ship { name: string; scu: number; containerSizes: number[] }
  interface Commodity { name: string; code: string }
  interface ReferenceData { locations: Location[]; ships: Ship[]; commodities: Commodity[]; locationById: Map<string, Location> }
  function loadReferenceData(dir: string): ReferenceData
  function normalizeLocations(raw: unknown): Location[]
  ```

- [ ] **Step 1: Write the failing tests**
  - `loads the three systems`: locations include ≥ 1 entry each for `stanton`, `pyro`, `nyx`.
  - `pyro has freight-elevator stations`: `locations.filter(l => l.system === 'pyro' && l.hasElevator).length >= 20`.
  - `priority ships exist`: ships include names containing `Ironclad`, `Railen`, `C2 Hercules`, `Hull B`, `Hull C`, each with `scu > 0`.
  - `id is unique`: `new Set(locations.map(l => l.id)).size === locations.length`.
  - `entries without system or position normalize to null, not undefined`.
- [ ] **Step 2:** Run `npx vitest run tests/core/data/reference.test.ts` → FAIL (module missing).
- [ ] **Step 3:** Copy SuperCargo `data/uex/{locations,ships,commodities}.json` into `data/reference/`, keeping each file's `source` field. Implement `normalizeLocations` (id = `code`; `isGateway` true when name contains `Gateway`; `isCity` true when the location is a planet-surface city per SuperCargo `withCityCoords`/`body` data) and `loadReferenceData`. Record the three files in `THIRD_PARTY_NOTICES.md` with their upstream sources (UEXcorp).
- [ ] **Step 4:** Run the test → PASS.
- [ ] **Step 5:** Commit `feat(core): reference data for locations, ships, commodities`.

---

### Task 3: Domain types and location matching

**Files:**
- Create: `src/core/model/types.ts`, `src/core/data/match.ts`
- Test: `tests/core/data/match.test.ts`

**Interfaces:**
- Consumes: `Location`, `Commodity` (Task 2).
- Produces:
  ```ts
  type Origin = 'log' | 'reader' | 'user'
  type ContractStatus = 'candidate' | 'active' | 'completed' | 'abandoned' | 'failed'
  interface Provenance { origin: Origin; at: string }            // ISO timestamp
  interface Conflict { path: string; current: unknown; incoming: unknown; origin: Origin; at: string }
  interface Objective { id: string; commodity: string; scuTotal: number;
    pickup: string | null; rawPickup: string | null; destination: string | null; rawDestination: string | null }
  interface Contract { id: string; title: string; status: ContractStatus; origin: Origin; acceptedAt: string;
    reward: number | null; maxBoxSize: number | null; objectives: Objective[];
    provenance: Record<string, Provenance>; conflicts: Conflict[] }
  interface AppState { version: 1; contracts: Record<string, Contract>;
    aboard: Record<string, number>; delivered: Record<string, number>;      // keyed by objective id, SCU
    currentLocation: string | null; shipName: string | null;
    manualOrder: string[] | null; elevatorOverrides: Record<string, boolean>; parseWarnings: { line: string; at: string }[] }
  const BOX_SIZES = [1, 2, 4, 8, 16, 24, 32] as const
  function emptyState(): AppState
  function matchLocation(raw: string, locations: Location[]): { id: string; score: number } | null
  ```
  Provenance/conflict `path` format: `"<field>"` for contract fields, `"objectives.<objectiveId>.<field>"` for objective fields.

- [ ] **Step 1: Write the failing tests** (`match.test.ts`)
  - exact name → its id with `score === 1`.
  - British spelling `"Everus Harbour"` → the `Everus Harbor` id.
  - case/punctuation noise (`"ruin station."`) → `Ruin Station` id.
  - `"Totally Unknown Outpost 999"` → `null`.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement types and `matchLocation` by porting SuperCargo `src/shared/fuzzy.ts` (`normalize`, `similarity`, `bestMatch`); accept a match at similarity ≥ 0.85, searching `name`, `id` and `aliases`. Implement `emptyState()`.
- [ ] **Step 4:** Run → PASS.
- [ ] **Step 5:** Commit `feat(core): domain types and fuzzy location matching`.

---

### Task 4: Commands and reducer

**Files:**
- Create: `src/core/model/commands.ts`
- Test: `tests/core/model/commands.test.ts`

**Interfaces:**
- Consumes: `AppState`, `Contract`, `Objective`, `Origin`, `BOX_SIZES`, `matchLocation`, `ReferenceData`.
- Produces:
  ```ts
  type Command =
    | { type: 'contract.accepted'; origin: Origin; id: string; title: string; acceptedAt: string; rawPickup: string | null }
    | { type: 'objective.added'; origin: Origin; contractId: string; commodity: string; scuTotal: number; rawDestination: string }
    | { type: 'contract.ended'; origin: Origin; id: string; status: 'completed' | 'abandoned' | 'failed' }
    | { type: 'contract.reward'; origin: Origin; id: string; amount: number }
    | { type: 'contract.manual'; origin: 'user'; contract: Contract }
    | { type: 'field.edit'; origin: Origin; contractId: string; objectiveId: string | null; field: EditableField; value: unknown }
    | { type: 'cargo.pickedUp'; origin: Origin; objectiveId: string; scu: number }
    | { type: 'cargo.delivered'; origin: Origin; objectiveId: string; scu: number }
    | { type: 'route.setManualOrder'; origin: 'user'; order: string[] | null }
    | { type: 'location.setCurrent'; origin: Origin; id: string | null }
    | { type: 'location.setElevatorOverride'; origin: 'user'; id: string; value: boolean | null }
    | { type: 'ship.select'; origin: 'user'; name: string | null }
    | { type: 'parse.warning'; origin: 'log'; line: string; at: string }
  type EditableField = 'title' | 'reward' | 'maxBoxSize' | 'commodity' | 'scuTotal' | 'pickup' | 'destination'
  type ApplyResult = { ok: true; state: AppState } | { ok: false; error: string }
  function applyCommand(state: AppState, cmd: Command, ref: ReferenceData, now: string): ApplyResult
  ```

- [ ] **Step 1: Write the failing tests**
  - `accepts a contract`: `contract.accepted` → contract with `status 'active'`, `objectives []`.
  - `accepted is idempotent`: applying the same `contract.accepted` twice leaves one contract, unchanged.
  - `objective.added resolves destination`: raw `"Ruin Station"` → `destination` = Ruin Station id, `rawDestination` kept; same command twice → still one objective (dedupe by contractId + commodity + rawDestination).
  - `unmatched destination is kept`: raw unknown → `destination null`, `rawDestination` set.
  - `user edit wins over log`: user `field.edit scuTotal 56`, then log `field.edit scuTotal 64` → `scuTotal 56`, one conflict `{ path: 'objectives.<id>.scuTotal', current: 56, incoming: 64, origin: 'log' }`.
  - `log edit applies when no user edit`: log `field.edit reward 184250` → `reward 184250`.
  - `rejects invalid edits` (each returns `ok:false` and state is unchanged by identity): `scuTotal -1`; `maxBoxSize 3`; `cargo.pickedUp` above `scuTotal`; `field.edit` on unknown contract.
  - `contract.ended` sets status; ended contracts keep their data.
  - `elevator override`: set true → `elevatorOverrides[id] === true`; set null → key removed.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement `applyCommand` as a pure function returning a new state (structural sharing is fine; never mutate the input). On every successful field write record `provenance[path] = { origin, at: now }`. The user-wins rule: when the existing provenance at `path` has `origin 'user'`, a non-user write with a different value appends a `Conflict` instead of writing. A user write to a path clears conflicts on that path.
- [ ] **Step 4:** Run → PASS.
- [ ] **Step 5:** Commit `feat(core): command reducer with provenance and user-wins conflicts`.

---

### Task 5: Boxes and travel costs

**Files:**
- Create: `src/core/plan/boxes.ts`, `src/core/plan/travel.ts`
- Test: `tests/core/plan/boxes.test.ts`, `tests/core/plan/travel.test.ts`

**Interfaces:**
- Consumes: `Location`, `BOX_SIZES`.
- Produces:
  ```ts
  function splitIntoBoxes(scu: number, maxBoxSize: number, allowedSizes: readonly number[]): number[]   // sizes, largest first
  interface CostSettings { stopCostGm: number; cityExtraGm: number; noElevatorExtraGm: number; gateHopGm: number;
    nearFullPct: number; nearEmptyPct: number }
  const DEFAULT_COSTS: CostSettings = { stopCostGm: 20, cityExtraGm: 15, noElevatorExtraGm: 10, gateHopGm: 50, nearFullPct: 0.9, nearEmptyPct: 0.3 }
  function travelMatrix(nodes: Location[], all: Location[], costs: CostSettings): number[][]    // Gm-equivalent
  function stopCost(loc: Location, costs: CostSettings, hasElevator: boolean): number
  ```

- [ ] **Step 1: Write the failing tests**
  - `splitIntoBoxes(56, 16, BOX_SIZES)` → `[16, 16, 16, 8]`; `(64, 32, [1,2,4,8,16,32])` → `[32, 32]`; `(5, 4, BOX_SIZES)` → `[4, 1]`; `(0, 32, BOX_SIZES)` → `[]`.
  - same-system matrix entry equals Euclidean distance in Gm (coordinates are metres; divide by 1e9) and is symmetric with a zero diagonal.
  - cross-system entry = distance to nearest gateway in system A + `gateHopGm` + nearest gateway to the point in system B.
  - a location with `pos === null` falls back to 25 Gm within a system and 200 Gm across systems (SuperCargo `groupCost` values).
  - `stopCost` = `stopCostGm` + `cityExtraGm` if city + `noElevatorExtraGm` if no elevator.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement, porting `calculateBoxes` (SuperCargo `src/shared/box.ts`) and `buildDistMatrix`/`gatewaysBySystem` (`src/renderer/src/state/route.ts`).
- [ ] **Step 4:** Run → PASS.
- [ ] **Step 5:** Commit `feat(core): box split and travel-cost matrix`.

---

### Task 6: Route solver

**Files:**
- Create: `src/core/plan/route.ts`
- Test: `tests/core/plan/route.test.ts`

**Interfaces:**
- Produces:
  ```ts
  interface RouteJob { id: string; pickup: number | null; dest: number; scu: number }   // pickup null = already aboard
  interface RouteInput { n: number; start: number; jobs: RouteJob[]; travel: number[][]; stopCost: number[];
    capacity: number; fixedOrder: number[] | null }
  interface RouteStop { node: number; pick: string[]; drop: string[]; loadAfter: number }
  interface RouteResult { stops: RouteStop[]; cost: number; travel: number; unfittable: string[];
    method: 'exact' | 'heuristic' | 'manual' }
  function solveRoute(input: RouteInput): RouteResult
  ```
  Objective = Σ travel between consecutive stops + Σ `stopCost[node]` per stop. A node may appear more than once when capacity forces it (fill, empty, fill again). Jobs with `scu > capacity` go to `unfittable` and are excluded.

- [ ] **Step 1: Write the failing tests** (small hand-built matrices)
  - `precedence`: every job's pickup stop index < its drop stop index.
  - `capacity never exceeded`: every `loadAfter ≤ capacity`, including a case where total SCU = 2× capacity (forces fill → empty → fill).
  - `aboard cargo`: a job with `pickup null` produces only a drop and counts toward the starting load.
  - `fewer stops win small detours`: two pickups at the same node are served in one stop even when splitting would save < `stopCost` of travel.
  - `exact is optimal on a tiny case`: 3 jobs, brute-force all valid orders in the test and assert `cost` equals the minimum.
  - `manual order respected`: `fixedOrder` given → stop node sequence matches it; `method 'manual'`; still never exceeds capacity (infeasible manual order → result flags it via `unfittable` of the offending jobs).
  - `unfittable`: job with `scu 800`, capacity 696 → in `unfittable`, not in stops.
  - `deterministic`: same input twice → deep-equal output.
  - `performance`: 10 random jobs over 20 Pyro nodes completes in < 200 ms (`performance.now()`).
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Port SuperCargo `src/shared/route.ts` (exact Held-Karp over capacity-feasible states, greedy seed + or-opt/2-opt local search, `pullForward` stop merging, manual mode). Adapt: add `stopCost` to the objective; treat `pickup null` as aboard; replace its multi-trip/`deferred` model with in-sequence revisits; drop grid-packing hooks (Plan 2 re-adds them).
- [ ] **Step 4:** Run → PASS.
- [ ] **Step 5:** Commit `feat(core): capacitated pickup-and-delivery route solver`.

---

### Task 7: Plan view and impact diff

**Files:**
- Create: `src/core/plan/buildPlan.ts`, `src/core/plan/diff.ts`
- Test: `tests/core/plan/buildPlan.test.ts`, `tests/core/plan/diff.test.ts`

**Interfaces:**
- Consumes: `AppState`, `ReferenceData`, `CostSettings`, `splitIntoBoxes`, `travelMatrix`, `stopCost`, `solveRoute`.
- Produces:
  ```ts
  interface CargoLine { contractId: string; objectiveId: string; commodity: string; scu: number; boxes: number[] }
  interface PlanStop { locationId: string; picks: CargoLine[]; drops: CargoLine[]; loadAfter: number; loadPct: number;
    hasElevator: boolean; legGm: number; flags: ('near-full' | 'near-empty')[] }
  interface PlanView { stops: PlanStop[]; nextStop: PlanStop | null; stopCount: number; travelGm: number;
    capacity: number | null; unfittable: CargoLine[];
    unmatched: { contractId: string; objectiveId: string; field: 'pickup' | 'destination'; raw: string | null }[];
    method: RouteResult['method'] | 'empty' }
  function buildPlan(state: AppState, ref: ReferenceData, costs: CostSettings): PlanView
  interface PlanDiff { stopCountDelta: number; travelGmDelta: number; reordered: boolean; changedLocations: string[] }
  function diffPlans(before: PlanView, after: PlanView): PlanDiff
  ```
  Remaining SCU per objective = `scuTotal − delivered`; SCU in `aboard` becomes a `pickup null` job. Box size = `min(contract.maxBoxSize ?? 32, ship max container size)`. `hasElevator` = `elevatorOverrides[id] ?? location.hasElevator`. Start node = `currentLocation`, else the first pickup.

- [ ] **Step 1: Write the failing tests**
  - `empty state` → `method 'empty'`, `stops []`, `nextStop null`.
  - `two contracts, one destination` → one drop stop containing both cargo lines.
  - `lists unmatched`: objective with `destination null` appears in `unmatched` and in no stop.
  - `flags unfittable cargo`: `shipName null` → `capacity null` and the plan is still built with no capacity limit (the UI warns, Task 13); ship with capacity 8 and an objective of 16 SCU with `maxBoxSize 16` → that cargo in `unfittable`.
  - `manual order absorbs new stops`: with `manualOrder` set, a newly accepted contract whose locations are not in the order gets them inserted at their cheapest positions while the existing locations keep their relative order.
  - `near-full flag`: a stop leaving load at ≥ 90 % of capacity has `'near-full'`.
  - `elevator override`: override false on a location whose dataset flag is true → `hasElevator false`.
  - `diffPlans`: swapping two stops → `reordered true`, `stopCountDelta 0`; removing one contract → negative `stopCountDelta`.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run → PASS.
- [ ] **Step 5:** Commit `feat(core): plan view with hold flags and impact diff`.

---

### Task 8: Store with undo and preview

**Files:**
- Create: `src/core/model/store.ts`
- Test: `tests/core/model/store.test.ts`

**Interfaces:**
- Consumes: `applyCommand`, `buildPlan`, `diffPlans`.
- Produces:
  ```ts
  class Store {
    constructor(initial: AppState, ref: ReferenceData, costs: CostSettings, clock?: () => string)
    get state(): AppState
    get plan(): PlanView
    dispatch(cmd: Command): ApplyResult            // recomputes plan, notifies subscribers
    preview(cmds: Command[]): { plan: PlanView; diff: PlanDiff } | { error: string }   // no state change
    undo(): boolean                                 // undoes the last user-origin command only
    setCosts(costs: CostSettings): void
    subscribe(fn: (state: AppState, plan: PlanView) => void): () => void
  }
  ```

- [ ] **Step 1: Write the failing tests**
  - dispatch notifies subscribers once with the new plan.
  - `preview` returns a diff and leaves `state` identical (`toBe`).
  - `undo` reverts the last user edit even if log commands arrived after it, and keeps those log commands' effects (re-apply the log commands on top of the state before the undone edit).
  - failed dispatch does not notify and does not push undo history.
  - undo with no user history returns false.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement. Keep an ordered command log since load; undo = drop the last user command and replay the remainder from the base state.
- [ ] **Step 4:** Run → PASS.
- [ ] **Step 5:** Commit `feat(core): store with preview and user-command undo`.

---

### Task 9: Log parsing, fixtures, watcher

**Files:**
- Create: `scripts/extract-log-fixtures.mjs`, `tests/fixtures/logs/*.log`, `src/core/log/parser.ts`, `src/core/log/toCommands.ts`, `src/main/installDetect.ts`, `src/main/logWatcher.ts`
- Test: `tests/core/log/parser.test.ts`, `tests/core/log/toCommands.test.ts`, `tests/main/logWatcher.test.ts`

**Interfaces:**
- Produces:
  ```ts
  type ParsedLine = /* port of SuperCargo ParsedLine: identity | marker | accepted | objective | ended | completeNotice | awarded | share */
  function parseLine(line: string, markers: Map<string, MarkerEntry>): ParsedLine | null
  function looksLikeContractEvent(line: string): boolean      // true for lines mentioning Contract Accepted / New Objective / EndMission / Contract Complete
  function toCommands(parsed: ParsedLine, ctx: { lastCompletedId: string | null }): Command[]   // origin 'log'
  function detectInstalls(): { channel: string; logPath: string }[]
  class LogWatcher extends EventEmitter {          // events: 'line' (string), 'status' ({ connected: boolean; path: string; error?: string })
    constructor(path: string, pollMs?: number)      // default 200
    start(): void; stop(): void
    readAll(): string[]                             // whole current file, for resync
  }
  ```

- [ ] **Step 1:** Write `scripts/extract-log-fixtures.mjs <logDir> <outDir>`: copies only lines matching the parser patterns (contract accepted/objective/end/complete/awarded/marker/shared/joined/left/identity) from each `*.log`, replaces `geid <n>`, `name <handle>`, `player_id <n>`, `ownerId[...]` values with stable fake values (`1000001`, `PILOT_1`, …), and writes one fixture per source file. Run it on `C:\Program Files\Roberts Space Industries\StarCitizen\LIVE\logbackups` and the current `Game.log`; keep ≤ 10 fixtures covering accept, objective, complete, abandon, shared contracts, and at least one Pyro run. Grep the output for the owner's handle before committing — zero hits.
- [ ] **Step 2: Write the failing tests**
  - parser unit cases on inline lines for each pattern (copy the line shapes from fixtures).
  - `fixtures parse`: for each fixture, count of `accepted` equals count of lines containing `Contract Accepted`.
  - `parse warning`: a line where `looksLikeContractEvent` is true but `parseLine` returns null → `toCommands` path yields a `parse.warning` command.
  - `toCommands`: `objective` → `objective.added`; `ended` with `CompletionType[Complete]` → `contract.ended completed`; `Abandon` → `abandoned`; `awarded` after a `completeNotice` → `contract.reward` for that id.
  - `resync is idempotent`: feeding a fixture's lines twice through `toCommands` + `applyCommand` yields the same state as once.
  - `watcher rotation` (temp file): append lines → `line` events; truncate file and write new lines → only the new lines emitted.
- [ ] **Step 3:** Run → FAIL.
- [ ] **Step 4:** Implement by porting SuperCargo `src/main/logParser.ts`, `src/shared/contract.ts` (title parsing, hauling filter), `src/main/logWatcher.ts`, `src/main/installDetect.ts`. Only hauling contracts produce commands.
- [ ] **Step 5:** Run → PASS.
- [ ] **Step 6:** Commit `feat(log): Game.log parser, anonymized fixtures, watcher`.

---

### Task 10: Persistence and settings

**Files:**
- Create: `src/main/persistence.ts`, `src/main/settings.ts`
- Test: `tests/main/persistence.test.ts`

**Interfaces:**
- Produces:
  ```ts
  function saveState(file: string, state: AppState): Promise<void>      // atomic: write tmp, rename
  function loadState(file: string): AppState                             // missing/corrupt → emptyState(), corrupt file renamed *.bad
  interface Settings { logPath: string | null; channel: string; costs: CostSettings; lan: { enabled: boolean; port: number; token: string } }
  const DEFAULT_SETTINGS: Settings   // logPath null, channel 'LIVE', costs DEFAULT_COSTS, lan { enabled false, port 4787, token: random 24-char base64url }
  function loadSettings(file: string): Settings
  function saveSettings(file: string, s: Settings): Promise<void>
  ```

- [ ] **Step 1: Write the failing tests:** `round-trips state`; `corrupt file → empty state and .bad backup`; `missing file → defaults`; `token generated once and stable across loads`.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement. Main process saves state debounced 250 ms after each store change (wired in Task 15).
- [ ] **Step 4:** Run → PASS.
- [ ] **Step 5:** Commit `feat(main): atomic state persistence and settings`.

---

### Task 11: Server and protocol

**Files:**
- Create: `src/shared/protocol.ts`, `src/main/server.ts`
- Test: `tests/main/server.test.ts`

**Interfaces:**
- Produces:
  ```ts
  type ClientMsg =
    | { type: 'command'; requestId: string; command: Command }
    | { type: 'preview'; requestId: string; commands: Command[] }
    | { type: 'undo'; requestId: string }
    | { type: 'settings.update'; requestId: string; patch: Partial<Pick<Settings, 'logPath' | 'channel' | 'costs'>> & { lanEnabled?: boolean } }
    | { type: 'log.resync'; requestId: string }
  type ServerMsg =
    | { type: 'snapshot'; state: AppState; plan: PlanView; settings: PublicSettings; ships: Ship[]; locations: Location[] }
    | { type: 'ack'; requestId: string; ok: boolean; error?: string }
    | { type: 'preview'; requestId: string; plan: PlanView; diff: PlanDiff }
    | { type: 'status'; log: { connected: boolean; path: string | null; error?: string }; lanUrl: string | null }
  interface PublicSettings { logPath: string | null; channel: string; costs: CostSettings; lanEnabled: boolean }  // never the token
  function startServer(opts: { store: Store; ref: ReferenceData; settings: () => Settings; staticDir: string;
    onSettings: (patch) => Promise<void>; onResync: () => void }): Promise<{ port: number; close(): Promise<void>; lanUrl(): string | null; qrDataUrl(): Promise<string | null> }>
  ```
  Binding: `127.0.0.1` when LAN is off, `0.0.0.0` when on. A non-loopback WebSocket or HTTP request must carry `?token=<token>`; otherwise 401 / close code 4401. `lanUrl()` = `http://<first private IPv4>:<port>/?token=<token>` or null.

- [ ] **Step 1: Write the failing tests** (real `ws` client against the server on an ephemeral port)
  - `sends snapshot on connect`.
  - `command → ack ok → snapshot broadcast to every client`.
  - `invalid command → ack ok:false with error, no broadcast`.
  - `deduplicates requestId`: same `requestId` twice → applied once, second ack ok.
  - `preview` → `preview` message; state unchanged.
  - `rejects non-loopback without token`: call the auth check function with remote address `192.168.1.20` and no token → false; with token → true.
  - snapshot never contains the token (search serialized JSON).
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement with Node `http` + `ws` + `qrcode`; serve `staticDir` for HTTP GETs (SPA fallback to `index.html`).
- [ ] **Step 4:** Run → PASS.
- [ ] **Step 5:** Commit `feat(main): HTTP/WebSocket server with LAN pairing`.

---

### Task 12: Client shell, connection, theme

**Files:**
- Create: `src/client/theme.css`, `src/client/connection.ts`, `src/client/App.tsx` (replace scaffold), `src/client/components/TopBand.tsx`, `src/client/components/Stepper.tsx`, `src/client/components/ElevatorBadge.tsx`
- Test: `tests/client/Stepper.test.tsx`, `tests/client/connection.test.ts`

**Interfaces:**
- Consumes: `ServerMsg`, `ClientMsg`.
- Produces:
  ```ts
  function useBca(): { connected: boolean; state: AppState | null; plan: PlanView | null; settings: PublicSettings | null;
    ships: Ship[]; locations: Location[]; status: ServerMsg & { type: 'status' } | null;
    send(cmd: Command): Promise<{ ok: boolean; error?: string }>;
    preview(cmds: Command[]): Promise<{ plan: PlanView; diff: PlanDiff }>; undo(): Promise<void>;
    updateSettings(patch): Promise<void>; resync(): Promise<void> }
  // <Stepper value min max step onCommit amberWhenEdited? />  — commits on blur/confirm, not on every tap
  // <ElevatorBadge has={boolean} onToggle?={() => void} />   — "EXT ELEV" (cyan) / "NO EXT ELEV" (steel); long-press opens override
  // <TopBand active={'manifest'|'route'|'settings'} log={status.log} ship={string|null} />
  ```
  Connection URL: same origin as the page, `ws(s)://<host>/ws` + the page's `token` query param. Reconnect with backoff 0.5 s → 5 s; on reconnect the server's snapshot replaces local state.

- [ ] **Step 1: Write the failing tests**
  - Stepper: `+` from 48 shows 49 but `onCommit` not called until confirm; confirm calls `onCommit(49)`; cannot go below `min`; renders buttons ≥ 56 px (`style`/class check against the token).
  - connection: a mock WebSocket that closes → reconnect attempted; snapshot after reconnect replaces state.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement. `theme.css` defines the tokens from `visual-direction.md` as CSS variables (`--bg #0B0E10`, `--panel #151A1D`, `--hairline #2A3236`, `--text #DCE0D8`, `--text-2 #7D878C`, `--cyan #4FD1D9`, `--amber #F2A53A`, `--red #E5484D`, `--route #D946EF`), Barlow Condensed for labels and JetBrains Mono for numbers (bundled via `@fontsource`), square/chamfered panels.
- [ ] **Step 4:** Run → PASS.
- [ ] **Step 5:** Commit `feat(client): shell, theme tokens, live connection`.

---

### Task 13: Manifest screen and Quick Fix drawer

**Files:**
- Create: `src/client/screens/ManifestScreen.tsx`, `src/client/components/QuickFix.tsx`
- Test: `tests/client/ManifestScreen.test.tsx`, `tests/client/QuickFix.test.tsx`

**Interfaces:**
- Consumes: `useBca`, `Stepper`, `ElevatorBadge`, `PlanView`, `PlanDiff`.
- Produces: `<ManifestScreen />`, `<QuickFix contractId={string | 'new'} onClose />`.

Layout per mockup 1: contracts grouped by destination (destination color tag, elevator badge, totals); columns CONTRACT, COMMODITY, SCU (`delivered/total`), BOXES (from plan `CargoLine.boxes`, shown as `8×4`), PICKUP, STATUS. Right column: hold load bar for the next leg, run summary (reward sum, stops, Gm, boxes). Amber marks: any field with a conflict, any `unmatched` objective, parse warnings count. After a user command that changes stop order, a notice "ROUTE RECALCULATED · n STOPS REORDERED · ±x Gm" from the diff. Bottom buttons: `+ CONTRACT` (opens QuickFix 'new'), `UNDO`.

Quick Fix per mockup 4: fields destination (matched value + raw text + up to 3 suggestions), SCU stepper with quick picks 16/32/48/64, max box size segmented 1/2/4/8/16/24/32, reward, conflicts with "keep mine / take incoming"; **IMPACT PREVIEW** block rendered from `preview()` before applying (route stop changes, Δ stops, Δ Gm); `APPLY & RECALCULATE` dispatches the edits; `DISCARD` closes.

- [ ] **Step 1: Write the failing tests** (mock `useBca`)
  - tapping a SCU cell opens an inline Stepper; confirm sends one `field.edit` with `origin 'user'`.
  - an objective in `plan.unmatched` renders its raw destination with the amber class.
  - QuickFix: changing SCU calls `preview` and shows "STOPS" delta from the returned diff; Apply sends the commands; Discard sends nothing.
  - QuickFix 'new': requires commodity, SCU and destination before Apply enables; sends `contract.manual`.
  - `plan.capacity === null` → a red "NO SHIP SELECTED" banner linking to Settings; `plan.unfittable` non-empty → amber banner listing that cargo.
  - conflict row: "keep mine" sends nothing and dismisses; "take incoming" sends a user `field.edit` with the incoming value.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run → PASS.
- [ ] **Step 5:** Commit `feat(client): manifest with inline edits and quick fix drawer`.

---

### Task 14: Route screen

**Files:**
- Create: `src/client/screens/RouteScreen.tsx`, `src/client/components/HoldTimeline.tsx`, `src/client/route/SystemChart.tsx`
- Test: `tests/client/RouteScreen.test.tsx`, `tests/client/HoldTimeline.test.tsx`

**Interfaces:**
- Consumes: `useBca`, `PlanView`, `Location`.
- Produces: `<RouteScreen />`, `<HoldTimeline stops={PlanStop[]} capacity={number | null} />`, `<SystemChart plan locations system currentLocation />`.

Layout per mockup 2 with these spec changes: header strip shows **NEXT STOP** (location, picks, drops) first, then totals (stops, Gm, method), plus a **STOP DONE** button that sends, in one preview-free batch, `cargo.pickedUp` for every pick, `cargo.delivered` for every drop, and `location.setCurrent` for that stop (Plan 2 replaces this with per-box confirmation in the Stop view); right column is the draggable stop list (number, location, elevator badge, PICK n · DROP n, +SCU/−SCU, load after); `AUTO-ORDER | MANUAL` toggle (`route.setManualOrder` null vs current order); dropping a card sends `route.setManualOrder` with the new order. Left: `SystemChart` — one schematic per system (tabs STANTON / PYRO / NYX, default `pyro`), locations plotted from `pos` projected onto the system's orbital plane (x/y), magenta route polyline through the plan's stops in that system, gate links drawn at the edge with the destination system name; stops numbered in plan order. Below the list: `HoldTimeline` — one bar per stop showing `loadAfter / capacity`, amber outline on `near-full`, steel dashed on `near-empty`.

- [ ] **Step 1: Write the failing tests**
  - `HoldTimeline` renders one bar per stop with height proportional to `loadPct`; `near-full` stop has the amber class.
  - RouteScreen shows the next stop's location name in the header.
  - STOP DONE sends `cargo.pickedUp` / `cargo.delivered` for each line of the next stop and `location.setCurrent` with its id.
  - simulating a drag (call the list's `onReorder(from, to)`) sends `route.setManualOrder` with the reordered ids.
  - toggling AUTO-ORDER sends `route.setManualOrder` with `order: null`.
  - SystemChart renders only stops of the selected system and a gate marker when the route leaves it.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement (SVG for the chart; drag with pointer events so it works with touch).
- [ ] **Step 4:** Run → PASS.
- [ ] **Step 5:** Commit `feat(client): route screen with next stop, hold timeline, system chart`.

---

### Task 15: Settings screen and main-process wiring

**Files:**
- Create: `src/client/screens/SettingsScreen.tsx`
- Modify: `src/main/index.ts`
- Test: `tests/client/SettingsScreen.test.tsx`

**Interfaces:**
- Consumes: everything above.

Settings screen: log path (detected installs as choices + manual path) and channel; ship picker (search by name; shows SCU and container sizes); current location picker; cost weights (`stopCostGm`, `cityExtraGm`, `noElevatorExtraGm`, `gateHopGm`, near-full/near-empty %) with "reset defaults"; LAN toggle → shows QR code and URL hidden behind a **SHOW** button; **RESYNC LOG** button.

Main wiring (`src/main/index.ts`): load reference data from `data/reference` (packaged as an extra resource), settings and state from `app.getPath('userData')`; create `Store`; start `LogWatcher` on the settings path (or the first detected LIVE install) piping `line` → `parseLine` → `toCommands` → `store.dispatch`; save state debounced 250 ms on each change; start the server serving the built client; open a `BrowserWindow` (1600×1000, min 1024×640, title `BCA`) that loads the server URL (`http://127.0.0.1:<port>/`) in production and the Vite dev URL in development; resync = `readAll()` through the same pipeline.

- [ ] **Step 1: Write the failing tests:** ship picker sends `ship.select`; LAN toggle sends `settings.update { lanEnabled: true }` and the URL stays hidden until SHOW is pressed; reset defaults sends `DEFAULT_COSTS`.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement the screen and the wiring.
- [ ] **Step 4:** Run `npm test` (all) → PASS; `npm run typecheck` → clean; `npm run build` → succeeds.
- [ ] **Step 5: Manual verification (owner):** run `npm run dev` with the game running in Pyro; accept two hauling contracts; confirm they appear with objectives and the route updates; edit an SCU from the tablet (LAN on, QR scanned) and see the desktop update; restart the app and confirm state persisted. Report exactly what was and was not checked.
- [ ] **Step 6:** Commit `feat: settings and end-to-end wiring of log, store, server, window`.
