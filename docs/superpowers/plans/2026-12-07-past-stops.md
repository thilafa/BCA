# Past Stops Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make the current run's done stops openable from the Route list and the 3D map, show what moved there and
what happened after, and light that stop's boxes in the current hold (SHOW IN HOLD).

**Architecture:** The reducer records, per done stop, which objective and pickup leg moved (`StopRecord.moves`). A
pure core module derives a past stop's view (lines, AFTER, objectives loaded there) from `run` + `contracts` +
`aboard`. The Route screen owns which done stop is open (per device) and shares it with the map through
`RouteMapSync`; SHOW IN HOLD goes through App state to the Hold screen, which pins a new focus kind `'stop'`.

**Tech Stack:** TypeScript, React 19, react-three-fiber, Vitest (projects `node`, `client`).

**Spec:** `docs/superpowers/specs/2026-12-07-past-stops-design.md` (§6.1 P8–P12 supersede §5 labels and the map tap).

## Global Constraints

- All UI copy in English, uppercase like the rest of BCA. Done stops carry **no stop number** anywhere (P8): they are
  named `✓ <HH:MM> · <PLACE>`; remaining stops keep 1…N unchanged on every screen.
- Unknown place reads `UNKNOWN PLACE` (existing `doneStopText` behaviour).
- Touch targets ≥ 56 px (`touch-target` class / `--touch`); cyan for actions, amber for estimates, magenta only for the
  route line.
- Which done stop is open, and the hold's stop highlight, are per device screen state: never sent to the server, never
  persisted.
- Opening a past stop never changes app state (no command is sent).
- Saved state stays loadable: stops without `moves` (older runs, history.json) keep working.
- Commit author email is the GitHub noreply address already configured; never a personal email. Commit messages end
  with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Run single files with `npx vitest run --project node <file>` or `npx vitest run --project client <file>`.

## Review Focus

1. A run whose stops were recorded before this change (no `moves`) must still list, open, and either highlight
   correctly or hide SHOW IN HOLD — never light the wrong boxes. (Task 2 legacy tests.)
2. A contract removed with `contract.remove` after its stops were recorded: its moves disappear from the stop like
   `cargo` does; a stop left with no cargo still renders. (Task 1 test.)
3. UNDO of the command that created the open stop: the open detail closes instead of pointing at another stop.
   (Task 3 test.)
4. A place that is both a done stop and a stop still ahead: the map card shows the remaining stop row first, then the
   done row. (Task 4 test.)
5. SHOW IN HOLD when no stops remain (everything delivered): Hold renders without crashing, the side panel lists the
   stop's boxes as delivered. (Task 5 test.)

---

### Task 1: Record moves per objective and leg

**Files:**
- Modify: `src/core/model/types.ts` (~130–145: add `StopMove`, `StopRecord.moves?`)
- Modify: `src/core/model/run.ts` (`cargoOf` ~89, `recordStop` ~113, `trackRun` ~130, `removeContract` ~304)
- Modify: `src/main/persistence.ts` (`stopOf` ~294, new `isMove` beside `isCargo` ~264)
- Test: `tests/core/model/run.test.ts`, `tests/main/persistence.runs.test.ts`

**Interfaces:**
- Produces:
  ```ts
  export interface StopMove { objectiveId: string; legId: string | null; side: 'pick' | 'drop'; scu: number; boxes: number }
  // StopRecord gains: moves?: StopMove[]   (absent on stops recorded before this change)
  ```

- [ ] **Step 1: Write the failing tests** in `run.test.ts`, describe `'stop moves (past stops)'`, using the file's
  `setup()` / `clocked()` / `leg()` helpers:
  - `records the objective and leg of a pickup`: after a `cargo.pickedUp` with `legId`, the last stop's `moves` equals
    `[{ objectiveId, legId, side: 'pick', scu, boxes }]` (boxes = same count as the matching `cargo` entry).
  - `a delivery records legId null`.
  - `merges moves of the same objective, leg and side within one stop` (two pickups of the same leg within
    `STOP_MERGE_MS` → one move with summed scu and boxes); a different objective of the same contract stays a separate
    move.
  - `removeContract drops its moves` (after `contract.remove`, no move of that contract's objectives remains).
  - Update the existing whole-stop `toEqual` assertion (~line 92) to include `moves`.
  In `persistence.runs.test.ts`: `keeps valid moves and drops malformed ones on load`, and `loads a stop without moves`
  (result has no `moves` key or `moves` undefined).
- [ ] **Step 2: Run** `npx vitest run --project node tests/core/model/run.test.ts tests/main/persistence.runs.test.ts` —
  expected FAIL (moves undefined).
- [ ] **Step 3: Implement.** `cargoOf` also returns `move: StopMove` (objectiveId and legId are already in scope; drop →
  `legId: null`). `recordStop` takes the move and merges it with a `withMove` helper keyed on objectiveId + legId + side.
  `removeContract` filters moves whose objective belongs to the removed contract (filter by the contract's objective
  ids before it is removed). `persistence.stopOf` keeps `moves` only when it is an array, filtered by `isMove`
  (string objectiveId, string|null legId, side pick|drop, finite scu ≥ 0, integer boxes ≥ 0); omit the key otherwise.
- [ ] **Step 4: Run** the same command — expected PASS; then `npx vitest run --project node tests/core` — PASS.
- [ ] **Step 5: Commit** `feat(run): record moves per objective and leg at each stop`.

### Task 2: Past stop view (pure derivation)

**Files:**
- Create: `src/core/model/pastStops.ts`
- Test: `tests/core/model/pastStops.test.ts`

**Interfaces:**
- Consumes: `StopMove`, `StopRecord`, `Run` (Task 1).
- Produces:
  ```ts
  export interface PastLine {
    side: 'pick' | 'drop'
    contractId: string
    objectiveId: string | null      // null: legacy stop whose contract has several objectives at this place
    commodity: string | null
    scu: number
    boxes: number
    /** pick: the objective's destination; drop: the place it was picked up (latest earlier pick stop of that objective, else its sole leg's location); null unknown */
    other: string | null
  }
  export interface PastDelivery { place: string | null; at: string; scu: number; boxes: number }
  export interface PastAfter {
    objectiveId: string
    commodity: string
    pickedHereScu: number
    pickedTotalScu: number          // all picks of this objective in the run; > pickedHereScu ⇒ partial
    delivered: PastDelivery[]       // drops of this objective at later stops, in order
    aboardScu: number               // state.aboard[objectiveId] ?? 0
  }
  export interface PastStopView {
    index: number                   // position in run.stops
    place: string | null
    at: string
    lines: PastLine[]
    after: PastAfter[]              // one per objective picked up here
    objectiveIds: string[]          // objectives picked up here (the hold pin); [] ⇒ SHOW IN HOLD hidden
  }
  export function pastStopView(state: Pick<AppState, 'run' | 'contracts' | 'aboard'>, index: number): PastStopView | null
  ```

- [ ] **Step 1: Write the failing tests** (build `AppState` slices by hand; no store needed):
  - `null for an index outside run.stops` and `null without a run`.
  - `lines from moves`: a pick move → line with commodity of the objective and `other` = destination; a drop move →
    `other` = the place of the latest earlier stop with a pick move of that objective.
  - `after lists later deliveries and what is still aboard`: picked 32 at stop 0, delivered 32 at stop 2 →
    `after[0].delivered = [{ place, at, scu: 32, boxes }]`, `aboardScu` from `state.aboard`.
  - `partial when the objective was picked up at more than one stop`: picks of 32 at stops 0 and 1 →
    `pickedHereScu 32`, `pickedTotalScu 64`.
  - `legacy stop (no moves) resolves objectives by place`: pick cargo of contract K at place P, K has exactly one
    objective with a pickup leg at P → one line with that objectiveId, `objectiveIds = [it]`.
  - `legacy stop that cannot be resolved hides the highlight`: K has two objectives with legs at P → line with
    `objectiveId: null`, `objectiveIds: []`.
  - `a removed contract's cargo is skipped` (contract missing from `state.contracts`).
  - `drop-only stop has no objectiveIds`.
- [ ] **Step 2: Run** `npx vitest run --project node tests/core/model/pastStops.test.ts` — FAIL (module missing).
- [ ] **Step 3: Implement** `pastStopView`. Legacy rule: for each `cargo` entry, candidate objectives of that contract
  are those with a pickup leg at `stop.place` (pick) or destination `stop.place` (drop); exactly one → resolved,
  else one line per cargo entry with `objectiveId: null`. Deliveries of later stops for legacy stops come from their
  `moves` when present, else their resolved cargo (same rule). A partly unresolved pick stop → `objectiveIds: []`.
- [ ] **Step 4: Run** the test — PASS.
- [ ] **Step 5: Commit** `feat(core): past stop view (lines, after, objectives loaded there)`.

### Task 3: Route list — openable done stops

**Files:**
- Modify: `src/client/components/route/DoneStops.tsx`
- Create: `src/client/components/route/pastStopText.ts` (copy helpers)
- Modify: `src/client/screens/RouteScreen.tsx` (~102 DoneStops; own the open stop)
- Modify: `src/client/theme.css` (~4781–4826 done-stop styles)
- Test: `tests/client/pastStops.test.tsx`, `tests/client/pastStopText.test.ts`

**Interfaces:**
- Consumes: `pastStopView` (Task 2); `commodityCodes`, `codeOf` (`src/core/model/commodityCodes.ts`); `<CargoMark mark commodity />`.
- Produces:
  ```ts
  // DoneStopsProps gains:
  openIndex: number | null; onToggle(index: number): void; view: PastStopView | null  // view of openIndex
  marks: ReadonlyMap<string, string>; onShowInHold(view: PastStopView): void
  // pastStopText.ts
  export function lineText(line: PastLine, locationById: ReadonlyMap<string, Location>): string
  export function afterText(after: PastAfter, mark: string, locationById: ReadonlyMap<string, Location>): string
  ```
  RouteScreen holds `const [openDone, setOpenDone] = useState<number | null>(null)` and passes it to the map in Task 4.

- [ ] **Step 1: Write the failing tests.**
  `pastStopText.test.ts` exact copy:
  - pick: `32 SCU · 2 BOXES → PORT TRESSLER`; drop: `32 SCU · 2 BOXES · FROM EVERUS HARBOR`; unknown other →
    `→ UNKNOWN PLACE` / `· FROM UNKNOWN PLACE`; 1 box → `1 BOX`.
  - after, delivered whole: `AG DELIVERED AT PORT TRESSLER 13:44`; partial objective:
    `AG: 32 OF 64 SCU DELIVERED AT PORT TRESSLER 13:44`; nothing delivered and aboard > 0: `ST STILL ABOARD`;
    several deliveries joined with ` · `. Clock via the existing `logClock`.
  `pastStops.test.tsx` (mock `useBca` with `bcaFixtures`):
  - `done rows are buttons and open in place`: click a row → `aria-expanded="true"`, detail shows `PICK` / `DROP`
    lines with a `.cargo-mark`, an `AFTER:` line and a `SHOW IN HOLD` button; click again → closed.
  - `only one done row open at a time`.
  - `next stop card stays rendered while a done stop is open`.
  - `SHOW IN HOLD is hidden when the view has no objectiveIds`.
  - `an open stop that disappears (UNDO) closes`: rerender with a shorter `run.stops` → no expanded row.
  - `done rows carry no stop number` (row text matches `/^✓ \d\d:\d\d · /`).
- [ ] **Step 2: Run** `npx vitest run --project client tests/client/pastStops.test.tsx tests/client/pastStopText.test.ts` — FAIL.
- [ ] **Step 3: Implement.** Each `.done-row` becomes a `<button className="done-row touch-target" aria-expanded>`
  with today's `doneStopText`; drop the line-through for an open row; detail `.done-detail` per mockup A
  (`.superpowers/brainstorm/934-1796626448/content/past-stops.html`): side label, `CargoMark`, `lineText`, then
  `AFTER: ` + after texts joined ` · `, then a cyan `SHOW IN HOLD` button. RouteScreen computes the view with
  `useMemo(() => openDone === null ? null : pastStopView(state, openDone))` and resets `openDone` to null when the
  view is null. `onShowInHold` is a RouteScreen prop wired in Task 5 (no-op default until then).
- [ ] **Step 4: Run** the tests — PASS; plus `npx vitest run --project client tests/client/runsUi.test.tsx tests/client/RouteScreen.test.tsx` — PASS.
- [ ] **Step 5: Commit** `feat(route): open a done stop in place (detail, after, SHOW IN HOLD)`.

### Task 4: Map — done stops in the place cards, ring on the open one

**Files:**
- Modify: `src/client/components/map/mapModel.ts` (~92 `done`, ~374 dedup)
- Modify: `src/client/components/map/RouteMap.tsx` (`RouteMapSync` ~20, `useRouteMap` ~51, cards ~124–137)
- Modify: `src/client/components/map/mapCards.ts` (`CardPlace`), `map/MapTargetCards.tsx` (`TargetCardActions` ~59,
  `PlaceRow` ~67), `map/scene/Targets.tsx`, `map/MapCanvas.tsx` (~200 `DoneMark`), the `WaypointCard` and
  `LocationTooltip` components
- Test: `tests/client/map/mapModel.test.ts`, `tests/client/map/mapTargets.test.tsx`, `tests/client/RouteScreen.map.test.tsx`

**Interfaces:**
- Consumes: `openDone` / `setOpenDone` from RouteScreen (Task 3); `doneStopText`, `stopCargoText` (`manifest/runsModel.ts`).
- Produces:
  ```ts
  // MapModel.done entries gain: stops: number[]   // run.stops indices at that place, in order
  // CardPlace gains:            done: { index: number; text: string }[]   // text: `✓ 13:21 · PICK 64 SCU · DROP 32 SCU`
  // TargetCardActions gains:    onOpenDone(index: number): void
  // RouteMapSync gains:         openDone: number | null; openDoneFromMap(index: number): void
  // DoneMark gains prop:        active: boolean   // cyan ring when its stops include openDone
  ```

- [ ] **Step 1: Write the failing tests.**
  - mapModel: `done keeps every run stop index of a place` (place visited at stops 1 and 4 → one entry,
    `stops: [1, 4]`).
  - mapTargets: `a body card lists done stops of its places with OPEN`; `OPEN calls onOpenDone with the stop index`;
    `a place both done and ahead lists the remaining stop first, then the done row`; `a waypoint card of a stop ahead
    also lists done stops at the same place`.
  - RouteScreen.map: `OPEN from the map opens the done row in the list and scrolls it into view`
    (`scrollIntoView` mocked); `opening a done row marks its DoneMark active`.
- [ ] **Step 2: Run** `npx vitest run --project client tests/client/map/mapModel.test.ts tests/client/map/mapTargets.test.tsx tests/client/RouteScreen.map.test.tsx` — FAIL.
- [ ] **Step 3: Implement.** `buildMapModel` collects indices per place instead of deduping them away. The card row
  is `✓ HH:MM · <stopCargoText>` with an `OPEN` button (≥ 56 px); `OPEN` closes the card (like `onSelectStop`) and
  calls `sync.openDoneFromMap(index)`, which RouteScreen maps to `setOpenDone(index)` plus `scrollIntoView` on that
  row. Markers and taps otherwise unchanged (P10). Same rows in the non-stop `LocationTooltip` + `BodySection` path.
- [ ] **Step 4: Run** the tests — PASS; then `npx vitest run --project client tests/client/map` — PASS.
- [ ] **Step 5: Commit** `feat(map): done stops in place cards; ring on the open stop`.

### Task 5: SHOW IN HOLD

**Files:**
- Modify: `src/client/App.tsx` (~296–304: state + props), `src/client/screens/RouteScreen.tsx` (prop `onShowInHold`)
- Modify: `src/client/components/hold/holdFocus.ts` (`Focus` union)
- Modify: `src/client/screens/HoldScreen.tsx` (props, `boxesOf` ~351, bar, side panel)
- Create: `src/client/components/hold/PastStopPanel.tsx`
- Modify: `src/client/theme.css`
- Test: `tests/client/holdPastStop.test.tsx`, `tests/client/holdFocus.test.tsx`

**Interfaces:**
- Consumes: `PastStopView`, `afterText` (Tasks 2–3).
- Produces:
  ```ts
  export type Focus = ... | { kind: 'stop'; objectiveIds: string[] }
  // App: const [pastStop, setPastStop] = useState<PastStopView | null>(null)
  // RouteScreen prop: onShowInHold(view: PastStopView): void  → App sets pastStop and setScreen('hold')
  // HoldScreen props gain: pastStop?: PastStopView | null; onClearPastStop?(): void
  ```

- [ ] **Step 1: Write the failing tests** (`holdPastStop.test.tsx`, fixtures from `bcaFixtures`):
  - `opens on the next stop BEFORE LOADING`: with `offset`/`phase` changed first, a new `pastStop` resets them to
    0 / `'before'`.
  - `lights the boxes of the stop's objectives and dims the rest`: boxes whose `objectiveId` is in
    `pastStop.objectiveIds` are in the bright set; `fadeOthers` true.
  - `bar reads BOXES LOADED AT HDMS-EDMOND · 13:21 and CLEAR ends the highlight` (calls `onClearPastStop`, pin null).
  - `side panel lists LOADED HERE and ALREADY DELIVERED`: aboard line `4 BOXES ABOARD → BAIJINI POINT` with mark;
    delivered line `2 BOXES · DELIVERED AT PORT TRESSLER 13:44`; partial objective adds `PART LOADED HERE (32 OF 64 SCU)`.
  - `with no remaining stops the panel still renders` (plan with zero stops; no throw; delivered list shown).
  - `another focus choice ends the stop highlight` (choosing a destination chip replaces the pin and calls `onClearPastStop`).
  - holdFocus: `stop pins toggle like other kinds`.
- [ ] **Step 2: Run** `npx vitest run --project client tests/client/holdPastStop.test.tsx tests/client/holdFocus.test.tsx` — FAIL.
- [ ] **Step 3: Implement.** On a new `pastStop` (effect keyed on its `index` + `at`): `setOffset(0)`, `setPhase('before')`,
  `focus.setPin({ kind: 'stop', objectiveIds })`. `boxesOf` for `'stop'` filters the shown boxes by `objectiveId`.
  Bar uses the existing amber notice style with a `CLEAR` button. `PastStopPanel` sits beside the hold (stacked under
  it below 900 px). Headings `LOADED HERE`, `ALREADY DELIVERED`.
- [ ] **Step 4: Run** the tests — PASS; then `npx vitest run --project client tests/client/HoldScreen.test.tsx` — PASS.
- [ ] **Step 5: Commit** `feat(hold): SHOW IN HOLD lights a past stop's boxes in the current hold`.

### Task 6: Whole-branch check and records

**Files:**
- Modify: `docs/superpowers/rulings.md` (add PS-R1..PS-R12 from spec §6/§6.1, one line each in the file's format)
- Modify: `README.md` Route section (one sentence: done stops open; SHOW IN HOLD)

- [ ] **Step 1:** `npm test` — expected all pass (≈4000 tests); `npm run typecheck` — clean.
- [ ] **Step 2:** `git diff --check main...HEAD` — no output.
- [ ] **Step 3:** Add the rulings and the README sentence.
- [ ] **Step 4: Commit** `docs: past stops rulings and README`.
