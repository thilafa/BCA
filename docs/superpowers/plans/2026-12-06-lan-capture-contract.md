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

**Spec:** `docs/superpowers/specs/2026-12-06-lan-capture-contract-design.md` (§1–§4; §5 is pending). Read it in full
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

### Task group §5 — Hold commodity textures and x-ray

Placeholder. §5 of the spec is pending the owner's mockup approval; its tasks will be appended here when §5 is added
to the spec. Nothing in Tasks 1–15 depends on it.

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
