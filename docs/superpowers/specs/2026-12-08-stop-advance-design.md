# Stop advance — design (2026-12-08)

Owner request (2026-12-08): "Advancing and going back through stops is surely making a mess of the stop logic and of
whether things are loaded or not. Me advancing to the next step on the map screen should count as STOP DONE."

Owner choice: model A (advancing = STOP DONE behind a one-line check) plus model B's departure card, preceded by
model C's record fixes, in one release. The investigation behind it (paths, today's 21:12 catch-up replay, 14 bugs)
is the controller's scratch report `stops-analysis/report.md`; this spec is self-contained.

Approved mockups (binding forms; existing panel, banner and button styles only):

```
Advancing (▶ / NEXT) on Route, the map, Hold's ▶ on the next stop, overlay F8 past the last step:
┌─────────────────────────────────────────┐
│ FINISH CHECKMATE?                       │
│ PICK 459 SCU (EST)                      │
│ [ DONE AS PLANNED ] [ ADJUST ] [ SKIP ] │
└─────────────────────────────────────────┘
Quantum away from a stop with work pending:
┌─────────────────────────────────────────┐
│ YOU LEFT CHECKMATE                      │
│ 459 SCU NOT RECORDED                    │
│ [ DONE ] [ PARTIAL ] [ NOT DONE ]       │
└─────────────────────────────────────────┘
Done stop:  ✓ GASLIGHT · 20:26   [ REOPEN ]
```

## 1. Stop visits (identity)

A plan stop has no id: the plan is recomputed from the remaining work. A **visit key** names one visit to a place:
`<locationId>#<n>`, where n is 1 + the visits to that place the run already finished (`Run.doneStops`) + the plan
stops at that place before this one (`visitKey(state, plan, index)`, `src/core/plan/stopVisit.ts`). Client and server
compute it from the same state and plan, so it matches across devices.

- Every batch that records work at a stop tags its cargo commands with the visit: `cargo.pickedUp` /
  `cargo.delivered` carry `stop: { id, at? }`. `at` is the real work time (§3); absent, the store's clock.
- A batch that finishes the visit ends with `stop.done { id, place, at?, start }`.
- Work recorded before the stop is finished (SCU HERE? CONFIRM of one leg, a GAME LOG part) carries the same key and
  joins the same record; the finishing batch merges into it.
- Once `stop.done` for `X#1` is in, a remainder at X is a new visit `X#2`: its own record, never merged into `X#1`.

## 2. Model C — record fixes

### 2.1 START is not moved by catch-up

`location.setCurrent` leaves the stop batches (`arriveCommands` keeps only the manual-order update). `stop.done`
carries `start`: true only for the route's next stop when no departure was recorded for its place (the owner is
finishing the stop he is at). The reducer then moves START there (as a user change, as before) unless the game log
placed the ship at another place within the last 30 minutes (`LOG_START_FRESH_MS`). A departure-card answer or a
stop that is not next never moves START. Only the log and the owner's own START change move it otherwise.

### 2.2 Records keyed by visit, at the work time

`recordStop` (run.ts):
- a tagged command joins the record with its visit id, whatever the time; else it starts a record with that id at
  its `at`, inserted in time order (the stop after it re-measured, as CC-R9);
- an untagged command (a completion's final drop CC-R2, older callers) joins a record at the same place with exactly
  the same time (the same batch or log event); else a new record. The 30-minute same-place merge (STOP_MERGE_MS) goes.
- The first record's leg is measured from the run's origin, or from START only when START was not set after the
  work time (a START the log moved on later is not where the ship came from).

Work time: the GAME LOG completion time of the part when the log reported it; else, for a departure answer, the time
the ship was last known at the place (`Departure.since`) or the departure time; else the store's clock.

### 2.3 One STOP DONE rule

Route (STOP DONE, GAME LOG lines, the map card's SCU HERE?), Hold (▶ on the next stop, STOP COMPLETE), the overlay
and the departure card all build their batch with `stopDoneCommands` (`src/core/plan/stopDone.ts`):
- rows per pickup leg and drop; amounts as planned, typed (SCU HERE? drafts) or entered (ADJUST);
- with a hold step, boxes are ticked (Hold passes its own ticks); rows without boxes are recorded by amount; no hold
  step at all records everything by amount (Hold no longer says NO HOLD PLAN FOR THIS STOP);
- an estimated amount is recorded as the amount loaded only through the FINISH check, whose summary names it
  `(EST)` in amber: that tap is the explicit confirmation. Hold no longer refuses with ENTER SCU HERE; AUTOMATIC log
  confirmation still skips estimates (they wait for the owner).

### 2.4 No double confirm

`stop.done` is refused with `STOP ALREADY DONE` when the run already finished that visit key. A stale or repeated
batch (double tap, a second tablet, a resent request) names the old key and is refused whole. Clients treat that
refusal as nothing wrong (the panel closes). Hold's STOP COMPLETE and ▶ are disarmed for 1.5 s after a confirm, and
the FINISH check's actions arm 0.4 s after it opens, so a double tap never reaches the next stop's check.

### 2.5 LEFT AT

A finished visit with work left at the place (ADJUST below plan, a partial GAME LOG remainder) shows an amber line
`LEFT AT <PLACE> · <n> SCU` on Route and Hold (DISMISS per device until it changes) while the plan still has a later
visit at that place. The remainder stays in the route as its own visit.

### 2.6 View-only controls

- Hold's stop strip marks only the stop on view; earlier plan stops are never painted as done (they are pending).
- Hold's ◀ is labelled view only; a preview follows the next stop: when the next stop changes (finished anywhere) the
  view returns to it.
- Overlay F7/F8 no longer wrap: F7 stops at the first step; F8 past the last step opens the FINISH check (§3.1).
- Overlay `NEXT ▸` names the route's next stop (as Route does); `AT X` is shown only when X is not that stop.

### 2.7 Log fixes

- AUTOMATIC with no hold step records the part's cargo by amount (it marked the line done and moved nothing).
- A multi-pickup contract whose objectives share a pickup marker N (two commodities picked at one place) maps a
  pickup N completion to every leg `~pN` when they are all at one place, instead of calling it ambiguous.

## 3. Model A — advancing is STOP DONE behind a check

### 3.1 FINISH <STOP>?

The STOP DONE panel becomes the FINISH check: `FINISH CHECKMATE?`, the summary (`PICK 459 SCU (EST)`, `DROP —`),
then DONE AS PLANNED · ADJUST · SKIP. ADJUST opens the existing ADJUST SCU list (CONFIRM & NEXT / BACK). A GAME LOG
line opens the check for its part (`GAME LOG: PICKUP · <TITLE>` under the title): the log's confirmation pre-fills
it, and DONE AS PLANNED settles the completions.

Openers: Route's STOP DONE, a GAME LOG line, the map card's SCU HERE? (ADJUST); Hold's ▶ on the next stop and STOP
COMPLETE (with the Hold's ticks); the overlay's F8 past the last step (text only: `F8 DONE AS PLANNED · F7 BACK`;
ADJUST and SKIP are on Route/Hold; a second F8 counts only after the check has shown for 1 s).

SKIP records nothing: Route selects the following stop on the map/list, Hold previews the following stop, the
overlay goes back to the last step. The stop stays pending (and next); the departure card catches it if the ship
leaves.

### 3.2 REOPEN

An open done stop on Route shows REOPEN beside SHOW IN HOLD when its visit was recorded since BCA opened. REOPEN
removes every history entry that carries that visit (its cargo, its record, its `stop.done` and START) and replays
the rest (`Store.reopen`). It is refused, changing nothing, when a later user entry would no longer apply (a later
stop moved the same cargo): `REOPEN THE LATER STOPS FIRST`. An AUTOMATIC log confirmation reopened leaves its GAME
LOG line open again (ASK), never re-applied on its own. After a restart (history is in memory) REOPEN is not offered.

### 3.3 UNDO on Route and Hold

Route's side column starts with UNDO; Hold's bottom bar has UNDO. Both send the server UNDO (last user entry, any
device), and show NOTHING TO UNDO as a passing notice like the Manifest.

## 4. Model B — departure card

On a live log line (never the startup pass or a resync) that shows the ship moved — a quantum arrival, or a log
location (inventory, projected start) at another place — main asks `departureCommands(state, plan, from, to, at)`:
for the place the ship was at (START before the line, plus places of open GAME LOG completions logged since START
was last set), the first plan stop there with work left raises `stop.left { place, at, scu, since }` (origin log).
`AppState.departures` keeps one per place until answered.

Route (message stack) and Hold show an amber card per departure whose place still has pending work:
`YOU LEFT CHECKMATE` / `459 SCU NOT RECORDED` · DONE · PARTIAL · NOT DONE.
- DONE: that stop's batch as planned (by amount when it is not the next stop), at the work time of §2.2, START
  untouched; `stop.done` clears the card.
- PARTIAL: the FINISH check opened on ADJUST for that stop.
- NOT DONE: `departure.dismiss` (the work stays pending in the route).
The overlay bar starts with `YOU LEFT CHECKMATE · 459 SCU NOT RECORDED` while one is open. Nothing is ever recorded
on its own.

## 5. Out of scope / deferred

- Persisting UNDO/REOPEN history across restarts.
- An inverse batch for REOPEN of a stop recorded before BCA opened.
- A completion logged before its objective existed being mapped later (report bug 11, second half).
- Finished contracts keeping cargo aboard hidden (report bug 12; CC-R2/R4 cover new completions).
