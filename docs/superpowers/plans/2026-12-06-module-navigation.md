# Module Navigation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace BCA's top band and tabs with modules (CARGO, HUD), a home screen, a 96×44 BCA key at the top-left of every view that opens a menu drawer, a Connections screen with the host tagged, more windows on the PC, and a single + CONTRACT entry (CAPTURE SCREEN / ENTER BY HAND) in place of SCAN.

**Architecture:** A pure navigation model (`src/client/nav/`) owns the view ids, each screen's remembered views (browser storage, per device) and the key's status light. The `Shell` in `App.tsx` routes on the current view and renders a view strip (key + label + the module's own controls) instead of `TopBand`; the HUD keeps its own strip with the key added at its start. The host tracks connected screens (kind and current view, reported by each client) and broadcasts them for the Connections screen; the PC window can ask the host for another Electron window.

**Tech Stack:** Electron 45, React, TypeScript, Vitest + Testing Library, Playwright CLI for the visual check.

**Spec:** `docs/superpowers/specs/2026-12-06-module-navigation-design.md` — read it whole before any task. Approved look: the design canvas page "Corner button", option 1 (https://claude.ai/artifact/1GcgQD19oc8negVuuDuD2N, copies in `docs/design/navigation/`); the owner's rule: an approved mockup is implemented identically.

## Global Constraints

- **No top band and no side rail on any view.** The only navigation drawn on a view is the BCA key at the start of the view's top strip, followed by a small dim `MODULE › VIEW` label (spec §6).
- **BCA key:** 96×44 px keycap in the HUD key style (raised plate `linear-gradient(#262d31,#14181b)`, border `#343e43`, radius 3, inset highlight and 2 px bottom shadow), left to right a three-line menu icon, the BCA wordmark (17 px, 700, 0.2em) and a 6 px status dot: green `ok`, amber `attention`, red `down` (spec §6). `aria-label="Open the BCA menu"`.
- **Menu:** drawer from the left, 330 px, dimmed backdrop; closes on backdrop, × or Esc; Esc also opens it on the PC (spec §7). Contents and order exactly as spec §7.
- **Views:** `cargo/manifest`, `cargo/route`, `cargo/hold`, `hud` (with SHIP/ON FOOT as the HUD's pinned context), `home`, `settings`, `connections`, plus the existing calibrate screens reached from Settings.
- **Per screen, never shared:** current view, start view (spec §4). Stored in browser storage on that device, every access in try/catch; storage unavailable → the app still works and opens Home.
- **Shared as today:** everything else. No screen ever changes another screen's view.
- **+ CONTRACT** replaces SCAN (spec §7a): at the right end of the CARGO strip and in place of the Manifest's current + CONTRACT; opens a chooser with CAPTURE SCREEN (today's scan: `bca.readNow()`) and ENTER BY HAND (today's `QuickFix contractId="new"`). The capture hotkey is unchanged.
- **Connections:** host row tagged HOST with "reads the game · closing BCA here stops every screen", its windows indented, then LAN screens; the current screen tagged THIS SCREEN; PAIR A SCREEN; NEW WINDOW on the host only (spec §9).
- **Renamed app:** Beskar Companion App; BCA stays the short name (already done).
- UI copy in capitals, repository content in English; touch targets ≥ 44 px.
- Do not start the Electron app; visual checks use a preview page, headless only. Tests reach this PC only.
- Each task ends with `npm run typecheck` and its tests green; the last task runs `npm test` and `npm run build`.
- Commits end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

1. **Browser storage refused or holding an unknown view id** (private window, a view removed by an update): the screen opens Home, never a blank page or a crash. Task 1.
2. **A tablet** never shows NEW WINDOW or PC-only actions, and its view choice never moves the PC's view. Tasks 5 and 6.
3. **The host goes away** while a tablet is open: the key's dot turns red, the menu still opens, the view stays. Tasks 1 and 2.
4. **Esc with a dialog open** (contract detail, NEW CONTRACT, the guide): Esc closes the dialog as today and does not open the menu. Task 2.
5. **Everything the top band did still has a home:** LOG/TELEMETRY/ship/update/off-grid/state/warnings chips, full screen, the guide, the ship shortcut to Settings › SHIP, the update RESTART banner, CONNECTION LOST. Tasks 2 and 3.

---

### Task 1: Navigation model (pure)

**Files:** Create `src/client/nav/nav.ts`, `tests/client/nav.test.ts`.

**Interfaces:**
- `export const VIEW_IDS = ['home', 'cargo/manifest', 'cargo/route', 'cargo/hold', 'hud', 'settings', 'connections'] as const; export type ViewId`
- `export const MODULES: { id: 'cargo' | 'hud'; label: string; views: { id: ViewId; label: string }[] }[]` — CARGO: MANIFEST, ROUTE, HOLD; HUD: SHIP, ON FOOT (both `hud`, distinguished by `hudContext: 'ship' | 'foot'`).
- `export interface NavMemory { current: ViewId | null; start: ViewId | null; hudContext: 'ship' | 'foot' | null; lastCargo: ViewId | null }`
- `loadNav(storage?: Storage | null): NavMemory` / `saveNav(m: NavMemory, storage?: Storage | null): void` — one key `bca.nav.v1`, JSON; any throw or unknown id → that field null.
- `initialView(m: NavMemory): ViewId` — `start` if set, else `home`.
- `viewLabel(v: ViewId, hudContext): string` — `CARGO › ROUTE`, `HUD › SHIP`, `HOME`, `SETTINGS`, `CONNECTIONS`.
- `keyLight(input: { connected: boolean; logOk: boolean | null; stateError: boolean; telemetry: FlightState | null; telemetryOn: boolean; updateReady: boolean; warnings: number; offGrid: boolean }): 'ok' | 'attention' | 'down'` — `down` when not connected, log not readable, or state not saved; `attention` when telemetry is on and not connected, an update is ready, startup warnings exist or cargo is off the grid; else `ok`.
- [ ] Tests: round trip; storage throwing on get and on set; garbage JSON; an unknown view id dropped; `initialView` cases; each `keyLight` branch. Commit `feat(nav): navigation model and per-screen memory`.

### Task 2: BCA key and menu

**Files:** Create `src/client/nav/BcaKey.tsx`, `src/client/nav/Menu.tsx`, `src/client/nav/nav.css` (imported by the components); tests `tests/client/navMenu.test.tsx`. Move the status chips from `src/client/components/TopBand.tsx` (LOG, TLM, ship, update, off-grid, state error, warnings, CONNECTION LOST) into `Menu` unchanged in behaviour (reuse `UpdateChip`, `telemetryStateText`).

**Interfaces:**
- `BcaKey({ light: 'ok' | 'attention' | 'down'; onOpen(): void })`.
- `Menu({ open: boolean; onClose(): void; current: ViewId; hudContext; onGo(v: ViewId, hudContext?: 'ship' | 'foot'): void; onFullscreen(): void; onGuide(): void; onShip(): void })` — sections and order of spec §7; current view lit; CONNECTIONS, SETTINGS, FULL SCREEN, `?`.
- Esc: a `useMenuHotkey(open, setOpen)` hook on `window` keydown that ignores the key while any `[role="dialog"]` or `dialog[open]` element is in the document (Review Focus 4).
- [ ] Tests: key renders the icon, wordmark, dot class per light, 96×44 inline size; menu lists items in order and lights the current one; backdrop, × and Esc close; Esc opens when closed; Esc does nothing to the menu while a role=dialog exists; chips render from a fake snapshot exactly as TopBand did (port TopBand's chip tests). Commit `feat(nav): the BCA key and the menu`.

### Task 3: Shell without the top band

**Files:** Modify `src/client/App.tsx`, `src/client/screens/FlightScreen.tsx` (strip starts with the key; HUD context pin from the shell), `src/client/screens/SettingsScreen.tsx`/`CalibrateScreen.tsx`/`HoloCalibrateScreen.tsx` (strip), `src/client/theme.css` (remove top-band rules no longer used); create `src/client/nav/ViewStrip.tsx` (key + dim label + children slot, same look as the HUD strip). Delete `src/client/components/TopBand.tsx` and its test once nothing uses them; update every test that clicked tabs or SCAN (grep `getByRole('button', { name: 'MANIFEST' })`, `SCAN`, `top-band`, `TopBand`).

**Interfaces:**
- `Shell` state: `view: ViewId`, `hudContext`, `menuOpen`; starts from `initialView(loadNav())`; every change saves. Guide `GO` targets map to views (`settings` section focus unchanged); the ship chip in the menu opens Settings › SHIP.
- `FlightScreen` gains `navKey: React.ReactNode` (rendered first in its strip, followed by the dim `HUD › SHIP|ON FOOT` label) and `context`/`onContext` control from the shell, so the menu's SHIP/ON FOOT and the strip buttons are one state (spec §7). Keep `pin` behaviour.
- Banners (update, read, auto-add, freight, errors, notices) stay above the view as today.
- [ ] Tests: app opens Home with empty storage; opens the stored start view; the menu reaches every view; HUD SHIP/ON FOOT from the menu pins like the strip; no element with class `top-band` remains; the update banner, read banner and CONNECTION LOST still show (Review Focus 5). Commit `feat(nav): views replace the top band`.

### Task 4: CARGO strip and + CONTRACT

**Files:** Create `src/client/nav/CargoStrip.tsx`, `src/client/components/AddContract.tsx`; modify `ManifestScreen.tsx` (its bottom + CONTRACT opens the same chooser), `RouteScreen.tsx`/`HoldScreen.tsx`/`ManifestScreen.tsx` headers if they duplicate NEXT STOP (keep their own content; the strip only summarises), tests `tests/client/cargoStrip.test.tsx`.

**Interfaces:**
- `CargoStrip({ view; onGo })`: key, `CARGO › <VIEW>`, NEXT STOP name with `PICK n (SCU) · DROP n (SCU)` as `RouteHeader` computes them, MANIFEST/ROUTE/HOLD segmented (`aria-pressed`), `+ CONTRACT` at the right.
- `AddContract({ onClose })`: a small dialog with CAPTURE SCREEN (calls the shell's existing `scan()`; shows READING… while it runs; its error banner as today) and ENTER BY HAND (opens `QuickFix contractId="new"`).
- [ ] Tests: strip shows next stop and pick/drop; segmented switches views; + CONTRACT → CAPTURE SCREEN calls `readNow` once; ENTER BY HAND opens NEW CONTRACT; the Manifest's button opens the same chooser; no SCAN button anywhere. Commit `feat(cargo): + CONTRACT replaces SCAN`.

### Task 5: Home

**Files:** Create `src/client/screens/HomeScreen.tsx`; tests `tests/client/home.test.tsx`.

**Interfaces:**
- Strip: key + HOME. Cards per spec §8: CARGO (chips MANIFEST/ROUTE/HOLD, "last here"), HUD (chips SHIP/ON FOOT, "last here"), SETTINGS; LATER row with MARKET, CRAFTING dashed and inert. HUD opens a picker (SHIP / ON FOOT) with a back button. Checkbox OPEN THIS AT START ON THIS SCREEN (on by default) sets `start` when a view is opened from Home.
- SET UP card first, on the PC only, while the existing first-run conditions hold (reuse `shouldAutoOpen`/guide model conditions: no log found or the guide not yet shown); it opens the existing getting-started guide.
- Look: the approved Launcher v1 home (canvas page "Launcher v1", Main artboard), cards in a row of three at 1280 wide, wrapping when narrower.
- [ ] Tests: cards and LATER present; CARGO opens its last view; HUD picker opens `hud` with the chosen context; checkbox off → start unchanged; SET UP only on the PC and only under first-run conditions. Commit `feat(nav): home`.

### Task 6: Connections and more windows

**Files:** Modify `src/shared/protocol.ts`, `src/main/server.ts`, `src/main/index.ts`, `src/client/connection.ts`; create `src/client/screens/ConnectionsScreen.tsx`; tests `tests/main/server.connections.test.ts`, `tests/client/connections.test.tsx`.

**Interfaces:**
- `ClientMsg { type: 'screen.view'; requestId; kind: 'window' | 'tablet' | 'phone' | 'browser'; view: string }` — sent on open and on every view change (kind from the client: PC window if `local`, else from the user agent: tablet/phone/browser). Validated: view must be a `VIEW_IDS` member, else ignored.
- `ServerMsg { type: 'connections'; screens: { id: string; host: boolean; kind; view: string | null; you: boolean }[] }` — broadcast on connect, disconnect and view change; `you` set per recipient; `host` true for local sockets.
- `ClientMsg { type: 'window.open'; requestId }` — local only (refused from the LAN with a constant error); main opens another window on the same URL (`openMainWindow`-style, without replacing `mainWindow`).
- Connections screen per spec §9: host group (HOST tag, the line, WINDOW 1..n indented with their views), LAN screens (TABLET/PHONE/BROWSER n), THIS SCREEN tag, PAIR A SCREEN (opens Settings at the pairing section, as today's flow), NEW WINDOW on the host only.
- [ ] Tests: server lists two sockets with views, updates on change, drops on close, marks `you` and `host`; LAN `window.open` refused; client sends `screen.view` on change; screen renders the grouping and hides NEW WINDOW on a LAN client. Commit `feat(nav): connections and more windows`.

### Task 7: Preview, visual check, docs

**Files:** Extend `scripts/flight-preview/` (or add `scripts/app-preview/`) to render the whole `Shell` with the fake `BcaApi` and query `view=`, `menu=open`, `local=0|1`; README (navigation section: home, the BCA key, menu, connections, new windows, + CONTRACT); spec §-status "built, awaiting the owner's approval".
- [ ] Screenshots, headless only, 1280×800 and 800×1280: Home, CARGO › ROUTE, HUD › SHIP with the menu closed and open, Connections on the PC and on a tablet, the + CONTRACT chooser. Compare with the approved canvas artboards (Launcher v1 home, Corner button option 1, NavConnections) and fix differences. Save under `.superpowers/sdd/2026-12-06-module-navigation/shots/`.
- [ ] `npm test`, `npm run typecheck`, `npm run build`. Commit `docs(nav): navigation in the README and spec`.
