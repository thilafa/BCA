# Reader asks, never blocks — design

Date: 2026-12-05. Branch `reader-asks` from `main` (`9e4b417`, 0.3.10).

## 0. The report

The owner accepted three Covalex hauling contracts in a row. The game logged "cannot resolve contract template" for all
three. For one of them it still logged its "New Objective" lines. For the two ARC-L1 Wide Forest Station contracts it
logged none, so BCA had them with 0 objectives. AUTO-SCAN ON ACCEPT read all three screens correctly with Claude, and
each read matched the right contract. None was applied:

| Read | `planAutoApply` | With a missing max box size not counted as uncertain |
|---|---|---|
| CRU-L1 > Port Tressler, Baijini Point | `uncertain` | applies (reward) |
| ARC-L1 > Baijini Point, Everus Harbor | `uncertain` | applies all 4 objectives |
| ARC-L1 > Port Tressler, Seraphim Station | `uncertain` | still `uncertain` (destinations) |

Root causes:

1. **Max box size.** These contract screens do not show the max box size (it is further down the details text, scrolled
   away). The engine returns `null`. `normalizeRead` flags every `null` field as uncertain (`normalize.ts`,
   `flag('maxBoxSize', …, maxBoxSize !== null)`), and any uncertain field blocks auto-apply. A `null` max box size is
   already harmless to the plan: `boxes.ts` plans with 32 SCU boxes. Contracts made from the log never have one.
2. **Truncated reference part of a place.** The game cut "Port Tressler above microTech" to "Port Tressler above micr"
   and "Seraphim Station above C". BCA matched both to the right station, but the engine gave the fields low confidence,
   so they were flagged. The station name is the whole answer; the "above …" part is only a reference.
3. **Reads overwrite each other.** A client holds a single read (`connection.ts`, `read: ReadResult | null`). Three
   reads in 50 s left only the last review banner; the first two were lost from the screen.

Owner rule (2026-12-05): a missing or doubtful value never stops a contract from coming in. BCA takes the contract and
asks a clear question about exactly what is missing, when it matters.

## 1. A max box size not on the screen is not uncertain

- A read whose max box size text is absent (`null` or empty) gives `maxBoxSize: null` and **no** `maxBoxSize` entry in
  `uncertain`. This mirrors pickup amounts, where absent is expected.
- Text that is present but cannot be parsed, or that the engine is not confident about, stays uncertain (unchanged).
- Auto-apply of a read with no max box size proceeds as for any clean read; the contract keeps `maxBoxSize: null`.

## 2. A station name read in full is certain

- For every place text in a read (destination, pickup, pickup leg), take the name part: the text before the first
  " above " (case-insensitive), or the whole text if it has none.
- If the name part equals, case-insensitively and trimmed, the name of the location BCA matched for that text, the
  field is certain whatever the engine's confidence.
- This does not apply to a guessed place (matched only by the read's system hint), a placeholder, or an assumed place.
  Those keep their current handling.
- Effect on the report: "Port Tressler above micr" and "Seraphim Station above C" become certain, and the third read
  applies on its own.

## 3. CONFIRM MAX BOX

Without a max box size the plan is already a good estimate: `splitIntoBoxes` fills each amount largest box first, up
to 32 SCU (a 20 SCU pickup is planned as 16 + 4). The volume is always right; only the box mix can differ, when the
contract caps boxes lower than the amount needs. So the question is a light confirmation of an estimate, never a
blocker. It appears in two places. Both answers send the existing `contract.edit` (field `maxBoxSize`, origin `user`),
and both disappear once the contract has a value.

Where a contract gets its max box size: the game log never carries it; only a read of the contract screen does, when
the screen shows it. So the question appears on a contract that came in with no read (AUTO-SCAN off, no crop, a missed
capture) or whose read did not show the value (it scrolled out of view, as in the report).

**Manifest.** An active contract with `maxBoxSize === null` shows an amber chip **CONFIRM MAX BOX** in its row. Tapping
it opens an inline size picker with the sizes in `BOX_SIZES` (1, 2, 4, 8, 16, 24, 32). The chip has a help tip (new
`HelpId`, used so `helpCoverage` passes):

> The contract screen did not show the largest box size. BCA estimates the boxes largest first (up to 32 SCU) until
> you confirm it. The SCU total is right either way.

**Route stop card.** At a pickup stop, for each contract picked up there that has no max box size and nothing collected
yet, the card shows a panel:

```
CONFIRM MAX BOX · ARC-L1 > Baijini Point, Everus Harbor   (tip)
[1] [2] [4] [8] [16] [24] [32]
boxes estimated largest first: 16 + 4
```

Notes:

- The estimate line shows the planned box mix for that contract's pickup at this stop.
- A Freight Manager read does **not** answer it. Its tiles show the boxes on offer, not the largest one allowed.
- Touch targets are at least 56 px. The amber colour means an estimated value, as elsewhere.

## 4. A queue of reads waiting for review

- The client keeps every read that still waits, oldest first (`reads: ReadResult[]`), up to 10. When the queue is full,
  the oldest read is dropped.
- A read leaves the queue when it is applied (`read.applied`, any client), auto-applied, or discarded. A read that has
  a target with `mode: 'fill'` never enters the queue (CF-R15 unchanged).
- Auto-apply judges every read as it arrives. The current single-read rules are unchanged (`judged`, `ownRead`,
  targeted CAPTURE CF-R7/R16).
- One banner shows the queue:

```
READ 2/3 · ARC-L1 > Port Tressler, Seraphim Station
NEEDS: destination of objective 2
[ REVIEW ]  [ DISCARD ]                     ‹  ›
```

  - `NEEDS` lists the uncertain fields in plain words: title, reward, max box size, the commodity, SCU, pickup or
    destination of objective n.
  - `‹ ›` and the counter are hidden when only one read is waiting.
  - REVIEW opens the existing review for that read.
- The queue lives on each client, in memory, as the single read does today. A device that connects later does not see
  earlier reads; that has not changed.

## 5. The game's "location" placeholder is where the owner is

Evidence: on 2026-12-02 01:37Z, at the Nyx Gateway (Pyro), the contract "Locationname, Gaslight > Ruin Station" listed
its pickup at that gateway as the game's placeholder "location". In Stanton the same placeholder has no stand-in at all
(`placeMatcher` only maps it to the Nyx Gateway in Pyro). The pickup stays unmatched, so it is left out of the route.
That matches the owner's report that the first pickup at Everus Harbor on 2026-11-30 was skipped and had to be
entered by hand. The log for that contract (`579ee5e4`) had no "New Objective" lines, so its pickups came only from
the screen read.

- A place text the game left as the location placeholder resolves to **where the owner is when the read is taken**
  (`state.currentLocation`, a known location). It is still marked `assumed` (amber, with the game-placeholder note).
  AUTO-SCAN reads a moment after the accept, so this is the station the contract was accepted at.
- When BCA does not know where the owner is, the current rule applies (the Nyx Gateway (Pyro) stand-in in Pyro, and
  otherwise unmatched).
- `normalizeRead` gets the current location as an input (beside `ship`). The UI uses the same value wherever it
  explains an assumed place (`ContractDetail`, `PLACEHOLDER_ASSUMED_NOTE`).
- Ask, don't block (owner rule):
  - A read whose only doubt is a pickup assumed to be **where the owner is** auto-applies. The pickup is kept and
    shown amber.
  - The review never starts with such a pickup unticked (`initialSkips` keeps it).
  - The stop card at that place asks `PICKUP HERE? · the game showed "location"`, with a tip and two buttons: YES
    (clears the amber) and NOT HERE (opens the contract's pickup editor).
  - An assumed place that is not where the owner is (the old Pyro stand-in) keeps today's handling.

## 6. Keep the planned route with the run

The run history keeps only the stops made (`run.stops`), not what BCA planned, so a report like "the route skipped my
station" cannot be reconstructed afterwards.

- Each time the planned stop order changes, the run records one snapshot in `run.plans`. A snapshot holds the time,
  the start (`currentLocation`), the ordered stop places, and per stop the contract ids and SCU picked and dropped.
- At most 50 snapshots are kept per run; the oldest are dropped first. Snapshots are archived with the run into
  `history.json`.
- The snapshots are never shown in the UI. They exist for diagnosis only.
- The state stays at `version: 4`. The field is optional, and an older state without it loads unchanged.

## 7. One pad per destination, and a destination chip on each pad

On ships with many small grids (MISC Hull B: 16 pads of 32 SCU on two sides), the planner keeps filling a pad it has
already opened before it opens a new one (`placeOnGrid`: `homes` lists open bays, and only then `fresh.slice(0, 1)`).
A pad that holds 20 SCU for one destination takes the next destination's boxes into its last 12 SCU. The planner
already plans the whole route: drops are ordered by exit depth (FILO) across every stop. Only the choice of bay mixes
destinations.

- **Rule.** A unit (one drop stop's boxes loaded at one stop) goes, in order:
  1. into a bay that already holds cargo for the same drop stop;
  2. into an **empty** loadable bay, while one exists that fits it whole;
  3. only then into an open bay that holds other destinations, as today;
  4. then spill and concessions, as today.
- **Which empty bay first.** Today's order stays: the final delivery takes the smallest bay that fits whole; other
  units take the next bay in the ship's list.
- **Large ships.** On ships with a few large bays (Ironclad, C2) the rule changes little: a destination opens a second
  bay only when one is free and fits it whole. The existing hold tests must still pass, and the expected placements
  that change must be reviewed one by one, not just updated.
- **FILO is unchanged.** Inside a bay the exit-depth order is unchanged. A destination that spans several bays keeps
  them together where possible ("bays already holding this stop count as home").
- **Chip on each pad.** In the 3D hold view, each pad that holds cargo shows a small floating label above it:
  - the destination's location colour and short name, in the existing destination chip style (Polish 3);
  - `MIXED` when a pad holds more than one destination;
  - it uses the same hover/pin highlight as the destination chips above the view;
  - it shows in BEFORE and AFTER LOADING, and on the held stop and the overlay card.
  This reuses an existing visual form and adds no new one.

## 8. Out of scope

- Correcting an existing contract from another screenshot needs nothing new: a later read of the same contract (the
  hotkey with the contract open in mobiGlas, or CAPTURE on the contract's NO OBJECTIVES banner or in Quick Fix) is
  matched to it and fills or updates it. In the report it was blocked only by §1 and §2. Once they ship, a new capture
  of each of the two contracts fills it on its own.
- Re-running the reads already stored in `userData/captures` automatically.
- Persisting the queue across restarts, or sharing a discard between devices.
- Reading the max box size from text further down the screen.

## 9. Tests

- `normalizeRead`: absent max box size → not uncertain; present but unreadable → uncertain; truncated "above"
  reference → certain; guessed place → still uncertain.
- `planAutoApply`, using fixtures shaped like the three reads from the report (derived text only, no screenshots):
  reads 2 and 3 fill their bare contracts, and read 1 updates the reward.
- Client: three reads in a row leave a queue of the ones that are not clean. `‹ ›` navigates the queue, DISCARD removes
  a read, and `read.applied` removes it on every client.
- CONFIRM MAX BOX: the Manifest chip and the stop card panel appear and disappear as specified, and send
  `contract.edit`.
- Placeholder: with a known current location, "location" resolves there (assumed). This holds in Stanton and in Pyro.
  Without one, today's rule applies. A read whose only doubt is that pickup auto-applies and keeps it. The review keeps
  it ticked. PICKUP HERE? appears and clears.
- Planned route: a route change appends one snapshot; an unchanged plan appends none; at most 50 are kept; they are
  archived with the run; an old state loads.
- Hold, on the MISC Hull B with 3 destinations of 20 SCU each: no pad holds two destinations while empty pads remain.
  With more cargo than pads, mixing still happens and nothing is left homeless that fits today. The Ironclad and C2
  regression routes from the 2026-11-27 diagnosis still have zero FILO concessions.
- Pad chip: one chip per pad with cargo, `MIXED` for a mixed pad, and highlight shared with the chips above the view.
