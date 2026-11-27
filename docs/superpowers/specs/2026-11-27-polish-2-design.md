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

### 4.1 Screen type and crop
- A read classifies its screen from the OCR text: any line reading `FREIGHT MANAGER`, `(WAREHOUSE)` or
  `(ELEVATOR)` (lenient to OCR slips) makes it `freight`; anything else is `contract`. Freight reads have their
  own parser and are always local OCR: no AI call is made for them.
- The terminal is not where the mobiGlas contract panel is, so freight reads get **a second calibration**:
  `capture.freightCrop` (fractions of the frame, like `crop`), set from CALIBRATE › FREIGHT TERMINAL in Settings.
  One frame is captured per SCAN and both crops are cut from it.
- Every SCAN first OCRs the freight region locally (the freight crop, else the contract crop). A freight screen
  is read as freight. Otherwise the contract read runs as before on the contract crop; OCR of the same crop is
  not repeated (the recognizer remembers the last image). Without OCR models nothing changes.

### 4.2 Text extraction
- The first OCR pass finds the panels: the `(WAREHOUSE)` label's left edge splits elevator from warehouse.
- Each panel below its label is OCR'd again at up to 2× scale: tilted two-line titles and the small badges are
  missed at the capture's own scale. Lines of the second pass replace the first pass's lines in that region.
- Per panel: `SELECTED` and `CAPACITY used/total` (the number after the label, or right of it on its row).
- Badges: `X<n>` with OCR look-alikes (`XB` → 8, `XI` → 1, `X 5` → 5), grouped in rows; a row's tiles are its
  badges left to right.
- Headers: the text lines of a panel between the previous tile row (or the panel's top) and a badge row. The first
  line without `>` or `,` is the contractor and is dropped; the rest, in reading order, is the title. A badge row
  with no header text above it continues the previous contract (tiles wrap).
- A header is matched to the active contracts by title tokens: titleKey normalization, each read token compared
  with a small edit distance, the rank suffix and the rep tag ignored, and the game's location placeholder
  (`LOCATIONNAME`, …) equal to the Nyx Gateway, as for contract reads. The best contract wins when it covers most
  of its title tokens and clearly beats the next one; otherwise the header is ambiguous or unmatched.

### 4.3 Box size (geometry, then learned templates)
- Each tile's thumbnail is searched below and left of its badge, within one tile pitch (the badge spacing in the
  row, else the read's median, else a multiple of the badge height). The box is the longest run of rows and
  columns brighter than the tile's background; thin tile borders (a selected tile) are dropped.
- **Geometry.** The game frames each box by its size, so a thumbnail's proportions follow the box's
  `l × h` in BOX_DIMS, scaled by its diagonal. Features: the aspect, width and height as fractions of the tile
  pitch, and the detail (mean edge strength). From the owner's shots: 32 SCU is a long thin bar (aspect ≈ 4.3),
  24 a shorter thicker bar (≈ 3), 4 a small flat block, 2 and 16 a 2:1 bar of the same proportions, 1 and 8 a
  near-square block. The nearest prototype is the guess; pairs whose shapes coincide (1/8, 2/16) are told apart
  only by detail, and stay uncertain when that is not clear.
- **Learned templates.** In the freight review, tapping a tile sets its size. The main process then stores that
  tile's feature vector (geometry plus a 12 × 6 grey thumbnail, normalized) in `userData/freight-templates.json`,
  keyed by size, at most 12 per size (oldest dropped).
- **Classification.** With templates, the nearest template decides, when it is close enough and clearly nearer
  than the best template of any other size; otherwise the geometry guess. Low confidence marks the tile
  uncertain (amber). Pure, deterministic, dependency-free code in `src/core/reader/freight/`, unit-tested on
  synthetic thumbnails.

### 4.4 Combining the two
- Per contract: `SCU = Σ count × size` over its tiles in both panels.
- The cross-checks, each failing turns the read amber (`mismatch`):
  - the elevator's items: elevator `used` minus the warehouse `used` (the selection) is what is on the elevator.
    When all elevator tiles belong to one contract, that number is checked against their sum; **on a mismatch the
    elevator number wins** for that contract's elevator part;
  - the warehouse selection: with tiles selected, warehouse `used` is the SCU of the selection. When every
    warehouse tile is selected (`SELECTED` = the warehouse tile count), it must equal the warehouse tiles' sum;
    with a partial selection it can only be checked by the owner.
- With several contracts the per-tile sizes give each contract's share; the totals are only checks.
- With one contract on screen and uncertain sizes, the elevator number is used for its elevator part (it is read,
  not guessed); uncertain warehouse tiles keep the read amber.

### 4.5 Applying
- Each matched contract's amount goes to its pickup leg here, with the semantics of SCU HERE? CONFIRM
  (`confirmLegCommands`: the pickup of that amount at that leg and `leg.setScu`; it completes the stop when that
  leg was its last work).
- **Leg selection.** The contract's legs that still have cargo to collect (nothing collected yet). One such leg is
  used. With several, the one at the current location (START / log location), else at the plan's next stop. Two
  legs there (two objectives at one place), or none, ask the owner.
- **Clean** reads auto-apply under AUTO-ADD CLEAN SCANS: no read warning, every header matched to exactly one
  contract, every tile size confident, no mismatch, one unambiguous leg per contract, a leg amount the read only
  confirms or fills (a different known amount, or more than the objective allows, is not clean), and the read not
  applied before. They show `LOADED · <n> SCU · <contract>` with OPEN and UNDO (the read's own undo, as for an
  auto-added contract; after UNDO the read comes back to review).
- Anything else shows a `FREIGHT READ` banner whose REVIEW opens the freight review: per header the matched
  contract (a picker when ambiguous), the leg (a picker when ambiguous), the tiles with their sizes (amber when
  uncertain; tap to set and teach) and the amount, then CONFIRM — the STOP DONE-style confirmation with the
  amounts prefilled. The route's STOP DONE / ADJUST SCU panel lives on another branch and is not changed here.

### 4.6 Privacy
The terminal shows no player names. Fixtures are OCR-derived text (`tests/fixtures/ocr/owner-freight-*.lines.json`)
and synthetic thumbnails drawn by the tests; the owner's screenshots and any crop of them stay local.

## Constraints

All earlier global constraints apply:
- English UI;
- cyan for actions, amber for estimates and warnings, magenta only for the route line;
- touch targets ≥ 56 px;
- loopback-only rules;
- no new dependencies (GLTFLoader and DRACOLoader come from `three/examples`, already a dependency);
- the public-repo rules.
