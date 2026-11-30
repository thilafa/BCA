# REMOVE vs ABANDON Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A true, undoable REMOVE for finished contracts (FINISHED list), ABANDON CONTRACT and DISCARD CHANGES in the
contract editor, RESTORE for abandoned contracts, and a RUN ARCHIVED banner that hides itself.

**Architecture:** Two new user commands in the core reducer (`contract.remove`, `contract.restore`), with a
`removedContracts` tombstone list that the reducer's existing archived-contract guard also honours, so a log replay
never brings a removed contract back. The server accepts both from clients; persistence keeps the tombstones. The
client changes three components: `ContractDetail`, `FinishedContracts`, `EarningsSummary`.

**Tech Stack:** TypeScript, React 19, Vitest (projects node/client).

**Spec:** `docs/superpowers/specs/2026-11-30-remove-abandon-design.md`

## Global Constraints

- All code, UI copy, docs and commit messages in English; UI copy is UPPERCASE like the rest of the app.
- Touch targets at least 56 px (`touch-target` class / `var(--touch)`).
- Colours: cyan for actions, amber (`var(--amber)`) for ABANDON, red (`var(--red)`) for REMOVE; magenta only for the
  route line.
- Every help-tip id in `src/client/help/helpText.ts` must be used (`tests/core/helpCoverage.test.ts`).
- Commit author is the configured noreply address; end commit messages with
  `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- `npm test` and `npm run typecheck` pass at the end of every task.

## Review Focus

1. Log RESYNC after removing a contract that came from the log: it must not come back through any log command
   (`contract.accepted`, `objective.added`, `contract.ended`, `contract.reward`, `log.objectiveCompleted`). → Task 1.
2. UNDO of a REMOVE after log commands arrived later: the contract is back in FINISHED with its status. → Task 1.
3. Removing a contract whose cargo shares a stop record with another contract: only its own `StopCargo` goes; the stop
   stays for the other. → Task 1.
4. Removing the only contract of a run with no stops left: no empty run remains (THIS RUN goes back to "between
   runs"), so a wrong import no longer leaves a 20-hour THIS RUN. → Task 1.
5. A tablet sending `contract.remove` / `contract.restore`: accepted as user commands, malformed ones rejected. → Task 2.

---

### Task 1: Core — `contract.remove`, `contract.restore`, tombstones

**Files:**
- Modify: `src/core/model/types.ts` (AppState), `src/core/model/commands.ts` (Command union, `loggedContract` guard
  at ~909–933, reducer switch)
- Possibly modify: `src/core/model/run.ts` (a helper to strip a contract from the run)
- Test: `tests/core/model/removeContract.test.ts` (new; reuse the fixtures pattern of `tests/core/model/runFix1.test.ts`:
  `Store`, `resync` over `tests/fixtures/logs/run-01.log`, `manual(...)` contracts)

**Interfaces:**
- Produces:
  - `AppState.removedContracts?: string[]` — ids the log never brings back; absent means none.
  - Command `{ type: 'contract.remove'; origin: 'user'; id: string }`
  - Command `{ type: 'contract.restore'; origin: 'user'; id: string }`
  - Rejection texts (exact): `contract ${id} is active: abandon it first` (remove on active),
    `contract ${id} is not abandoned` (restore on anything else), and the existing `unknown contract ${id}` for an
    unknown id.

- [ ] **Step 1: Write the failing tests** in `removeContract.test.ts`:
  - `remove refuses an active contract` — `store.dispatch([{type:'contract.remove',origin:'user',id}])` → `ok:false`,
    error `contract <id> is active: abandon it first`; state unchanged.
  - `remove deletes an abandoned contract and tombstones it` — after `contract.ended` abandoned then `contract.remove`:
    `state.contracts[id]` undefined, `state.removedContracts` equals `[id]`, no `aboard`/`delivered` key and no
    `collected` key for its objectives / legs, no `logCompletions` entry with its `missionId`, no `userCargoAt` key
    starting `${id}/`.
  - `remove strips the contract from the run` — run with two contracts, both moving cargo at the same stop: after
    removing one, `run.contractIds` lacks it, the shared stop keeps only the other's `StopCargo`; a stop left with
    no cargo is gone.
  - `removing the run's only contract leaves no run` — one contract, no stops: after abandon + remove, `state.run` is
    `null` and `earningsFor(state,'run',…)` reads between runs.
  - `a removed log contract never comes back on resync` — resync `run-01.log` (contract COVALEX active), abandon,
    remove, resync again: `state.contracts[COVALEX]` undefined, and it is not active / not in FINISHED.
  - `UNDO brings a removed contract back` — abandon, remove, then a log-origin command (e.g. `location.setCurrent`
    origin log), then `store.undo()`: contract present, status `abandoned`, `removedContracts` lacks it, and the log
    command's effect is kept.
  - `restore makes an abandoned contract active again` — status `active`, `endedAt` undefined, it is in
    `run.contractIds`; restore on a completed contract → `contract <id> is not abandoned`.
  - `restore survives a resync` — after restore of a log-abandoned contract, resync does not end it again (user-owned
    status; if this fails, the status provenance written by restore must be `user`).
- [ ] **Step 2: Run** `npx vitest run tests/core/model/removeContract.test.ts` — expect FAIL (unknown command types).
- [ ] **Step 3: Implement.**
  - `contract.remove` in the reducer: refuse active / unknown; reuse the cleanup `contract.ended` already does
    (`releaseBoxes`, log completions, user cargo stamps) and also drop `aboard`, `delivered`, `collected`,
    `boxOffGrid` entries of its objectives / legs (leg ids are `${objectiveId}~…`, box ids per
    `src/core/model/boxIdentity.ts`); delete the contract; append the id to `removedContracts`; strip it from
    `run.contractIds` and its `StopCargo` from `run.stops` (drop empty stops); set `run` to `null` when it is left
    with no contracts and no stops.
  - Extend the tombstone guard at the top of `reduce` (`loggedContract` + `findArchived`) so a command for an id in
    `removedContracts` returns `ok(state)` unchanged — including `contract.reward` (no award goes anywhere).
  - `contract.restore`: refuse unless status is `abandoned`; write status `active` through `writeField` with the
    user origin (as `contract.ended` does) and drop `endedAt`. `trackRun` rejoins it to the run.
  - Check `trackRun` does not re-create a run in the same apply after remove empties it (no active contracts → it
    returns early).
- [ ] **Step 4: Run** the new file, then `npm test` and `npm run typecheck` — all pass.
- [ ] **Step 5: Commit** `feat(core): contract.remove with tombstones, contract.restore`.

### Task 2: Server and persistence

**Files:**
- Modify: `src/main/clientCommand.ts` (`build` switch), `src/main/persistence.ts` (state read, near the
  `parseWarningsDismissedAt` read at ~401)
- Test: `tests/main/clientCommand.test.ts`, `tests/main/persistence.test.ts`

**Interfaces:**
- Consumes: the two commands and `AppState.removedContracts` from Task 1.

- [ ] **Step 1: Write the failing tests:**
  - `clientCommand`: `{type:'contract.remove', id:'c1', origin:'log'}` → `{ command: { type:'contract.remove',
    origin:'user', id:'c1' } }`; same for `contract.restore`; missing `id` → `{ error: 'id must be a string' }`.
  - `persistence`: a state with `removedContracts: ['a','b']` round-trips through `saveState`/`loadState`; a file with
    `removedContracts: 'x'` or `[1]` loads with `removedContracts` absent (or only the string entries — pick one and
    assert it); a file without it loads without it.
- [ ] **Step 2: Run** both files — expect FAIL.
- [ ] **Step 3: Implement** the two `build` cases (`{ type: raw.type, origin, id: str(raw, 'id') }`) and a
  `removedContractsOf(v: unknown): string[] | undefined` reader in persistence.
- [ ] **Step 4: Run** `npm test` and `npm run typecheck` — pass.
- [ ] **Step 5: Commit** `feat(main): accept contract.remove/restore from clients; persist removed contracts`.

### Task 3: Contract editor — ABANDON CONTRACT and DISCARD CHANGES

**Files:**
- Modify: `src/client/components/manifest/ContractDetail.tsx` (REMOVE section ~102–120 and ~292–318),
  `src/client/theme.css` (`.drawer-remove*` ~960–985)
- Test: `tests/client/ContractDetail.test.tsx`

- [ ] **Step 1: Write the failing tests:**
  - an active contract shows a button `ABANDON CONTRACT` and no `REMOVE CONTRACT`; pressing it shows
    `ABANDON "<title>"? IT LEAVES THE ROUTE AND THE HOLD PLAN AND STAYS IN FINISHED.`; ABANDON sends
    `{type:'contract.ended', origin:'user', id, status:'abandoned'}` and closes; CANCEL sends nothing.
  - a finished contract (status `abandoned`) shows no ABANDON CONTRACT button.
  - the footer button is named `DISCARD CHANGES`; it is disabled with no edits; after editing a pickup SCU it is
    enabled, and pressing it restores the original value, sends nothing, and keeps the panel open (`onClose` not
    called); the ✕ button still calls `onClose`.
  - existing tests that look for `REMOVE CONTRACT` / `DISCARD` are updated to the new names.
- [ ] **Step 2: Run** `npx vitest run tests/client/ContractDetail.test.tsx` — expect FAIL.
- [ ] **Step 3: Implement.** Rename the section, its state and copy; keep the aboard-SCU amber warning; render it only
  when `contract.status === 'active'`. The ABANDON CONTRACT button and its confirm button get an amber outline
  (`border-color: var(--amber); color: var(--amber)`). DISCARD CHANGES: `disabled={busy || commands.length === 0}`,
  `onClick` resets `drafts` to `initialDrafts(contract)` and clears `picking` and `error`.
- [ ] **Step 4: Run** `npm test` and `npm run typecheck` — pass.
- [ ] **Step 5: Commit** `feat(client): ABANDON CONTRACT and DISCARD CHANGES in the contract editor`.

### Task 4: FINISHED list — RESTORE and REMOVE

**Files:**
- Modify: `src/client/components/manifest/FinishedContracts.tsx`, `src/client/screens/ManifestScreen.tsx` (~283),
  `src/client/theme.css` (`.finished-row` ~4228), `src/client/help/helpText.ts`
- Test: `tests/client/runsUi.test.tsx` (or a new `tests/client/finishedActions.test.tsx`)

**Interfaces:**
- `FinishedContractsProps` gains `onRestore: (contractId: string) => void` and `onRemove: (contractId: string) => void`;
  ManifestScreen wires them to its existing user-send path (the one the row's COMPLETE uses at ~250, wrapped in
  `track` like ARCHIVE RUN so a rejection shows).
- New help ids: `finished.restore`, `finished.remove` (texts: "Bring this abandoned contract back to the route." /
  "Delete this contract for good: it leaves FINISHED, history and earnings. UNDO brings it back.").

- [ ] **Step 1: Write the failing tests:**
  - an ABANDONED row has buttons `RESTORE` and `REMOVE`; a DELIVERED and a FAILED row have `REMOVE` only.
  - RESTORE calls `onRestore(id)`.
  - REMOVE shows, in that row, `REMOVE "<title>"? NOT IN HISTORY OR EARNINGS.` with REMOVE and CANCEL; the second
    REMOVE calls `onRemove(id)`; CANCEL calls nothing and restores the row; opening the ask on another row closes the
    first.
  - pressing the row's title area still calls `onOpen(id)`; RESTORE / REMOVE do not.
  - ManifestScreen: RESTORE sends `{type:'contract.restore', origin:'user', id}`; confirmed REMOVE sends
    `{type:'contract.remove', origin:'user', id}`.
- [ ] **Step 2: Run** the test file(s) — expect FAIL.
- [ ] **Step 3: Implement.** Keep the row's open button as is (title, status, earned) and put the action buttons beside
  it in the `<li>` (not nested inside the open button). REMOVE and the confirming REMOVE get a red outline
  (`var(--red)`); the asking row gets a red border. Buttons are `touch-target`. Below 900 px the earned column hides so
  the title keeps room. Wrap the new buttons in `Tip` with the new help ids.
- [ ] **Step 4: Run** `npm test` and `npm run typecheck` — pass.
- [ ] **Step 5: Commit** `feat(client): RESTORE and REMOVE on finished contracts`.

### Task 5: RUN ARCHIVED banner hides itself

**Files:**
- Modify: `src/client/components/manifest/EarningsSummary.tsx` (~99, ~183)
- Test: `tests/client/runsUi.test.tsx` or `tests/client/earningsCollapse.test.tsx` (where the ARCHIVE tests live)

**Interfaces:**
- Produces: `export const RUN_ARCHIVED_BANNER_MS = 10_000` in `EarningsSummary.tsx`.

- [ ] **Step 1: Write the failing test** (fake timers): after ARCHIVE → ARCHIVE, `RUN ARCHIVED` is shown; after
  `RUN_ARCHIVED_BANNER_MS - 1` ms it is still shown; after `RUN_ARCHIVED_BANNER_MS` it is gone. The banner's UNDO
  before the timeout still calls `onUndo`.
- [ ] **Step 2: Run** — expect FAIL.
- [ ] **Step 3: Implement** a `useEffect` on `archived` that sets a timeout to `setArchived(false)` and clears it on
  cleanup.
- [ ] **Step 4: Run** `npm test` and `npm run typecheck` — pass.
- [ ] **Step 5: Commit** `feat(client): RUN ARCHIVED banner hides after 10 s`.
