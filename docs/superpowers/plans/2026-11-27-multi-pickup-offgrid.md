# BCA Multi-pickup & Off-grid Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Contracts with several pickups get one pickup leg each. A leg's SCU is estimated until the owner enters the real amount on arrival, and BCA reroutes after each entry. Cargo above the grid is tracked as off-grid and makes the route drop cargo first. A contract detail panel shows every pickup and drop-off.

**Architecture:**
- **Legs:** `Objective.pickups: PickupLeg[]`, with `legAmounts()` as the single source of estimates.
- **Route:** the solver gets one job per uncollected leg plus one drop-only job per objective.
- **Boxes:** waiting boxes get leg-scoped ids; aboard and delivered boxes keep the Plan 2 per-objective identity.
- **Off-grid:** a solver rule ("no net load increase while over the grid") plus a hold-planner `'offgrid'` pseudo-bay.
- **State:** version 3, with a v2→v3 migration.

**Tech Stack:** Plans 1–3 stack. No new dependencies.

**Spec:** [docs/superpowers/specs/2026-11-27-multi-pickup-offgrid-design.md](../specs/2026-11-27-multi-pickup-offgrid-design.md). Its "Decisions after the builder check" section is binding. The plan builds on branch `plan-3-reader` after its final fix wave, on a new branch `plan-3b-multipickup`.

## Global Constraints

- All earlier global constraints apply:
  - English in repo and app;
  - user edits win, and provenance is kept;
  - uncertainty is amber, errors are red, magenta only for the route line;
  - touch targets ≥ 56 px;
  - no new dependencies;
  - a confirmed box spot never moves unless its box left.
- Every estimated or deduced number is labeled `EST` / `DEDUCED` and is amber until known. Exception: a deduced value prefilled at its own stop is not amber.
- BCA never refuses what the owner says is aboard. An amount that doesn't fit becomes off-grid.
- Exact UI copy:
  - `SCU HERE?`, `NONE HERE`, `CONFIRM`, `EST`, `DEDUCED`
  - `NOTHING LEFT TO COLLECT?`, `MAY NOT FIT`
  - `+N SCU OFF-GRID`, `OFF-GRID — DROP FIRST`, `NO ROUTE WITHOUT LOADING OVER THE GRID`
  - `MOVE BACK TO GRID`, `N PICKUPS`, `N DROP-OFFS`
  - `MORE THAN THE CONTRACT TOTAL (T SCU)`, where N and T are numbers.
- Leg ids:
  - log legs `${objectiveId}~p${N}` (N = marker index);
  - single legs from migration or the manual default `${objectiveId}~p0`;
  - user-added legs `${objectiveId}~u${k}`.
- Waiting box ids `${legId}#${k}`. Aboard and delivered box ids stay `${objectiveId}#${k}`.
- Provenance paths for legs: `objectives.<objectiveId>.pickups.<legId>.scu` and `objectives.<objectiveId>.pickups.<legId>.location`.

## Review Focus

1. **Entry above the remaining total** (e.g. 250 when 150 of 300 is already known): the command is rejected with `MORE THAN THE CONTRACT TOTAL (300 SCU)`, state is unchanged, and the UI shows the message red. Test in Task 1 and Task 7.
2. **Restart mid-run** with unknown legs, a collected leg and off-grid toggles: everything survives `loadState`, and v2 files migrate with every aboard box id and confirmed spot intact. Test in Task 1 and Task 5.
3. **Log resync re-emits pickup markers** after the owner changed a leg's location: there are no duplicate legs and the owner's location wins. Test in Task 2.
4. **The owner's 150-at-the-first-pickup** pushes the load over the grid mid-route: no stop raises load while over the grid, the excess shows off-grid, and every STOP COMPLETE is accepted until the run finishes. Covered by the golden cycle test in Task 5.
5. **UNDO of a `SCU HERE?` confirm** restores the estimates, the leg's unknown state and the waiting box ids. Test in Task 3.

---

### Task 1: Pickup legs in the model, state v3

**Files:**
- Create `src/core/model/legs.ts`.
- Modify:
  - `src/core/model/types.ts`: `PickupLeg`; `Objective.pickups` replaces `pickup`/`rawPickup`; `AppState` version 3 with `collected` and `boxOffGrid`.
  - `src/core/model/commands.ts`: new commands and `cargo.pickedUp.legId`.
  - `src/core/model/store.ts` if undo/replay needs it.
  - `src/main/persistence.ts`: v2→v3 migration.
  - Every reader of `objective.pickup`/`rawPickup` across `src/` (grep), switched to the helper.
- Tests: `tests/core/model/legs.test.ts`, `tests/core/model/legCommands.test.ts`, `tests/main/persistence.v3.test.ts`.

**Interfaces — Produces:**
- `interface PickupLeg { id: string; location: string | null; rawLocation: string | null; scu: number | null; source: 'log' | 'reader' | 'user' | 'single' }`
- `interface LegAmount { legId: string; scu: number; kind: 'known' | 'estimated' | 'deduced' }`
- `function legAmounts(objective: Objective, orderHint?: readonly string[]): LegAmount[]`
  - Known legs keep `scu`.
  - Exactly one unknown leg → `deduced` = max(0, total − Σ known).
  - Otherwise the remainder is split evenly over the unknown legs in integer SCU, with leftovers going to the earliest legs in `orderHint` (default: array order).
- `function soleLeg(o: Objective): PickupLeg | null`: the only leg, or null.
- `function objectivePickup(o: Objective): string | null`: `soleLeg(o)?.location ?? null`.
- New `Command` members:
  - `leg.setScu { origin: Origin; objectiveId; legId; scu: number | null }`
  - `leg.add { origin: 'user'; objectiveId; location: string | null }`
  - `leg.remove { origin: 'user'; objectiveId; legId }`
  - `leg.setLocation { origin: Origin; objectiveId; legId; location: string | null; rawLocation?: string | null }`
  - `box.setOffGrid { origin: 'user'; boxIds: string[]; offGrid: boolean }`
- `cargo.pickedUp` gains `legId?: string`, which adds `scu` to `collected[legId]`.
- `AppState`: `version: 3; collected: Record<string, number>; boxOffGrid: string[]`.

Rules:
- `leg.setScu` rejects (no state change, problem string `MORE THAN THE CONTRACT TOTAL (${scuTotal} SCU)`) when Σ known legs including this one > `scuTotal`.
- `leg.setScu` on a leg with `collected > 0` also sets `collected[legId] = scu` and adjusts `aboard` by the difference (floored at 0).
- `field.edit` with field `pickup` is accepted only for objectives with exactly one leg, mapping to that leg's location; otherwise it is rejected.
- `leg.remove` is rejected when the leg has `collected > 0`.
- `contract.manual` objectives without `pickups` get one `~p0` leg with `scu = scuTotal`, `source: 'single'`.
- **Migration v2→v3:**
  - each objective gets `[{ id: '~p0'-style, location: pickup, rawLocation: rawPickup, scu: scuTotal, source: 'single' }]`;
  - `collected[legId] = aboard + delivered` of that objective;
  - `boxOffGrid: []`;
  - aboard, delivered, `boxPlacements` and `boxPins` are untouched.

- [ ] **Tests (write first, record RED):**
  - `legAmounts`: [300, legs unknown×3] → 100/100/100 estimated; known 150 → 75/75; known 150+120 → last deduced 30; known 200+150 → deduced 0; leftovers: total 100 over 3 unknown → 34/33/33 in hint order.
  - `leg.setScu`:
    - 250 when 150 of 300 is known → rejected with the exact message, state identical;
    - `null` → back to unknown;
    - on a collected leg, adjusts aboard.
  - `cargo.pickedUp {legId}` increments `collected`.
  - `field.edit pickup` on a 2-leg objective is rejected.
  - `leg.remove` of a collected leg is rejected.
  - Provenance: a log `leg.setLocation` after a user one raises a conflict and does not overwrite (user wins).
  - Persistence: the Plan 2/3 v2 fixture files (`tests/fixtures/state/*.json`, or build one from the existing persistence tests) load as v3 with identical aboard, delivered, placements and pins and one single leg per objective. A v3 round trip with unknown legs, `collected` and `boxOffGrid` is lossless.
- [ ] Implement; switch every `objective.pickup` read to `objectivePickup()`. Run `npm test` and `npm run typecheck`: PASS.
- [ ] Commit `feat(model): pickup legs and state v3`.

### Task 2: Log → legs

**Files:**
- Modify `src/core/log/toCommands.ts` and `src/core/log/markerResolve.ts`: a helper for all pickup markers, not only `soleMarker`.
- Modify `src/core/model/commands.ts`: `objective.added` reducer creates legs from a new optional `pickupLegs` field.
- Test: `tests/core/log/multiPickup.test.ts`.

**Interfaces:**
- Consumes Task 1 (`PickupLeg`, `leg.setLocation`).
- Produces:
  - `objective.added` gains `pickupLegs?: { index: number; pos: MarkerPos | null }[]`.
  - `function pickupMarkers(entry: MarkerEntry): { index: number; point: MarkerPoint }[]` in `markerResolve.ts`.

Rules:
- **One pickup marker:** one leg `~p${N}` with `scu = scuTotal`, `source: 'single'`; location filled as today.
- **N > 1 markers:** N legs `~p${index}`, `scu: null`, `source: 'log'`, each location resolved with `locationAt` (strict rule; unresolved → null with `rawLocation` null).
- **Markers arriving after the objective:** add the missing legs and fill null locations only. Existing ids never renumber.
- **Resync replay:** produces no new legs and never overwrites a user-set location (raises a conflict as today).
- **A single-leg objective that later gets a second marker:** becomes multi; the first leg's `scu` becomes null unless it is `user`/`reader` provenance or collected.

- [ ] **Tests (first, RED):**
  - synthetic log lines (anonymized style of `tests/fixtures/logs`) for a contract with 3 pickup markers + 1 "Deliver 0/300" → 3 legs, scu null, located;
  - markers after the objective line → same result;
  - resync twice → still 3 legs;
  - user `leg.setLocation` then resync → user location kept and a conflict raised;
  - two markers at the same location → 2 legs;
  - the existing single-pickup fixture runs (`run-01..09`) produce exactly one `single` leg per objective with the same locations as before (regression).
- [ ] Implement, PASS, commit `feat(log): one pickup leg per marker`.

### Task 3: Boxes and route over legs; load range

**Files:**
- Modify:
  - `src/core/plan/boxes.ts`: per-leg waiting segment; `parseBoxId` understands leg ids.
  - `src/core/plan/buildPlan.ts`: jobs per leg; `CargoLine.legId`/`estimated`; `PlanStop.loadRange`/`mayNotFit`.
  - `src/core/model/boxIdentity.ts`: re-key from `${legId}#k` waiting ids into aboard ids on `cargo.pickedUp {legId}`.
  - `tests/perf/plan.perf.test.ts`.
- Test: `tests/core/plan/legsPlan.test.ts`.

**Interfaces:**
- Consumes Task 1 (`legAmounts`, `collected`).
- Produces:
  - `ObjectiveBoxes.waitingByLeg: { legId: string; sizes: number[] }[]`. Each uncollected leg's amount from `legAmounts`, split with `splitIntoBoxes(amount, maxBoxFor(contract), allowed)`; ids `${legId}#${k}`.
  - `parseBoxId(id): { objectiveId: string; legId: string | null; index: number } | null`.
  - `CargoLine` gains `legId: string | null; estimated: boolean`.
  - `PlanStop` gains `loadRange: { min: number; max: number }; mayNotFit: boolean`.

Rules:
- **Route jobs:**
  - one pickup job per leg with collected = 0 and amount > 0, `id = legId`, at the leg location, delivering at the objective destination;
  - one drop-only job per objective with aboard > 0, `id = objectiveId`, pickup null.
- Legs with a null location go to `PlanView.unmatched` with `field: 'pickup'` and are not planned (as today).
- **`loadRange` per stop:**
  - `min` is the planned `loadAfter`;
  - `max` is the largest `loadAfter` at that stop over the worst-case variants, where for each objective with ≥ 2 unknown legs, each one in turn takes the whole remainder and the others 0, with the same stop order (not re-solved);
  - `mayNotFit = max > capacity`.

- [ ] **Tests (first, RED):**
  - **The owner's example** (C2 696 SCU, 400 aboard elsewhere, 300 over A/B/C → D):
    - the plan picks 100/100/100 estimated and visits A, B and C before D's drop of this objective;
    - after `leg.setScu`+`cargo.pickedUp` 150 at A, the remaining are 75/75;
    - after 120 at B, C is deduced 30;
    - `loadRange.max` at A = 400 + 300 and `mayNotFit` true (696).
  - Box ids: waiting `${legId}#k`; after the pickup they are re-keyed to `${objectiveId}#k` by size, and confirmed aboard spots are unchanged.
  - **UNDO of the confirm batch** restores leg `scu: null`, the estimates 100/100/100 and the waiting ids (Review Focus 5).
  - Unmatched leg location → in `unmatched`, not planned.
  - Perf case: 10 contracts, 3 with 3 pickups each, `buildPlan` median < `BUDGET_MS`.
- [ ] Implement, PASS (including `npm run test:perf`, or the perf project as configured), commit `feat(plan): route and boxes over pickup legs`.

### Task 4: Off-grid rule in the solver

**Files:**
- Modify `src/core/plan/route.ts` (evaluator, exact search, heuristic, local search) and `src/core/plan/buildPlan.ts` (`PlanView.offGridScu`, `PlanView.overflowForced`).
- Test: `tests/core/plan/offGridRoute.test.ts`.

**Interfaces:**
- `RouteResult` gains `overflowForced: boolean`.
- `PlanView` gains `offGridScu: number`: max(0, SCU aboard now − capacity), 0 without a ship.
- `PlanView` gains `overflowForced: boolean`.

Rules:
- The start load may exceed `capacity`.
- While a stop's arrival load > capacity, the stop's `loadAfter` must be ≤ its arrival load, so mixed stops are allowed when net ≤ 0.
- Every search path enforces the rule.
- If no complete route satisfies it, solve again without it and set `overflowForced: true`.
- A manual order (`fixedOrder`) is evaluated as given; a violation sets `overflowForced: true`, it is not reordered.

- [ ] **Tests (first, RED):**
  - start 760 aboard on 696: the first stop is a drop (no pickup-only stop before load ≤ 696);
  - a mixed stop dropping 64 and picking 32 while over capacity is allowed;
  - only pickups possible while over → planned anyway with `overflowForced: true`;
  - a manual order violating the rule → `overflowForced: true`, order kept;
  - without a ship (capacity Infinity) → the rule never triggers;
  - the existing route tests stay green (regression).
- [ ] Implement, PASS, commit `feat(route): drop first while over the grid`.

### Task 5: Off-grid in the hold; golden cycle

**Files:**
- Modify:
  - `src/core/hold/types.ts`: `OFFGRID_BAY = 'offgrid'`; `HoldStep.offGrid: BoxPlacement[]`; `HoldStep.moveBack: string[]`.
  - `src/core/hold/planner.ts` and `src/core/hold/routeHold.ts`: overflow → off-grid.
  - `src/core/model/commands.ts`: `box.setOffGrid` reducer; prune `boxOffGrid`.
  - `src/core/model/placement.ts` / `support.ts`: `'offgrid'` is never support-checked and has no geometry.
- Tests: `tests/core/hold/offGrid.test.ts`, `tests/core/model/goldenMultiPickup.test.ts`.

**Interfaces:**
- Consumes Tasks 1–4.
- Produces:
  - `planHold` opts gain `offGridPinned: readonly string[]`;
  - `HoldStep.offGrid` holds placements with `bayId: 'offgrid'` and `x` = slot index (0..), y = z = 0, real w/l/h of the box;
  - `HoldStep.moveBack` lists the off-grid box ids that would now fit on the grid.

Rules:
- Boxes in `state.boxOffGrid` are off-grid first.
- When aboard boxes still don't fit, the excess is taken from unconfirmed boxes, soonest-delivered first, until the rest fits. A confirmed grid spot is never moved.
- `box.setOffGrid {offGrid: true}` adds the ids and deletes their `boxPlacements`; `{offGrid: false}` removes them.
- `box.move` of an off-grid box onto a bay removes it from `boxOffGrid`.
- Delivered or vanished ids are pruned from `boxOffGrid` in the same reducer pass that rekeys.

- [ ] **Tests (first, RED):**
  - C2 grid 696 with 760 aboard → `offGrid` boxes sum ≥ 64 and are the soonest-delivered unconfirmed ones; confirmed spots unchanged;
  - a toggle on a box that fits → it stays off-grid;
  - after a drop frees space → `moveBack` lists it, and it is not moved automatically;
  - `box.move` back to a bay clears the toggle;
  - persistence round trip of toggles (Review Focus 2).
  - **Golden cycle** (pure core, extends the Plan 2 golden test style). Mixed box sizes, 3 contracts including a 3-pickup 300 SCU one:
    1. enter 150 at the first pickup (pushing over the grid), then 120, then confirm the deduced 30;
    2. a delivery in pull order;
    3. a `NONE HERE` leg (`leg.setScu 0`) on another contract;
    4. a restart (`loadState` round trip);
    5. UNDO and redo of one confirm.

    Assert at every step:
    - the route always finishes;
    - hold boxes aboard (grid + off-grid) == aboard SCU exactly;
    - no stop raises load while over the grid unless `overflowForced`;
    - no STOP COMPLETE command is rejected;
    - confirmed spots never move unless their box left.
- [ ] Implement, PASS, commit `feat(hold): off-grid boxes and drop-first golden cycle`.

### Task 6: Contract detail panel and manifest rows

**Files:**
- Create `src/client/components/manifest/ContractDetail.tsx`.
- Modify:
  - `ManifestTable.tsx` and `manifestModel.ts`: a multi-pickup row shows `N PICKUPS` + an unknown-count chip; single→multi contracts show `N DROP-OFFS`;
  - Route stop cards and Hold lists: tapping a contract opens the panel;
  - `App.tsx`/`BcaProvider.tsx` for the open-panel state.
- Test: `tests/client/ContractDetail.test.tsx`.

**Interfaces:**
- Consumes `legAmounts`, the leg commands and the `PlanView` fields above.
- Produces `function openContractDetail(contractId: string): void`, exposed from `BcaProvider` context.

Panel layout:
- **Header:** title and reward.
- **PICKUPS table:** location (existing `LocationPicker`), SCU with an `EST`/`DEDUCED` amber badge or a plain known value (stepper), collected, `NONE HERE`, remove (disabled when collected), `+ PICKUP`.
- **DROP-OFFS table:** destination, SCU, delivered.
- **Totals.**
- **APPLY & RECALCULATE:** one user batch with the existing impact preview. **DISCARD.**
- A rejected `leg.setScu` shows the message red inline.

- [ ] **Tests (first, RED):**
  - a 3-leg contract renders 3 pickup rows with `EST` badges and amber;
  - setting 150 on one row shows the others as `EST` 75;
  - APPLY sends exactly one `batch` with `leg.setScu` origin `user`;
  - entering 250 with 150 known shows `MORE THAN THE CONTRACT TOTAL (300 SCU)` and APPLY is disabled;
  - the manifest row shows `3 PICKUPS` and chip `2 ?` (unknown count);
  - a single→multi contract shows `2 DROP-OFFS`.
- [ ] Implement, PASS, commit `feat(client): contract detail panel`.

### Task 7: Stop "SCU HERE?", hold bar range, off-grid UI

**Files:**
- Create `src/client/components/hold/ScuHereCard.tsx`.
- Modify:
  - `StopChecklist.tsx`: per-box `OFF-GRID` toggle; `MOVE BACK TO GRID` suggestions;
  - the hold bar in `components/manifest/SidePanels.tsx`: range, `MAY NOT FIT`, off-grid overflow;
  - `TopBand.tsx`: `OFF-GRID` chip;
  - `components/route/RouteHeader.tsx`: banners;
  - `HoldCanvas.tsx`: OFF-GRID pad outside the bays with a red outline, boxes drawn as on bays.
- Tests: `tests/client/ScuHere.test.tsx`, `tests/client/offGridUi.test.tsx`.

**Interfaces:** consumes Tasks 1–6.

Rules:
- At a stop with an uncollected leg there:
  - the card titled `SCU HERE?` shows the commodity and the contract;
  - a stepper uses the contract's allowed box sizes plus ±1 and allows free entry;
  - an estimate is prefilled in amber, a deduced value is prefilled plain;
  - `CONFIRM` sends one batch `leg.setScu` + `cargo.pickedUp {legId, boxIds, placements}`;
  - `NONE HERE` sends `leg.setScu 0`;
  - a deduced 0 shows `NOTHING LEFT TO COLLECT?`.
- **Hold bar:**
  - `224–310 SCU` when `loadRange.max > min`;
  - amber `MAY NOT FIT` when `mayNotFit`;
  - over 100% → the bar overflows red with `+N SCU OFF-GRID`.
- **Route header:**
  - `OFF-GRID — DROP FIRST` (red) when `offGridScu > 0`;
  - `NO ROUTE WITHOUT LOADING OVER THE GRID` (red) when `overflowForced`.
- Touch ≥ 56 px.

- [ ] **Tests (first, RED):**
  - CONFIRM 150 sends exactly the two commands in one batch;
  - a rejected entry shows the message red and sends nothing;
  - NONE HERE;
  - deduced prefilled not amber;
  - the bar range text and `MAY NOT FIT`;
  - the overflow text `+64 SCU OFF-GRID`;
  - both route banners;
  - the OFF-GRID toggle sends `box.setOffGrid`;
  - `MOVE BACK TO GRID` listed from `moveBack`.
- [ ] Implement, PASS, `npx electron-vite build`, commit `feat(client): scu here, load range and off-grid`.

### Task 8: Reader pickups

**Files:**
- Modify:
  - `src/main/reader/prompt.ts`: `ContractReadSchema` objectives get `pickups: { location: string | null; scu: string | null }[]`. The prompt says per-pickup amounts are usually not shown, and null is expected.
  - `src/core/reader/types.ts`: `RawRead`/`ReadFields` objectives get `pickups`; the single `pickup` is kept only as a fallback when `pickups` is empty.
  - `src/core/reader/normalize.ts`: each pickup location goes through the strict matcher.
  - `src/main/reader/paddleParse.ts`: "Collect X from A" lines become pickups.
  - Quick Fix prefill: legs are created or updated with `source: 'reader'`; amber until APPLY.
  - `scripts/eval-reader.mjs` scoring and `src/core/reader` eval score, if it lives there: compare the location set and any non-null amounts. A label without `pickups` stays valid.
- Tests: extend the existing reader/normalize/paddleParse/evalScore/QuickFix.read tests.

Rules:
- A read with N pickups for a matched contract proposes N legs: existing legs matched by location, new ones as `leg.add`.
- An amount over the remaining total is red and blocks APPLY of that field, with the same message as the command.

- [ ] **Tests (first, RED):**
  - paddle parse of two "Collect Agricium from …" lines → 2 pickups;
  - normalize matches both locations;
  - QuickFix prefill on a matched 3-leg contract fills locations without touching known amounts;
  - an eval label without pickups still scores.
- [ ] Implement, PASS, commit `feat(reader): read pickup lists`.

### Task 9: Verification

- [ ] `npm test`, `npm run typecheck`, `npx electron-vite build`.
- [ ] **Controller smoke** in the built app with isolated user data:
  1. seed a 3-pickup 300 SCU contract plus others on a C2 via a `contract.manual` batch with 3 legs;
  2. Manifest shows `3 PICKUPS`; the detail panel shows EST 100×3;
  3. at the first stop, `SCU HERE?` 150 → estimates 75/75, the route recomputed;
  4. push over the grid → `+N SCU OFF-GRID`, `OFF-GRID — DROP FIRST`, OFF-GRID pad in 3D;
  5. finish the run with STOP DONE;
  6. UNDO works.
- [ ] Owner REVIEW item: confirm in game a multi-pickup contract's markers and that per-pickup amounts are not on the contract screen.

### Task 6b: Manifest views (owner feedback, rulings MP-R11/MP-R12)

**Files:**
- Modify: `src/client/screens/ManifestScreen.tsx`, `components/manifest/ManifestTable.tsx`, `manifestModel.ts`, `contractDetailModel.ts`, `theme.css`.
- Create: `components/manifest/ContractsView.tsx`, `components/manifest/PickupsView.tsx`.
- Tests: `tests/client/manifestViews.test.tsx`.

**Interfaces:**
- `type ManifestView = 'contracts' | 'pickups' | 'dropoffs'`
- `function contractsModel(state, plan, ref): ContractCardModel[]`
- `function pickupsModel(state, plan, ref): PickupGroupModel[]`, both pure in `manifestModel.ts`.

Rules:
- **View selector:** a segmented control `CONTRACTS | PICKUPS | DROP-OFFS` in the manifest header, each segment ≥ 56 px.
  - Default `CONTRACTS`. The last choice is remembered per client in localStorage.
- **CONTRACTS:** one card per active contract.
  - Header: title, reward, status pill and `EDIT`, which calls `openContractDetail`.
  - `PICKUPS` sub-rows, one per leg:
    - location, or `UNMATCHED` amber;
    - commodity;
    - SCU with an `EST`/`DEDUCED` amber badge, or plain when known;
    - `COLLECTED n`;
    - an inline SCU edit that sends one `leg.setScu` user batch and shows the recalculation notice, with the validation message shown red inline.
  - `DROP-OFFS` sub-rows, one per objective: destination in its color, commodity, `SCU`, `DELIVERED n`.
  - Contracts with a single pickup and a single drop-off show one compact line each.
- **PICKUPS:** groups by pickup location, ordered by the location's first stop in the route; unrouted groups come last.
  - Header: location name (bone, or cyan when it is the next stop), the `EXT ELEV` chip, and `TO COLLECT n SCU` (with `EST` when any amount is estimated).
  - Rows: contract, commodity, SCU/EST, and a `→ DESTINATION` chip in the destination color.
  - Legs with a null location form an `UNMATCHED PICKUP` group (amber).
- **DROP-OFFS:** today's layout, unchanged.
- **Carried minor (Task 6 re-review):** `addDraftLeg` draft ids must be unique. Use a monotonic counter, so add/add/remove/add never duplicates. Test it.

- [ ] **Tests (first, RED):**
  - the selector persists its choice;
  - CONTRACTS lists all pickups and drop-offs of a 3-pickup contract with EST badges;
  - an inline SCU edit sends exactly one `leg.setScu` batch;
  - an over-total edit shows `MORE THAN THE CONTRACT TOTAL (300 SCU)` and sends nothing;
  - PICKUPS groups by location in route order with the correct totals and destination chips;
  - the UNMATCHED PICKUP group;
  - DROP-OFFS renders as before (the existing manifest tests pass unchanged);
  - the draft-id collision test.
- [ ] Implement, PASS, `npx electron-vite build`, commit `feat(client): manifest views by contract, pickup and drop-off`.

### Task 6c: Typed entry and select-all editing (owner feedback, rulings MP-R13/MP-R14)

**Files:**
- Modify:
  - `src/client/components/Stepper.tsx`: a real input;
  - `src/client/components/QuickFix.tsx`: remove the `SCU_PICKS` 16/32/48/64; label and helper text;
  - every text/number input in `src/client`: select-all on focus through one shared helper;
  - `components/manifest/ContractsView.tsx`: the inline editor's in-flight guard.
- Create `src/client/components/selectOnFocus.ts`.
- Tests: `tests/client/Stepper.typed.test.tsx` and `tests/client/selectOnFocus.test.tsx`.

**Interfaces:**
- `function selectAllOnFocus(e: React.FocusEvent<HTMLInputElement>): void`
- `const selectOnFocusProps: { onFocus; onMouseUp }`: prevents the mouseup from collapsing the selection, so a click selects everything.

Rules:
- **Stepper value input:**
  - `inputMode="numeric"`, `type="text"` with a digits-only filter;
  - focus or click selects the whole value, so typing replaces it;
  - Enter or ✓ commits, Escape reverts, blur commits when valid;
  - an invalid value (empty, out of min/max, or not on `values` when `values` is given) is outlined red and never committed;
  - the ± buttons keep working.
- **Quick Fix SCU field:**
  - label `TOTAL SCU (CONTRACT)`, with helper text `ANY AMOUNT — BOX SIZE IS MAX BOX SIZE BELOW`;
  - the quick picks are removed;
  - add `±10` buttons beside `±1` (all ≥ 56 px).
- **App-wide:** every editable input selects its whole content on focus, including the location search boxes.
- **Carried minor (Task 6b re-review):** the inline SCU editor guards against a double commit (Enter followed by a click on SET).

- [ ] **Tests (first, RED):**
  - focus selects all (`selectionStart` 0, `selectionEnd` = length);
  - typing `173` after focus gives 173, not 64173;
  - Escape restores;
  - an invalid value shows red and does not call `onCommit`;
  - `±10` steps;
  - the Quick Fix label and helper text, with no 16/32/48/64 buttons;
  - a location search box selects all on focus;
  - a double commit sends one batch.
- [ ] Implement, PASS, `npx electron-vite build`, commit `feat(client): type into every number field; focus selects all`.

### Task 6d: Visual polish — location colors, elevator icon, consistent cards (owner feedback, rulings MP-R16, MP-R18, MP-R19)

**Files:**
- Modify:
  - `src/client/components/manifest/manifestModel.ts`: replace the hashed `destinationColor` with a run-scoped location color assignment;
  - `theme.css`: palette tokens `--loc-1..--loc-12`;
  - `ElevatorBadge.tsx`: the icon and the label popover;
  - `manifest/LocationPicker.tsx` and a new shared `LocationCard.tsx`;
  - `manifest/ContractsView.tsx`, `PickupsView.tsx`, `ManifestTable.tsx`;
  - the route and hold components that read the color (grep `destinationColor`);
  - `THIRD_PARTY_NOTICES.md`.
- Create: `src/client/components/icons/ElevatorIcon.tsx` (inline SVG, Lucide "boxes", ISC) and `src/client/components/locationColors.ts`.
- Tests: `tests/client/locationColors.test.ts` and `tests/client/visualPolish.test.tsx`.

**Location colors (MP-R19, owner choice B):**
- Every location in the current run, whether pickup, drop-off or both, gets its own color. Color means "this place" everywhere: manifest (all three views), route stop cards and chart badges, hold boxes (a box takes its destination's color), and later the 3D map.
- The palette has 12 muted, mutually distinguishable colors. It never uses the reserved accents: cyan `#4FD1D9` (action/next), amber `#F2A53A` (edited/uncertain), red `#E5484D` (error) or magenta `#D946EF` (route line). Each color needs ≥ 3:1 contrast on the panel `#151A1D` (test it).
- **Assignment** is stable and run-scoped:
  - `assignLocationColors(prev: Record<string, number>, runLocations: string[]): Record<string, number>` keeps every existing assignment whose location is still in the run;
  - new locations take the lowest free index, in route order;
  - beyond 12 locations, indexes cycle (accepted);
  - the map is persisted per client (localStorage `bca.locationColors`), so reordering the route never reshuffles colors.
- This supersedes visual-pass ruling VP-R5 ("pickup-only stops stay steel"). Pickup-only stops now show their own color.

**Elevator (MP-R16, MP-R18):**
- The `EXT ELEV` text chip becomes the `ElevatorIcon` (Lucide "boxes") inside the same cyan chip frame.
- No chip renders when a location has no external elevator. In the Route StopList, where the badge is interactive (long-press toggles the override), "no elevator" renders a faint fixed-width dashed slot with no text.
- A label popover shows on hover (desktop) and on tap (touch; an outside tap dismisses it): `EXTERNAL FREIGHT ELEVATOR`, or `NO EXTERNAL ELEVATOR — LONG-PRESS TO OVERRIDE` for the slot. `aria-label` carries the same text.
- In the StopList, a tap shows the label and a long-press still toggles the override.
- The SVG is copied from the official `lucide-static` package on the npm registry with its version pinned. No runtime dependency is added. Add the ISC notice.

**Consistent cards (MP-R16):**
- One `LocationCard` is used for picker options, the selected value and manifest group headers:
  - `width: 100%`, `min-height: 56px`, a single line;
  - the name is truncated with an ellipsis and its full text goes in `title`;
  - fixed columns: [color swatch | name | system | elevator slot].
- **CONTRACTS card refactor:** one grid for pickups and drop-offs, with identical columns `[location (its color) | commodity | SCU | COLLECTED/DELIVERED]`, identical row heights and the app's spacing tokens.
  - Section markers: `↑ PICK` (cyan) and `↓ DROP` (steel).
  - Pickup location names show in their location color, like destinations.

- [ ] **Tests (first, RED):**
  - `assignLocationColors` keeps previous assignments when the route is reordered and gives new locations the lowest free index;
  - the palette avoids the reserved accents and meets 3:1 contrast;
  - in a run where Ruin Station is pickup-only and Patch City a destination, they get different colors (the screenshot bug);
  - no `NO EXT ELEV` text is rendered anywhere (Manifest, Route, Hold screens);
  - the elevator icon has the label popover on hover and tap;
  - in the StopList, a long-press still toggles;
  - picker options share the `location-card` class, and a long name gets the ellipsis class and a `title`;
  - CONTRACTS pickup and drop-off rows share the grid class, and pickup names carry their location color.
- [ ] Implement, PASS, `npx electron-vite build`, commit `feat(ui): a color per location, elevator icon, consistent location cards`.

**Task 6d addendum (owner feedback 8, ruling MP-R20) — Route screen scrolling:**
- The Route screen fills the viewport below the top band.
- The left pane (the chart, and later the 3D map) never scrolls with the page. Only the right stop list scrolls, in its own container (`overflow-y: auto`), and the NEXT STOP header stays put.
- The same applies on tablets (touch scroll inside the list) and at 800 px widths.
- Contract chips on stop cards stay on one line with an ellipsis plus `title` (seen: "COVALEX SHIPPING: LOCAL DELIVERY" wrapping to two lines).
- Tests:
  - the route layout container has the fixed-height class;
  - the list container has its own overflow;
  - the chart container is not inside the scroll container;
  - long contract chips have the ellipsis class.
