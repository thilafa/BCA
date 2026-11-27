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

## 4. Freight terminal reads

At a pickup the owner presses the same SCAN hotkey on the game's FREIGHT MANAGER terminal. BCA works out how much
was loaded there for each contract and fills that contract's pickup leg, so SCU HERE? needs no typing. Two sources
are combined, because with several contracts at one pickup the elevator total alone cannot be split.

**What the screen shows** (five owner shots, kept local only):
- the title `FREIGHT MANAGER`, a left panel `(ELEVATOR)` and a right panel `(WAREHOUSE)`;
- per panel `SELECTED: n` and `CAPACITY: used/total SCU`. The elevator total varies by elevator (5120, 896);
- per contract a header: the contractor line (`RED WIND LINEHAUL -`), then the full contract title over one or
  two lines (`LOCATIONNAME, GASLIGHT > STARLIGHT SERVICE STATION | SENIOR - L [200–4,000 REP]`);
- under each header, item tiles: a box thumbnail and a count badge (`X1`, `X8`);
- observed: the warehouse `CAPACITY` used is the SCU of the *selected* warehouse items (0 when none is selected,
  440 with all four of a 440 SCU warehouse selected), and the elevator `CAPACITY` used is the elevator's items
  plus that selection (the elevator showed 440/896 while empty with 440 SCU selected, 263/896 holding 263 SCU).

**Principle (fix round 1).** Be conservative: a freight read is applied on its own only when every piece is
certain. Anything else goes to the review, prefilled with the best guess and marked amber.

### 4.1 Screen type and crop
- A read classifies its screen from the OCR text: a line reading `FREIGHT MANAGER`, or a bracketed `(WAREHOUSE)` /
  `(ELEVATOR)` alone on its line (lenient to OCR slips), makes it `freight`; anything else is `contract`. Freight
  reads have their own parser and are always local OCR: no AI call is made for them.
- The terminal is not where the mobiGlas contract panel is, so freight reads get **a second calibration**:
  `capture.freightCrop` (fractions of the frame, like `crop`), set from Settings › CAPTURE › CALIBRATE FREIGHT
  TERMINAL. One frame is captured per SCAN and both crops are cut from it.
- A contract SCAN must not get slower:
  - with a freight crop, only its top 18 % (the title and the panel labels), at most 800 px wide, is OCR'd first;
    the terminal there makes the SCAN a freight read of the freight crop. Checked on the five owner shots with three
    crops each (as shot, tight on the screen, cut at the top): all fifteen read as the terminal, in 0.15–0.6 s;
  - without one, only the OCR reader looks for the terminal, in the OCR pass the contract read makes anyway (its
    lines then serve the contract read). With an AI reader and no freight crop, no freight read is attempted;
  - without OCR models nothing changes.
- The freight read (the panel pass, the stretch, the thumbnails) runs in the OCR worker thread, never on the main
  process. Measured on the owner's shots: about 4.5–5.5 s per freight read including its three OCR passes.
- Every OCR worker request has a deadline: 20 s for a crop's read and for a freight read, 5 s for the strip check.
  A worker that misses it is stopped and restarted and the request fails, so a SCAN never hangs. A freight read
  that times out falls back to the contract read when there is a contract crop; otherwise the SCAN shows a plain
  amber `READ TIMED OUT — TRY AGAIN`.

### 4.2 Text extraction
- The first OCR pass finds the panels: the `(WAREHOUSE)` label's left edge splits elevator from warehouse.
- Each panel below its label is OCR'd again at up to 2× scale: tilted two-line titles and the small badges are
  missed at the capture's own scale. A dim (inactive) panel's levels are stretched first. Lines of the second pass
  replace the first pass's lines in that region.
- Per panel: `SELECTED` and `CAPACITY used/total` (the number after the label, or right of it on its row). An
  unread number is unknown, never 0.
- Badges: `X<n>` with OCR look-alikes (`XB` → 8, `XI` → 1, `X 5` → 5), grouped in rows along the measured tilt; a
  row's tiles are its badges left to right. An `X` that lost its digit is a tile of unknown count.
- Headers: the text lines of a panel between the previous tile row (or the panel's controls) and a badge row. The
  top line at the header's left edge, without `>` or `,`, is the contractor and is dropped; the rest is the title.
- A badge row with no header text above it is **never merged** into the previous contract: it is its own group,
  flagged as continuing (wrapped tiles, or a header OCR missed). The review prefills it with the contract above it.
- **Title matching works both ways.** Place words are the words of the reference location names. Every place word
  of the contract's title must be in the header, and every place word read in the header must be in the contract's
  title; OCR junk that names no place is ignored. Words may be misread a little (similar spelling, glued, cut, or
  with letters dropped). Only the rank and the reputation suffix are not place words; the rank must match when
  both show one. The game's location placeholder (`LOCATIONNAME`, …) equals the Nyx Gateway. One contract is the
  match, several are for the owner to pick from, and none means the contract is **NOT IN BCA** (a similar contract
  never takes its cargo).
- A matched header with words its contract's title lacks (an unlisted stop, or OCR junk such as `NATI`) is shown
  with those words and is not clean. A header whose rank was not read matches every rank of its route, so with two
  of them in BCA it is the owner's pick. A read judged before the reference place list arrived is not clean.

### 4.3 Box size (geometry, then learned templates)
- Each tile's thumbnail is searched below and left of its badge, within one tile pitch (the badge spacing in the
  row, else a multiple of the badge height). The box is the heaviest run of rows and columns brighter than the
  tile's background; thin tile borders (a selected tile) are dropped. Its height is corrected for the row's tilt.
- **Geometry.** The game frames each box by its size, so a thumbnail's proportions follow the box's `l × h` in
  BOX_DIMS. Features: the width and height as fractions of the tile pitch, and a 12 × 6 normalized grey picture.
  From the owner's shots: 32 SCU is a long thin bar, 24 a shorter thicker bar at the same width, 4 a small flat
  block, 2 and 16 a 2:1 bar (16 taller), 1 and 8 a near-square block (8 larger). The nearest prototype is the
  guess. (The spec's earlier "detail" feature is dropped: it did not separate the pairs.)
- **Paired sizes stay amber.** 1/8 and 2/16 have the same shape; a geometry call for one of them is never
  confident until a taught template of that same size agrees.
- **Learned templates.** In the freight review, tapping a tile sets its size. Only when the review is CONFIRMED
  is that tile's feature vector stored in `userData/freight-templates.json`, keyed by size, at most 12 per size
  (oldest dropped); CANCEL stores nothing. Teaching from a tablet is allowed. Settings › CAPTURE › TAUGHT BOX SIZES
  lists the count per size with FORGET per size and FORGET ALL (this PC only).
- **Classification.** The nearest template within reach of another size than the geometry guess makes the tile
  amber (with the template's size as the guess). One of the same size, clearly nearer than any other size's,
  makes it confident. Otherwise the geometry decides, confident only when close, clearly nearer than the next size,
  and not a paired size. A tile in a dim panel is never confident. Pure, deterministic, dependency-free code in
  `src/core/reader/freight/`, unit-tested on synthetic thumbnails.

### 4.4 Combining the two
- Per contract: `SCU = Σ count × size` over its tiles in both panels.
- **The terminal's totals are checks, never substitutes.** They never fill in an unknown size or count, and a
  total that matches never makes an unsure tile sure (two errors can cancel out across contracts). A tile with an
  unsure size or a missing count makes its contract uncertain, whatever the totals say.
- The checks, each failing is a `mismatch` that turns the contracts it covers amber:
  - the elevator: its `used` less the warehouse `used` (the selection) is what the elevator holds. Unknown when
    either is unread; a negative result is a mismatch ("THE ELEVATOR RULE DOES NOT HOLD"), never clamped to 0.
    Elevator tiles adding up to something else, or cargo on it with no tiles read, are a mismatch;
  - the warehouse selection: with every warehouse tile selected (`SELECTED` = the warehouse tile count), the
    warehouse `used` must equal their sum; a partial or unread selection is not checked.
- On a mismatch the review shows both numbers: the tile sum (prefilled) and, for a single contract, the terminal's
  total for it (USE ELEVATOR / USE WAREHOUSE SELECTION). The owner picks.

### 4.5 Applying
- Each matched contract's amount goes to its pickup leg here, with the semantics of SCU HERE? CONFIRM
  (`confirmLegCommands`: the pickup of that amount at that leg and `leg.setScu`; it completes the stop when that
  leg was its last work).
- **Leg selection.** The contract's legs that still have cargo to collect (nothing collected yet). One such leg is
  prefilled. With several, the one at the current location; the plan's next stop only when the location is not
  known. Two there, or none there, ask the owner.
- **Clean** reads auto-apply under AUTO-ADD CLEAN SCANS. Clean means all of:
  - no read warning and no failed check;
  - every header matched to exactly one contract, met once (two headers on one contract, also elevator plus
    warehouse, are reviewed with a note), and no continuing row under no header;
  - every count and size sure;
  - one leg per contract, **at the current location** (START or the log's, set within 30 minutes of the read);
  - an amount the leg takes as it is (a different known amount, more than the objective allows, or 0 is not
    clean), and no box larger than the contract's largest;
  - the read not applied before.

  Clean reads show `LOADED · <n> SCU · <contract>` with OPEN and UNDO (the read's own undo; after UNDO the read
  comes back to review).
- Anything else shows a `FREIGHT READ` banner whose REVIEW opens the freight review:
  - per header, the contract, which can always be changed (CONTRACT · CHANGE), including NOT IN BCA / SKIP;
  - the leg (a picker when ambiguous);
  - the tiles with their counts and sizes (amber when unsure; tap to set);
  - the amount, with the terminal's total offered on a mismatch;
  - the notes, and which contracts CONFIRM will not record;
  - then CONFIRM, the STOP DONE-style confirmation with the amounts prefilled. It teaches the sizes the owner set.
- The terminal shows what is still there, not what was loaded: a SCAN after part of a pickup was already moved
  records only the rest. (Not flagged; the owner scans before loading.)

### 4.6 Privacy
The terminal shows no player names. Fixtures are OCR-derived text (`tests/fixtures/ocr/owner-freight-*.lines.json`)
and synthetic thumbnails drawn by the tests; the owner's screenshots and any crop of them stay local.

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
