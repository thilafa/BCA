# Reader asks, never blocks — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Contracts come in even when a read lacks or doubts a value. BCA asks only for what really needs the owner,
keeps every pending read, resolves the game's "location" placeholder quietly, records planned routes for diagnosis,
and keeps one destination per pad in the hold, with the owner's moved boxes as the reference.

**Architecture:** The reader changes live in `src/core/reader/normalize.ts`, with its one caller in
`src/main/reader/orchestrator.ts`. The review queue is client-side, in `connection.ts` and `App.tsx`. CONFIRM MAX BOX is
one client component used in two places. Plan snapshots are written by the store into `Run`. The hold rule lives in
`src/core/hold/planner.ts`; pad chips are a new 3D overlay component beside `DestinationChips`.

**Tech Stack:** TypeScript, React 19, react-three-fiber, Vitest. Electron main process.

**Spec:** `docs/superpowers/specs/2026-12-05-reader-asks-design.md`. Read it in full before your task. Section numbers
(§n) below refer to it.

## Global Constraints

- Branch `reader-asks`. Commits end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. The author email
  stays the GitHub noreply address already configured.
- All code, UI copy, comments and docs are in English. UI copy is upper case, as elsewhere in the app.
- `src/core` stays free of Electron and React; the client imports only types from `@core`.
- Touch targets are at least 56 px (`touch-target`). Amber means estimated or uncertain; cyan means actions and the
  next stop; one colour per location (`AppState.locationColors`).
- No new visual forms: reuse existing chip, banner and panel styles.
- Never commit screenshots or raw game logs. Fixtures derived from the owner's reads may hold only text fields (titles,
  places, commodities, SCU, rewards).
- State schema stays `version: 4`; new fields are optional and an older state loads unchanged.
- Every new `HelpId` is used (`tests/core/helpCoverage.test.ts`).
- `npm test` and `npm run typecheck` are clean, with pristine output, before every commit.

## Review Focus

1. **Two reads arrive while one is being reviewed:** the open review must stay on its read, and the new ones queue
   behind it. Test in Task 3.
2. **The current location is unknown or stale when the placeholder is read:** the read must never invent a place (Pyro
   keeps the stand-in; elsewhere the pickup stays missing). Test in Task 2.
3. **A pin whose box id re-keys after an SCU edit:** the pin follows the box; it is not dropped silently. Test in
   Task 7.
4. **A cargo load larger than the empty pads:** the pad rule must fall back to mixing. It must never leave a box
   homeless that today's planner places. Test in Task 6.
5. **A narrow screen (360 px) with long titles** in the REMOVE confirmation, the CONFIRM MAX BOX panel and the queue
   banner: buttons keep their text inside. Test in Tasks 4, 5 and 9.

---

### Task 1: A missing max box size is not uncertain; full station names are certain (§1, §2)

**Files:**
- Modify: `src/core/reader/normalize.ts` (`normalizeRead`, the `flag` for `maxBoxSize`, the place flags)
- Test: `tests/core/reader/readerAsks.test.ts` (create)
- Test fixture: `tests/fixtures/reads/2026-12-05-covalex.json` (create). It holds the three `fields` objects of the
  owner's reads from the report, as text. Copy them from
  `%APPDATA%/BCA/captures/{22c7c630…,8dc4b407…,02a7c5ea…}.read.json`, keeping only `fields` and `matchedContractId`.
  It also holds a matching `RawRead` for each, built by hand from those fields: confidence 1, except the four
  "above micr" / "above C" destinations at 0.5, and `maxBoxSize: null`.

**Interfaces:**
- Produces: the unchanged `normalizeRead(raw, ref, ship)` signature for now; Task 2 adds a parameter.

- [ ] **Step 1: Write the failing tests** in `readerAsks.test.ts`:
  - `an absent max box size is null and not uncertain`: `raw.maxBoxSize` is `null`, and then `''`. Expect
    `fields.maxBoxSize === null` and `fields.uncertain` not containing `'maxBoxSize'`.
  - `an unreadable max box size stays uncertain`: `'abc'` → `uncertain` contains `'maxBoxSize'`.
  - `a low-confidence max box size that parses stays uncertain`: `'16'` at confidence 0.5 → uncertain.
  - `a station name read in full is certain whatever the engine confidence`:
    - `'Port Tressler above micr'` at 0.5 → `destinationId === 'Port Tressler'`, not uncertain;
    - `'Seraphim Station above C'` → `'Seraphim'` (the matched id), not uncertain;
    - the same rule applies to a pickup leg location (`objectives.0.pickups.0.location`).
  - `a partial station name stays uncertain`: `'Port Tress'` at 0.5 → uncertain.
  - `a guessed place stays uncertain`: a shared gateway name resolved only by the system hint stays uncertain.
  - `the three Covalex reads auto-apply`: build the state from the fixture: the CRU-L1 contract with its 4 log
    objectives, and the two ARC-L1 contracts with none. Normalize each fixture raw, then run `planAutoApply`. Expect:
    - read 1: `{ ok: true, kind: 'updated' }`, and its commands set `reward` to 79250;
    - read 2: `ok: true`, 4 `objective.added`;
    - read 3: `ok: true`, 4 `objective.added`.

- [ ] **Step 2: Run** `npx vitest run tests/core/reader/readerAsks.test.ts`. Expect FAIL: `maxBoxSize` uncertain, and
  the destinations uncertain.

- [ ] **Step 3: Implement.**
  - `maxBoxSize`: flag only when the raw text is present (non-empty after `clean`), as `pickups.*.scu` does at
    `normalize.ts:152-154`.
  - Places: add `const certainName = (text: string, id: string | null): boolean` in `normalize.ts`.
    - It takes the text before the first `/\s+above\s+/i`, or the whole text.
    - It is true when that part, trimmed and compared case-insensitively, equals `ref.locationById.get(id)?.name`.
    - Use it in the destination flag and in both pickup flags: a non-guessed place with `certainName` true skips the
      confidence check.

- [ ] **Step 4: Run** the focused test, then `npm test` and `npm run typecheck`. Expect PASS and clean output.

- [ ] **Step 5: Commit** `fix(reader): a missing max box size and a full station name are not doubts`.

### Task 2: The "location" placeholder is where the owner is (§5)

**Files:**
- Modify: `src/core/reader/normalize.ts` (`normalizeRead`, `placeMatcher`)
- Modify: `src/main/reader/orchestrator.ts:86` (pass the current location)
- Test: `tests/core/reader/readerAsks.test.ts` (extend), `tests/main/reader/orchestrator*.test.ts` (the existing
  orchestrator test file: one case)

**Interfaces:**
- Consumes: Task 1's `normalize.ts`.
- Produces: `normalizeRead(raw: RawRead, ref: ReferenceData, ship: Ship | null, here: string | null = null): ReadFields`.
  `here` is a location id, or null.

- [ ] **Step 1: Write the failing tests:**
  - `the placeholder is where the owner is, quietly`: `here = 'Everus Harbor'`, a Stanton read whose leg 0 location
    is `'location'`. Expect:
    - `pickups[0].locationId === 'Everus Harbor'`;
    - `rawLocation === 'location'`;
    - no `assumed`, and no uncertain path for that leg;
    - `readNotes(fields)` adds nothing for it;
    - `planAutoApply` on a bare matching contract gives `ok: true`, and the leg is added with `rawLocation:
      'location'`.
  - `in Pyro too`: `here = 'nyx-gateway-pyro'` gives that id, not assumed.
  - `an unknown current location keeps today's rule`: `here = null`:
    - in Pyro: the Nyx Gateway (Pyro) stand-in with `assumed`, as today;
    - in Stanton: `locationId === null`, uncertain.
  - `a current location that is not a known location id counts as unknown`: `here = 'Nowhere'` gives the `null`
    behaviour.
  - Orchestrator: `normalizeRead` receives `state.currentLocation`. Check it through a read of a placeholder leg with
    `deps.state()` returning `currentLocation: 'Everus Harbor'`.

- [ ] **Step 2: Run** the focused tests. Expect FAIL.

- [ ] **Step 3: Implement.**
  - `placeMatcher(raw, ref, here)`: for a location placeholder, return `{ id: here, guessed: false }` when `here` is a
    known id (no `assumed`). Otherwise use the existing stand-in logic.
  - `orchestrator.ts`: pass `state.currentLocation`.

- [ ] **Step 4: Run** the focused tests, `npm test` and `npm run typecheck`.

- [ ] **Step 5: Commit** `fix(reader): the game's location placeholder is where the owner is`.

### Task 3: A queue of reads waiting for review (§4)

**Files:**
- Create: `src/client/components/readNeeds.ts`
- Modify: `src/client/connection.ts` (snapshot `reads`, the `read.result` and `read.applied` cases, `dismissRead`,
  new `showRead`)
- Modify: `src/client/App.tsx` (auto-apply judges each queued read; banner wiring)
- Modify: `src/client/components/ReadBanner.tsx` (counter, NEEDS line, ‹ ›)
- Test: `tests/client/readQueue.test.tsx` (create), `tests/client/readNeeds.test.ts` (create)

**Interfaces:**
- Produces:
  - `needsText(fields: ReadFields): string[]`. Plain words for each `uncertain` path, in order and without
    duplicates: `TITLE`, `REWARD`, `MAX BOX SIZE`, `COMMODITY OF OBJECTIVE n`, `SCU OF OBJECTIVE n`,
    `PICKUP OF OBJECTIVE n`, `DESTINATION OF OBJECTIVE n`, `OBJECTIVES`. `n` is 1-based. Pickup leg paths
    (`objectives.i.pickups.j.*`) map to `PICKUP OF OBJECTIVE n`.
  - Snapshot: `reads: ReadResult[]`, oldest first, at most 10; when full, the oldest is dropped. `read: ReadResult |
    null` stays as the read on show.
  - `showRead(id: string): void` changes which read is on show; `dismissRead()` removes the read on show.
  - Reads with `target.mode === 'fill'` never enter `reads` (CF-R15).

- [ ] **Step 1: Write the failing tests:**
  - `readNeeds.test.ts`: each path maps as listed, duplicates collapse, and the order follows `uncertain`.
  - `readQueue.test.tsx`, driving the connection with fake socket messages, as existing client tests do:
    - three unclean reads leave `reads.length === 3`, with the newest on show;
    - `read.applied` for the second read removes it on every client;
    - `dismissRead` removes the one on show, and the next one shows;
    - an 11th read drops the oldest;
    - a clean read arriving while another is under review is auto-applied, and does not take the view;
    - a fill read never enters the queue;
    - the banner shows `READ 2/3 ·` and a `NEEDS:` line built from `needsText`;
    - `‹ ›` move between reads and are hidden with one read;
    - at 360 px width (container style), the REVIEW and DISCARD buttons keep their text inside (`scrollWidth <=
      clientWidth`).

- [ ] **Step 2: Run** the focused tests. Expect FAIL.

- [ ] **Step 3: Implement.**
  - The auto-apply `useLayoutEffect` iterates over every read in `reads` that is not yet `judged`. The per-read rules
    are unchanged.
  - The banner keeps today's look and adds the counter, the NEEDS line and the arrows.
  - The open review (`reviewing`) stays bound to the read it opened with, by id.

- [ ] **Step 4: Run** the focused tests, `npm test` and `npm run typecheck`.

- [ ] **Step 5: Commit** `feat(reader): reads waiting for review queue instead of replacing each other`.

### Task 4: CONFIRM MAX BOX (§3)

**Files:**
- Create: `src/client/components/ConfirmMaxBox.tsx`
- Modify: `src/client/help/helpText.ts` (new id `contract.confirmMaxBox`, with the tip text from §3 verbatim)
- Modify: `src/client/components/manifest/ContractsView.tsx` (the chip in an active contract's row)
- Modify: `src/client/components/route/StopList.tsx` (the panel on a pickup stop card)
- Modify: the stylesheet that holds the chip and panel styles; reuse the existing amber chip class
- Test: `tests/client/confirmMaxBox.test.tsx` (create)

**Interfaces:**
- Produces: `ConfirmMaxBox({ contractId, title, estimate, variant }: { contractId: string; title: string; estimate:
  number[] | null; variant: 'chip' | 'panel' })`.
  - `chip`: renders the amber `CONFIRM MAX BOX` chip. Tapping it opens the inline size row.
  - `panel`: renders the stop-card panel from §3.
  - Both send `{ type: 'field.edit', origin: 'user', contractId, objectiveId: null, field: 'maxBoxSize', value }` through the existing
    command path that the contract editor uses.
  - The sizes are those in `BOX_SIZES` that `allowedBoxSizes(ship)` allows.

- [ ] **Step 1: Write the failing tests:**
  - an active contract with `maxBoxSize: null` shows the chip in ContractsView;
  - a contract with a value, or one that is not active, shows none;
  - tapping the chip, then `16`, sends the edit with `value: 16`;
  - a pickup stop whose picks include such a contract with nothing collected shows the panel:
    - its title line reads `CONFIRM MAX BOX · <contract title>`;
    - its estimate line reads `BOXES ESTIMATED LARGEST FIRST: 16 + 4` for a 20 SCU pick;
  - once the contract has a value, the panel disappears;
  - a drop-only stop shows no panel;
  - the tip uses `contract.confirmMaxBox`;
  - at 360 px the size buttons wrap and keep their text inside.

- [ ] **Step 2: Run** the focused tests. Expect FAIL.

- [ ] **Step 3: Implement.** The estimate is the box sizes of that contract's pick lines at the stop (`CargoLine`
  boxes from the plan), joined with ` + `.

- [ ] **Step 4: Run** the focused tests, `npm test` and `npm run typecheck`.

- [ ] **Step 5: Commit** `feat(manifest,route): CONFIRM MAX BOX for contracts without a max box size`.

### Task 5: REMOVE confirmation keeps its buttons whole on narrow screens

**Files:**
- Modify: the CSS for `.finished-item.asking` (find it with `grep -rn "finished-ask\|finished-item" src/client`)
- Test: `tests/client/finishedContracts*.test.tsx` (the existing file: one case)

- [ ] **Step 1: Write the failing test:** at 360 px with a long title, the REMOVE and CANCEL buttons do not shrink below
  their content: `getComputedStyle(btn).flexShrink === '0'`, and the ask text has `min-width: 0` so that it wraps.
- [ ] **Step 2: Run.** Expect FAIL.
- [ ] **Step 3: Implement.**
  - Both buttons get `flex: none`.
  - The ask span gets `flex: 1 1 auto; min-width: 0`.
  - Below 480 px the row wraps (`flex-wrap: wrap`), with the buttons on their own line, aligned to the end.
- [ ] **Step 4: Run** the focused test, `npm test` and `npm run typecheck`.
- [ ] **Step 5: Commit** `fix(manifest): REMOVE confirmation buttons keep their text on narrow screens`.

### Task 6: One pad per destination (§7 rule)

**Files:**
- Modify: `src/core/hold/planner.ts` (`placeOnGrid`, the `homes` / `fresh` order at lines 170–192)
- Test: `tests/core/hold/padPerDestination.test.ts` (create); existing `tests/core/hold/**` must still pass

**Interfaces:**
- Produces: no signature change. Seeds (fixed and pinned boxes) count as bay occupants when deciding homes; Task 7
  relies on this.

- [ ] **Step 1: Write the failing tests** with the real MISC Hull B hold (`holdFor(ship, ref.holdData)`), as
  `tests/core/hold` tests already do:
  - `three destinations of 20 SCU each use three pads`: no bay holds boxes of two drop stops.
  - `a destination larger than one pad spans pads without mixing`: 50 SCU to X and 20 SCU to Y. X's pads hold only X.
  - `more cargo than empty pads falls back to mixing and leaves nothing homeless`: 16 destinations of 20 SCU. The
    homeless count is never higher than the count from the planner before this change (compute it in the test from
    the pre-change baseline numbers, written as constants).
  - `a pinned box claims its pad`: a pin of drop stop X in pad `hold-5`. The other destinations' units avoid `hold-5`
    while empty pads remain.
  - Ironclad and C2 regression: the routes small, A, B and C from `.superpowers/sdd/hold-filo-diagnosis.md` §2 have
    zero FILO concessions.

- [ ] **Step 2: Run.** Expect FAIL on the Hull B cases.

- [ ] **Step 3: Implement** the order from §7:
  1. bays that hold the same drop stop (from slots, including seeds);
  2. an empty loadable bay that fits the unit whole. Keep today's choice of which one: the final delivery takes the
     smallest; other units take the first in list order;
  3. open bays that hold other destinations;
  4. the existing spill and concession paths.
  - An existing test whose expected placements change: check each one against §7, and list every changed expectation,
    with the reason, in the report. Do not just update them.

- [ ] **Step 4: Run** `npx vitest run tests/core/hold`, then `npm test` (including the perf project) and
  `npm run typecheck`.

- [ ] **Step 5: Commit** `feat(hold): one pad per destination while empty pads remain`.

### Task 7: Moved boxes survive replanning; the hold recalculates off the command path when slow (§7.1)

**Files:**
- Modify: `src/core/model/boxIdentity.ts` (pins follow re-keyed boxes)
- Modify: `src/core/hold/routeHold.ts` (count dropped pins in the `PLACEMENT(S) NO LONGER VALID` warning)
- Modify: `src/core/model/store.ts` and `src/main/server.ts` only if the perf measurement (Step 4) exceeds the budget
- Test: `tests/core/hold/movedBoxes.test.ts` (create); a case in `tests/perf/` for the Hull B fixture

**Interfaces:**
- Consumes: Task 6 (seeds count as bay occupants).

- [ ] **Step 1: Write the failing tests:**
  - a pin survives adding a contract;
  - a pin survives a reroute (`manualOrder` change);
  - a pin survives an SCU edit that re-keys the box: it is re-keyed onto the same physical box by `boxIdentity`;
  - a pin whose spot is no longer legal is counted in the warning, and `boxPins` loses it in the same command, not
    silently later;
  - perf: `buildPlan` on a Hull B state with 3 contracts, 6 destinations and 8 pins, timed over 20 runs. Record the
    median in the report.

- [ ] **Step 2: Run.** Expect FAIL on the re-key and warning cases.

- [ ] **Step 3: Implement** the re-key and the warning count.

- [ ] **Step 4: Decide the off-path recalculation from the measured median.**
  - At or under 150 ms: change nothing in the store or server. Record `RK-R?: hold recalculation stays on the command
    path — median <n> ms on Hull B fixture — a slower ship could stutter` in the report.
  - Over 150 ms: the store answers commands with the route part and keeps the last hold view. It recomputes the hold
    300 ms after the last command and broadcasts a snapshot then. Add a test with fake timers.

- [ ] **Step 5: Run** focused, `npm test` and `npm run typecheck`. **Commit** `fix(hold): moved boxes stay the reference through replanning`.

### Task 8: Keep the planned route with the run (§6)

**Files:**
- Modify: `src/core/model/types.ts` (`Run.plans?: PlanSnapshot[]`, and the archived run type in history)
- Modify: `src/core/model/store.ts` (append a snapshot when the stop order changes)
- Modify: `src/core/model/run.ts` (archive keeps `plans`)
- Test: `tests/core/model/planSnapshots.test.ts` (create)

**Interfaces:**
- Produces:
  ```ts
  export interface PlanSnapshot {
    at: string
    start: string | null
    stops: { place: string; pick: { contractId: string; scu: number }[]; drop: { contractId: string; scu: number }[] }[]
  }
  ```

- [ ] **Step 1: Write the failing tests:**
  - adding a contract that changes the order appends one snapshot;
  - a command that leaves the stop order and amounts the same appends none;
  - the 51st snapshot drops the first;
  - ARCHIVE RUN carries `plans` into the history run;
  - a state and a history file without `plans` load unchanged;
  - no client screen renders them (a grep test is not needed; the type is not imported by `src/client`).
- [ ] **Step 2: Run.** Expect FAIL.
- [ ] **Step 3: Implement.** Compare the new snapshot's `start` and `stops` with the last one, ignoring `at`.
- [ ] **Step 4: Run** focused, `npm test` and `npm run typecheck`.
- [ ] **Step 5: Commit** `feat(run): keep the planned route with the run for diagnosis`.

### Task 9: A destination chip on each pad (§7 chip)

**Files:**
- Create: `src/client/components/hold/PadChips.tsx`
- Modify: `src/client/components/hold/HoldCanvas.tsx` (render it), `src/client/components/hold/holdModel.ts` (a pure
  `padDestinations(step, boxes): { bayId: string; places: string[] }[]`)
- Modify: `src/client/components/hold/HeldStopView.tsx` and the overlay card view, if they render their own canvas
- Test: `tests/client/padChips.test.tsx` (create), `tests/client/holdModel*.test.ts` (extend)

**Interfaces:**
- Produces: `padDestinations` (pure), and `PadChips({ pads, highlight, onHighlight })`. The highlight state is the one
  `DestinationChips` already uses.

- [ ] **Step 1: Write the failing tests:**
  - `padDestinations` gives one entry per bay with boxes, with each bay's distinct drop places in drop order;
  - an empty bay gives no entry;
  - the chip shows the place's short name in its location colour, using the `DestinationChips` style;
  - a bay with two places shows `MIXED`;
  - hovering or pinning a chip sets the same highlight as the destination chips;
  - the chips render in BEFORE and in AFTER LOADING.
- [ ] **Step 2: Run.** Expect FAIL.
- [ ] **Step 3: Implement** with drei `Html`, anchored above each bay's top centre, as `HoldHtml` anchors labels. The
  chips are hidden when the camera is inside the hull (follow the existing label rule in `HoldHtml`).
- [ ] **Step 4: Run** focused, `npm test` and `npm run typecheck`.
- [ ] **Step 5: Commit** `feat(hold): a destination chip on each pad`.

### Task 10b: No question marks in place of values (owner, 2026-12-06)

Owner rule: it does not sound professional to ask the player what they are looking at. BCA states what it knows and
asks only through action cards, for things it cannot know: SCU HERE?, CONFIRM MAX BOX, and WHICH CONTRACT? /
WHICH PICKUP IS THIS? in reviews. Those stay. A value BCA lacks is shown as `—` in the muted tone, never as `?`.

- `FRONT?` becomes `FRONT`. When the bow comes from the convention rather than the grid markup, the chip looks the
  same as for a known bow. The arrow keeps pointing where it does today.
- `REWARD ?` (`src/client/components/manifest/ContractDetail.tsx:241`) and `MAX BOX ?`
  (`src/client/components/manifest/ManifestTable.tsx:105`) show `—`. Where the label must stay readable, the label
  stays and only the value becomes `—`.

**Files:**
- Modify: `src/client/components/hold/holdCompass.ts` (remove `FRONT_GUESS_LABEL`; chips no longer depend on
  `known` for text or tone); `src/client/theme.css:3722` comment; the code in `src/core/hold/fleetyardsGrids.ts`
  that says `FRONT?` (lines near 491 and 640)
- Test: the existing holdCompass tests (update the guess cases)

- Modify also: `ContractDetail.tsx`, `ManifestTable.tsx` and their tests.
- [ ] **Step 1:** Change the tests:
  - a convention bow gives a chip whose parts are `[{ text: 'FRONT', tone: 'green' }]`, with a green border, the same
    as a known bow;
  - a contract with no reward shows `—` in ContractDetail;
  - a contract with no max box size shows `—` in ManifestTable;
  - a grep over `src` for `FRONT?`, `REWARD ?` and `MAX BOX ?` finds nothing.
- [ ] **Step 2: Run.** Expect FAIL.
- [ ] **Step 3: Implement.** Keep `FrontArrow.known`; it is still used for the arrow placement logic.
- [ ] **Step 4: Run** focused, `npm test` and `npm run typecheck`.
- [ ] **Step 5: Commit** `fix(hold): FRONT without a question mark`.

### Task 10: Docs and rulings

**Files:**
- Modify: `docs/superpowers/rulings.md` (a `## Reader asks (2026-12-05)` section with every `RK-R*` ruling from the
  ledger)
- Modify: `docs/superpowers/decisions-log.md` (owner decisions of 2026-12-05, in plain words)
- Modify: `README.md` (a short Hold note on pad chips and the CONFIRM MAX BOX chip, in player language)

- [ ] **Step 1:** Write the three edits.
- [ ] **Step 2:** Run `npm test` (help coverage and doc checks).
- [ ] **Step 3: Commit** `docs: reader asks — rulings, decisions, README`.
