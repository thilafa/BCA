# Flight Slice 5: On-Foot Context Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** When the player leaves the seat, the FLIGHT tab shows the approved on-foot screen — health ring with pulse, body meters, a 6×2 warnings/status matrix, outside readings, and twenty emote buttons that send their game actions through the slice 4 gate — replacing the masked ship view of slices 2–4.

**Architecture:** A pure on-foot model (`src/core/flight/footModel.ts`) derives the twelve cells from the actor view and the `Game.log` state with fixed thresholds. The emotes join the closed control table as `request` controls, so the existing action gate, pending look, sounds and log cover them unchanged. A `FootView` component tree, ported from the prototype's on-foot markup and CSS, replaces `ShipView` while the context is `foot`.

**Tech Stack:** React, TypeScript, plain CSS ported from the prototype, Vitest, Playwright CLI for the visual check.

**Spec:** `docs/superpowers/specs/2026-12-04-flight-hud-design.md` — read §3.1 (on-foot rows), §5.4 (on foot), §5.5, §5.6 (emote row), §7 and §8 before any task. Prototype on-foot: `docs/design/flight-hud/prototype.html` markup lines ~426–462, script (matrixF, hp ring, pulse, emote groups `reqsF`) ~650–700, CSS on-foot rules left out in slice 2 (see `.superpowers/sdd/2026-12-05-flight-2-hud/task-6-report.md`). Never read lines 540 or 545 whole.

## Global Constraints

- **Unavailable is shown, never guessed:** a `null` reading shows `—`, meters show no lit segment, cells whose input is unknown are `na`. Never zero.
- **Cells (§7), 6×2 in this order:** EVA, ARMISTICE, NO AIR, RADIATION, TOO HOT, TOO COLD, LOW OXYGEN, HUNGRY, THIRSTY, DRUNK, WANTED, DOWNED. EVA and ARMISTICE are status cells (green); the rest are warnings (amber minor / red major).
- **Thresholds (builder's call, §7; recorded in the spec):** EVA = locomotion `eva`; ARMISTICE = actor armistice, else the log's; NO AIR = `breathable === false` (major); RADIATION = radiation rate > 0 (minor), ≥ 1 (major); TOO HOT = body temperature ≥ 38.5 °C (minor), ≥ 40 (major); TOO COLD = ≤ 35 °C (minor), ≤ 33 (major); LOW OXYGEN = oxygen < 0.25 (minor), < 0.10 (major); HUNGRY = hunger (food left) < 0.25 (minor), < 0.10 (major); THIRSTY = thirst (water left) < 0.25 / < 0.10; DRUNK = intoxication ≥ 0.5 (minor); WANTED = telemetry `crimeStat > 0` (major) when an actor section is present, else the log's `crimeStatRaisedAt` in this session; DOWNED = `na` in this slice (no reliable clear signal in the schema; verify on 5.0).
- **Body:** Oxygen (lead), Food (= hunger), Water (= thirst), Sobriety (= 1 − intoxication, clamped) as meters with percent windows and the slice 2 colour levels; Body temp (°C, one decimal) and Wallet (aUEC, grouped) as windows.
- **Outside:** Temperature (°C), Gravity (g, one decimal), Pressure (one decimal, no unit), Radiation (one decimal, no unit), Air (BREATHABLE / NOT BREATHABLE), Jurisdiction (actor's, else the log's).
- **Health:** ring of 40 segments over 270° with the percentage; pulse trace whose scroll speed follows the heart rate (no trace motion when the heart rate is unknown or under reduced motion) and a `bpm` window.
- **Emotes (§7):** twenty round buttons in four groups of five, one column grid: Greetings (Wave, Greet, Salute, Bow, Whistle), Signals (Agree, Disagree, Come, Wait, Point), Reactions (Cheer, Clap, Laugh, Cry, Gasp), Fun (Dance, Flex, Sit, Sleep, Taunt); actions `emote_wave`, `emote_greet`, `emote_salute`, `emote_bow`, `emote_whistle`, `emote_agree`, `emote_disagree`, `emote_come`, `emote_wait`, `emote_point`, `emote_cheer`, `emote_clap`, `emote_laugh`, `emote_cry`, `emote_gasp`, `emote_dance`, `emote_flex`, `emote_sit`, `emote_sleep`, `emote_taunt`; icons as in the prototype (Phosphor/Tabler, already credited). They follow every slice 4 rule (setting, list, pending, spacing, log, sounds).
- **Context:** `foot` shows `FootView`; `ship` shows `ShipView`; the slice 2 mask (R12) is removed. Pinning and the 2 s hold stay as built.
- Port the prototype's on-foot CSS, scoped under `.flight`, both skins; motion off under `prefers-reduced-motion`.
- Do not start the Electron app; screenshots headless only. English repository content, UI copy in capitals.
- Each task ends with `npm run typecheck` and its tests green; the last task runs `npm test` and `npm run build`.
- Commits end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

1. **Seat changes** (seated ↔ on foot within 2 s) do not flicker between the two views; a pinned context stays. Pinned by the existing context tests plus one FootView swap test (Task 3).
2. **A LIVE-shaped actor** (vitals present, no location/crime fields): jurisdiction and armistice fall back to the log, WANTED follows the log, nothing reads 0. Task 1.
3. **Sobriety and percentages out of range** (intoxication > 1, negative ratios): clamped, no `NaN`. Task 1.
4. **Emotes cannot be sent with the setting off or on LIVE**, and only listed emotes enable. Task 1 (table) and Task 2 (UI).
5. **Ship telemetry leaks into the on-foot view** (or the reverse) after the mask is removed: each view reads only its own section. Task 3.

---

### Task 1: On-foot model and emote controls (pure)

**Files:** Create `src/core/flight/footModel.ts`, `tests/core/flight/footModel.test.ts`; modify `src/shared/telemetry.ts` (`FOOT_CELL_IDS`, `EMOTE_IDS` added to `CONTROL_IDS`), `src/core/flight/actions.ts` (20 `request` controls), `tests/core/flight/actions.test.ts`.

**Interfaces:**
- `FOOT_CELL_IDS = ['eva', 'armistice', 'noAir', 'radiation', 'tooHot', 'tooCold', 'lowOxygen', 'hungry', 'thirsty', 'drunk', 'wanted', 'downed'] as const`.
- `type FootCellState = 'off' | 'on' | 'minor' | 'major' | 'na'` (`on` only for EVA/ARMISTICE).
- `footCells(actor: ActorView | null, log: LogFlightState): Record<FootCellId, FootCellState>` with the Global Constraints thresholds, exported as named constants.
- `sobriety(intoxication: number | null): number | null` (1 − x clamped to 0..1); `footJurisdiction(actor, log)`, `footArmistice(actor, log)`.
- `EMOTE_IDS = ['wave', 'greet', 'salute', 'bow', 'whistle', 'agree', 'disagree', 'come', 'wait', 'point', 'cheer', 'clap', 'laugh', 'cry', 'gasp', 'dance', 'flex', 'sit', 'sleep', 'taunt'] as const`, each `{ kind: 'request', action: 'emote_<id>' }`.
- [ ] Tests: every threshold edge (just above/below); `actor null` → status cells from the log, warnings `na`; LIVE-shaped actor (no jurisdiction/armistice/crime) → log fallbacks; sobriety of 1.7 → 0, of null → null; DOWNED always `na`; emote ids map to their actions, `ALL_ACTIONS` still has no `self_destruct`, `CONTROLS` keys equal `CONTROL_IDS`.
- [ ] Commit `feat(flight): on-foot cells and emote controls`.

### Task 2: FootView components

**Files:** Create `src/client/components/flight/FootView.tsx`, `HealthPanel.tsx`, `BodyPanel.tsx`, `FootMatrix.tsx`, `OutsidePanel.tsx`, `EmotePanel.tsx`; modify `src/client/flight.css` (port the on-foot rules and the `beat`/`thump` keyframes left out in slice 2), `src/client/components/flight/icons.ts` (emote icons from the prototype's `PH`/`TB`, grep line 540 per name only); tests `tests/client/flightFoot.test.tsx`.

**Interfaces:** `FootView()` renders the prototype's on-foot rows (`.row.foot3` with Health, Body, `.right` with Warnings · status and Outside; then the Emotes panel). Readings write the DOM from `useTelemetryFrame`; the matrix and emotes re-render only through selectors (as slice 2). Emote buttons reuse `RoundButton`/`useControl` from slice 4 (pending look, ring, press, R27).
- [ ] Tests: full actor → health `92`, bpm `78`, oxygen `100%`, wallet `1 284 500`, outside values; actor null → every window `—`; cells from Task 1 drawn with `data-state`; a newly lit warning flashes once (not at mount, as slice 2); emotes: allowed + available `wave` → enabled and sends `{ id: 'wave' }` once; not allowed → disabled; pending → `pend`.
- [ ] Commit `feat(flight): the on-foot screen`.

### Task 3: Context swap, preview, docs

**Files:** Modify `src/client/screens/FlightScreen.tsx` (render `FootView` in `foot`, remove the `TelemetryMask` provider and the R12 comment; keep the hooks' mask support only if still used), `scripts/flight-preview/*` (an on-foot actor fixture; `ctx=foot` shows it), `README.md`, the spec (§5.2 slice 5 built; thresholds and DOWNED call recorded), tests in `tests/client/FlightScreen.test.tsx`.
- [ ] Tests: context `foot` shows the on-foot headings (Health, Body, Warnings · status, Outside, Emotes) and not Speed; switching back shows Speed; a seated→on-foot→seated flap inside 2 s never shows Health (Review Focus 1); in `foot` a ship-only reading (speed) is not rendered anywhere and in `ship` no vitals are (Review Focus 5).
- [ ] Screenshots headless at 1280×800, both skins: on foot full actor, on foot actor null, compared with the prototype's ON FOOT view (`.ctx button[data-ctx="foot"]` in the prototype); save under `.superpowers/sdd/2026-12-05-flight-5-on-foot/shots/`; fix differences.
- [ ] `npm test`, `npm run typecheck`, `npm run build`.
- [ ] Commit `feat(flight): on foot replaces the ship view; docs`.
