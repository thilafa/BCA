# LAN reachability, capture queue, contract drawer — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A tablet can always connect (firewall FIX, HTTPS entry check), a heard shutter always means the capture is
safe (capture now, read in a FIFO), and the contract drawer shows and edits every value BCA keeps, with the capture
each contract was read from and a REPORT READ button.

**Architecture:** Four independent strands that meet in `src/main/server.ts` and `src/main/index.ts`.
§3: a new read queue (`src/main/reader/readQueue.ts`) replaces the server's one-read lock; index.ts splits
`performRead` into capture and read. §4: contracts record the reads applied to them (`Contract.reads`, written by a
server-only command appended to the apply batch); captures are served from an authenticated route; the drawer is
rebuilt in groups from a richer draft model. §1: a firewall module (pure judge + PowerShell seam + monitor) feeds the
status message and a loopback-only `firewall.fix`. §2: `mustUpgrade` gives way to an entry page and a per-device
HTTP-choice cookie.

**Tech Stack:** TypeScript, Electron 45 main process, React 19, Vitest (projects node/client).

**Spec:** `docs/superpowers/specs/2026-12-06-lan-capture-contract-design.md` (§1–§6). Read it in full
before your task. Mockups (scratch, git-ignored): `.superpowers/brainstorm/firewall-mockup/index.html` (firewall row),
`entry.html` (entry page), `contract.html` (drawer: the right-hand variant **B** only). Section numbers (§n) refer to
the spec.

## Global Constraints

- Branch `lan-capture-contract`. Commits end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. The author
  email stays the GitHub noreply address already configured; never change git identity.
- All code, UI copy, comments and docs are in English. UI copy is upper case, as elsewhere in the app.
- `src/core` stays free of Electron, Node and React; the client imports only types and pure functions from `@core`.
- Touch targets are at least 56 px (`touch-target`). Amber = uncertain / attention, cyan = action, one colour per
  location (`locationColorVar`). No new visual forms beyond the mockups; reuse panel, chip, banner, `cargo-mark`.
- Loopback-only (refused from a LAN device, shown disabled on tablets with `CHANGE ON THE PC`): `firewall.fix`,
  `captures.openFolder`. REPORT READ (`read.report`) is allowed from paired devices (§4, Constraints).
- No real network in tests (`tests/setup/noNetwork.ts`); no real PowerShell either: every child process goes through
  an injected `runPowerShell` seam. Client tests inject `fetch`.
- Screenshots never enter the repo; capture tests write PNG bytes made in the test into a temp dir.
- State schema stays `version: 4`. `Contract.reads` is optional: an older state loads unchanged (no reads), malformed
  entries are dropped on load.
- Every new `HelpId` is used (`tests/core/helpCoverage.test.ts`); add a tip only where a neighbouring control has one.
- `npm test` and `npm run typecheck` are clean, with pristine output, before every commit.

## Review Focus

1. **Five hotkey presses in two seconds while a Claude read runs:** five shutters, five captures, results arrive in
   press order; the eleventh waiting press is refused with `READ QUEUE FULL` and no shutter. Test in Task 2.
2. **A read applied, then UNDO:** the contract's read link goes with the batch (UNDO removes it; a re-apply after UNDO
   links once, not twice). Test in Task 5.
3. **A tablet that chose HTTP and later installs the CA:** its next probe moves it to HTTPS and it stays paired (the
   plain `bca_token` cookie is accepted over HTTPS and upgraded to `__Host-`). Test in Task 13.
4. **Firewall query hangs or PowerShell is missing:** status stays `unknown` (row hidden), the server keeps serving,
   no unhandled rejection. Test in Task 11.
5. **A contract whose capture was pruned or never stored, opened on a tablet:** the READ group says
   `CAPTURE NOT KEPT`, no broken image icon, REPORT READ hidden. Test in Tasks 7 and 9.

---

## Strand A — capture queue (§3)

### Task 1: `Contract.reads` and the server-only `contract.readLinked` command (§4 "Linking reads to contracts")

Done first because it is pure core and Task 5 relies on it; it changes no behaviour yet.

**Files:**
- Modify: `src/core/model/types.ts` (`ContractRead`, `Contract.reads`, `MAX_CONTRACT_READS`)
- Modify: `src/core/model/commands.ts` (`Command` union, `applyCommand` case)
- Create: `src/core/model/readLinks.ts` (`readLinkTargets`)
- Modify: `src/main/persistence.ts` (`loadState`: sanitize `reads` per contract)
- Test: `tests/core/model/readLinked.test.ts` (create), `tests/main/persistence.reads.test.ts` (create),
  `tests/main/clientCommand.test.ts` (add one case)

**Interfaces:**
- Produces:
  ```ts
  // types.ts
  export interface ContractRead {
    id: string
    /** the store's clock for the batch that applied it: equal to provenance.at of every value that batch wrote */
    appliedAt: string
    /** the read's own metadata when the server still knew it; absent after a restart */
    engine?: 'claude' | 'openai' | 'paddle'
    readAt?: string
    ms?: number
  }
  export const MAX_CONTRACT_READS = 10
  // Contract: reads?: ContractRead[]   // oldest first, newest last
  // commands.ts
  | { type: 'contract.readLinked'; origin: 'reader'; contractId: string; read: Omit<ContractRead, 'appliedAt'> }
  // readLinks.ts
  export function readLinkTargets(cmds: readonly Command[], state: Pick<AppState, 'contracts'>): string[]
  ```

- [ ] **Step 1: Write the failing tests** in `tests/core/model/readLinked.test.ts`:
  - `appends the read with appliedAt = now, newest last` — apply to a contract with no `reads`; expect
    `reads` `[{ id: 'r1', appliedAt: NOW, engine: 'claude', readAt: …, ms: 4800 }]`.
  - `the same read id again moves it to the end without a duplicate`.
  - `keeps at most MAX_CONTRACT_READS (10), dropping the oldest`.
  - `an unknown contract fails` (`unknown contract x`).
  - `a contract bound by contract.accepted keeps its reads` (scanned `read-…` contract bound to a log id).
  - `readLinkTargets`: `contract.manual` → its `contract.id`; `field.edit` → `contractId`; `contract.restore` → `id`;
    `leg.add` / `leg.setLocation` / `leg.setScu` → the contract owning `objectiveId` in `state`; `cargo.*` and
    `contract.ended` → nothing; duplicates collapse; order of first mention.
  In `tests/main/clientCommand.test.ts`: `contract.readLinked from a client is refused` (`unknown command type`).
  In `tests/main/persistence.reads.test.ts`: a v4 file whose contract has `reads: [{ id: 'ok', appliedAt: ISO },
  { id: 5 }, 'x']` loads with `[{ id: 'ok', appliedAt: ISO }]`; a contract without `reads` loads without the key.

- [ ] **Step 2: Run them** — `npx vitest run tests/core/model/readLinked.test.ts tests/main/persistence.reads.test.ts tests/main/clientCommand.test.ts` → FAIL (type / case missing).

- [ ] **Step 3: Implement.** Reducer case: find contract (fail `unknown contract ${id}`), filter out the same id,
  push `{ ...cmd.read, appliedAt: now }`, `slice(-MAX_CONTRACT_READS)`. `parseClientCommand` needs no change (its
  default case already refuses unknown types; the test pins it). In `loadState`, map `saved.contracts` through
  `contractReadsOf(v): ContractRead[] | undefined` (keep entries with string `id` matching `/^[A-Za-z0-9-]+$/` and an
  `isTime` `appliedAt`; optional fields kept only when well-typed; empty → key omitted).

- [ ] **Step 4: Run the tests** → PASS; `npm test`, `npm run typecheck` clean.

- [ ] **Step 5: Commit** `feat(model): contracts record the reads applied to them`.

### Task 2: The read queue (§3, ruling LCC-R1)

**Files:**
- Create: `src/main/reader/readQueue.ts`
- Modify: `src/shared/protocol.ts` (`ReadQueueStatus`, `READ_QUEUE_FULL`, `MAX_QUEUED_CAPTURES`)
- Test: `tests/main/reader/readQueue.test.ts` (create)

**Interfaces:**
- Produces:
  ```ts
  // protocol.ts
  export const READ_QUEUE_FULL = 'READ QUEUE FULL'
  export const MAX_QUEUED_CAPTURES = 10
  /** what the PC's reader is doing; idle = reading 0, waiting 0, no fresh notice */
  export interface ReadQueueStatus {
    reading: boolean
    /** captures taken and not yet being read */
    waiting: number
    /** the last capture taken (ISO), for the short CAPTURED prefix */
    capturedAt: string | null
    /** the last trigger refused because the queue was full (ISO) */
    fullAt: string | null
    /** the last capture that failed, with its text (STAR CITIZEN WINDOW NOT FOUND …) */
    failed: { error: string; at: string } | null
  }
  // readQueue.ts
  export interface ReadQueueOptions<S> {
    capture(): Promise<{ shot: S } | { error: string }>
    read(shot: S): Promise<ReadOutcome>          // ReadOutcome from ../server (type-only import)
    failed(error: string): ReadOutcome           // a failed result (failedRead) for capture errors and throws
    onTaken(): void                              // the shutter: called once per successful capture
    onChange(status: ReadQueueStatus): void
    now?: () => number
    max?: number                                 // default MAX_QUEUED_CAPTURES
  }
  export interface ReadQueue {
    /** captures now (serialized with other captures), then reads in FIFO order; resolves with this capture's outcome */
    request(): Promise<ReadOutcome>
    readonly status: ReadQueueStatus
  }
  export function createReadQueue<S>(opts: ReadQueueOptions<S>): ReadQueue
  ```
  `request()` resolves `{ result: failed(READ_QUEUE_FULL), error: READ_QUEUE_FULL }` without calling `capture` when
  `waiting + capturesInFlight >= max`, sets `fullAt`, and does **not** call `onTaken`. A capture error resolves at
  once with `failed(error)` and sets `failed`. A `read` that throws resolves `failed(READ_FAILED)` (import the
  constant from `../server`) and the next read still runs. Targets are the server's business (Task 3), not the queue's.

- [ ] **Step 1: Write the failing tests** (fake `capture` / `read` with manual resolvers, fake clock):
  - `five requests during a running read: five captures, five onTaken, reads run one at a time in request order`.
  - `the eleventh request while ten wait is refused with READ_QUEUE_FULL, no capture, no onTaken, fullAt set`.
  - `captures are serialized: a second capture starts only after the first returned`.
  - `a capture error resolves at once with that error and never reaches read; failed is set`.
  - `a read that throws resolves READ FAILED and the next read runs`.
  - `status goes reading:false waiting:0 when the last read ends; onChange after every transition`.

- [ ] **Step 2: Run** `npx vitest run tests/main/reader/readQueue.test.ts` → FAIL.
- [ ] **Step 3: Implement** with a capture promise chain and a FIFO array of `{ shot, resolve }`; one drain loop.
- [ ] **Step 4: Run** → PASS; full `npm test` + typecheck.
- [ ] **Step 5: Commit** `feat(reader): capture now, read in a FIFO queue`.

### Task 3: Server and main process use the queue (§3)

**Files:**
- Modify: `src/main/server.ts` (`ServerOptions.onRead` → `onCapture` + `onReadShot`; `requestRead` ~768; the
  `read.request` handler ~829; `ServerHandle.requestRead(target?)`; new `readQueue` broadcast)
- Modify: `src/main/index.ts` (`performRead` ~248 split into `captureShot` / `readShot`; hotkey wiring ~146)
- Modify: `src/shared/protocol.ts` (`ServerMsg` `{ type: 'readQueue'; queue: ReadQueueStatus }`; remove `READ_BUSY`;
  update the `read.request` doc comment)
- Modify: `src/client/connection.ts` (store `readQueue` in the snapshot; nothing shown yet)
- Modify: `docs/superpowers/rulings.md` (CF-R6: mark the one-read lock superseded by LCC-R1; add LCC-R1..R3 verbatim
  from the spec)
- Test: `tests/main/server.test.ts` (migrate the 21 `onRead` uses; replace the `READ_BUSY` case ~401-420),
  `tests/client/capture.target.test.tsx` (its two `READ_BUSY` uses become `READ_QUEUE_FULL`),
  `tests/client/connection.read.test.ts` (one case for `readQueue`)

**Interfaces:**
- Consumes: `createReadQueue` (Task 2).
- Produces:
  ```ts
  // ServerOptions
  /** takes the game screen's crops; absent = reading unavailable. Opaque to the server */
  onCapture?: () => Promise<{ shot: unknown } | { error: string }>
  /** reads one shot taken by onCapture (contract or freight) and stores the capture */
  onReadShot?: (shot: unknown) => Promise<ReadOutcome>
  // ServerHandle
  requestRead(target?: ReadTarget | null): Promise<ReadOutcome>
  // index.ts (local)
  type Shot = { contract: Buffer | null; freight: Buffer | null }
  ```
  The server keeps one queue for its lifetime (created in `startServer`). `requestRead(target)` → `queue.request()`;
  on resolve it stamps `target` / `matchedContractId` as today and broadcasts `read.result`, then returns. `onTaken`
  → `captureTaken()` (PC sockets only, unchanged). `onChange` → `broadcast({ type: 'readQueue', queue })`; a new
  socket gets the current queue status after `session`. The `read.request` handler drops the `READ_BUSY` branch and
  `sameTarget`/`readingTarget`; a full queue acks `ok: false, error: READ_QUEUE_FULL`. Clients' `READ_TIMEOUT_MS`
  (120 s) stays: 10 × 8.5 s fits.
  In index.ts, `readShot` **awaits** `captures.save(...)` (errors logged, never thrown) before returning, so a
  thumbnail requested on arrival finds its file (Task 7).

- [ ] **Step 1: Migrate the server tests** to a helper `reader(onReadShot)` that passes `onCapture: async () => ({ shot: 'png' })`.
  Rewrite the join/busy cases as: `a hotkey press during a read takes its own capture and gets its own result`,
  `a targeted CAPTURE during a free scan is queued, not refused; each result carries its own target`,
  `a capture error is broadcast at once, before the running read ends`, `a new socket receives readQueue after session`,
  `readQueue is broadcast to LAN sockets too`.
- [ ] **Step 2: Run** `npx vitest run tests/main/server.test.ts tests/client` → FAIL.
- [ ] **Step 3: Implement** server + index + protocol + connection as above; update rulings.md.
- [ ] **Step 4: Run** → PASS; `npm test`, `npm run typecheck`.
- [ ] **Step 5: Commit** `feat(capture): every trigger captures at once; reads queue on the PC`.

### Task 4: Auto-scan schedules one capture per accept (§3)

**Files:**
- Modify: `src/main/capture/autoScan.ts`, `src/main/index.ts` (the `read` option ~146 stays `server.requestRead()`)
- Test: `tests/main/autoScan.test.ts` (rewrite the serialization cases ~49-110), `tests/main/logPipeline.autoScan.test.ts` (unchanged; must pass)

**Interfaces:** `createAutoScan` keeps its options and `AutoScan`. Behaviour: each `accepted()` starts its own
`setTimeout(delay)`; at fire, it drops itself when `!enabled() || !hasCrop()` or when the timer fired more than
`AUTO_SCAN_MAX_AGE_MS` after *its own* accept (a stalled event loop; the guard against capturing a browsed offer), else
calls `read()` without waiting on earlier ones. Remove `reading`, `queued`, `lastAcceptMs`. `dispose()` clears every
pending timer.

- [ ] **Step 1: Tests:** `three accepts in 200 ms schedule three reads, each ~400 ms after its own accept`;
  `an accept during a read is not held back by it`; `a timer that fires later than AUTO_SCAN_MAX_AGE_MS after its accept is dropped`;
  `dispose cancels every pending scan`; keep the crop / disabled cases.
- [ ] **Step 2: Run** `npx vitest run tests/main/autoScan.test.ts` → FAIL.
- [ ] **Step 3: Implement.** Update the file's doc comments (no "one more after the read").
- [ ] **Step 4: Run** → PASS; full suite + typecheck.
- [ ] **Step 5: Commit** `feat(capture): auto-scan captures every accept`.

### Task 5: Applying a read links it to its contracts (§4)

**Files:**
- Modify: `src/main/server.ts` (`execute` `case 'batch'` ~666; a `recentReads` map filled in `requestRead`)
- Test: `tests/main/server.reads.test.ts` (create)

**Interfaces:**
- Consumes: `readLinkTargets`, `contract.readLinked`, `ContractRead` (Task 1); `requestRead` (Task 3).
- Server keeps `recentReads: Map<string, { engine; readAt; ms; freight: boolean }>` (last 100 read results, oldest
  out). In a batch with `readId`: unless `recentReads.get(readId)?.freight`, append one
  `{ type: 'contract.readLinked', origin: 'reader', contractId, read: { id: readId, ...meta } }` per id from
  `readLinkTargets(checked.commands, store.state)` to the commands **before** `store.dispatchAll(commands, readId)`,
  so UNDO reverts the link with the apply. `readId` must also match `/^[A-Za-z0-9-]+$/` (else the ack fails
  `readId must be letters, digits and dashes`) because it becomes a file name in Task 6.

- [ ] **Step 1: Tests:** `a Quick Fix APPLY with readId links the read to the contract it edits, with engine and ms`;
  `an auto-added clean read (contract.manual) links to the new contract`; `a fill APPLY links to its target`;
  `a freight read's batch links nothing`; `UNDO of the apply removes the link`; `undo(readId) then a second apply links once`;
  `a readId the server never saw links with id only`; `a readId with a slash is refused`.
- [ ] **Step 2: Run** `npx vitest run tests/main/server.reads.test.ts` → FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** → PASS; full suite + typecheck.
- [ ] **Step 5: Commit** `feat(reader): a contract remembers the reads applied to it`.

### Task 6: Captures served by read id, REPORT READ, reports exempt from pruning (§4)

**Files:**
- Modify: `src/main/reader/captureStore.ts` (`report`, `reported`, `load`, `file`; prune exemption)
- Modify: `src/main/server.ts` (`GET /captures/<id>.png` after the auth check, beside `/holo/`; `read.report` and
  `captures.openFolder` messages in `MESSAGE_TYPES` and `handle`; `reportedReads` in `statusMsgs`)
- Modify: `src/shared/protocol.ts` (`ClientMsg` additions, status `reportedReads?: string[]`,
  `CAPTURE_NOT_KEPT = 'CAPTURE NOT KEPT'`, `CAPTURES_FOLDER_LOCAL_ONLY = 'THE CAPTURES FOLDER CAN ONLY BE OPENED ON THIS PC'`)
- Modify: `src/main/index.ts` (wire `captureFile`, `onReadReport`, `getReportedReads`, `onOpenCapturesFolder` →
  `shell.openPath(capturesDir)`; `await captures.load()` before `startServer`)
- Test: `tests/main/reader/captureStore.test.ts` (extend), `tests/main/server.captures.test.ts` (create)

**Interfaces:**
- Produces:
  ```ts
  // CaptureStore (captureStore.ts)
  load(): Promise<void>                       // reads which ids have <id>.report.json; missing dir = none
  /** writes <id>.report.json { at, contractId, fields } from <id>.read.json; false when the capture is not kept */
  report(id: string, contractId: string, at: string): Promise<boolean>
  reported(): string[]                        // ids, oldest first
  file(id: string): string | null             // absolute path of <id>.png when SAFE_ID; existence not checked
  // ServerOptions
  captureFile?: (id: string) => string | null
  onReadReport?: (readId: string, contractId: string) => Promise<boolean>
  getReportedReads?: () => string[]
  onOpenCapturesFolder?: () => Promise<void>
  // ClientMsg
  | { type: 'read.report'; requestId: string; readId: string; contractId: string }
  | { type: 'captures.openFolder'; requestId: string }
  ```
  Prune: a capture with `<id>.report.json` is exempt like a labelled one. Route: `GET|HEAD /captures/<id>.png`, id
  must match `SAFE_ID` (else 404), `image/png`, `Cache-Control: private, max-age=31536000, immutable` (a read id never
  changes), `X-Content-Type-Options: nosniff`; missing file → 404; unauthenticated → the usual 401. `read.report` from
  any paired client: unknown contract → `READ_TARGET_UNKNOWN`; `false` → ack error `CAPTURE_NOT_KEPT`; success →
  `broadcastStatus()`. Not ack-cached (it is idempotent). `captures.openFolder` from a LAN socket →
  `CAPTURES_FOLDER_LOCAL_ONLY`.

- [ ] **Step 1: Tests.** captureStore: `report writes <id>.report.json with the read's fields and marks it reported`,
  `report of a capture never stored returns false and writes nothing`, `a reported capture is never pruned`,
  `load finds reports written before`, `file refuses ../ and dots`. Server: `a paired tablet gets /captures/<id>.png`,
  `unpaired gets 401`, `../ and %2e%2e ids are 404`, `a missing capture is 404`, `read.report from a tablet works and the
  status lists the id`, `read.report of a pruned capture acks CAPTURE NOT KEPT`, `captures.openFolder from a tablet is refused`.
- [ ] **Step 2: Run** `npx vitest run tests/main/reader/captureStore.test.ts tests/main/server.captures.test.ts` → FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** → PASS; full suite + typecheck.
- [ ] **Step 5: Commit** `feat(reader): serve captures by read id and keep reported reads`.

### Task 7: Capture thumbnail, VIEW, read-queue status line, REPORTED READS in Settings (§3, §4)

**Files:**
- Create: `src/client/components/CaptureThumb.tsx` (thumbnail + VIEW + full-size dialog)
- Create: `src/client/components/readQueueLine.ts` (pure)
- Modify: `src/client/components/ReadBanner.tsx` (thumbnail in the review banner and in READ FAILED when the read has
  a capture, i.e. `read.error` is not a capture error from `CAPTURE_*`)
- Modify: `src/client/components/QuickFix.tsx` (thumbnail of `read ?? source` under the header)
- Modify: `src/client/components/TopBand.tsx` (status line in the chips group), `src/client/App.tsx` (pass it)
- Modify: `src/client/overlay/OverlayBar.tsx` + `OverlayApp.tsx` (a second line under the bar text while not idle)
- Modify: `src/client/BcaProvider.tsx`, `src/client/connection.ts` (`reportRead(readId, contractId)`,
  `openCapturesFolder()`)
- Modify: `src/client/screens/SettingsScreen.tsx` (CAPTURE section: `REPORTED READS · <n>` + OPEN FOLDER, disabled
  with `CHANGE ON THE PC` on tablets)
- Test: `tests/client/captureThumb.test.tsx`, `tests/client/readQueueLine.test.ts` (create);
  `tests/client/ReadBanner.test.tsx`, `tests/client/TopBand.test.tsx`, `tests/client/overlayApp.test.tsx`,
  `tests/client/SettingsScreen.test.tsx` (extend)

**Interfaces:**
- Consumes: `ReadQueueStatus`, `READ_QUEUE_FULL` (Task 2); route and messages (Task 6).
- Produces:
  ```ts
  export const captureUrl = (readId: string): string => `/captures/${encodeURIComponent(readId)}.png`
  export function CaptureThumb(props: { readId: string; size?: 'small' | 'group' }): React.JSX.Element
  /** idle → null; full within 4 s → 'READ QUEUE FULL'; failed within 4 s → failed.error;
   *  reading → `${capturedAt within 2 s ? 'CAPTURED · ' : ''}READING 1/${1 + waiting}` */
  export function readQueueLine(q: ReadQueueStatus | null, nowMs: number): string | null
  ```
  `CaptureThumb` renders `<img>` with `onError` → the label `CAPTURE NOT KEPT` (no image element left in the DOM);
  VIEW opens an in-app full-screen dialog (`role="dialog"`, CLOSE, Esc) with the same URL — never a new window
  (ruling LCC-R7). The status line re-renders on a 1 s timer only while non-null.

- [ ] **Step 1: Tests:** `readQueueLine` table (idle, `CAPTURED · READING 1/3`, `READING 1/1` after 2 s, full, failed,
  stale full after 4 s → reading line or null); thumb `img error shows CAPTURE NOT KEPT and no img`; `VIEW opens and
  Esc closes`; ReadBanner `a review banner shows the capture thumbnail`, `READ FAILED from a capture error has none`;
  TopBand `shows the line`; overlay `bar shows READING 1/2 under the next stop`; Settings `REPORTED READS · 2; OPEN
  FOLDER disabled on a tablet`.
- [ ] **Step 2: Run** `npx vitest run --project client` → FAIL.
- [ ] **Step 3: Implement.** Styles in `theme.css` / `overlay.css` reuse `.label`, `.chip`, `.amber`.
- [ ] **Step 4: Run** → PASS; full suite + typecheck.
- [ ] **Step 5: Commit** `feat(ui): capture thumbnails, read queue status, reported reads`.

## Strand B — contract drawer (§4)

### Task 8: Drawer draft model: contract fields, deliveries, source tags (§4)

**Files:**
- Modify: `src/client/components/manifest/contractDetailModel.ts`
- Test: `tests/client/contractDetailModel.test.ts` (create; the existing `ContractDetail.test.tsx` must still pass)

**Interfaces:**
- Consumes: `ContractRead` (Task 1), `legPath`, `EditableField`.
- Produces:
  ```ts
  export interface FieldDrafts {
    title?: string
    reward?: number | null            // null = the owner cleared the box: not sent (the reducer refuses null)
    maxBoxSize?: number
    objectives: Record<string, { commodity?: string; scuTotal?: number; destination?: string | null }>
  }
  export const emptyFields = (): FieldDrafts => ({ objectives: {} })
  export type SourceTag = 'READ' | 'LOG' | 'EDITED'
  /** provenance origin log → LOG; reader → READ; user stamped at a linked read's appliedAt → READ; user → EDITED; none → null */
  export function sourceTag(contract: Contract, path: string): SourceTag | null
  /** the drawer's whole batch; replaces detailCommands' callers */
  export function drawerCommands(contract: Contract, state: Pick<AppState, 'collected'>, legs: LegDrafts, fields: FieldDrafts): Command[]
  ```
  Order inside `drawerCommands`: contract `field.edit`s (title, reward, maxBoxSize); per objective commodity and
  destination; `scuTotal` **increases**; then `detailCommands(...)`'s leg commands; then `scuTotal` **decreases**.
  Only values that differ from the live contract are sent (a field typed back to its live value sends nothing).
  `overTotalMessage` and `draftTotals` take the drafted `scuTotal` when there is one.

- [ ] **Step 1: Tests:** each field alone yields one `field.edit` with the right `objectiveId`/`field`; unchanged
  values yield nothing; `reward: null` yields nothing; scuTotal 24→30 comes before a leg `leg.setScu` 24→30, scuTotal
  24→20 comes after a leg 24→20 (and applying the batch to a store succeeds — use `tests/builders.ts`);
  `sourceTag` table (log, reader, user-at-read-appliedAt, user later, no provenance).
- [ ] **Step 2: Run** `npx vitest run tests/client/contractDetailModel.test.ts` → FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** → PASS; full suite + typecheck.
- [ ] **Step 5: Commit** `feat(manifest): drawer model edits every contract value`.

### Task 9: Drawer UI in groups — CONTRACT, READ, ↑ PICK UP, ↓ DROP OFF (§4, mockup B)

**Files:**
- Modify: `src/client/components/manifest/ContractDetail.tsx`
- Modify: `src/client/theme.css` (`.drawer-group`, `.group-head`, `.src-tag` from the mockup's `.group`,
  `.group-head`, `.src`)
- Test: `tests/client/ContractDetail.test.tsx` (extend and adapt), `tests/client/polish5Design.test.tsx` if it pins
  the drawer's old headings

**Interfaces:**
- Consumes: Task 8 (`FieldDrafts`, `drawerCommands`, `sourceTag`); `CaptureThumb`, `captureUrl`,
  `reportRead` (Task 7); `commodityCodes`/`codeOf` + `CargoMark`; `LocationPicker`; `BOX_SIZES`; status
  `reportedReads` (Task 6).
- Layout and copy, top to bottom, each group a bordered section with a heading row:
  1. **CONTRACT** — aside `<STATUS> · ACCEPTED <HH:MM>`. TITLE (text input), REWARD (numeric input + `aUEC`), MAX BOX
     (buttons `1 2 4 8 16 24 32`, the set one `primary`; none set → none selected). A `src-tag` after each edited
     value (`EDITED` amber).
  2. **READ** — newest of `contract.reads`: aside `<ENGINE> · <HH:MM> · <s.s> S` (engine via `ENGINE_LABELS`; aside
     omitted when the link has no metadata), `CaptureThumb size="group"`, VIEW, **REPORT READ** (amber) →
     `REPORTED` (disabled) when the id is in `status.reportedReads`. No reads and `origin === 'log'` →
     `FROM THE GAME LOG`; no reads otherwise → `NO READ`. Thumbnail failed → `CAPTURE NOT KEPT` and no REPORT READ.
  3. **↑ PICK UP** (cyan heading) — one row per leg of every objective: cargo mark, location button (picker as today),
     SCU input with EST/DEDUCED as today, collected, NONE HERE, ✕. With more than one objective, a small
     `FOR <destination name>` under the location. **+ PICKUP**: one objective → adds to it; several → an inline
     chooser of `FOR <destination>` buttons (one per objective), then adds.
  4. **↓ DROP OFF** — one row per objective: cargo mark + commodity (text input), destination (LocationPicker button),
     SCU total (numeric input), delivered.
  Footer, impact preview, notes and ABANDON stay as they are. Accessible names keep the existing `Pickup n` labels so
  the current tests still find them.

- [ ] **Step 1: Tests:** `editing reward and max box sends both field.edit in one batch on APPLY`;
  `max box 8 is pressed; none set shows no pressed button`; `REWARD shows EDITED after a user edit and READ for a read value`;
  `READ group shows the newest read's engine and seconds`; `REPORT READ sends read.report and shows REPORTED`;
  `a log contract with no read says FROM THE GAME LOG`; `two deliveries: each pickup says FOR <destination>; + PICKUP
  asks which one`; `editing a destination and a commodity in DROP OFF sends field.edit with the objectiveId`;
  layout at 360 px keeps the max-box buttons inside the drawer (no horizontal overflow; follow the pattern in
  `polish5Design.test.tsx`).
- [ ] **Step 2: Run** `npx vitest run tests/client/ContractDetail.test.tsx` → FAIL.
- [ ] **Step 3: Implement.** Screenshot the drawer in the dev build (port 4799, scratch data) against mockup B before
  the commit; do not commit the screenshot.
- [ ] **Step 4: Run** → PASS; full suite + typecheck.
- [ ] **Step 5: Commit** `feat(manifest): contract drawer in groups with the read it came from`.

## Strand C — firewall (§1)

### Task 10: Firewall judge and scripts (pure)

**Files:**
- Create: `src/main/firewall/judge.ts`, `src/main/firewall/scripts.ts`
- Modify: `src/shared/protocol.ts` (`FirewallStatus`)
- Test: `tests/main/firewall.judge.test.ts`, `tests/main/firewall.scripts.test.ts` (create)

**Interfaces:**
- Produces:
  ```ts
  // protocol.ts
  export type NetworkProfile = 'Private' | 'Public' | 'Domain'
  export interface FirewallStatus {
    state: 'allowed' | 'blocked' | 'fixing'
    /** the profile of the network carrying the LAN address */
    profile: NetworkProfile
  }
  // judge.ts — the query's JSON, as scripts.queryScript prints it
  export interface FirewallFacts {
    profile: NetworkProfile
    firewallOn: boolean
    rules: { action: 'Allow' | 'Block'; enabled: boolean; direction: 'Inbound' | 'Outbound'; profiles: string[] /* 'Any' or names */;
             program: string | null /* null or 'Any' = any */; protocol: string; localPorts: string[] /* 'Any', '4787', '4700-4800' */ }[]
  }
  export function judgeFirewall(facts: FirewallFacts, exe: string, port: number): 'allowed' | 'blocked'
  export function parseFacts(stdout: string): FirewallFacts | null
  // scripts.ts
  export const RULE_NAME = 'BCA (LAN)'
  export function queryScript(ip: string, exe: string, port: number): string
  export function fixScript(exe: string, port: number, profile: NetworkProfile): string
  export function encodeCommand(script: string): string   // UTF-16LE base64 for -EncodedCommand
  ```
  Judge rule (§1): allowed when `!firewallOn`, or (some enabled inbound Allow rule covers this profile, TCP or Any,
  the port, and the program is this exe or any) **and** no enabled inbound Block rule for this exe covers this
  profile. Program paths compare case-insensitively after `path.win32.normalize`. `fixScript` removes the rule named
  `RULE_NAME`, removes enabled inbound Block rules whose application filter is this exe, and adds `New-NetFirewallRule
  -DisplayName 'BCA (LAN)' -Direction Inbound -Action Allow -Protocol TCP -LocalPort <port> -Program '<exe>' -Profile <profile>`.
  Every interpolated string is a single-quoted PowerShell literal with `'` doubled; `ip` must match an IPv4 pattern
  and `port` be an integer 1–65535 or the builders throw.

- [ ] **Step 1: Tests:** judge table — firewall off; allow-by-program; allow-by-port-only; allow on Public only while
  on Private → blocked (the owner's 2026-12-06 case); Block for exe on this profile wins over Allow; Block on another
  profile ignored; disabled rules ignored; port range `4700-4800` covers 4787; program case differs. Scripts — an exe
  path with `'` and spaces is quoted safely; `encodeCommand` round-trips; bad ip/port throw; `parseFacts` of junk → null.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement.** **Step 4: Run** → PASS; full suite + typecheck.
- [ ] **Step 5: Commit** `feat(lan): judge the Windows Firewall for the LAN port`.

### Task 11: Firewall monitor, status and FIX (§1, ruling LCC-R2)

**Files:**
- Create: `src/main/firewall/monitor.ts`, `src/main/firewall/powershell.ts`
- Modify: `src/main/server.ts` (status `firewall`, message `firewall.fix`, `FIREWALL_LOCAL_ONLY`)
- Modify: `src/main/index.ts` (create the monitor; `check()` after `restartServer` and after LAN changes; dispose on quit)
- Modify: `src/shared/protocol.ts` (status `firewall?: FirewallStatus | null`, ClientMsg `firewall.fix`,
  `FIREWALL_LOCAL_ONLY = 'THE FIREWALL CAN ONLY BE FIXED ON THIS PC'`)
- Test: `tests/main/firewall.monitor.test.ts` (create), `tests/main/server.test.ts` (two cases)

**Interfaces:**
- Consumes: Task 10.
- Produces:
  ```ts
  // powershell.ts — the only place that spawns a process (execFile 'powershell.exe' -NoProfile -NonInteractive -EncodedCommand)
  export type RunPowerShell = (script: string, opts: { timeoutMs: number; elevated?: boolean }) => Promise<{ code: number; stdout: string }>
  export const runPowerShell: RunPowerShell   // elevated: an outer PowerShell runs Start-Process powershell -Verb RunAs -Wait -WindowStyle Hidden; a declined UAC prompt = code ≠ 0
  // monitor.ts
  export interface FirewallMonitorOptions {
    platform: NodeJS.Platform
    run: RunPowerShell
    exe: string                                        // process.execPath
    target: () => { ip: string; port: number } | null  // from server.lanUrl(); null = LAN off or loopback-only
    onChange: () => void                               // server.broadcastStatus
    pollMs?: number                                    // default 30_000
    queryTimeoutMs?: number                            // default 20_000
  }
  export interface FirewallMonitor {
    readonly status: FirewallStatus | null             // null = unknown → row hidden
    check(): Promise<void>                             // never rejects; overlapping calls share one run
    fix(): Promise<void>                               // never rejects; 'fixing' until done, then check()
    dispose(): void
  }
  export function createFirewallMonitor(opts: FirewallMonitorOptions): FirewallMonitor
  // ServerOptions
  getFirewall?: () => FirewallStatus | null
  onFirewallFix?: () => Promise<void>
  ```
  Not win32 → always null, nothing spawned. The poll runs (unref'd interval) only while `target()` is non-null.
  A declined UAC returns to `blocked` silently (no lanError, no banner). `firewall.fix` from a LAN socket →
  `FIREWALL_LOCAL_ONLY`; from the PC it acks at once and the status follows.

- [ ] **Step 1: Tests** (fake `run`, fake timers): `non-Windows: null and run never called`; `LAN off: null, no run`;
  `facts → allowed`; `a query that times out or prints junk → null, no throw`; `two check() at once run one query`;
  `fix: status fixing, runs fixScript elevated with the current profile, then re-checks`; `fix declined (code 1) →
  blocked, no error`; `poll re-checks every 30 s while LAN is on and stops after dispose`. Server: `status carries the
  firewall`, `firewall.fix from a tablet is refused`.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement.** **Step 4: Run** → PASS; full suite + typecheck.
- [ ] **Step 5: Commit** `feat(lan): firewall status and FIX`.

### Task 12: Firewall row in Settings › SECOND SCREEN (§1, mockup index.html)

**Files:**
- Modify: `src/client/screens/SettingsScreen.tsx` (`LanSection` ~358, right under the LAN ACCESS button, only while
  `enabled` and `status.firewall` is non-null)
- Modify: `src/client/BcaProvider.tsx`, `src/client/connection.ts` (`fixFirewall()`)
- Test: `tests/client/SettingsScreen.test.tsx` (extend)

**Interfaces:** rows — `FIREWALL · OK` (green label); `FIREWALL · NOT OK` (amber) + amber **FIX**; `fixing` → same
label + disabled **WAITING…**; on `profile === 'Public'` a muted `PUBLIC NETWORK` label after the row (ruling LCC-R4).
On a tablet FIX is disabled and `CHANGE ON THE PC` follows (existing `CHANGE_ON_PC`).

- [ ] **Step 1: Tests:** the four states; FIX calls `fixFirewall`; tablet sees status, FIX disabled + CHANGE ON THE PC;
  null status → no row; LAN off → no row.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement.** **Step 4: Run** → PASS; full suite + typecheck.
- [ ] **Step 5: Commit** `feat(settings): firewall row with FIX`.

## Strand D — HTTPS entry check (§2, ruling LCC-R3)

### Task 13: Entry page, HTTP-choice cookie, probe endpoint (server)

**Files:**
- Create: `src/main/entryPage.ts` (page HTML, its script, CSP builder)
- Modify: `src/main/server.ts` (`mustUpgrade` ~539; `onRequest` ~1059; WS reject ~1116)
- Test: `tests/main/server.test.ts` (`describe('LAN HTTPS')`: adapt "everything else is 308" ~2166 and "plain HTTP
  WebSockets from the LAN are refused" ~2199), `tests/main/entryPage.test.ts` (create)

**Interfaces:**
- Produces:
  ```ts
  // entryPage.ts
  export const HTTP_CHOICE_COOKIE = 'bca_http'
  export const PROBE_PATH = '/https-probe'
  export const USE_HTTP_PATH = '/use-http'
  export function entryPage(): string                  // no host, no token, no address in the body
  export function entryPageCsp(host: string): string   // default-src 'none'; style-src 'unsafe-inline'; script-src 'sha256-…'; connect-src https://<host>; form-action 'self'; base-uri 'none'; frame-ancestors 'none'
  ```
  Server rules, in `onRequest` order after the Host/Origin check and `/ca.crt` + `/setup`:
  - `GET|HEAD PROBE_PATH` → 204 `Cache-Control: no-store`, no auth, on either protocol.
  - `GET USE_HTTP_PATH?to=<path>` over plain HTTP → 303 to `to` (only when it starts with `/` and not `//`, else `/`)
    with `Set-Cookie: bca_http=1; Max-Age=31536000; SameSite=Lax; Path=/` (no Secure, not HttpOnly — the app reads
    it, Task 14).
  - `mustUpgrade(req)` now also requires `!hasCookie(req, HTTP_CHOICE_COOKIE)`; with the cookie the device is
    served over HTTP exactly as with HTTPS off (pairing, assets, `/ws`).
  - Without the cookie: `GET|HEAD` with no extension and not `/notices` → 200 entry page (`Cache-Control: no-store`,
    `entryPageCsp(host)`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`); everything else keeps the 308.
  - Entry page script: probe `fetch('https://' + location.host + PROBE_PATH, { mode: 'no-cors', cache: 'no-store' })`
    with a 2500 ms abort; success → `location.replace('https://' + location.host + location.pathname + location.search)`;
    failure → shows the card (`CERTIFICATE NOT INSTALLED`, **INSTALL CERTIFICATE** → `/setup` with note
    `ONCE PER DEVICE · ABOUT A MINUTE`, **CONTINUE WITHOUT HTTPS** → `USE_HTTP_PATH?to=<path+query>` with note
    `WORKS THE SAME · THE CONNECTION IS NOT ENCRYPTED`). Until then it shows `BCA · CONNECTING…`.
  - Loopback HTTP is untouched (`mustUpgrade` already excludes it).

- [ ] **Step 1: Tests:** `a page request over LAN HTTP gets the entry page, not a 308; it carries no token, code or
  LAN address`; `assets and POST /pair over LAN HTTP still 308`; `/use-http sets bca_http and 303s to the path with its
  token query`; `/use-http?to=//evil.example goes to /`; `with bca_http the app, pairing and /ws work over HTTP`;
  `without it /ws over LAN HTTP is still 4403`; `/https-probe is 204 over HTTPS without pairing, and 403 with a foreign
  Host`; `a tablet holding only bca_token reaches the app over HTTPS and gets the __Host- cookie` (Review Focus 3);
  `the entry page CSP hash matches its script`; `loopback HTTP is served as before`.
- [ ] **Step 2: Run** `npx vitest run tests/main/server.test.ts tests/main/entryPage.test.ts` → FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** → PASS; full suite + typecheck.
- [ ] **Step 5: Commit** `feat(lan): HTTPS entry check with a per-device HTTP choice`.

### Task 14: An HTTP device keeps probing and shows THIS DEVICE · HTTP (client)

**Files:**
- Create: `src/client/httpsProbe.ts`
- Modify: `src/client/App.tsx` (start the probe), `src/client/screens/SettingsScreen.tsx` (`LanSection`: the line)
- Test: `tests/client/httpsProbe.test.ts` (create), `tests/client/SettingsScreen.test.tsx` (extend)

**Interfaces:**
- Produces:
  ```ts
  export const PROBE_EVERY_MS = 60_000
  export function probeHttps(host: string, fetchImpl: typeof fetch, timeoutMs?: number): Promise<boolean>   // default 2500
  /** while on plain HTTP, not this PC, and status.lanHttps.state === 'on': probe now and every PROBE_EVERY_MS; true → replace with https */
  export function useHttpsUpgrade(opts: { local: boolean; httpsOn: boolean; fetchImpl?: typeof fetch; go?: (url: string) => void }): void
  ```
  Settings line (non-local, `location.protocol === 'http:'`, HTTPS on): `THIS DEVICE · HTTP` + **INSTALL CERTIFICATE**
  (an `<a className="touch-target" href="/setup">`).

- [ ] **Step 1: Tests** (injected fetch and `go`): `probe success replaces with the same path and query on https`;
  `probe failure or timeout does nothing and tries again after 60 s`; `no probe on the PC, over https, or with HTTPS
  off`; Settings `THIS DEVICE · HTTP` shows only for that case.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement.** **Step 4: Run** → PASS; full suite + typecheck.
- [ ] **Step 5: Commit** `feat(lan): HTTP devices move to HTTPS once the certificate is installed`.

## Wrap-up

### Task 15: Records and smoke

**Files:**
- Modify: `docs/superpowers/rulings.md` (LCC-R4..R11 from this plan's rulings below), `docs/superpowers/decisions-log.md`
  (owner REVIEW items: FIX on the real PC with UAC; entry page on the Fire HD 10 / Silk with and without the CA;
  REPORT READ from the tablet), `README.md` (SECOND SCREEN: firewall row and CONTINUE WITHOUT HTTPS; one line on the
  capture queue)
- [ ] **Step 1:** `npm test`, `npm run typecheck`, `node scripts/check-public-ready.mjs` → clean.
- [ ] **Step 2:** `npm run dist:dir` in the main checkout; smoke `dist/win-unpacked/BCA.exe --user-data-dir=<scratch>`
  with `"port":4799` in the scratch `settings.json` (never 4787; never enable LAN on the packaged exe unattended):
  hotkey presses queue and each plays the shutter (BCA_TEST_CAPTURE is dev-only, so use SCAN with a crop over any
  window); drawer groups render; Settings shows REPORTED READS.
- [ ] **Step 3: Commit** `docs: LAN capture contract records`.

## Strand E — Hold: COLOR BY switch and x-ray (§5)

Spec §5 and mockup `.superpowers/brainstorm/firewall-mockup/hold2.html` (approved 2026-12-06, binding: switch
`COLOR BY · LOCATION | CARGO`, the cargo chips as the colour legend in CARGO, the mark on every visible face on a
plate of the box's own colour, x-ray = every other box at ~6 % fill and ~45 % edge lines in its own colour, the
isolated boxes outlined in bone). Tasks 16–23 depend on none of Tasks 1–15 and run in this order. Task 20 (pad badges
out, spec §6) is an owner decision added after the mockup.

Facts the tasks build on (read before starting):
- `src/core/model/commodityCodes.ts`: marks are handed out by contract `acceptedAt` (then id), objectives in order,
  over every contract in `state.contracts` until ARCHIVE RUN. The returned `Map` iterates in hand-out order.
- `src/client/components/hold/HoldCanvas.tsx` `boxMesh()` (≈586–618): `tone` is `bright` (hover/pin), `faded`
  (`fadeOthers` and not bright), else `dimmed` when `dimOthers` and not in play. Fill comes from
  `boxFill(locationColor(destId))`; `brightFill` / `fadedFill` / `dimmedFill` in `holdGeometry.ts` tint it.
- `BoxMesh.tsx`: `DIM_OPACITY 0.7`, `FADE_OPACITY 0.22`; one `mark-label` plane on the top face
  (`topLabelPlane`), texture `markLabelTexture(mark)` (ink on a transparent 2:1 card, cached per mark). Seams sit
  `SEAM_LIFT 0.004` outside the faces, the label `LABEL_LIFT 0.005` with `polygonOffset`.
- `HoldScreen.tsx`: `useHoldFocus()` holds one pin and one hover (`Focus` kinds `dest`, `cargo`, `group`, `box`;
  Esc unpins). `bright` = boxes of pin ∪ hover; `fadeOthers` = the pin has a box on view. `CargoChips` is the
  `nav.cargo-strip` between the toolbar and the viewport; `DestinationChips` is the `nav.hold-chips` overlay inside
  `.hold-viewport`; `PadChips` paint each pad's letters on location-colour squares (removed by Task 20).
- `HeldStopView` and `OverlayCard` both render `LazyHoldCanvas` with `dimOthers` and the step's `bright`; neither has
  chips today.
- Tests capture `LazyHoldCanvas` props by mocking the module (`tests/client/cargoChips.test.tsx`,
  `holdChips.test.tsx`, `holdFocus.test.tsx`, `HoldScreen.held.test.tsx`, `overlayApp.test.tsx`); the scene is tested
  with `@react-three/test-renderer` and a mocked `markLabel` module (`tests/client/HoldCanvas.test.tsx`).

### Task 16: Cargo colours and the COLOR BY preference (pure pieces)

Model tier: **sonnet**.

**Files:**
- Create: `src/core/model/commodityColors.ts`
- Create: `src/client/components/hold/colorBy.ts`
- Test: `tests/core/model/commodityColors.test.ts` (create), `tests/client/colorBy.test.ts` (create)

**Interfaces:**
- Produces:
  ```ts
  // src/core/model/commodityColors.ts
  /**
   * commodityKey -> location palette index 1..12, in the order the marks were handed out (commodityCodes), so a
   * colour lives exactly as long as its mark (LCC-R12). Past 12 commodities the colours repeat (LCC-R13).
   */
  export function commodityColors(codes: ReadonlyMap<string, string>): ReadonlyMap<string, number>
  /** the colour index of one commodity (any spelling commodityKey folds); null when it has no mark (unknown cargo) */
  export function colorOf(colors: ReadonlyMap<string, number>, commodity: string): number | null

  // src/client/components/hold/colorBy.ts
  export type ColorBy = 'location' | 'cargo'
  export const COLOR_BY_KEY = 'bca.holdColorBy'
  /** a stored value, else 'location' (anything else, null, storage refused) */
  export function parseColorBy(raw: string | null): ColorBy
  /** COLOR BY for this device: read once with try/catch, written with try/catch (a refusal keeps it for the page) */
  export function useColorBy(): [ColorBy, (next: ColorBy) => void]
  /** the palette index a box is painted with: its destination's (locationColor) or its commodity's (colorOf); null = steel */
  export function boxColorIndex(colorBy: ColorBy, box: Pick<HoldBox, 'destId' | 'commodity'> | undefined, cargoColors: ReadonlyMap<string, number>): number | null
  /** CSS colour of a commodity's swatch: var(--loc-n), or var(--dest-unknown) without a colour */
  export function cargoColorVar(cargoColors: ReadonlyMap<string, number>, commodityKey: string): string
  ```
  `useColorBy` follows `useHologramToggle` in `holoClient.ts` exactly (lazy `useState(read)`, `useCallback` setter).

- [ ] **Step 1: Write the failing tests.**
  `tests/core/model/commodityColors.test.ts` (build `codes` with `commodityCodes` over `tests/builders.ts` contracts):
  - `hands out 1, 2, 3 in mark order: the contract accepted first gets colour 1`
  - `a contract accepted later never changes a colour already handed out`
  - `a finished contract keeps its commodity's colour until ARCHIVE RUN (it stays in state.contracts)`
  - `the 13th commodity wraps to colour 1`
  - `colorOf folds case and spaces like codeOf; an unknown or empty name is null`
  `tests/client/colorBy.test.ts`:
  - `parseColorBy: 'cargo' and 'location' read back; null, '' and 'CARGO ' read as location`
  - `useColorBy starts at location with empty storage and remembers cargo across a remount`
  - `useColorBy survives storage that throws on read and on write (stays usable for the page)` (spy
    `Storage.prototype.getItem/setItem` to throw)
  - `boxColorIndex: location mode uses the destination's colour, unknown destination null; cargo mode uses the
    commodity's colour, a box the view does not list null`
  - `cargoColorVar gives var(--loc-n) and var(--dest-unknown) for no colour`
- [ ] **Step 2: Run** `npx vitest run tests/core/model/commodityColors.test.ts tests/client/colorBy.test.ts` → FAIL.
- [ ] **Step 3: Implement.** `commodityColors`: `[...codes.keys()].map((k, i) => [k, (i % LOCATION_COUNT) + 1])`
  with `LOCATION_COUNT = 12` declared in core (core must not import the client palette; a comment points at
  `LOCATION_PALETTE`). `boxColorIndex` in location mode calls `locationColor(destId)`.
- [ ] **Step 4: Run** → PASS; `npm test`, `npm run typecheck` clean.
- [ ] **Step 5: Commit** `feat(hold): cargo colours follow the cargo marks; COLOR BY remembered per device`.

### Task 17: Mark planes on every visible face, and the mark plate

Model tier: **opus** (rotations and a wall-floored bay).

**Files:**
- Modify: `src/client/components/hold/holdGeometry.ts` (add `faceLabelPlanes`; `topLabelPlane` unchanged)
- Modify: `src/client/components/hold/markLabel.ts` (`markLabelTexture(mark, plate?)`)
- Test: `tests/client/holdGeometry.test.ts` (new `describe('faceLabelPlanes')`), `tests/client/markLabel.test.ts`
  (extend)

**Interfaces:**
- Produces:
  ```ts
  // holdGeometry.ts
  export interface FaceLabel {
    /** 'top' (away from the floor) or the side it faces, in the bay frame: 'x+' | 'x-' | 'y+' | … */
    face: 'top' | `${Axis}${'+' | '-'}`
    position: Vec3
    rotation: Vec3
    width: number
    height: number
  }
  /**
   * The mark's planes on a box: the top (topLabelPlane) and the four sides, never the floor face. A side label stands
   * upright (its +y along the bay's up axis, away from the floor), reads from outside (its +z is the face's outward
   * normal), lies LABEL_LIFT outside the drawn face, and is a 2:1 plane sized to the face:
   * width = min(fill × (horizontal extent − gap), 2 × fill × (up extent − gap)), fill as topLabelPlane (NARROW at ≤ 1 cell).
   */
  export function faceLabelPlanes(p: BoxPlacement, bay: Bay, gap: number): FaceLabel[]

  // markLabel.ts
  /**
   * plate: a #rrggbb drawn as a rectangle behind the mark (mockup hold2.html: text width + 0.3 em, 0.95 em tall,
   * centred), so seams crossing the face never cut through the mark; absent: today's transparent card.
   * Cached per mark and plate.
   */
  export function markLabelTexture(mark: string, plate?: string): Texture
  ```
- [ ] **Step 1: Write the failing tests.**
  `holdGeometry.test.ts`, `describe('faceLabelPlanes')` (reuse the file's `turn` / `normalOf` helpers):
  - `five planes: the top and four sides, never the floor face`
  - `each side faces outward and stands upright: its +z is the outward normal, its +y the bay's up axis`
  - `each side lies just outside its drawn face, centred on it`
  - `a side label is a 2:1 plane inside its face with a margin, its text along the face's horizontal side`
  - `a 1-SCU box (1×1×1) still gets a label on each side, nearly the whole width (the narrow fill)`
  - `a wall-floored bay (floor 'x-'): the top faces +x, the sides stand upright along x, none on the -x face`
  - `the top entry equals topLabelPlane`
  `markLabel.test.ts` (extend the recording 2D-context stand-in with `fillRect` and `fillStyle` history):
  - `with a plate, a rectangle of that colour is drawn behind the mark, then the mark in ink`
  - `one texture per mark and plate: same pair shared, another plate a new texture`
  - `without a plate, nothing but the mark is drawn (today's card)` (the existing tests stay green)
- [ ] **Step 2: Run** `npx vitest run tests/client/holdGeometry.test.ts tests/client/markLabel.test.ts` → FAIL.
- [ ] **Step 3: Implement.** Build each side's rotation from a basis (`Matrix4.makeBasis(right, up, normal)` →
  `Euler.setFromRotationMatrix`), `right = up × normal`, all in the bay group's frame from `bayCtx(bay, 0)` (`up`,
  `upFlip`). `faceTo` stays for the top. The plate rectangle is drawn before `fillText` with the same fit factor.
- [ ] **Step 4: Run** → PASS; full suite + typecheck.
- [ ] **Step 5: Commit** `feat(hold): cargo mark planes on every side of a box, on a plate of its colour`.

### Task 18: Boxes painted by COLOR BY, marks on every face, x-ray instead of the fade

Model tier: **opus**.

**Files:**
- Modify: `src/client/components/hold/BoxMesh.tsx`
- Modify: `src/client/components/hold/HoldCanvas.tsx` (`HoldCanvasProps`, `HoldScene.boxMesh`)
- Modify: `src/client/components/hold/holdGeometry.ts` (drop `fadedFill` / `FADE_DESATURATE` if nothing else uses them)
- Test: `tests/client/HoldCanvas.test.tsx` (extend; adapt the `markLabel` mock to record `(mark, plate)` and the
  `Edges` mock to record `opacity`)

**Interfaces:**
- Consumes: Task 16 (`ColorBy`, `boxColorIndex`), Task 17 (`faceLabelPlanes`, `markLabelTexture(mark, plate)`).
- Produces:
  ```ts
  // HoldCanvasProps additions
  /** what a box's colour means (COLOR BY); 'location' when absent: the overlay card and the calibration tool */
  colorBy?: ColorBy
  /** commodityColors(codes): the commodity colours COLOR BY · CARGO paints with */
  cargoColors?: ReadonlyMap<string, number>
  /** (doc change only) something is pinned: every box not bright turns to x-ray (the box being moved never does) */
  fadeOthers?: boolean
  // BoxMeshProps: tone 'faded' renamed 'xray'
  tone?: 'bright' | 'xray'
  ```
  The prop keeps the name `fadeOthers` (LCC-R15). `BoxMesh` constants: `XRAY_FILL = 0.06`, `XRAY_EDGE = 0.45`
  (from the mockup); `FADE_OPACITY` goes.
- Drawing rules (`BoxMesh`):
  - Every box, both modes: one `mark-label` plane per `faceLabelPlanes` entry (`name="mark-label"`,
    `userData={{ mark, face }}`), texture `markLabelTexture(mark, color)` where `color` is the fill the box is drawn
    with (bright / dimmed tint included), so the plate always matches its face. Dimmed boxes keep `DIM_OPACITY` on
    labels as today.
  - `tone === 'xray'`: body `meshBasicMaterial` in the box's base colour, `opacity XRAY_FILL`, `depthWrite false`;
    `Edges` in the same colour at `XRAY_EDGE`; no seams, no mark labels, no amber/bone outline, no badge; the mesh
    takes no raycast (`raycast={noRaycast}`) (LCC-R16). An x-ray box keeps its `box:<id>` name.
  - Bright boxes keep today's look (lighter tint, bone outline width 3): in x-ray they are the isolated ones.
- `HoldScene.boxMesh`: `base = boxFill(boxColorIndex(colorBy ?? 'location', box, cargoColors ?? NO_COLORS))`;
  `tone = bright ? 'bright' : fadeOthers && !picked && !moving ? 'xray' : undefined`. The `unknown` amber outline
  still means destination unknown, in both modes.
- [ ] **Step 1: Write the failing tests** in `HoldCanvas.test.tsx`:
  - replace `lays a mark label on every box top face` with `lays the cargo mark on the top and the four sides of
    every box, never the floor face` (5 `mark-label` per box; `face` values `top`, `x+`, `x-`, `z+`, `z-`)
  - adapt `prints each box's cargo mark, one label per box…` to `…the same mark on every face of a box` (every label
    of `a` has `mark: 'PI'`, the off-grid `pad` box too)
  - `each label's plate is the colour the box is drawn with: its destination colour, its lighter tint when bright`
  - `COLOR BY · CARGO: a box takes its commodity's colour, two commodities to one destination differ, a box the view
    does not list is steel`
  - `COLOR BY absent paints by destination (the overlay card, the calibration tool)`
  - `COLOR BY · CARGO keeps the amber outline on a box whose destination is unknown`
  - replace `with a pin, every other box fades strongly…` with `x-ray: with a pin, every other box is a 6 % fill in
    its own colour with 45 % edges in that colour, no marks, no seams; it stays drawn`
  - replace `a faded box can still be dragged, and the box being moved shows at full strength` with `an x-ray box is
    not a pick target: a ray through it reaches the isolated box behind; the box being moved is never x-ray`
  - `the hover alone (bright without a pin) x-rays nothing`
  - keep `desaturates dimmed boxes toward steel…` and `dims boxes that are not highlighted…` green.
- [ ] **Step 2: Run** `npx vitest run tests/client/HoldCanvas.test.tsx` → FAIL.
- [ ] **Step 3: Implement.** Check `cargoChips.test.tsx`, `holdChips.test.tsx`, `holdFocus.test.tsx` still pass
  unchanged (they assert `fadeOthers`, whose name is kept).
- [ ] **Step 4: Run** → PASS; full suite + typecheck.
- [ ] **Step 5: Commit** `feat(hold): boxes painted by COLOR BY, marks on every face, x-ray for a pin`.

### Task 19: Tapping a box, or an empty spot, in 3D

Model tier: **opus** (pointer paths shared with drag and tap-to-move).

**Files:**
- Modify: `src/client/components/hold/HoldCanvas.tsx` (`HoldScene` pointer handlers; `HoldCanvas` passes the prop
  through and gives the `Canvas` an `onPointerMissed`)
- Test: `tests/client/HoldCanvas.test.tsx` (new `describe('picking a box for x-ray (§5)')`)

**Interfaces:**
- Produces:
  ```ts
  // HoldCanvasProps addition
  /**
   * a tap or click on a box that is not a drag: its id; a tap or click on no box: null. Absent: boxes take no
   * pointer beyond moving (the calibration tool, the overlay card)
   */
  onPickBox?: (boxId: string | null) => void
  ```
- Rules (LCC-R17):
  - Mouse, a box that can move: press starts the drag as today; a release within `TAP_SLOP` of the press with no
    ghost shown → `onPickBox(id)`, nothing committed.
  - Mouse or touch, a box that cannot move (preview, AFTER LOADING outside `movable`, the OFF-GRID pad, the held view):
    a tap → `onPickBox(id)`.
  - Touch, a box that can move: a tap selects it for a move as today **and** calls `onPickBox(id)`; tapping it again
    cancels the move and calls `onPickBox(id)` again (the screen toggles the pin off).
  - While a box is selected by touch, a tap on another box still stacks it there when legal (no pick); a tap off
    every bay cancels the move and calls `onPickBox(null)`.
  - No move under way: a tap or click that hits no box (`Canvas onPointerMissed`, filtered by the same `TAP_SLOP`
    press/release check so an orbit drag never counts) → `onPickBox(null)`.
  - X-ray boxes take no pointer (Task 18), so a tap through one reaches the box behind or counts as empty.
- [ ] **Step 1: Write the failing tests:**
  - `mouse: a click on a movable box picks it and moves nothing; a drag does not pick`
  - `a tap on a box that cannot move picks it (preview: no onMoveBox)`
  - `touch: a tap on a movable box selects it for a move and picks it; the same box again cancels and picks it again`
  - `touch: with a box selected, a tap on another box where it fits stacks it and picks nothing`
  - `a tap off every box picks null; an orbit drag that ends off the boxes picks nothing`
  - `a box on the OFF-GRID pad can be picked`
  - `without onPickBox nothing changes: the existing drag and tap-tap tests stay green`
- [ ] **Step 2: Run** `npx vitest run tests/client/HoldCanvas.test.tsx` → FAIL.
- [ ] **Step 3: Implement** on the existing `pressed` / `isTap` / `finish` / `tapSpot` paths; every box on view gets
  `onPointerDown`/`onPointerUp` when `onPickBox` is set.
- [ ] **Step 4: Run** → PASS; full suite + typecheck.
- [ ] **Step 5: Commit** `feat(hold): tapping a box or an empty spot reports it to the screen`.

### Task 20: Remove the pad letter badges from the 3D hold (owner decision, spec §6)

Model tier: **sonnet**. Owner, 2026-12-06: the per-pad badges are HTML overlays that are never occluded, show through
the hull and repeat the colour; letters stay only in the destination chips and the UNLOAD / LOAD lists (A1, A2 pull
order). X-ray on a destination chip (Tasks 18–19) is how a destination's boxes are found. No mockup needed.

Checked at `9a8cd94`: `PadChipLabel`, `padAnchor`, `padDests`, `PadChip` are used only by `PadChips.tsx` itself and
`HoldCanvas.tsx`; `padDestinations` (`holdModel.ts`) only by `HoldCanvas.tsx`'s `padChips` memo. Nothing survives, so
the whole file goes. `.group-letter` (the lists' square) stays; only its `.pad-badge` variant goes.

**Files:**
- Delete: `src/client/components/hold/PadChips.tsx`, `tests/client/padChips.test.tsx`
- Modify: `src/client/components/hold/HoldCanvas.tsx` (drop the `PadChips` import, `padDestinations` import,
  `PadChipsSource`, the `pads` prop, the `padChips` memo and `<PadChips …/>`)
- Modify: `src/client/components/hold/holdModel.ts` (drop `padDestinations` and its types if nothing else uses them;
  re-grep first) and `tests/client/holdModel.test.ts` (drop its cases)
- Modify: `src/client/screens/HoldScreen.tsx` (drop `pads={…}` at ≈523 and in the held `canvas` at ≈430;
  `destFocus` / `padHighlight` go)
- Modify: `src/client/components/hold/HeldStopView.tsx` (`canvas` Pick loses `'pads'`)
- Modify: `src/client/overlay/OverlayCard.tsx` (`canvas.pads` and the `PadChipsSource` import go),
  `src/client/overlay/OverlayApp.tsx` (≈219: no `pads`)
- Modify: `src/client/theme.css` (≈2729–2768: `.pad-chip*`, `.group-letter.pad-badge`, `.pad-chip .group-letter.*`)
- Modify: `docs/superpowers/rulings.md` (append to RK-R8, RK-R15 and RK-R17: `— superseded 2026-12-06 by LCC-R20:
  pad badges removed`)
- Test: `tests/client/HoldScreen.held.test.tsx` (≈82), `tests/client/overlayApp.test.tsx` (≈274),
  `tests/client/HoldCanvas.test.tsx` (new case)

**Interfaces:**
- Removes: `PadChipsSource`, `HoldCanvasProps.pads`, `PadChips`, `PadChipLabel`, `padAnchor`, `padDests`,
  `padDestinations`. Produces nothing new.

- [ ] **Step 1: Write the failing tests / adapt:**
  - `HoldCanvas.test.tsx`: `draws no letter badge on any pad: no HTML label beyond the ruler, the badges of boxes in
    play and the OFF-GRID pad` (count the mocked `Html` children before/after).
  - `HoldScreen.held.test.tsx` ≈82 and `overlayApp.test.tsx` ≈274: replace `expect(props.pads?.letters)…` with
    `expect(props).not.toHaveProperty('pads')`.
  - `holdChips.test.tsx` and `cargoChips.test.tsx` stay green unchanged (the chips keep their letters).
- [ ] **Step 2: Run** `npx vitest run tests/client/HoldCanvas.test.tsx tests/client/HoldScreen.held.test.tsx
  tests/client/overlayApp.test.tsx` → FAIL.
- [ ] **Step 3: Implement** the removals; `npx tsc` errors are the checklist. `rg "pad-chip|PadChip|padDestinations|
  pads=" src tests` (Grep tool) returns nothing afterwards.
- [ ] **Step 4: Run** → PASS; full suite + typecheck.
- [ ] **Step 5: Commit** `refactor(hold): no letter badges on the pads; the chips and lists keep the letters`.

### Task 21: COLOR BY switch, cargo legend and box x-ray on the Hold screen

Model tier: **sonnet**.

**Files:**
- Create: `src/client/components/hold/ColorBySwitch.tsx`
- Modify: `src/client/components/hold/CargoChips.tsx` (switch slot, swatch in CARGO)
- Modify: `src/client/screens/HoldScreen.tsx` (≈218, 339–377, 492–530)
- Modify: `src/client/help/helpText.ts` (`hold.cargo` body; new `hold.colorBy`)
- Modify: `src/client/theme.css` (`.color-by`; reuse `.segmented`, `.hold-chip-swatch`)
- Test: `tests/client/colorBySwitch.test.tsx` (create), `tests/client/cargoChips.test.tsx`,
  `tests/client/holdChips.test.tsx` (adapt and extend)

**Interfaces:**
- Consumes: Task 16 (`useColorBy`, `commodityColors`, `cargoColorVar`), Task 18 (`colorBy`, `cargoColors`), Task 19
  (`onPickBox`), Task 20 (no pad badges).
- Produces:
  ```ts
  // ColorBySwitch.tsx
  export interface ColorBySwitchProps { value: ColorBy; onChange: (next: ColorBy) => void }
  /** `COLOR BY` label (Tip hold.colorBy) + a .segmented pair LOCATION | CARGO, touch-target, aria-pressed */
  export function ColorBySwitch(props: ColorBySwitchProps): React.JSX.Element
  // CargoChips: new props
  colorBy: ColorBy
  colors: ReadonlyMap<string, number>   // commodityColors
  onColorBy: (next: ColorBy) => void
  ```
- Layout (LCC-R14): the `nav.cargo-strip[aria-label=Cargo]` row is always drawn with a ship and starts with
  `ColorBySwitch`, then the `CARGO` label and the chips (none while no box is on view).
  - **LOCATION** (default): today's screen: cargo chips without swatch, `DestinationChips` overlay as the colour
    legend.
  - **CARGO**: each cargo chip starts with a `hold-chip-swatch` in `cargoColorVar(colors, key)` (unknown cargo: the
    `unknown` swatch); `DestinationChips` is not rendered (a colour on screen means one thing).
  - Switching mode clears the pin (`focus.setPin(null)`).
- Box picks: `onPickBox={(id) => id === null ? focus.setPin(null) : focus.togglePin(colorBy === 'cargo' ?
  { kind: 'cargo', commodity: cargoOf.get(id) ?? '' } : { kind: 'dest', destId: destOf.get(id) ?? null })}` — a box
  isolates its colour group (LCC-R18). Preview stops pass it too (display-only).
- Help: `hold.cargo` → "In COLOR BY LOCATION a box's colour is where it goes; in CARGO, what is inside it. The
  two-letter mark on every side is what is inside. Tap a chip or a box to see only that cargo; tap it again, an
  empty spot or Esc to let go." `hold.colorBy` → title `COLOR BY`, one sentence on what each side paints. Check that no help
  text mentions pad letters (Task 20).
- [ ] **Step 1: Write the failing tests** (`colorBySwitch.test.tsx`, fixtures as in `cargoChips.test.tsx`):
  - `the switch sits first in the strip, LOCATION pressed by default, both buttons at least touch-target`
  - `CARGO: the canvas gets colorBy cargo and the run's commodity colours; the chips show a swatch in the commodity's
    colour; the destination chips are gone`
  - `LOCATION again: the destination chips come back, no swatch on the cargo chips`
  - `the choice survives a remount (this device), and a storage that throws still switches`
  - `switching mode drops a pin`
  - `a box tapped in 3D in CARGO pins its commodity (its chip pressed, the canvas fades the rest); the same box again
    unpins; an empty spot unpins`
  - `a box tapped in 3D in LOCATION pins its destination chip`
  - `with no box on view the strip shows the switch alone (no Cargo chips)`
  - `the switch and its tip: HELP['hold.colorBy'] is used`
  Adapt: `cargoChips.test.tsx` `is not shown while no box is on view` → `…shows the switch alone…`; `one chip per
  commodity … no colour swatch` stays true in LOCATION (rename `…; no colour swatch in COLOR BY LOCATION`); the help
  test's regexes still hold. `holdChips.test.tsx` unchanged (LOCATION).
- [ ] **Step 2: Run** the four files → FAIL.
- [ ] **Step 3: Implement.** `HoldScreen` owns `const [colorBy, setColorBy] = useColorBy()` and
  `const cargoColors = commodityColors(codes)`; passes both to `LazyHoldCanvas`, `CargoChips` and (Task 22)
  `HeldStopView`. Screenshot the dev build (port 4799, scratch data) in LOCATION, CARGO and CARGO + x-ray against
  `hold2.html`, at 1280 px and at 800×1280; judge mark legibility on 1-SCU sides; do not commit screenshots.
- [ ] **Step 4: Run** → PASS; full suite + typecheck (`helpCoverage` included).
- [ ] **Step 5: Commit** `feat(hold): COLOR BY LOCATION | CARGO with the cargo legend; a tapped box x-rays the rest`.

### Task 22: The held view gets the switch and x-ray; the overlay card stays by location

Model tier: **sonnet**.

**Files:**
- Modify: `src/client/components/hold/HeldStopView.tsx`
- Modify: `src/client/screens/HoldScreen.tsx` (pass `colorBy`, `onColorBy`, `cargoColors` to `HeldStopView`)
- Test: `tests/client/HoldScreen.held.test.tsx` (extend), `tests/client/overlayApp.test.tsx` (one case)

**Interfaces:**
- Consumes: Tasks 16, 18, 19, 20, 21 (`ColorBySwitch`, `CargoChips`, `DestinationChips`, `useHoldFocus`, `holdCargo`,
  `holdLegend`).
- Produces: `HeldStopViewProps` gains `colorBy: ColorBy`, `onColorBy`, `cargoColors`, plus what the legend needs
  (`locationById`, `letters`, `nextDrop` input) — or the screen passes ready `cargoEntries` / `legendEntries` (builder's
  choice within this file's pattern).
- Rules (LCC-R19): above the held canvas the same strip as the Hold screen (switch + cargo chips, swatches in CARGO)
  and, in LOCATION, the destination chips overlay. The held view keeps its own `useHoldFocus` (a pin made on the
  normal view never lights the held view; the existing test stays). Unpinned: today's step highlight
  (`drawn.bright`, `dimOthers`). Pinned (chip or box tap): `bright` = the pin's boxes only, `fadeOthers` when one is on
  view. Display-only otherwise: no `onMoveBox`.
  The overlay card passes no `colorBy` (by location, no switch, no x-ray); its marks reach the sides through
  `BoxMesh` with no change in `OverlayCard.tsx`.
- [ ] **Step 1: Write the failing tests:**
  - `the held view shows COLOR BY and follows the screen's choice (one setting for both)`
  - `held, CARGO: the cargo chips carry swatches and the canvas gets colorBy cargo`
  - `held: a cargo chip pinned x-rays the rest; unpinned, the selected step lights as before`
  - `held: a box tapped in 3D pins its group; an empty spot unpins`
  - keep `a CARGO chip pinned before the stop was held does not light the held view` (update its
    `fadeOthers` expectation only if the held view now passes `false` instead of `undefined`)
  - `overlayApp.test.tsx`: `the overlay card paints by destination: no colorBy, no onPickBox`
- [ ] **Step 2: Run** `npx vitest run tests/client/HoldScreen.held.test.tsx tests/client/overlayApp.test.tsx` → FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** → PASS; full suite + typecheck.
- [ ] **Step 5: Commit** `feat(hold): the held view gets COLOR BY and x-ray`.

### Task 23: §5 records and smoke

Model tier: **sonnet** (the controller judges the screenshots).

**Files:**
- Modify: `docs/superpowers/rulings.md` (LCC-R12..R20), `docs/superpowers/decisions-log.md` (owner REVIEW: side
  marks readable on 1-SCU boxes on the Fire HD 10; x-ray frame rate on the Fire HD 10 with a full hold; COLOR BY ·
  CARGO legibility of 12 colours in game light), `README.md` (Hold section: cargo marks on every side, COLOR BY,
  tap to x-ray; it does not mention cargo marks yet)
- [ ] **Step 1:** `npm test`, `npm run typecheck`, `node scripts/check-public-ready.mjs` → clean.
- [ ] **Step 2:** `npm run dist:dir` in the main checkout; smoke `dist/win-unpacked/BCA.exe
  --user-data-dir=<scratch>` with `"port":4799` (never 4787; LAN stays off): seed two commodities to one destination
  and one to another; check LOCATION, CARGO, x-ray from a chip, from a box, Esc, an empty-spot tap; the held view;
  the OVERLAY card unchanged except side marks. Screenshots stay in scratch.
- [ ] **Step 3: Commit** `docs: hold COLOR BY and x-ray records`.

(If Task 15 has not run yet when Strand E lands, fold Task 23's records into it and keep one smoke.)

---

## Rulings made while planning §5 (append to the plan's list)

- LCC-R12: cargo colours are handed out in mark order (`commodityCodes` insertion order: contract `acceptedAt`, then
  objective order), not in the order boxes are loaded — why: the spec asks for the marks' lifetime rule, and a
  derivation from the hold would re-colour boxes as cargo comes and goes — cost if wrong: a commodity accepted first
  but loaded later takes the earlier colour (no visible harm; the legend names it).
- LCC-R13: past 12 commodities in one run the cargo colours repeat (index mod 12) — why: no new palette (spec), and
  the mark on every face tells two same-colour commodities apart — cost if wrong: two chips with one swatch in a
  13+-commodity run.
- LCC-R14: LOCATION keeps today's screen (cargo chips without swatch above, destination chips overlay as the colour
  legend); CARGO adds swatches to the cargo chips and hides the destination chips; the switch heads the cargo strip
  — why: the mockup's one-legend-per-mode, without removing the 0.3.9 cargo chips from the default mode — cost if
  wrong: one more row-mate to move if the owner wants the mockup's exact LOCATION row (destination chips in the strip).
- LCC-R15: the `fadeOthers` prop keeps its name and now means x-ray; every pin (cargo chip, destination chip, list
  group, box row, 3D box) x-rays — why: one look for "pinned", and ~20 test assertions keep their meaning — cost if
  wrong: a pinned list group looks stronger than the owner wants (a constant in `BoxMesh`).
- LCC-R16: x-ray boxes are not pick targets (no drag, no tap) — why: a ghost in front of the isolated box would
  swallow the tap meant for it — cost if wrong: to move a ghosted box the owner unpins first.
- LCC-R17: on touch, a tap on a movable box both selects it for a move and isolates it; the same box again cancels
  both — why: in BEFORE every box is movable, so a pick that excluded movable boxes would never fire on the tablet,
  and the cyan-selected box already stands out — cost if wrong: a box picked only to look at shows the move ghost
  path; tapping it again clears it.
- LCC-R18: a tapped box isolates its colour group (its commodity in CARGO, its destination in LOCATION), not the
  single box — why: the mockup's "X-RAY ON QU" after "TAP A CHIP OR A BOX", and the matching chip lights so the pin is
  visible and undoable — cost if wrong: a single-box isolate needs the `box` focus kind (already exists).
- LCC-R19: the held view gets the same strip and x-ray with its own pin; the overlay card stays by location with no
  switch — why: spec bullet 1 names the held view; bullet 4 keeps the overlay as it is; the overlay page has no room
  for a switch — cost if wrong: an owner who plays in CARGO sees location colours on the overlay.
- LCC-R20 (owner, 2026-12-06, spec §6): the pad letter badges leave the Hold screen's 3D view, the held view and the
  overlay card;
  letters stay in the destination chips and the UNLOAD / LOAD lists; supersedes RK-R8, RK-R15, RK-R17 — why: HTML
  badges are never occluded, show through the hull and repeat the colour; x-ray on a destination chip finds a
  destination's boxes — cost if wrong: in TOP view a pad's destination is read from its box colours or by x-ray, not
  a letter; restoring the file from git is the way back.

---

## Rulings made while planning

- LCC-R4: on a Public network the firewall row keeps `FIREWALL · OK / NOT OK` and adds a muted `PUBLIC NETWORK` label
  (the spec's wording), not the mockup's `PUBLIC NETWORK · NOT OK` — why: the spec is the later text and keeps one
  label meaning one thing — cost if wrong: a copy change in Task 12.
- LCC-R5: the read link is written by the server (a `contract.readLinked` command appended to the apply batch, never
  accepted from clients), and the READ / EDITED tag is derived from `provenance.at === reads[].appliedAt` — why: read
  applies are sent as `origin: 'user'` commands today, so provenance alone cannot tell a read value from an edit, and
  the batch shares one clock — cost if wrong: a value edited by hand in the same millisecond as an apply shows READ.
- LCC-R6: freight reads are not linked to contracts — why: a freight capture is a stop's terminal, not the contract's
  screen; the drawer's READ group would show the wrong picture — cost if wrong: a freight-only contract shows NO READ.
- LCC-R7: VIEW opens an in-app full-screen dialog, not a new window — why: Electron's window-open handler sends http
  links to the system browser, and a tablet tab would lose the app — cost if wrong: no pinch-zoom beyond the dialog.
- LCC-R8: reported read ids travel in the status message (`reportedReads`) — why: REPORTED must show on every device
  and survive a restart; the list is small (reports are deliberate) — cost if wrong: a long list grows every status
  message.
- LCC-R9: MAX BOX cannot be cleared from the drawer (no "none" button) — why: `field.edit` refuses null and no flow
  needs it — cost if wrong: a wrong max box can only be replaced, not removed.
- LCC-R10: the HTTP-choice cookie is `SameSite=Lax`, not HttpOnly, one year — why: the client must know it chose HTTP
  only to explain itself, and it carries no secret (LCC-R3) — cost if wrong: none beyond LCC-R3.
- LCC-R11: a device paired over HTTPS that then chooses HTTP pairs again with the code — why: its `__Host-` cookie is
  Secure and never sent over HTTP (RFC 6265bis) — cost if wrong: one code entry per such device.
