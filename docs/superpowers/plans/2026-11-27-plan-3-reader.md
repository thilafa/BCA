# BCA Plan 3 — Screen Reading Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Capture the Star Citizen contract screen with a hotkey or button, read it with an AI provider (Claude by default, OpenAI alternative) or the always-available local PaddleOCR baseline, and land every read in the Quick Fix drawer for confirmation — filling the fields the log never has (max box size, reward) and fixing what it got wrong.

**Architecture:** Main process: `capture.ts` grabs the game window (Electron `desktopCapturer`) and crops a calibrated region; `reader/` holds one `Reader` interface with three engines (`claude.ts`, `openai.ts`, `paddle.ts`) and an orchestrator that picks AI-first-then-OCR; reads become `ReadResult`s pushed to clients over the existing WebSocket. Client: a capture/read banner, a calibration screen, and Quick Fix accepting a read as its draft. Captures are stored locally for the evaluation script.

**Tech Stack:** Plan 1–2 stack, `@anthropic-ai/sdk` (+ `zod` for structured outputs), `openai`, `onnxruntime-node` + a PaddleOCR PP-OCR ONNX model set (detection + recognition, English), Electron `safeStorage`, `globalShortcut`, `desktopCapturer`.

**Spec:** [docs/superpowers/specs/2026-11-26-bca-design.md](../specs/2026-11-26-bca-design.md) §4.2, §6.2, §6.3, §6.4. Builds on branch `plan-2-hold`. Reference: SuperCargo `src/main/capture.ts` (game-window capture, black-frame detection, display keys), `src/main/ocr/*`, `src/shared/ocrParse.ts` (field parsing ideas only).

## Global Constraints

- All earlier global constraints apply (English, read-only toward the game, no telemetry, user edits win, uncertainty amber, touch ≥ 56 px, attribution).
- The app is fully usable with OCR alone: no AI key → PaddleOCR; AI error/timeout/refusal → PaddleOCR for that read.
- Only the cropped contract image is sent to an AI provider, and only when a read is triggered by the user (hotkey/button). Nothing else leaves the machine.
- Default AI provider: Claude via `@anthropic-ai/sdk`, credentials resolved by the SDK (the owner's `ANTHROPIC_API_KEY` at Windows user level); default model `claude-opus-5-5` (configurable in Settings; the evaluation script reports per-model accuracy/cost so the owner can switch, e.g. to `claude-haiku-5-5`). API-key billing only.
- Keys typed in the app are encrypted with Electron `safeStorage` and never written in plain text, logged, or sent to clients (clients only see "key set: yes/no").
- AI output is structured (schema) and the prompt tells the model to return null for anything it can't read rather than guess. Location/commodity names from a read go through the Plan 1/2 matchers — never trusted raw.
- A read never changes state by itself; values are applied only when the owner presses APPLY in Quick Fix, and then they are user writes (the owner confirmed them).
- Captures fail visibly (black frame → "SET THE GAME TO BORDERLESS WINDOWED").

## Review Focus

1. **No API key / offline / provider error** — read still completes via PaddleOCR, engine shown on the result. Test: Task 5 orchestrator fallback.
2. **Exclusive fullscreen** — black frame detected, clear message, nothing sent to a provider. Test: Task 2 `isMostlyBlack`.
3. **A read that names an unknown station or a reward with odd formatting** ("184,250 aUEC", "184.250", "1.2M") — destination stays unmatched/amber, reward parsed or null; never a guess. Test: Task 3 normalizer.
4. **Key leakage** — the key never appears in snapshots, status, logs or error texts. Test: Task 4 settings + server snapshot scan.
5. **A read for a contract that is not in the state yet (pre-accept or log missed it)** — Quick Fix opens as NEW CONTRACT prefilled. Test: Task 6.

---

## File Structure

```
src/main/capture/capture.ts           game-window/display capture, crop, black-frame check
src/main/capture/hotkey.ts            globalShortcut registration
src/main/reader/types.ts              ReadFields, ReadResult, Reader interface
src/main/reader/normalize.ts          raw → ReadFields (numbers, box sizes, matching)
src/main/reader/claude.ts             Anthropic engine
src/main/reader/openai.ts             OpenAI engine
src/main/reader/paddle.ts             PaddleOCR ONNX engine + text→fields parser
src/main/reader/orchestrator.ts       choose engine, fallback, timeouts, store capture
src/main/reader/captureStore.ts       captures + labels on disk for evaluation
src/main/secrets.ts                   safeStorage-backed key store
scripts/eval-reader.mjs               run engines over stored labelled captures
src/shared/protocol.ts                read.request / read.result / calibration messages
src/client/screens/CalibrateScreen.tsx, components/ReadBanner.tsx, QuickFix (prefill from read)
```

---

### Task 0: Carry-over from Plan 2's final re-review

**Files:** `src/core/model/boxIdentity.ts` (step 3, hinted pickup placements), `src/client/components/hold/holdModel.ts`, tests in `tests/core/hold/goldenCycle.test.ts` / fuzzer harness.

- **Floating confirmed spots:** hinted pickup placements sent by STOP COMPLETE are confirmed after `placementProblem` only, without the support rule. Reproduced on C2: Iron 40 at Everus with the 32 unticked → the 8 is confirmed at `small-c2:0,2,1` floating where the unloaded 32 was planned. Fix: in the reducer, a hinted pickup spot is confirmed only if supported, evaluating the whole batch (carriers first — a carrier loaded by another objective's pickedUp in the same batch must count); unsupported spots stay unconfirmed (the planner places those boxes). Extend the harness invariant: every confirmed spot is supported. Test the reproduced case.
- **Upward-correction merge drops a still-physical spot** (aboard 16 + log pickup 16 → one 32): acceptable per ruling, but add a REVIEW note in the decisions log rather than code.

- [ ] Failing tests → fix → PASS → commit `fix(hold): hinted pickup spots must be supported`.

### Task 1: Reader types and normalization

**Files:** Create `src/main/reader/types.ts`, `src/main/reader/normalize.ts`; Test `tests/main/reader/normalize.test.ts`.

**Interfaces — Produces:**
```ts
interface RawRead { title: string | null; issuer: string | null; reward: string | null; maxBoxSize: string | null;
  objectives: { commodity: string | null; scu: string | null; pickup: string | null; destination: string | null }[]; confidence: Record<string, number> }
interface ReadFields { title: string | null; reward: number | null; maxBoxSize: number | null;
  objectives: { commodity: string | null; scuTotal: number | null; pickupId: string | null; rawPickup: string | null; destinationId: string | null; rawDestination: string | null }[];
  uncertain: string[] }                       // field paths flagged amber (low confidence, unmatched, unparsable)
interface ReadResult { id: string; at: string; engine: 'claude' | 'openai' | 'paddle'; model: string | null; ms: number; fields: ReadFields; matchedContractId: string | null; error?: string }
interface Reader { id: ReadResult['engine']; available(): Promise<boolean>; read(png: Buffer, hints: { locations: string[]; commodities: string[] }): Promise<RawRead> }
function normalizeRead(raw: RawRead, ref: ReferenceData, ship: Ship | null): ReadFields
function matchReadCandidates(fields: ReadFields, state: AppState): string[]           // see the matching rule below
function matchReadToContract(fields: ReadFields, state: AppState): string | null    // the one candidate, else null
```
- [ ] **Tests:** reward parsing ("184,250 aUEC" → 184250; "184.250" → 184250; "1.2M" → null + uncertain; "" → null); max box "16 SCU" → 16, "20" → null + uncertain (not in BOX_SIZES); SCU "0/64" → 64; destinations through `matchLocation` (unknown → null id + raw + uncertain); confidence < 0.8 → uncertain; matchReadToContract by title, else by identical objective set, else null.
- **Matching rule (superseded by the final-review fix wave, I-1/I-2):** a read matches an active contract only when the normalized title matches AND the read's objectives don't contradict it (the same commodity+destination set, ignoring fields the read left null; SCU is a value to review, not a contradiction); same-title ties are resolved by the exact (commodity, destination, SCU) multiset; when no active contract has the read's title (or there is no title), an identical objective multiset is the fallback. Several candidates are not auto-matched: the drawer offers a picker plus ADD AS NEW CONTRACT. Clients match against the current state (when the drawer opens and again before APPLY), not the read-time `matchedContractId`.
- [ ] Implement, PASS, commit `feat(reader): read types and normalization`.

### Task 2: Capture and calibration

**Files:** Create `src/main/capture/capture.ts`, `src/main/capture/hotkey.ts`; Modify `src/main/settings.ts` (`capture: { displayId: string | null; crop: {x,y,w,h} | null (fractions 0–1); hotkey: string }` default hotkey `Ctrl+Shift+F9`), `src/shared/protocol.ts` (`capture.preview` → full-frame PNG data URL for calibration, `settings.update` accepts `capture`); Test `tests/main/capture.test.ts`.

Port from SuperCargo `src/main/capture.ts`: game-window capture by title `/star\s*citizen/i` (window surface, so overlays aren't captured), fallback to the selected display, `isMostlyBlack`, display keys by position+resolution. Crop with fractional rect (resolution-independent). Hotkey via `globalShortcut` (re-register on change; report registration failure in status).
- [ ] **Tests:** `isMostlyBlack` on synthetic buffers; `cropRect` fraction → pixels incl. clamping; hotkey accelerator validation (reject empty/invalid strings).
- [ ] Implement, PASS, commit `feat(capture): game window capture, crop and hotkey`.

### Task 3: AI engines (Claude default, OpenAI)

**Files:** Create `src/main/reader/claude.ts`, `src/main/reader/openai.ts`, `src/main/reader/prompt.ts`; Test `tests/main/reader/engines.test.ts` (mocked clients).

- Claude: `@anthropic-ai/sdk`; `new Anthropic()` (SDK resolves `ANTHROPIC_API_KEY` / profile) unless an in-app key exists (`new Anthropic({ apiKey })`); `client.messages.parse` with `output_config: { format: zodOutputFormat(RawReadSchema), effort: 'low' }`, image as base64 PNG content block before the text; model from settings (default `claude-opus-5-5`); `max_tokens` 4096; check `stop_reason` (`refusal` → throw a typed `ReaderRefused`). If the SDK's beta namespace supports `parse` with server-side `fallbacks`, add `betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default'` (verify by compiling against the installed SDK; otherwise document why it's omitted — our own OCR fallback covers refusals).
- OpenAI: `openai` SDK, Responses/Chat API with JSON-schema structured output and an image input; model from settings (no default model assumed — the owner sets one when choosing OpenAI); key from secrets or `OPENAI_API_KEY`.
- Prompt (shared): extract only what's visible; return null for anything unreadable; list of known location and commodity names (trimmed to names) as hints; numbers as printed.
- Timeouts 20 s; errors are typed (`ReaderUnavailable`, `ReaderRefused`, `ReaderTimeout`, `ReaderFailed`).
- [ ] **Tests** with injected fake clients: request contains the image block and schema; null fields pass through; refusal → `ReaderRefused`; timeout → `ReaderTimeout`; no key and no env → `available()` false.
- [ ] Implement, PASS, commit `feat(reader): Claude and OpenAI engines`.

### Task 4: Secrets and reader settings

**Files:** Create `src/main/secrets.ts`; Modify settings (reader: `{ provider: 'claude' | 'openai' | 'ocr'; claudeModel: string; openaiModel: string | null }`), server/protocol (`settings.update` whitelist: provider, models, `setKey: { provider, key }`, `clearKey: provider`; status shows `{ claudeKey: 'env' | 'app' | 'none', openaiKey: … }`), client Settings section "SCREEN READING" (provider segmented control, model inputs, key input type=password with SET/CLEAR, hotkey input, CALIBRATE button); Test `tests/main/secrets.test.ts`, server snapshot scan.
- [ ] **Tests:** keys stored encrypted (file bytes ≠ key) via an injected safeStorage; `safeStorage.isEncryptionAvailable()` false → refuse to store with a clear error; status never contains key text (search serialized snapshot/status for the key); clearKey removes it.
- [ ] Implement, PASS, commit `feat(settings): reader provider, models and encrypted keys`.

### Task 5: PaddleOCR engine and orchestrator

**Files:** Create `src/main/reader/paddle.ts` (onnxruntime-node; PP-OCR det + rec English models stored under `resources/ocr/` — download script `scripts/fetch-ocr-models.mjs` with pinned URLs + SHA-256 checks, models git-ignored and packaged by Plan 4), `src/main/reader/paddleParse.ts` (lines → RawRead using the mobiGlas label layout; port ideas from SuperCargo `ocrParse.ts`), `src/main/reader/orchestrator.ts`, `src/main/reader/captureStore.ts`; Modify main wiring (hotkey/button → capture → orchestrator → broadcast `read.result`); Test `tests/main/reader/orchestrator.test.ts`, `paddleParse.test.ts`.
- Orchestrator: provider setting → engine order (`claude` → [claude, paddle]; `openai` → [openai, paddle]; `ocr` → [paddle]); first success wins; each failure recorded in `ReadResult.error` text; capture PNG + result stored by `captureStore` (on by default, toggle in Settings; folder in userData; max 500 files, oldest pruned).
- [ ] **Tests:** fallback order on each error type; `ocr` provider never calls AI; captureStore pruning; paddleParse on fixture OCR line arrays (create 3 fixtures from SuperCargo's training data generator output or hand-written mobiGlas-like line sets).
- [ ] Implement, PASS, commit `feat(reader): PaddleOCR baseline and engine orchestration`.

### Task 6: Client — read banner, calibration, Quick Fix prefill

**Files:** Create `src/client/components/ReadBanner.tsx`, `src/client/screens/CalibrateScreen.tsx`; Modify `QuickFix.tsx` (accept a `ReadResult` as draft source: matched contract → edits prefilled with amber on uncertain fields; unmatched → NEW CONTRACT prefilled), `TopBand.tsx` (SCAN button ≥ 56 px), App; Test `tests/client/ReadBanner.test.tsx`, `CalibrateScreen.test.tsx`, `QuickFix.read.test.tsx`.
- ReadBanner: shows the latest read (engine, ms, matched contract or NEW) with REVIEW (opens Quick Fix) / DISMISS; errors shown red with the engine chain.
- Calibrate: shows the full-frame preview from `capture.preview`; drag a rectangle (touch + mouse); SAVE sends the fractional crop.
- [ ] **Tests:** REVIEW opens Quick Fix with prefilled values and amber uncertain fields; APPLY sends one user batch; unmatched read → new contract draft; calibration rectangle → fractions.
- [ ] Implement, PASS, commit `feat(client): scan, calibration and read review`.

### Task 7: Evaluation script

**Files:** Create `scripts/eval-reader.mjs`, a label format `<capture>.label.json` (expected ReadFields) and a CLI `npm run eval:reader -- --engines claude,paddle --models claude-opus-5-5,claude-haiku-5-5`; Test `tests/main/reader/evalScore.test.ts` (pure scoring function).
- Per engine/model: field-level accuracy (title, reward, max box, each objective's commodity/scu/destination), mean latency, estimated cost from token usage (Claude `usage`), and a table printed + written to `eval-results/<date>.md` (git-ignored).
- [ ] **Tests:** scoring of exact/partial/missing fields.
- [ ] Implement, PASS, commit `feat(reader): evaluation script`.

### Task 8: Verification
- [ ] `npm test`, `npm run typecheck`, `npm run build`.
- [ ] Controller smoke: start the built app, trigger SCAN without the game running → visible "STAR CITIZEN WINDOW NOT FOUND"; with a saved image fed through a test hook (`BCA_TEST_CAPTURE=<png>` env, dev only) → read appears, REVIEW → Quick Fix prefilled. Record the real-game check as an owner REVIEW item.
