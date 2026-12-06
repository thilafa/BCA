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
blocker. It appears in two places. Both answers send the existing `field.edit` (`objectiveId: null`, field `maxBoxSize`, origin `user`),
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

Rule: the placeholder is resolved quietly, with no question and no amber. It is a fix, not a doubt to raise (owner,
2026-12-05: "don't assume things and make needless noise").

- A **pickup** place text (single pickup or pickup leg) the game left as the location placeholder resolves to
  **where the owner is when the read is taken**. A destination is never resolved this way; a destination placeholder
  keeps today's handling. Cargo is not delivered where it is picked up. Where the owner is means
  `state.currentLocation`, a known location. AUTO-SCAN reads a moment after the accept, so this is the station the
  contract was accepted at.
- It counts as a certain place:
  - it is not in `uncertain`;
  - it is not `assumed`;
  - it does not block auto-apply;
  - it is never unticked in a review.
- The only trace is the leg's raw text: the leg keeps the game's text as `rawLocation`, and the contract detail shows
  it as it does for any raw text. The stop card and the route show nothing extra.
- When BCA does not know where the owner is, the place cannot be resolved:
  - in Pyro, the current rule applies (the Nyx Gateway (Pyro) stand-in, `assumed`);
  - elsewhere, the pickup is missing.
  A read with a missing pickup goes to the review queue (§4), and its NEEDS line names that pickup. That is the only
  case in which the owner sees it.
- `normalizeRead` gets the current location as an input, beside `ship`.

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

### 7.1 Boxes the owner moved are the reference

Today:

- a confirmed placement of a box aboard is fixed (`boxPlacements`);
- a moved planned box is a pin (`boxPins`);
- `buildHoldView` plans every other box around both, again on every command.

This package makes the rest explicit:

- **A moved box claims its pad for its destination.** A pad holding a fixed or pinned box of drop stop X is a "home"
  for X (rule 1 above). For any other destination it is an open bay that already holds other cargo (rule 3), so the
  next boxes of other destinations go to empty pads first. Moving a box into a pad of another destination makes that
  pad mixed. The pad chip then shows `MIXED`, and the planner does not undo it.
- **Moves survive replanning.** A pin or placement survives:
  - a contract being added or removed;
  - a reroute;
  - an amount change that re-keys the box ids (`boxIdentity`).
  It survives while its box exists and its spot is still legal. A pin that can no longer apply is dropped and counted
  in the existing `PLACEMENT(S) NO LONGER VALID` warning; it is never dropped silently. This closes deferred item M3
  for pins.
- **Recalculation off the command path when needed.** A command still answers at once. If the hold part of the plan
  takes longer than 150 ms on the perf fixtures, the hold view is recalculated after the moves settle (300 ms after
  the last one) and then broadcast. The route part stays immediate. While the hold view is being recalculated, the
  view keeps the previous hold and shows nothing new; the owner's moved box is drawn where it was put at once.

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
- Placeholder: with a known current location, "location" resolves there as a certain place (not uncertain, not
  assumed). This holds in Stanton and in Pyro, and such a read auto-applies. Without a current location: Pyro keeps
  today's stand-in, and elsewhere the pickup is missing and the read waits in the queue with a NEEDS line.
- Moved boxes: a pin in an empty Hull B pad makes it that destination's pad, so the next units of other destinations
  avoid it. A pin survives a contract added, a reroute and an amount re-key. A pin that can no longer apply is counted
  in the warning, never dropped silently. Perf: the Hull B fixture's hold plan time is measured against the 150 ms
  budget.
- Planned route: a route change appends one snapshot; an unchanged plan appends none; at most 50 are kept; they are
  archived with the run; an old state loads.
- Hold, on the MISC Hull B with 3 destinations of 20 SCU each: no pad holds two destinations while empty pads remain.
  With more cargo than pads, mixing still happens and nothing is left homeless that fits today. The Ironclad and C2
  regression routes from the 2026-11-27 diagnosis still have zero FILO concessions.
- Pad chip: one chip per pad with cargo, `MIXED` for a mixed pad, and highlight shared with the chips above the view.
