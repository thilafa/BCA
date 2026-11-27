# Polish 2 — design (short)

Status: decisions 1 and 2 were approved by the owner on 2026-11-27. Section 3 holds the hologram decisions, and its
calibration approach is still open.

## 1. Stop confirmation from the game log (confirm first, automatic later)

**Why.** The owner wants BCA to know when cargo was loaded or delivered, without hunting for STOP DONE. The game
log reports objective completions, but the owner wants to see that this signal is consistent before BCA acts on
it alone.

**Signal.** These are `<ObjectiveUpserted>` lines:

```
… objective_id pickup_<missionId>_<n> - state MISSION_OBJECTIVE_STATE_COMPLETED …
… objective_id dropoff_<missionId>_<n> - state MISSION_OBJECTIVE_STATE_COMPLETED …
```

The controller checked them against 131 local logs:
- **Pickup:** the line comes about 3 s after the freight-elevator terminal unstow request (the cargo reaching the
  elevator).
- **Drop-off:** the line comes about 1 s after the elevator platform moves (the cargo leaving).
- **Not given:** the line carries no SCU amount.

**Design:**
- **Parsing.** The log parser turns these lines into `objectiveCompleted { missionId, side: 'pickup'|'dropoff',
  index, at }`. Their duplicates (the line is often logged twice) collapse into one.
- **Mapping.**
  - The mission maps to a BCA contract by `missionId`, as accepted contracts already do.
  - `index n` maps to a pickup leg or a drop objective. The builder works out this mapping first, from the owner's
    local logs: for each contract, compare the order of `pickup_<id>_<n>` completions with the order of the
    contract's markers and objectives. Report the evidence (counts and how many contracts agree) without
    committing raw logs.
  - When the mapping is ambiguous, the stop still gets the hint, but naming the contract only ("GAME LOG: PICKUP
    DONE FOR <title>").
- **UI.** The current stop's card and the NEXT STOP panel show a cyan-outlined line: `GAME LOG: PICKUP DONE ✓ —
  CONFIRM`, or `DROP-OFF DONE ✓`.
  - One tap does exactly what STOP DONE does for the part the log covered: the pickup of that leg or the delivery of
    that objective.
  - When the leg's amount is an estimate, the tap opens SCU HERE? first.
  - The line clears when the owner confirms, or when the stop is completed some other way.
  - UNDO reverts it like STOP DONE.
- **Automatic later.** A setting, `CONFIRM STOPS FROM THE GAME LOG: ASK | AUTOMATIC`, defaults to ASK. AUTOMATIC
  is built but stays off until the owner turns it on.
- **Not in scope.** Box placement stays as planned: the Hold screen is still where corrections happen.

## 2. Route START from the game log

**Design.**
- **The field.** The START row stays and keeps its manual CHANGE. When the log reveals the player's location, START
  updates on its own and shows `FROM GAME LOG · <time>`. A manual change wins until the next log location event.
- **Signals.** Both were seen in the owner's logs:
  - `<Calculate Route> … Projected Start Location is <Name> for route to …`. Use it only when `<Name>` matches a
    BCA location (a station, city or outpost). System or planet-only names ("Stanton", "Stanton System",
    "Hurston") are ignored.
  - `<RequestLocationInventory> … requested inventory for Location[<CODE>]`, logged when the player opens a
    station's inventory or terminal. Codes like `RR_P3_L1`, `RR_ARC_LEO`, `RR_JP_PyroStanton`, `Stanton2_Orison`
    and `Nyx_Levski` need a mapping table to BCA location ids, `data/reference/location-codes.json`.
    - Build it from the codes in the owner's logs (counts only, no identifiers).
    - Map only the codes the builder can justify: `RR_<body>_L<n>` is that body's Lagrange station, `RR_<X>_LEO`
      is planet X's orbital station.
    - Leave the rest unmapped and list them in the report for the owner to confirm.
- **Privacy.** No log line, player name or identifier goes into the repo. Committed fixtures are synthetic, or
  derived with ids replaced.

## 3. Ship hologram in the Hold view

**Approved by the owner:**
- the FleetYards holoLite GLBs are used and fetched on demand; FleetYards.net is credited in THIRD-PARTY NOTICES
  only (the models are fetched at runtime and not redistributed), with no credit line in the hold view or the
  calibration tool (owner decision, Polish 3);
- they are cached in userData, the PC serves them to tablets, and they are never bundled;
- only the main hold grids are shown (the grids the planner loads, `autoLoad !== false`);
- the owner's ships come first: the Drake Ironclad and Ironclad Assault, the Crusader C2 Hercules and the RSI
  Galaxy;
- the look is a translucent blue Fresnel hologram behind the cyan cargo grids, as in the spike.

**Calibration (owner chose "I calibrate + tool"):**
- **Data file.** Each ship has a calibration entry in `data/reference/holo-calibration.json`, keyed by BCA ship name:
  - the FleetYards slug;
  - the model's transform (scale, rotation, offset);
  - a per-grid placement (`{gridId: {x, y, z, rotY}}`) in metres, in the model frame.

  Only calibrated ships show the hologram. Every other ship shows today's hold view, unchanged.
- **Who calibrates.** The controller calibrates the owner's ships by eye in a browser, using the tool below. Those
  entries ship in the repo. The calibration holds positions only, never model data.
- **The tool.** `CALIBRATE HOLOGRAM` is a loopback-only tool, reached from Settings → SHIP. It shows the hologram and
  the main grids, and has:
  - a selectable grid;
  - nudge buttons (±1 cell / ±0.25 m on x/y/z, rotate 90°);
  - SAVE, which writes a user override to userData that wins over the shipped file;
  - EXPORT, which copies the JSON entry for the repo;
  - RESET.
- **Galaxy.** The RSI Galaxy has no grid data in BCA yet, so its hologram shows the hull only, with a
  `NO CARGO GRID DATA FOR THIS SHIP YET` note. Authoring its grids is a later task.

## 5. Runs, earnings and history (Polish 4)

**Approved by the owner.** BCA keeps what was done: the stops already made stay visible, the Manifest says what the
run earned, and a finished run can be archived into a local history.

**Run model.**
- A *run* starts when BCA has no current run and a contract becomes active. After an archive the run goes on with
  the active contracts; with none, there is no run until a contract next becomes active (fix round 1 ruling).
- The state holds `run: { id, startedAt, stops, contractIds }`: `stops` are the completed stop records in completion
  order, `contractIds` every contract active at some point of the run.
- The state also holds `history: ArchivedRun[]` (oldest first, compact: contract summaries, stop records, totals).
  It is saved in its own file, `userData/history.json`, written only when it changed; `state.json` no longer
  carries it. At most 100 runs are kept in full; older ones fold into one all-time total (`historyFolded`).
  history.json is written (atomically) before state.json. While it cannot be written ARCHIVE RUN is refused with the
  reason; a failed write is reported apart (`HISTORY NOT SAVED`), retried, and never stops state.json, which then
  carries the archived runs itself. Loading merges that copy and reconciles the state with its history, so a crash
  between the two writes counts nothing twice.
- Archived contract ids are tombstones: a replay of the game log (startup, RESYNC) never re-creates or re-ends an
  archived contract; a payment logged after the archive goes into its history entry and its run's totals.
- Snapshots carry a summary of every archived run (dates, systems, totals) and in full only the runs that ended in
  the last 36 hours or since BCA opened (TODAY and SINCE BCA OPENED need them); HISTORY fetches one run with a
  read-only `history.run { id }` request.
- The state schema goes to version 4. A migrated state with an active contract starts a run at its earliest active
  contract's acceptance time, holding every contract it already has; without one it has no run.

**Delivered stops stay visible.**
- Every applied `cargo.pickedUp` / `cargo.delivered` records the stop it belongs to, whatever path sent it (STOP DONE,
  CONFIRM STOP, ADJUST SCU, STOP COMPLETE, SCU HERE? CONFIRM, a GAME LOG confirm, AUTOMATIC log confirmation). The
  reducer does it, so UNDO and replay take a record back with its cargo.
- A record holds the place, the time, what was picked or dropped per contract (SCU, boxes), and the leg from the
  stop before (the first: from the START) as quantum jumps; Gm and the ≈ QT time follow from it with the ship's
  current QT estimate. Cargo at the same place as the last record within 30 minutes joins that record. Cargo whose
  place is unknown (an unmatched pickup or destination) is a stop with an unknown place, still counted.
- Corrections (ADJUST ABOARD / DELIVERED) are not stops.
- The Route stop list shows the records first, in completion order, as compact muted, struck-through rows
  (`✓ 13:02 · RAT'S NEST — PICK 149 SCU`), above the remaining stops, with a `HIDE DONE (n)` / `SHOW DONE (n)` toggle
  (remembered per device).
- The map draws the flown path as a thin, faded magenta trail and marks done stops with a small check.
- A finished contract stays in the Manifest, greyed, as `DELIVERED ✓`, `FAILED` or `ABANDONED`, until it is
  archived.

**Earnings summary** at the top of the Manifest.
- Tabs: `THIS RUN` (default), `SINCE BCA OPENED`, `TODAY`, `ALL TIME` (all time includes history).
- Cards, one row that wraps on a tablet:
  - `EARNED`: the log's awarded amount per contract; without one, a completed contract's reward, marked ≈ in amber;
  - `STILL TO EARN`: the rewards of the active contracts;
  - `DELIVERED`: SCU · boxes;
  - `TIME`: run time in the scope, and aUEC per hour;
  - `FLOWN`: Gm, ≈ QT minutes and the stop count.
- Time scopes: a run's time is its span (start to archive, or now); a scope counts the part of each run inside its
  window (since BCA opened, since local midnight). Earnings count at the time they were paid (awarded, else the
  contract's end); stops at their time.

**ARCHIVE RUN** on the summary asks inline: `ARCHIVE THIS RUN? COMPLETED, FAILED AND ABANDONED CONTRACTS MOVE TO
HISTORY; ACTIVE ONES STAY.` It moves the finished contracts, the run's stop records and its totals into history and
starts a new run carrying the active contracts (their remaining stops continue; their done stops stay with the
archived run), or leaves no run when none is active. It is one user command: UNDO reverts it, and the banner's UNDO
shows only while the archive is still the latest user command. THIS RUN between runs shows the last archived run
(`LAST RUN · <date>`), or `NO RUN YET`. The Manifest side panel is `ROUTE AHEAD` (the plan still to fly), without a
reward row.

**HISTORY**: a button on the summary opens a panel listing archived runs newest first (date, systems and contract
count, earned, SCU, time). Opening a run shows its contracts and its stop list with times. No map for archived runs:
the stop list is enough. Everything stays local; nothing beyond what the state already has is stored.

## Constraints

All earlier global constraints apply:
- English UI;
- cyan for actions, amber for estimates and warnings, magenta only for the route line;
- touch targets ≥ 56 px;
- loopback-only rules;
- no new dependencies (GLTFLoader and DRACOLoader come from `three/examples`, already a dependency);
- the public-repo rules.
