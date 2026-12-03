# Open topics (captured during brainstorming)

Ideas and requirements raised while designing BCA. Each item is either decided, proposed, or
open. Nothing here is implemented yet, unless its section says it is built (the overlay).

## Decided

- **Architecture:** Electron. The core (log watcher, state, recalculation, LAN server) runs in
  the main process. The desktop window and the tablet browser are equal clients of the same
  WebSocket API.
- **Visual direction:** "Forged Avionics" — see [visual-direction.md](visual-direction.md).
- **Language:** everything in the repository and the app is in English.
- **Screen reading is in v1.** Typical runs stack up to ~10 contracts; typing max box size and
  reward for each is too much friction.
- **Reader engine: vision LLM (option C) as primary, local PaddleOCR (option A) as offline
  fallback**, behind one `Reader` interface. Which Claude model to use is decided after
  measuring both on real captures.

## Overlay (built)

- **Status: built** from the
  [overlay design](../superpowers/specs/2026-12-03-overlay-design.md) and its
  [plan](../superpowers/plans/2026-12-03-overlay.md): one transparent, click-through, full-display window with a
  next-stop bar and a hold card, edit mode on `F6`, steps on `F7` / `F8`, hide on `F9`, the held-stop rule on the
  overlay and the Hold screen, and one shared hold camera. Focus return, the corner symbol's click and FPS are checked
  by the owner in game ([checklist](../superpowers/plans/2026-12-03-overlay-ingame-checklist.md)).
- Original note, kept for history:
  - Purpose: show the **next jump** and **what to drop off there** without alt-tabbing.
  - Proposal: an Electron transparent, always-on-top, click-through window rendering a compact
    route of the same web UI (same state, same API), not a separate interface.
  - Constraint: overlays and window capture only work when Star Citizen runs in **borderless
    windowed** mode; exclusive fullscreen hides overlays and returns black captures (SuperCargo
    handles the black-frame case in `src/main/capture.ts`).

## Forced capture hotkey

- CargoVector offers a hotkey that screenshots the contract screen. SuperCargo also has one
  (`settings.ocrHotkey`, Electron `globalShortcut`).
- Difference between the two input channels:
  - **Game log** — automatic, fires when a contract is *accepted*; gives title, commodity,
    SCU, destination, completion. Does **not** give max box size or reward.
  - **Screen capture** — on demand, reads the mobiGlas contract screen; fills max box size and
    reward, and can read a contract *before* accepting it.
- Requirement: even with automatic capture, the user can always **force** a capture (global
  hotkey + button) and **force a log resync** (re-read the whole `Game.log` to rebuild state).

## Screen reading (OCR) — options under evaluation

SuperCargo's reader is reported as poor. It uses Tesseract (generic engine, weak on Star
Citizen's condensed UI font over holographic backgrounds) or a custom CRNN that needs a
training pipeline, followed by a large regex parser (`src/shared/ocrParse.ts`, ~590 lines)
that maps raw text to fields — two fragile layers.

| Option | How | Pros | Cons |
|---|---|---|---|
| A. PaddleOCR (PP-OCRv4/v5) via ONNX, local | e.g. `@repeato/ocr` (Electron main), `ppu-paddle-ocr`, `paddleocr` on npm | Free, offline, fast on CPU, far stronger than Tesseract on stylized UI text | Still needs our own text-to-field parser; model files add size |
| B. Windows built-in OCR (`Windows.Media.Ocr`) | WinRT call from main process | Free, no model to ship | Windows only; Electron integration unverified |
| C. Vision LLM (Claude) | Send the cropped contract screen, get structured JSON back (structured outputs), with our location/commodity lists in the prompt | Reads and parses in one step; tolerant of layout changes; can return per-field confidence | Needs internet + API key; ~1–3 s latency; per-scan cost (estimate below) |
| D. Train our own model | SuperCargo-style CRNN + data pipeline | Fully offline, tailored | Highest effort; ongoing data collection; least benefit vs A or C |

Cost estimate for option C (assumes ~1,500 input tokens per screenshot crop and ~300 output
tokens; to be measured): Claude Haiku 5.5 ($0.10 / $0.50 per MTok) ≈ $0.0003 per scan;
Claude Opus 5.5 ($4 / $20 per MTok) ≈ $0.012 per scan.

Proposal (not decided): one `Reader` interface with interchangeable engines; every read lands
in the Quick Fix screen with low-confidence fields marked amber; optionally keep captures
locally so engines can be compared on the same real screenshots.

Sources:
- https://www.npmjs.com/package/paddleocr
- https://github.com/PT-Perkasa-Pilar-Utama/ppu-paddle-ocr
- https://github.com/repeato-qa/ocr

## Star Citizen telemetry API (5.0)

- Optional future input source next to the log; see
  [prior-art research](../research/2026-11-26-prior-art.md#star-citizen-local-telemetry-api-alpha-50).
  Verify what it exposes (location? contracts? cargo?) once the 5.0 build is stable.
