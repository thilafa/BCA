# Hold Clusters Implementation Plan

**Goal:** Keep each destination's cargo together on the hold plan (one region per destination, grown from the boxes
aboard), and never re-split boxes already aboard.

**Spec:** `docs/superpowers/specs/2026-12-08-hold-clusters-design.md`.

**Branch / worktree:** `hold-clusters` in `C:\Projects\BCA-hold-clusters` (from `origin/main` `01add86`). Not pushed or
merged without the owner's OK.

## Global constraints

- Commit author is the noreply address; every commit message ends with
  `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Test fixtures are made up (no ids, titles or names from the owner's state).
- Rulings `HC-R1…` go to `docs/superpowers/rulings.md`.
- Run single files with `npx vitest run --project node <file>`.

## Tasks

1. **Docs.** This plan and the spec. Commit.
2. **F0 tests (red).** `tests/core/model/aboardBoxes.test.ts`: a pickup keeps the sizes and spots of the boxes aboard
   (179 aboard as 32×5+16+2+1, then 179 more: the first nine boxes keep sizes, ids and spots); a delivery of some boxes
   keeps the others' sizes and spots; ADJUST ABOARD up adds a box of the difference; a state without `aboardBoxes`
   plans exactly as before; a ship switch to a ship without some size re-splits.
3. **F0 (green).** `AppState.aboardBoxes`; `objectiveBoxes(…, aboardSizes?)` with validity; callers pass it
   (`buildPlan`, `buildHoldView`, `boxesIn`); `rekeyObjective` writes it and carries spots, pins and toggles one to
   one; persistence sanitizes it; `withoutContracts` prunes it. Fix existing tests that encoded the re-split. Commit.
4. **Region planner tests (red).** `tests/core/hold/clusters.test.ts`: Ironclad cycle of the owner's shape through the
   real reducer; groups in ≤ minimal bays + 1, one cluster per bay; no new group while the region has room; reorder
   keeps each destination's bays; nearly full falls back with no more homeless than the old planner; Hull B still one
   pad per destination.
5. **Region planner (green).** `Bay.aisles` from the grid markup; `PlanBox.dest`; `src/core/hold/seeds.ts` (shared
   windows, seeding, pin concessions); `src/core/hold/regions.ts`; `planHold` runs regions first, falls back to the
   delivery-order planner on more homeless boxes; `PlannerStep.separate`. Update old tests that encode the per-pickup
   layout where the new rule intentionally differs. Commit.
6. **Separate-group line.** `buildHoldView` reports separate groups once per destination. Test. Commit.
7. **Rulings** HC-R1… in `docs/superpowers/rulings.md`. Commit.
8. **Checks.** `npm run typecheck`, `npm test`, `git diff --check`, `npm run dist:dir`, smoke on port 4797 with a
   fresh user-data dir (Ironclad, 3–4 stops, TOP view screenshots), old-vs-new top-view images of the replay.
