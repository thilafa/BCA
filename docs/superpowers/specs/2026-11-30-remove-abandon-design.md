# REMOVE vs ABANDON, DISCARD CHANGES, RUN ARCHIVED banner — design

Date: 2026-11-30. Branch `remove-abandon` (from `main` at `9491405`). Small change: short design.

## Intent

The owner imports contracts wrongly now and then (a bad scan, a duplicate). Today the contract editor's
REMOVE CONTRACT only ends the contract as `abandoned` (`contract.ended`), so the contract stays in the Manifest's
FINISHED · UNTIL ARCHIVED list, goes to run history on ARCHIVE RUN, and counts toward the run. The only way to clear
such a contract was ARCHIVE RUN. The owner wants two actions that mean different things:

- **ABANDON**: the contract ends as abandoned, as today. It stays in FINISHED and goes to history.
- **REMOVE**: the contract is gone completely. It is not in FINISHED, not in run history, and has no earnings effect.

Both must be undoable, and REMOVE must be hard to hit by accident.

Two related fixes:

- The editor's DISCARD button reads like "discard the contract". It only drops unsaved edits.
- After ARCHIVE RUN, the RUN ARCHIVED · UNDO banner never goes away while the owner stays on the Manifest and does
  nothing. It disappears only when another user action becomes the newest UNDO step, when the Manifest unmounts
  (tab switch) or on restart.

## Goals

- A true REMOVE that the game log never brings back (startup replay, RESYNC), undoable with UNDO.
- REMOVE reachable only from a finished contract, so removing an active one takes two deliberate steps.
- RESTORE: bring a contract the owner abandoned back to active.
- DISCARD CHANGES that is clearly about edits.
- A RUN ARCHIVED banner that goes away by itself.

## Non-goals

- No change to ARCHIVE RUN, to the QuickFix END CONTRACT control (COMPLETE / ABANDON), or to how the log ends contracts.
- No REMOVE for archived contracts (history entries).

## Anti-goals

- A removed contract reappearing after a log replay.
- A red destructive button next to APPLY & RECALCULATE.

## Approaches (picked: B)

Shown to the owner as mockups on 2026-11-30.

- **A — everything in the editor.** An END CONTRACT zone holding ABANDON (amber) and REMOVE (red), each asking
  inline. Fastest for a wrong import (one place), but the destructive action sits in the editor next to APPLY.
- **B — abandon in the editor, remove from FINISHED (owner's pick).** The editor only abandons. Each FINISHED row
  gets RESTORE and REMOVE; REMOVE asks inline on the row. Removing an active contract takes ABANDON, then REMOVE.
- **C — remove only from a finished contract's editor.** FINISHED rows unchanged; the editor of a finished contract
  shows a status strip with RESTORE / REMOVE. Same safety as B, one tap more hidden.

## Design

### Domain (src/core)

- New command `contract.remove` (`origin: 'user'`, `id`). It is accepted only for a contract whose status is
  completed, abandoned or failed (an active contract is refused: "abandon it first"). It:
  - deletes the contract from `state.contracts`;
  - adds the id to a new `AppState.removedContracts?: string[]` (tombstones);
  - drops the id from `run.contractIds` and drops its `StopCargo` entries from `run.stops` (a stop left with no cargo
    is dropped too);
  - drops anything else keyed by the contract or its objectives that would dangle (aboard / delivered / collected
    counts, placements, pins, log completions, user cargo stamps) — the builder checks the state shape for the full list.
- The reducer treats a removed id like an archived one: any log command for it (`contract.accepted`,
  `objective.added`, `contract.ended`, `contract.reward`, `log.objectiveCompleted`) changes nothing. Its log payment
  is ignored, since the contract has no earnings effect.
- The tombstone is keyed by the contract's current id; a scanned contract bound to the log carries the log id, so the
  log's replay is the one blocked. A different scan of the same contract later is a new contract.
- New command `contract.restore` (`origin: 'user'`, `id`): only for an `abandoned` contract. Status back to `active`
  (user-owned, like any user status edit), `endedAt` cleared. Its boxes plan again; it rejoins the run like any contract
  that becomes active.
- UNDO needs no new code: it replays history without the last user entry.
- Persistence reads `removedContracts` (array of strings; anything else read as absent), like
  `parseWarningsDismissedAt`. No state version bump.

### Contract editor (ContractDetail)

- The REMOVE CONTRACT section becomes **ABANDON CONTRACT** (amber outline), with its inline ask: `ABANDON "<title>"?
  IT LEAVES THE ROUTE AND THE HOLD PLAN AND STAYS IN FINISHED.` plus the existing aboard-SCU warning; ABANDON / CANCEL.
  It shows for an active contract only.
- The footer: APPLY & RECALCULATE (cyan) and **DISCARD CHANGES**, disabled while there are no edits (no commands).
  DISCARD CHANGES resets the drafts and keeps the panel open; the ✕ in the header closes it.

### FINISHED list (FinishedContracts)

- Each row keeps its open-the-detail button (title, status, earned) and gains, on the right:
  - **RESTORE** (neutral) on ABANDONED rows only — DELIVERED and FAILED come from the game;
  - **REMOVE** (red outline) on every row.
- REMOVE turns the row into an inline ask with a red border: `REMOVE "<title>"? NOT IN HISTORY OR EARNINGS.` with
  REMOVE (red) / CANCEL. Only one row asks at a time.
- Every button is at least 56 px. On narrow widths the earned column drops first, the title ellipsizes.

### RUN ARCHIVED banner (EarningsSummary)

- The banner hides itself after 10 s, like `AutoAddBanner`. The Manifest's bottom UNDO still reverts the archive
  while it is the newest step.

## Calls made without the owner (correct them while reading)

1. Banner: auto-hide after 10 s (offered: timeout / ✕ button / next tap).
2. RESTORE on ABANDONED rows only (offered: abandoned only / every finished row).
3. REMOVE allowed on every finished status (completed, failed, abandoned), with the earnings line in its ask.
4. `contract.remove` refuses an active contract rather than abandoning and removing in one step.
5. A removed contract's later log payment is ignored.
6. Removing the run's only contract when the run has no stops left drops the run (THIS RUN reads "between runs"), so a
   wrong import does not leave a long, empty THIS RUN behind.

## Left to the builder

- The exact list of per-objective state to clean on remove; the help-tip ids and texts for the new buttons
  (`helpText.ts` requires every id to be used); CSS class names.

## Tests

- Core: remove refused when active; remove deletes, tombstones, strips run ids and stop cargo; log replay of every
  log command for a removed id is a no-op; UNDO of a remove restores the contract and the FINISHED row; restore only
  from abandoned; persistence round-trip of `removedContracts`.
- Client: editor shows ABANDON CONTRACT (not REMOVE), DISCARD CHANGES disabled without edits and resets drafts with
  them; FINISHED row RESTORE only on ABANDONED, REMOVE asks then sends `contract.remove`; banner hides after 10 s.
