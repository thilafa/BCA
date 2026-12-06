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

## 5. Out of scope

- Correcting an existing contract from another screenshot needs nothing new: a later read of the same contract (the
  hotkey with the contract open in mobiGlas, or CAPTURE on the contract's NO OBJECTIVES banner or in Quick Fix) is
  matched to it and fills or updates it. In the report it was blocked only by §1 and §2. Once they ship, a new capture
  of each of the two contracts fills it on its own.
- Re-running the reads already stored in `userData/captures` automatically.
- Persisting the queue across restarts, or sharing a discard between devices.
- Reading the max box size from text further down the screen.

## 6. Tests

- `normalizeRead`: absent max box size → not uncertain; present but unreadable → uncertain; truncated "above"
  reference → certain; guessed place → still uncertain.
- `planAutoApply`, using fixtures shaped like the three reads from the report (derived text only, no screenshots):
  reads 2 and 3 fill their bare contracts, and read 1 updates the reward.
- Client: three reads in a row leave a queue of the ones that are not clean. `‹ ›` navigates the queue, DISCARD removes
  a read, and `read.applied` removes it on every client.
- CONFIRM MAX BOX: the Manifest chip and the stop card panel appear and disappear as specified, and send
  `contract.edit`.
