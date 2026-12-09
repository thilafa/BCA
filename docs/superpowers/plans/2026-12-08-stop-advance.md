# Stop advance — plan (2026-12-08)

Spec: `docs/superpowers/specs/2026-12-08-stop-advance-design.md`. Branch `stop-advance` (from main `0a601d0`).
Rulings SA-R1… in `docs/superpowers/rulings.md`. TDD per task; small commits.

## Task 1 — visit keys and the `stop.done` command (core)
- `src/core/plan/stopVisit.ts`: `visitKey(state, plan, index)`, `visitPlace`, `workTime`, `stopVisit(...)`.
- `commands.ts`: `stop.done`, cargo `stop` tag, `STOP_ALREADY_DONE`, START rule (`LOG_START_FRESH_MS`).
- `types.ts`: `Run.doneStops`, `StopRecord.id`.
- Tests: refusal of a second `stop.done`; START moves only when fresh log START does not disagree.

## Task 2 — records keyed by visit (run.ts)
- `recordStop` by id; untagged by same place + same time; STOP_MERGE_MS removed; first leg from origin/START rule.
- `trackRun` adds `doneStops`; persistence keeps `id` and `doneStops`.
- Tests: same-place later pickup is its own record; tagged work joins its visit; catch-up record at its work time.

## Task 3 — one STOP DONE rule (stopCommands / stopDone / stopConfirm)
- `arriveCommands` without `location.setCurrent`; `StopContext.visit` tags cargo and appends `stop.done`.
- `stopDoneCommands` for any stop index, Hold ticks (`checks`), work time, visit; by amount off the next stop.
- `logConfirmCommands` through `stopDoneCommands` (bug 10); AUTOMATIC tags the completion time.
- completionParts: shared marker N → every `~pN` leg at one place (bug 11).
- Update existing tests that expected `location.setCurrent` in stop batches.

## Task 4 — departures (core + main)
- `stop.left`, `departure.dismiss`, `AppState.departures`; `departureCommands` (`src/core/log/departure.ts`).
- logPipeline: live quantum arrival / log location elsewhere → `stop.left` (never startup or resync).
- clientCommand: `stop.done`, cargo `stop`, `departure.dismiss`; persistence sanitizes `departures`.
- Tests incl. the regression of today's shape (made-up data).

## Task 5 — Store.reopen and UNDO everywhere (core + main + client plumbing)
- `Store.reopen(visitId)`, `Store.reopenable`; protocol `stop.reopen`; snapshot `reopenable`; connection/provider.
- Tests: reopen reverts cargo, record and START; refused when a later stop depends on it.

## Task 6 — FINISH check UI (Route, Hold, overlay)
- StopDonePanel → FINISH <STOP>? with DONE AS PLANNED / ADJUST / SKIP; arming delay.
- Route: SKIP selects the following stop; ALREADY DONE is benign; UNDO in the side column; LEFT AT line;
  departure cards; REOPEN in the open done stop.
- Hold: ▶ on next opens the check; STOP COMPLETE opens it with ticks; disarm after confirm; strip without `past`;
  offset follows the next stop; UNDO in the bottom bar; departure cards; LEFT AT line.
- Overlay: F7/F8 clamp, check slot, second F8 confirms after 1 s; bar NEXT ▸ = Route's next; departure text.
- Help tips (helpText + helpCoverage), banner audit.

## Task 7 — checks and smoke
- typecheck, full `npm test`, `git diff --check`, `npm run dist:dir`.
- Smoke on port 4795 with scratch user data and an empty scratch log; walk FINISH / ADJUST / SKIP / REOPEN / UNDO;
  append made-up log lines to show YOU LEFT; screenshots into the scratchpad `shots-stops/`.
