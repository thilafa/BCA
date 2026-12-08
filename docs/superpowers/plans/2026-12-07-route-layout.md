# Route Layout (Fixed Cockpit) + Crash Log Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give the Route screen three fixed zones that never move or leave blank space, and give BCA a small on-disk crash log so the next unexplained close can be diagnosed.

**Architecture:** `RouteScreen` always renders the header, the map zone and the side column. Every variable message (banners, STOP DONE panel, log notes) renders inside an absolutely positioned stack over the map zone. A new `src/main/crashLog.ts` appends process/renderer/GPU failures to `userData/logs/main.log`, and Electron's `crashReporter` keeps minidumps locally.

**Tech Stack:** React 19, TypeScript, plain CSS (`src/client/theme.css`), Vitest + Testing Library, Electron 45 main process.

**Spec:** `docs/superpowers/specs/2026-12-07-route-layout-design.md` (Route). The crash log (Task 1) is an owner request from 2026-12-07 with no spec: the installed 0.3.14 went white after the window came back from the background, froze the PC for a few seconds, then closed. Windows logged no crash and BCA keeps no log.

## Global Constraints

- All UI copy and code are in English. Missing values show `—`, never `?`.
- Touch targets stay ≥ 56 px (`--control-h` / `.touch-target`).
- Colors: cyan for actions and the next stop, amber for uncertain values, red for errors, magenta only for the route line.
- Side column width: 400 px at ≥ 1101 px wide, 340 px from 900 to 1100 px.
- Breakpoints stay as they are: short viewport `max-height: 820px`, narrow `max-width: 1100px`, portrait `max-width: 899px`.
- The crash log never records API keys, tokens, player identifiers or contract content. It records only event names, reasons, exit codes, process types, timestamps and the app version.
- The crash log never sends anything over the network: `crashReporter.start({ uploadToServer: false })`.
- Commit author email is the GitHub noreply address. Commit messages end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

1. **STOP DONE open at 1280×690.** CONFIRM / CANCEL must stay visible inside the panel. Test (Task 3): the panel has the sticky action row class, and the CSS rule is `position: sticky; bottom: 0`.
2. **A map drag that starts under an empty part of the message stack** must reach the canvas. Test (Task 3): `.route-messages` has `pointer-events: none` and its children have `pointer-events: auto`.
3. **The first contract arriving with the screen open** must not move the side column or the timeline. Test (Task 2): rerender from zero stops to two stops; the same `.route-side` element and the same `.hold-timeline` element stay mounted.
4. **The crash log growing without bound.** Test (Task 1): once the file is past 512 KB it rotates to `main.old.log`, keeping one previous file.
5. **A failure inside the logger** (disk full, read-only dir) must never crash BCA. Test (Task 1): when `append` throws, `log()` does not throw.

---

### Task 1: Crash log in the main process

**Files:**
- Create: `src/main/crashLog.ts`
- Modify: `src/main/index.ts` (install at the top of `main()`, right after `await app.whenReady()`; register each window's `webContents` in `createWindow`)
- Test: `tests/main/crashLog.test.ts`

**Interfaces:**
- Produces:
  - `createCrashLog(deps: { dir: string; version: string; now?: () => Date; fs?: CrashLogFs }): CrashLog`
  - `interface CrashLogFs { appendFileSync(p: string, s: string): void; statSync(p: string): { size: number }; renameSync(a: string, b: string): void; mkdirSync(p: string, o: { recursive: true }): void }`
  - `interface CrashLog { log(event: string, detail?: Record<string, string | number | boolean | null>): void; watchApp(app: Pick<Electron.App, 'on'>): void; watchProcess(proc: Pick<NodeJS.Process, 'on'>): void; watchContents(name: string, wc: Pick<Electron.WebContents, 'on'>): void }`
  - `MAX_LOG_BYTES = 512 * 1024`

- [ ] **Step 1: Write the failing tests** in `tests/main/crashLog.test.ts`, using a fake `CrashLogFs` (an in-memory map) and a fake emitter (`node:events` `EventEmitter`):
  - `writes one line per event: ISO time, version, event, detail as JSON`: `log('start', { pid: 1 })` produces a line matching `/^2026-12-07T23:04:10\.000Z 0\.3\.14 start \{"pid":1\}\n$/`, with a fixed `now`.
  - `rotates past 512 KB to main.old.log, one previous file kept`: when `statSync` reports `MAX_LOG_BYTES + 1`, `renameSync('…/main.log', '…/main.old.log')` is called before the append.
  - `never throws when the disk fails`: when `appendFileSync` throws, `log()` does not throw.
  - `watchApp records child-process-gone with type, reason, exitCode, name`: emit `('child-process-gone', {}, { type: 'GPU', reason: 'crashed', exitCode: -1073741819, name: 'GPU' })` and the last line contains `child-process-gone` and `"type":"GPU","reason":"crashed","exitCode":-1073741819`.
  - `watchContents records render-process-gone with the window name`: `watchContents('main', wc)`, then emit `('render-process-gone', {}, { reason: 'oom', exitCode: 1 })`. The line contains `render-process-gone` and `"window":"main","reason":"oom"`. Also `'unresponsive'` and `'responsive'` are logged as `window-unresponsive` / `window-responsive` with the window name.
  - `watchProcess records uncaughtException and unhandledRejection by message only (no stack values beyond the first line)`: emit `('uncaughtException', new Error('boom\nsecond'))`; the line contains `"message":"boom"`.
  - `watchApp records quit`: `('will-quit')` produces a `quit` line.
- [ ] **Step 2: Run** `npx vitest run tests/main/crashLog.test.ts`. Expected: FAIL (module not found).
- [ ] **Step 3: Implement `src/main/crashLog.ts`.** Every `log` call runs in try/catch and swallows errors. Create the directory once, lazily. Exception messages are cut to their first line and 300 characters.
- [ ] **Step 4: Wire it in `src/main/index.ts`:**
  - after `app.whenReady()`, create the log with `dir = join(userData, 'logs')` and `version = app.getVersion()`;
  - call `crashReporter.start({ uploadToServer: false })` before `app.whenReady()`, at module top level inside the single-instance branch; dumps go to Electron's default `crashDumps` path;
  - then `watchApp(app)`, `watchProcess(process)` and `log('start', { pid: process.pid })`;
  - `createWindow` gets an optional `onContents?: (wc) => void`; the main window registers as `'main'`, extra windows as `'window-<slot>'`, the overlay window (`src/main/overlay/window.ts`) as `'overlay'` if it takes a hook without restructuring, otherwise skip it;
  - the existing `logError` also appends `log('error', { what, message })` when the crash log exists.
- [ ] **Step 5: Run** `npx vitest run tests/main/crashLog.test.ts` and `npm run typecheck`. Expected: PASS, no type errors.
- [ ] **Step 6: Commit** `feat(main): crash log in userData/logs and local crash dumps`.

### Task 2: Fixed zones: always-present body, side column, empty state, timeline

**Files:**
- Modify: `src/client/screens/RouteScreen.tsx`, `src/client/components/route/HoldTimeline.tsx`, `src/client/App.tsx` (pass `onAddContract={openAddContract}` to `RouteScreen`), `src/client/theme.css` (Route section around `.route-body` / `.route-side` / `.hold-timeline`)
- Test: `tests/client/RouteScreen.test.tsx`, `tests/client/HoldTimeline.test.tsx`, `tests/client/RouteScreen.map.test.tsx` (the done list no longer moves to a placeholder: update the line 172 case so it stays in `.route-side`)

**Interfaces:**
- Produces:
  - `RouteScreenProps.onAddContract?: () => void`
  - `HoldTimelineProps` unchanged. With `stops.length === 0` it renders 4 `li.hold-bar.placeholder` elements (`data-testid="hold-bar-placeholder"`, no fill). With `capacity === null` it renders `<p className="label amber hold-noship">NO SHIP SELECTED</p>` instead of the `<ol>`, inside the same section.
  - DOM contract used by Tasks 3 and 4: `.route-screen > header.route-header`, `.route-screen > .route-body > .route-map-zone.panel` (holds the map or the placeholder) and `.route-body > .route-side` (holds `.stop-scroll` and then `.hold-timeline`). The map zone has `position: relative` (Task 3 anchors the stack there).

- [ ] **Step 1: Write the failing tests:**
  - `RouteScreen: renders the side column, the START row and the timeline with zero stops`: with an empty plan, `container.querySelector('.route-side')` exists, the START row is inside it, `screen.getAllByTestId('hold-bar-placeholder')` has length 4, and no `.placeholder` panel sits outside `.route-body`.
  - `RouteScreen: empty state inside the side column offers + CONTRACT`: `within(side).getByRole('button', { name: '+ CONTRACT' })`; clicking it calls `onAddContract` once; the side column has text `NO ACTIVE CONTRACTS` and `ACCEPT A CONTRACT IN GAME, OR`.
  - `RouteScreen: map zone shows NO POSITION YET when there are no stops and no known position` (currentLocation null).
  - `RouteScreen: the side column and timeline stay mounted when the first contract arrives` (Review Focus 3): render empty, keep references to `.route-side` and `.hold-timeline`, rerender with `planView()` (2 stops), and assert the same nodes are still `isConnected` and contained in the container.
  - `HoldTimeline: NO SHIP SELECTED replaces the bars inside the section`: with `capacity: null`, there is no `ol` and the `p.hold-noship` is inside `section[aria-label="Hold timeline"]`.
- [ ] **Step 2: Run** `npx vitest run tests/client/RouteScreen.test.tsx tests/client/HoldTimeline.test.tsx`. Expected: the new cases FAIL.
- [ ] **Step 3: Implement.**
  - `RouteScreen`: always render `.route-body`, holding the map zone (`RouteMap`, `SystemChart`, or `<p className="label map-empty">NO POSITION YET</p>` where `showChart` is false today) and `.route-side`.
  - `.route-side` holds `.stop-scroll` (DoneStops, StartRow, then StopList or the empty block `.route-empty`) and then `HoldTimeline`.
  - Delete the old `plan.stops.length === 0` placeholder panel.
  - CSS:
    - `.route-body { grid-template-columns: minmax(0, 1fr) 400px; }`, and 340 px in the `max-width: 1100px` block;
    - the portrait block keeps its rows (`minmax(220px, 32vh) minmax(0, 1fr)`);
    - `.hold-timeline` has a fixed block size: `height: calc(var(--hold-bar-h) + 44px)` and `flex: none`;
    - `.hold-bar.placeholder .hold-track` is dashed in `var(--hairline)`;
    - `.map-empty` is centred and muted.
- [ ] **Step 4: Run** `npx vitest run tests/client` and `npm run typecheck`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(route): fixed zones: side column, timeline and empty state always present`.

### Task 3: Message stack over the map; fixed header

**Files:**
- Create: `src/client/components/route/RouteMessages.tsx`
- Modify: `src/client/components/route/RouteHeader.tsx` (split out the warnings; drop `LogHintLines` and log notes from the header), `src/client/screens/RouteScreen.tsx`, `src/client/components/route/StopDonePanel.tsx` (action row class only), `src/client/theme.css`
- Test: `tests/client/RouteScreen.test.tsx`, `tests/client/stopDonePanel.test.tsx`, `tests/client/routeLayout.test.ts`

**Interfaces:**
- Consumes: Task 2's `.route-map-zone` (with `position: relative`).
- Produces:
  - `RouteWarnings({ plan, manual }: { plan: PlanView; manual: boolean })`, exported from `RouteHeader.tsx`: the OFF-GRID and overflow banners with their existing `useDismissed('route-header', …)` behaviour.
  - `RouteMessages({ children }: { children: React.ReactNode })`: renders `<div className="route-messages" aria-live="polite">{children}</div>`, or nothing when it has no children.
  - `RouteHeader` props: `logHints`, `onConfirmHint` and `logNotes` are removed. The header root no longer gets `has-log`.
  - `StopDonePanel`: the actions container gets the extra class `stop-done-actions sticky-actions`. The ADJUST view's CONFIRM / CANCEL row gets the same class.

- [ ] **Step 1: Write the failing tests:**
  - `RouteScreen: banners render inside the message stack, not around the header`: with an unrouted objective (existing fixture from the NOT ROUTED test), the `role="alert"` element is inside `.route-map-zone .route-messages`.
  - `RouteScreen: STOP DONE opens inside the message stack, first`: click STOP DONE; `getByRole('dialog', { name: 'STOP DONE' })` is the first child of `.route-messages`.
  - `RouteScreen: header has no GAME LOG lines or log notes`: with a log hint fixture (use the one that already drives `LogHintLines` in `RouteScreen.test.tsx`), `within(getByRole('banner')).queryByText(/GAME LOG/)` is null, while the next stop card in `.route-side` still shows it.
  - `routeLayout: message stack lets the map take pointer events` (Review Focus 2): `rule(css, '.route-messages')['pointer-events'] === 'none'` and `rule(css, '.route-messages > *')['pointer-events'] === 'auto'`; `position` is `absolute`.
  - `routeLayout: STOP DONE action row is sticky` (Review Focus 1): `rule(css, '.stop-done-panel .sticky-actions')` has `position: sticky` and `bottom: 0`.
  - `routeLayout: the header never wraps on wide screens`: `merged('.route-header')['flex-wrap'] === 'nowrap'`.
  - Update the existing `routeLayout.test.ts` and `RouteScreen*.test.tsx` cases that assert the old flow (`has-log`, banners as siblings) to the new structure. Keep their intent.
- [ ] **Step 2: Run** `npx vitest run tests/client/RouteScreen.test.tsx tests/client/routeLayout.test.ts tests/client/stopDonePanel.test.tsx`. Expected: the new cases FAIL.
- [ ] **Step 3: Implement.**
  - Stack order inside `RouteMessages`: StopDonePanel, ErrorBanner, RouteWarnings, NOT ROUTED, log notes (`<div className="log-notes">` as today), recalculation notice.
  - CSS:
    - `.route-messages { position: absolute; top: 12px; left: 12px; width: min(560px, calc(100% - 340px)); max-height: 60%; overflow-y: auto; display: grid; gap: 8px; pointer-events: none; z-index: 5 }`. The 340 px keeps the system tabs clear; adjust it after measuring `.map-controls-top` in the browser.
    - `.route-messages > * { pointer-events: auto }`.
    - When the stack holds the STOP DONE panel: `.route-messages:has(.stop-done-panel) { max-height: calc(100% - 24px) }`, the panel's `max-height: none`, and the action row sticky.
    - `.route-header { flex-wrap: nowrap }` at every width ≥ 900, with the existing short-viewport give-way rules (FROM, then chips, then the name) applied at all heights ≥ 900 px wide. `.next-name` gets `white-space: nowrap; overflow: hidden; text-overflow: ellipsis`.
  - Remove `.route-fixed > .banner` and `.route-header.has-log` rules that no longer apply.
  - The map's place card: when `.route-messages` is non-empty, the card anchor uses `data-side='right'`, or measure it in the browser and record the rule in the ledger.
- [ ] **Step 4: Run** `npx vitest run tests/client` and `npm run typecheck`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(route): messages and STOP DONE over the map; one-row header`.

### Task 4: Portrait and short viewports

**Files:**
- Modify: `src/client/theme.css` (the `max-width: 899px` and `max-height: 820px` blocks), `src/client/screens/RouteScreen.tsx` (backdrop element only)
- Test: `tests/client/routeLayout.test.ts`, `tests/client/RouteScreen.test.tsx`

**Interfaces:**
- Consumes: `.route-messages` and `.stop-done-panel` from Task 3.
- Produces: `<div className="route-sheet-backdrop" />`, rendered as a sibling just before `.route-body`'s message stack only while STOP DONE is open. It is hidden (`display: none`) above 899 px.

- [ ] **Step 1: Write the failing tests:**
  - `routeLayout: below 900 px STOP DONE is a sheet over the body`: in `media('(max-width: 899px)')`, `.route-messages:has(.stop-done-panel)` is `position: fixed` (or `absolute` against `.route-body` with `inset: 0`). Pick one and assert it. Also assert `.route-sheet-backdrop` is displayed there with a dimming background.
  - `routeLayout: the portrait header keeps two fixed rows`: `.route-header` in the 899 block has `flex-wrap: wrap`, and `.next-stop` has `flex-basis: 100%` and `flex-wrap: nowrap`.
  - `RouteScreen: the backdrop exists only while STOP DONE is open`.
- [ ] **Step 2: Run** them. Expected: FAIL.
- [ ] **Step 3: Implement** the CSS. The backdrop blocks taps underneath. CANCEL / CONFIRM close the sheet as before; no new close path.
- [ ] **Step 4: Run** `npm test` and `npm run typecheck`. Expected: all pass.
- [ ] **Step 5: Commit** `feat(route): portrait STOP DONE sheet; fixed header rows on small screens`.

### Controller verification (not a subagent task)

- Build `npm run dist:dir`. Smoke `dist/win-unpacked/BCA.exe --user-data-dir=<scratch>` on port 4799 (set `"port":4799` in the scratch `settings.json` first).
- Seed contracts over `ws://127.0.0.1:4799/ws`.
- In Electron / iframe viewports 1920×1000, 1280×690 and 800×1280, capture: empty, 1 stop, 10+ stops, with NOT ROUTED, and with STOP DONE open. Compare the rectangles of `.route-header`, `.route-map-zone` and `.route-side` across states. They must be identical.
- Check that `<scratch>/logs/main.log` has a `start` line after launch and a `quit` line after closing.
