# Polish 6 — Help Tooltips and Collapsible EARNINGS Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build a reusable help tooltip with a single text catalog, put it on Settings, EARNINGS and a short list of
other controls, and make EARNINGS collapse to one line.

**Architecture:**
- A client-only `<Tip help="…">` component, rendered through a portal and fixed to the viewport, with placement
  shared with `useLabelPopover`.
- Its texts come from `src/client/help/helpText.ts`.
- EarningsSummary gains a collapsed view whose state is kept in `localStorage` per device.
- No protocol, state or server change.

**Tech Stack:** React 19, TypeScript, Vitest with jsdom and Testing Library, plain CSS in `src/client/theme.css`.

**Spec:** `docs/superpowers/specs/2026-11-28-tooltips-earnings-collapse-design.md`. Read §3–§5 before your task.
Mockup: `.superpowers/sdd/tooltips/mockup.html`.

## Global Constraints

- All UI copy and code are in English. Every touch target stays at least 56 px, and tips add no layout height.
- Tips never change an anchor's accessible name, so existing `getByRole(..., { name })` queries keep passing.
- Client only: there are no changes in `src/core`, `src/main` or `src/shared`.
- Tip panel:
  - width up to 320 px (and no wider than `100vw - 16px`); 1 px `--cyan` border; background `#0f1416`;
  - a title line in 13 px uppercase cyan `--font-label`;
  - a body in 14 px `system-ui, 'Segoe UI', sans-serif` with line-height 1.45, in sentence case;
  - an optional meta line in 12 px uppercase `--text-2`.
- Tip timing: it opens 300 ms after a mouse enters, and closes 100 ms after the mouse leaves; keyboard focus opens
  it at once.
- Non-button anchors use `text-decoration: underline dotted var(--text-2)` with `text-underline-offset: 4px` and
  `cursor: help`; the underline turns cyan while open. Button anchors get no underline.
- EARNINGS:
  - the `localStorage` key is `bca.earnCollapsed`, with values `'1'` (collapsed) and `'0'` (expanded);
  - when the key is missing, the panel is collapsed;
  - the toggle reads `▴` when expanded and `▾` when collapsed;
  - its `aria-label` is `COLLAPSE EARNINGS` or `EXPAND EARNINGS`, with `aria-expanded`.
- Every commit ends with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- `npm test` and `npm run typecheck` must be clean before each commit.

## Review Focus

1. A tip on a disabled button: a tablet showing loopback-only Settings must still explain them on hover or tap of
   the wrapper. Test in Task 1.
2. A tip near the right or bottom edge of the window must flip above or clamp, and must never be clipped by a
   panel's `clip-path`. A placement unit test is in Task 1; the controller checks it in the browser.
3. A touch tap on a button anchor must fire `onClick` once and open no tip, so play on the tablet is not slowed.
   Test in Task 1.
4. ARCHIVE RUN, then collapse: the RUN ARCHIVED · UNDO banner must stay visible. Test in Task 3.
5. When `localStorage` throws (Silk private mode), EarningsSummary must still render and toggle. Test in Task 3.

---

### Task 1: The `Tip` component, the catalog and the styles

**Files:**
- Create: `src/client/help/helpText.ts`, holding every entry of spec §5 with the texts verbatim, the meta in
  `meta`, and without the brackets.
- Create: `src/client/help/Tip.tsx`.
- Create: `src/client/components/popoverPlacement.ts`.
- Modify: `src/client/components/LabelPopover.tsx`, so it uses `placePopover` instead of its inline maths. Its
  behaviour does not change.
- Modify: `src/client/theme.css`. Add a `/* ---- Polish 6: help tips ---- */` block with `.tip`, `.tip-title`,
  `.tip-body`, `.tip-meta`, `.has-tip` and `.has-tip[data-open]`.
- Modify: `tests/client/setup.ts`. In the existing `beforeEach`, also set `localStorage.setItem('bca.earnCollapsed',
  '0')`, so the existing EARNINGS tests keep the expanded panel.
- Test: `tests/client/tip.test.tsx`, `tests/client/helpText.test.ts`.

**Interfaces:**
- Produces:
  - `type HelpId`, the union of the `HELP` keys;
  - `interface HelpEntry { title: string; body: string; meta?: string }`;
  - `export const HELP: Record<HelpId, HelpEntry>`;
  - `export function Tip(props: { help: HelpId; children: React.ReactElement; button?: boolean }): React.JSX.Element`.
    `button` marks a button anchor: no underline, and no tip on touch. Without it, the anchor is a label;
  - `export function placePopover(anchor: DOMRect, pop: { width: number; height: number }, view: { width: number;
    height: number }, align: 'left' | 'right'): { top: number; left: number; above: boolean }`.
- The `Tip` wrapper is a `<span className="tip-anchor" data-help={help}>`, plus `has-tip` for labels. It contains the child and
  carries the pointer, focus and key handlers, so disabled buttons inside still trigger it.
- `aria-describedby` goes on the child via `cloneElement`, pointing to the tip's `useId()` id. The tip is
  `<div role="tooltip" id=…>`, portalled to `document.body`, and present only while open.
- One tip open at a time: a module-level `let closeOpen: (() => void) | null` closes the previous tip when a new one
  opens.

- [ ] **Step 1: Write the failing tests**

  `tests/client/tip.test.tsx`, using fake timers and `fireEvent.pointerEnter(…, { pointerType: 'mouse' })`:
  - `opens 300 ms after a mouse enters and closes 100 ms after it leaves`:
    - no `role="tooltip"` at 299 ms;
    - present at 300 ms, with the title `STOP COST` and the body text from `HELP['costs.stopCost']`;
    - gone 100 ms after `pointerLeave`.
  - `keyboard focus opens at once and Escape closes`. Focus the button inside (jsdom: fire `focus` with
    `:focus-visible` assumed; the implementation treats a focus not preceded by a pointerdown as keyboard focus).
    The tip is present immediately; `keyDown Escape` removes it.
  - `links the anchor to the tip`: the child's `aria-describedby` equals the tooltip's `id`, and
    `getByRole('button', { name: 'RESYNC LOG' })` still finds the button.
  - `a disabled button still shows its tip on hover`.
  - `a touch tap on a label toggles the tip`: `pointerDown`/`pointerUp` with `pointerType: 'touch'`, then `click`,
    opens it; the same again closes it.
  - `a touch tap on a button anchor fires onClick once and opens no tip`.
  - `only one tip is open at a time`: hover A (open), then hover B, and only B's tooltip exists.
  - `outside pointerdown and scroll close an open tip`.
  - `placePopover`, as pure cases:
    - an anchor near the bottom of an 800 × 600 view gives `above: true`;
    - an anchor at x = 780 gives `left <= 800 - width - 8`;
    - nothing is ever placed under 8 px.

  `tests/client/helpText.test.ts`:
  - `every entry has a title and body`;
  - `no body is longer than 260 characters`;
  - `titles are uppercase`.

- [ ] **Step 2: Run them and see them fail**

  Run: `npx vitest run tests/client/tip.test.tsx tests/client/helpText.test.ts`
  Expected: FAIL. The modules are not found.

- [ ] **Step 3: Implement `placePopover`, `HELP`, `Tip` and the CSS as the Interfaces say**

  - Placement: below the anchor (`bottom + 6`), flipping above (`top - 6 - height`) when it would cross
    `view.height - 8`; `left` is clamped to `[8, view.width - width - 8]`.
  - Measure in `useLayoutEffect` after the first render while open (as `useLabelPopover` does).
  - For the arrow, use `data-above` on `.tip`.

- [ ] **Step 4: Run the tests, then `npm test` and `npm run typecheck`**

  Expected: all pass, including `LabelPopover`'s existing users (map tests).

- [ ] **Step 5: Commit**

  `feat(ui): help tooltips — Tip component, one help catalog and shared popover placement`

---

### Task 2: Tips on Settings

**Files:**
- Modify: `src/client/screens/SettingsScreen.tsx`. Wrap the anchors of every `log.*`, `lan.*`, `ship.*`,
  `capture.*`, `costs.*` and `reader.*` entry.
  - Section headings: wrap the heading's text, e.g. `<h2 className="label"><Tip help="costs.section"><span>ROUTE
    COSTS</span></Tip></h2>`.
  - Buttons: `<Tip help="log.resync" button>`.
  - Cost rows: extend `GM_COSTS` and `PCT_COSTS` with a `help: HelpId` field.
  - `reader.key` goes on each `KeyRow`'s `{label} API KEY` span.
  - `ship.maxBox`: on the selected ship's line only (`picker-value`), not on the list rows.
- Modify: `src/client/components/Stepper.tsx` only if a cost label needs it. Prefer not to.
- Test: `tests/client/settingsTips.test.tsx`.

**Interfaces:**
- Consumes: `Tip` and `HelpId` from Task 1.

- [ ] **Step 1: Write the failing test**

  `tests/client/settingsTips.test.tsx`: render SettingsScreen with the fixtures from `tests/client/bcaFixtures.ts`.
  - `hovering Stop cost (Gm) shows the STOP COST tip`.
  - `CALIBRATE HOLOGRAM explains itself`, with a calibrated ship as in `SettingsScreen.test.tsx`.
  - `a loopback-only button on a tablet still explains itself`: `local: false`, hover the disabled `STORE CAPTURES ·
    ON`, and the `STORE CAPTURES` tip appears.
  - `every Settings help id is on screen`. For each `HelpId` starting with `log.`, `lan.`, `ship.`, `capture.`,
    `costs.` or `reader.`, an element with `[data-help="<id>"]` exists. `Tip` sets `data-help` on its wrapper; add
    that in Task 1's `Tip` if it is missing. Render with LAN on, HTTPS on and a calibrated ship, so the
    conditional controls exist.

- [ ] **Step 2: Run it and see it fail**

  Run: `npx vitest run tests/client/settingsTips.test.tsx`
  Expected: FAIL, because no tooltip appears.

- [ ] **Step 3: Wrap the anchors**

  Before wrapping, check each text against the code it describes. In particular:
  - RESYNC (`src/main/logPipeline.ts` `resync`);
  - AUTO-ADD (`src/client/components/autoApply.ts`);
  - TAUGHT SIZES (`src/main/reader/freightTemplates.ts`);
  - Near-full and Near-empty (`src/core/plan/buildPlan.ts:377-384`).

  Correct any text that is wrong in `helpText.ts`, and list each correction in the report.

- [ ] **Step 4: `npm test` and `npm run typecheck`**

  Expected: clean. `SettingsScreen.test.tsx` passes unchanged.

- [ ] **Step 5: Commit**

  `feat(settings): every setting explains what it does on hover`

---

### Task 3: EARNINGS collapse and its tips

**Files:**
- Modify: `src/client/components/manifest/EarningsSummary.tsx`.
- Modify: `src/client/theme.css`. Add an `.earn-bar` block: one line of 58 px, stats separated by 1 px
  `--hairline`, and `white-space: nowrap`. Below 900 px, hide the `aUEC` and `Gm` units in the bar so it stays on
  one line at 800 px.
- Test: `tests/client/earningsCollapse.test.tsx`.

**Interfaces:**
- Consumes: `Tip` and `HelpId` (`earn.*`) from Task 1, and `earningsFor(state, 'run', clock, qt, index)` from
  `@core/model/earnings`.
- Produces: `export const EARN_COLLAPSED_KEY = 'bca.earnCollapsed'`.

- [ ] **Step 1: Write the failing tests**

  Each test runs `localStorage.removeItem('bca.earnCollapsed')` first, except where noted.
  - `starts collapsed`:
    - `getByRole('button', { name: 'EXPAND EARNINGS' })` has `aria-expanded="false"`;
    - the bar shows `THIS RUN`, `EARNED`, `TIME` and `FLOWN`;
    - there is no `ARCHIVE RUN` or `HISTORY` button, and no scope group.
  - `the toggle expands, collapses and remembers`:
    - clicking it shows the scope group, and `localStorage` holds `'0'`;
    - clicking `COLLAPSE EARNINGS` stores `'1'`.
  - `the collapsed line always shows THIS RUN`:
    - set `bca.earnScope` to `'all'` and `bca.earnCollapsed` to `'1'`, with a state whose ALL TIME and THIS RUN
      earnings differ;
    - the bar shows THIS RUN's earned value.
  - `between runs the line says so`:
    - with `state.run === null` and an empty index, the bar shows `NO RUN YET`;
    - with an index entry, it shows `LAST RUN ·`.
  - `the UNDO after an archive survives a collapse`:
    - expand, then ARCHIVE RUN → ARCHIVE (with `onArchive` resolving to null and `undoableArchive`), then collapse;
    - `RUN ARCHIVED` and `UNDO` are still on screen.
  - `works when localStorage throws`:
    - stub `localStorage.getItem` and `setItem` to throw;
    - it renders collapsed, and the toggle still expands it.
  - `card labels explain themselves`: expand, hover `EARNED`, and the EARNED tip appears.

- [ ] **Step 2: Run them and see them fail**

  Run: `npx vitest run tests/client/earningsCollapse.test.tsx`
  Expected: FAIL. There is no toggle.

- [ ] **Step 3: Implement**

  - **Collapsed state:** `useState(storedCollapsed)`, following the existing `storedScope` pattern.
  - **Collapsed render:** a `section.earn-summary.panel.collapsed` with the `.earn-bar` line.
    - The bar's stats come from a second `earningsFor(state, 'run', …)`.
    - The between-runs text is computed for THIS RUN whatever the scope.
    - The whole bar is clickable: an `onClick` on the bar element that expands it. The toggle stops propagation.
  - **Expanded render:**
    - the toggle comes after ARCHIVE RUN;
    - `Card` takes a `help: HelpId` and wraps its label in a `Tip`;
    - the scope buttons, HISTORY and ARCHIVE RUN get their `earn.*` tips.
  - **Banners** (the confirmation, UNDO and errors) render after the panel body in both states.
  - Check the `earn.time` text against `src/core/model/earnings.ts`, and reword it precisely if needed.

- [ ] **Step 4: `npm test` and `npm run typecheck`**

  Expected: clean. The existing `runsUi`, `qtUi` and `ManifestScreen` tests pass, because the test setup expands
  the panel.

- [ ] **Step 5: Commit**

  `feat(manifest): EARNINGS collapses to one THIS RUN line, remembered per device`

---

### Task 4: Tips on the other screens, and the catalog coverage

**Files:**
- Modify:
  - `src/client/components/TopBand.tsx` (SCAN);
  - `src/client/components/route/RouteHeader.tsx` (STOP DONE, AUTO-ORDER, MANUAL, the method chip);
  - `src/client/components/route/StartRow.tsx` (the `START ·` text);
  - `src/client/screens/HoldScreen.tsx` (BEFORE, AFTER LOADING);
  - the Manifest view tabs, wherever CONTRACTS, PICKUPS and DROP-OFFS are rendered (find with grep).
- Test: `tests/client/helpCoverage.test.ts`. Extend `tests/client/tip.test.tsx` only if needed.

**Interfaces:**
- Consumes: `Tip`, `HELP` and `HelpId` from Task 1.

- [ ] **Step 1: Write the failing test**

  `tests/client/helpCoverage.test.ts`, test `every help text is used`:
  - read every `.tsx` under `src/client` with `node:fs`;
  - collect `help="<id>"` and `help: '<id>'` literals;
  - assert that each key of `HELP` appears.

  This test runs in jsdom, but `node:fs` is available in Vitest. If not, move the test to
  `tests/core/helpCoverage.test.ts` and import `HELP` by relative path.

- [ ] **Step 2: Run it and see it fail**

  Expected: FAIL, listing `top.scan`, `route.*`, `hold.*` and `manifest.*`.

- [ ] **Step 3: Wrap the anchors, checking each text against the code**

  - The STOP DONE tip must match what STOP DONE does today (it opens the STOP DONE panel with CONFIRM STOP and
    ADJUST SCU). Reword it if needed.
  - An entry whose control does not exist as described is removed from `HELP`, and the removal is reported.
  - Button anchors take `button`.
  - The method chip and the `START ·` text are labels.

- [ ] **Step 4: `npm test` and `npm run typecheck`**

  Expected: clean.

- [ ] **Step 5: Commit**

  `feat(ui): help on SCAN, the route controls, BEFORE / AFTER LOADING and the Manifest views`

---

## After the tasks (controller)

1. Run a whole-branch review, then one fix wave, then a scoped re-review.
2. Verify in a real browser with `npm run dev` or the built app:
   - Settings tips at 1920 px;
   - a tip at the right and bottom edges;
   - EARNINGS collapsed on one line at 800 × 1280;
   - keyboard Tab shows the tips.
3. Run `npm run dist` in the main checkout, smoke `dist/win-unpacked/BCA.exe --user-data-dir=<scratch>`, and give
   the owner both exe paths.
4. Push the branch. Merge into `main` only on the owner's OK.
