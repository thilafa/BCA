# First-run guide Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A GETTING STARTED dialog that opens by itself on a fresh install's first open, ticks its four setup steps from live state, explains the run loop, and is reopened by a "?" in the top band; plus "tablet" removed from all user-visible copy.

**Architecture:** A pure model (`guideModel.ts`) computes the steps and the auto-open rule from the snapshot the client already has; `GuideDialog.tsx` renders it as a portal modal; `App.tsx` owns open state, the one-time auto-open and GO navigation; a `guide.shown` flag in the PC's `settings.json` remembers the first open for every client.

**Tech Stack:** Electron 45, React 19, TypeScript, Vitest + Testing Library.

**Spec:** `docs/superpowers/specs/2026-11-29-first-run-guide-design.md` (read it first; it holds every copy string).

## Global Constraints

- All code, comments, docs and UI copy in English. UI copy is UPPERCASE in labels/buttons, as elsewhere in BCA.
- No user-visible "tablet", and no device or browser names (Fire, Silk, Android, Chrome, iPad, iPhone, Safari) in user-visible copy. Code identifiers, code comments and `docs/superpowers/**`, `docs/research/**`, `docs/design/**` are untouched.
- Touch targets ≥ 56 px (`--touch` / `--control-h`); the top band never wraps (Polish 5) at 800 px wide.
- Help catalog rule: every `HELP` id is used (`tests/core/helpCoverage.test.ts`, matches `help="id"` and `help: 'id'`).
- `guideShown` is not a PC-only setting: it must not appear in `localOnlyError` (`src/main/server.ts`).
- Commit author is the configured GitHub noreply address; every commit ends with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Never run `npm run dist` in this worktree; never bind 127.0.0.1:4787 with a test instance (use port 4799).
- Run `npm test` and `npm run typecheck` before each commit; both clean.

## Review Focus

1. An existing 0.3.0 user (ship, contracts or history; `settings.json` without `guide`) opens 0.4 → the guide never opens by itself. (Task 4 test `does not open for a used install`.)
2. The state becomes fresh later in the same page load (ship cleared, contracts archived) → it does not open: the auto-open decision is taken once, on the first snapshot that has both state and settings. (Task 4 test `decides once per page load`.)
3. `{ guideShown: true }` from a LAN (non-loopback) client is accepted; `guideShown: false` or a non-boolean is rejected. (Task 2 tests.)
4. The auto-open `updateSettings` rejects (connection lost) → the dialog still shows and nothing throws. (Task 4 test `opens even when saving the flag fails`.)
5. GO to a Settings section while Settings is already open → the section still scrolls into view (a counter, like the ship chip). (Task 4 test `GO scrolls the section again when Settings is open`.)

---

### Task 1: "Tablet" out of the user-visible copy

**Files:**
- Modify: `src/client/screens/SettingsScreen.tsx` (LanSection, ~lines 372–479), `src/client/help/helpText.ts` (`lan.section`, `lan.https`, `lan.port`, `reader.key`), `src/shared/protocol.ts:151-152`, `src/main/pairingPage.ts:37`, `src/main/setupPage.ts` (page body + the two doc-path comments), `docs/RELEASING.md:83`
- Move: `docs/TABLET-SETUP.md` → `docs/SECOND-SCREEN-SETUP.md` (`git mv`, then reword)
- Test: `tests/client/secondScreenCopy.test.tsx` (new), plus existing tests whose string assertions change (grep `tests/` for `TABLET`)

**Interfaces:**
- Produces: the Settings LAN section has `aria-label="SECOND SCREEN"` (Task 4 scrolls to it by that label).

- [ ] **Step 1: Write the failing test** `tests/client/secondScreenCopy.test.tsx`:
  - `Settings second-screen section names no tablet`: render `SettingsScreen` (mock `useBca` as `tests/client/SettingsScreen.test.tsx` does) with `lanEnabled: true`, a LAN url, `local: true`, and `status.lanHttps = { state: 'on', setupUrl: 'http://192.168.1.2:4787/setup', setupQr: 'data:x', caName: 'BCA Local CA (1)', caFingerprint: 'AB', caReplaced: true, caExpiresSoon: true, reason: null }` (match the real `LanHttpsStatus` fields); assert `screen.getByRole('region', { name: 'SECOND SCREEN' })` exists, `screen.getByText('DEVICE SETUP')` exists, and `document.body.textContent` does not match `/tablet/i`.
  - `help catalog names no tablet`: `Object.values(HELP)` joined title+body+meta does not match `/tablet/i`; `HELP['lan.section'].title === 'SECOND SCREEN'`.
  - `setup and pairing pages name no device`: the HTML from `setupPage.ts`'s exported page function and `pairingPage.ts`'s does not match `/tablet|ipad|iphone|fire|silk|android|chrome|safari/i`, and the setup page contains `Settings › Second screen`.
- [ ] **Step 2: Run it** — `npx vitest run tests/client/secondScreenCopy.test.tsx` — expected FAIL (strings still say TABLET).
- [ ] **Step 3: Change the copy** exactly as the spec §6 table says. New strings:
  - Section title/aria-label `SECOND SCREEN`; pairing line `ENTER THE PAIRING CODE ON THE OTHER DEVICE, OR SCAN THE QR CODE`; sub-section `DEVICE SETUP` (title and aria-label), `INSTALL ON EACH DEVICE ONCE · SCAN, DOWNLOAD THE CERTIFICATE, FOLLOW THE STEPS`, `COMPARE THIS NAME AND FINGERPRINT WITH THE CERTIFICATE ON EACH DEVICE`, QR alt `Device setup QR code`; `HTTPS UNAVAILABLE — DEVICES USE HTTP`.
  - `CA_REPLACED_NOTICE = 'NEW DEVICE CERTIFICATE — INSTALL IT AGAIN ON EACH DEVICE'`; `CA_EXPIRES_SOON_NOTICE = 'DEVICE CERTIFICATE EXPIRES SOON — AFTER THAT BCA MAKES A NEW ONE TO INSTALL ON EACH DEVICE'`.
  - Help: `lan.section` → title `SECOND SCREEN`, body `Lets any device with a browser on your home network open BCA as a second screen.`; `lan.https` body `Encrypts the connection to other devices. Each device installs BCA's certificate once, from DEVICE SETUP. If anything fails, devices fall back to plain HTTP.`; `lan.port` body `The network port other devices connect to. Change it only if another program already uses it.`; `reader.key` `… never shown again and never sent to other devices. …`.
  - Pairing page hint: `THE CODE IS ON THE PC UNDER SETTINGS › SECOND SCREEN. YOU ENTER IT ONCE ON EACH DEVICE.`
  - Setup page: `<title>BCA second screen setup</title>`, `<h1>BCA SECOND SCREEN SETUP</h1>`, intro `BCA runs on your PC. Install its certificate on this device once, so it connects to BCA securely.` (the "only works on your home network" sentence stays), check line `Check that BCA on the PC (Settings › Second screen) shows the same name and fingerprint, and that this device shows them when you install it.` The three per-device sections become one `<h2>Install the certificate</h2>` with: 1. Download the certificate. 2. In this device's settings, install it as a CA certificate (usually under Security, Certificates or Credentials). 3. If the device asks, turn on full trust for it. Add under the download button: `If the download does not start, <a href="/ca.crt">open the certificate</a>.` Last line: `Then pair this device with the pairing code or the QR code in BCA on the PC (Settings › Second screen).`
  - `docs/SECOND-SCREEN-SETUP.md`: same wording rules; per-device sections folded into the generic steps; troubleshooting kept, device names removed. `docs/RELEASING.md`: `Reload any second-screen devices after upgrading, …`.
- [ ] **Step 4: Update existing tests** whose assertions name the old strings (`grep -rn "TABLET\|Tablet" tests`); test names/comments may keep "tablet" (code, not copy).
- [ ] **Step 5: Run** `npm test` and `npm run typecheck` — expected all pass.
- [ ] **Step 6: Commit** — `git commit -m "copy: second screen instead of tablet in user-visible text"`

---

### Task 2: `guide.shown` setting, end to end

**Files:**
- Modify: `src/main/settings.ts` (`Settings.guide`, `DEFAULT_SETTINGS`, `createDefaultSettings`, `merge`), `src/main/settingsController.ts` (`apply`), `src/main/server.ts` (`SETTINGS_KEYS`, `checkPatch`, `toPublic`), `src/shared/protocol.ts` (`PublicSettings.guideShown`, `SettingsPatch.guideShown`)
- Modify: client test fixtures that build a `PublicSettings` literal (`grep -rln "logConfirm: 'ask'" tests`) — add `guideShown: false`
- Test: `tests/main/settings.guide.test.ts` (new); LAN-client case in `tests/main/server.test.ts` (follow how it already tests a `localOnlyError` from a LAN socket)

**Interfaces:**
- Produces: `Settings.guide: { shown: boolean }` (default `{ shown: false }`); `PublicSettings.guideShown: boolean` (required); `SettingsPatch.guideShown?: true`; client sends `updateSettings({ guideShown: true })`.

- [ ] **Step 1: Write the failing tests** `tests/main/settings.guide.test.ts` (pattern: `tests/main/settings.logConfirm.test.ts`):
  - `defaults to not shown`: `createDefaultSettings().guide` equals `{ shown: false }`; `loadSettings(<missing>).guide.shown === false`.
  - `keeps a saved true and reads anything else as false`: file `{ guide: { shown: true }, lan: {token:'t',code:'123456'} }` → `true`; `{ guide: { shown: 'yes' } }` → `false`; `{ guide: 3 }` → `false`.
  - `a patch saves it`: `controller.apply({ guideShown: true })` → `controller.settings.guide.shown === true`, `save` called with `guide: { shown: true }`, `restartLog` and `restartServer` not called.
  - In `server.test.ts`: a LAN (non-loopback) socket's `settings.update` with `{ guideShown: true }` acks `ok: true`; `{ guideShown: false }` and `{ guideShown: 'yes' }` ack `ok: false` with error `guideShown must be true`; the snapshot's `settings.guideShown` is `true` afterwards.
- [ ] **Step 2: Run them** — expected FAIL.
- [ ] **Step 3: Implement.** `merge`: `guide: { shown: isObject(raw.guide) && raw.guide.shown === true }`. `checkPatch`: `'guideShown'` in `SETTINGS_KEYS`; value must be `true`, else `{ error: 'guideShown must be true' }`. Controller: `guideShown` sets `guide: { shown: true }` and counts as `changed` (saved, nothing restarted). `toPublic`: `guideShown: s.guide.shown`. Not added to `localOnlyError`.
- [ ] **Step 4: Add `guideShown: false`** to every client fixture `PublicSettings` literal; `npm run typecheck` clean.
- [ ] **Step 5: Run** `npm test` — expected all pass.
- [ ] **Step 6: Commit** — `feat(settings): guide.shown flag for the first-run guide`

---

### Task 3: Guide model and copy

**Files:**
- Create: `src/client/guide/guideModel.ts`, `src/client/guide/guideText.ts`
- Test: `tests/client/guideModel.test.ts`

**Interfaces:**
- Consumes: `PublicSettings.guideShown` (Task 2); `AppState` (`@core/model/types`); `LogStatus` (`@shared/protocol`).
- Produces:
  ```ts
  export type GuideStepId = 'ship' | 'log' | 'scan' | 'contract'
  export type SettingsSection = 'SHIP' | 'LOG' | 'CAPTURE' | 'SECOND SCREEN'
  export type GuideTarget = { screen: 'manifest' } | { screen: 'settings'; section: SettingsSection }
  export interface GuideStep { id: GuideStepId; done: boolean; value: string | null; pcOnly: boolean; target: GuideTarget }
  export function guideSteps(state: AppState, settings: PublicSettings, log: LogStatus | null | undefined): GuideStep[]
  export function isFresh(state: AppState): boolean
  export function shouldAutoOpen(state: AppState | null, settings: PublicSettings | null): boolean
  // guideText.ts
  export const GUIDE: { title; intro; setUp; howRunWorks; done(n: number, of: number): string; allSet; close; go; back; onThePc; steps: Record<GuideStepId, { title: string; text(hotkey: string): string }> }
  export type ExplainerId = 'route' | 'hold' | 'manifest' | 'second'
  export const EXPLAINERS: Record<ExplainerId, { title: string; intro: string; steps?: string[]; terms: { help: HelpId }[]; go?: GuideTarget }>
  ```
- [ ] **Step 1: Write the failing tests** `tests/client/guideModel.test.ts`:
  - steps in order `['ship','log','scan','contract']`; `pcOnly` is `[false,true,true,false]`; targets `SHIP`, `LOG`, `CAPTURE`, `{screen:'manifest'}`.
  - ship: done iff `state.shipName !== null`, `value` the ship name else `null`.
  - log: done iff `log?.connected === true`, `value` `settings.channel` when done.
  - scan: done iff `settings.capture.crop !== null`.
  - contract: done iff `Object.keys(state.contracts).length > 0 || state.history.length > 0`.
  - `isFresh(emptyState())` true; false with a ship, with one contract, or with one history run.
  - `shouldAutoOpen`: false for `null` state or settings; false when `guideShown`; true for fresh + not shown; false for not fresh.
  - `GUIDE.done(2, 4) === '2 OF 4 DONE'`; `GUIDE.steps.contract.text('Ctrl+Shift+F9')` contains `Ctrl+Shift+F9`; every `EXPLAINERS[*].terms[*].help` is a key of `HELP`; the joined copy of `GUIDE` and `EXPLAINERS` does not match `/tablet|optional/i`.
- [ ] **Step 2: Run** — expected FAIL (modules missing).
- [ ] **Step 3: Implement** both files. Copy is exactly the spec's: intro (§4.1), step titles and texts (§4.2 table; `contract` text interpolates the hotkey), explainer intros, terms and SECOND SCREEN steps (§4.3). Labels: `GETTING STARTED`, `SET UP`, `HOW A RUN WORKS`, `ALL SET`, `CLOSE`, `GO ›`, `BACK`, `DO THIS ON THE PC`. Explainer card titles: `ROUTE`, `HOLD`, `MANIFEST`, `SECOND SCREEN`; `second.go = { screen: 'settings', section: 'SECOND SCREEN' }`. Terms are written as `{ help: 'route.start' }` objects so the help-coverage test sees them.
- [ ] **Step 4: Run** the test, then `npm test`, `npm run typecheck` — expected pass.
- [ ] **Step 5: Commit** — `feat(guide): getting-started model and copy`

---

### Task 4: Guide dialog, "?" button, auto-open and GO navigation

**Files:**
- Create: `src/client/guide/GuideDialog.tsx`
- Modify: `src/client/App.tsx`, `src/client/components/TopBand.tsx`, `src/client/screens/SettingsScreen.tsx` (section focus), `src/client/help/helpText.ts` (`top.guide`), `src/client/theme.css`
- Test: `tests/client/GuideDialog.test.tsx`, `tests/client/App.guide.test.tsx` (new); `tests/client/TopBand.test.tsx`, `tests/client/App.shipShortcut.test.tsx` keep passing

**Interfaces:**
- Consumes: Task 3 exports; `useBca()` (`state`, `settings`, `status`, `local`, `updateSettings`).
- Produces:
  - `GuideDialog({ onClose, onGo }: { onClose: () => void; onGo: (t: GuideTarget) => void })` — portal into `<body>`, `role="dialog"`, `aria-modal="true"`, `aria-labelledby` its title; Escape and a backdrop click call `onClose`; focus goes to CLOSE on open.
  - `TopBand` prop `onGuide?: () => void`: a button `aria-label="Getting started"`, text `?`, class `guide-btn touch-target`, wrapped in `<Tip help="top.guide" button>`, placed right after `<FullscreenButton />`.
  - `SettingsScreen` prop `focus?: { section: SettingsSection; n: number }` replacing `focusShip`: when `n` changes (and is > 0) the section whose `aria-label` is `section` scrolls into view (`block: 'start'`); for `SHIP` the ship search also gets focus (today's behaviour).
  - `HELP['top.guide'] = { title: 'GETTING STARTED', body: 'The setup steps and how a run works. It opens by itself only the first time BCA is opened.' }`.

- [ ] **Step 1: Write the failing dialog tests** `tests/client/GuideDialog.test.tsx` (mock `useBca` with `bcaApi`):
  - renders title `GETTING STARTED`, the intro, four step rows, `2 OF 4 DONE` with ship + log done; done rows show ✓ and the value (ship name, `LIVE`), open rows show their text.
  - all four done → `ALL SET`.
  - `local: false` → the `log` and `scan` rows show `DO THIS ON THE PC` and no GO button; `ship` and `contract` keep GO.
  - clicking a row's GO calls `onGo` with its target; CLOSE, Escape and a backdrop click call `onClose`.
  - clicking the ROUTE card shows the explainer: its intro and the titles `START`, `STOP DONE`, `AUTO-ORDER`, `MANUAL` with their `HELP` bodies; BACK returns to the checklist. SECOND SCREEN shows the three numbered steps, the `HTTPS` term and a GO calling `onGo({ screen: 'settings', section: 'SECOND SCREEN' })`.
- [ ] **Step 2: Write the failing App tests** `tests/client/App.guide.test.tsx` (pattern: `App.shipShortcut.test.tsx`):
  - `opens on a fresh install and marks it shown`: fresh state, `guideShown: false` → dialog visible; `updateSettings` called once with `{ guideShown: true }`.
  - `does not open for a used install`: `shipName` set (and separately: one contract; one history run) → no dialog, no `updateSettings`.
  - `does not open once shown`: `guideShown: true`, fresh → no dialog.
  - `decides once per page load`: first render with a ship (no dialog), rerender with a fresh state → still no dialog.
  - `opens even when saving the flag fails`: `updateSettings` rejects → dialog visible, no unhandled rejection.
  - `"?" opens it on any screen`: with `guideShown: true`, click Settings tab, then `Getting started` button → dialog visible.
  - `GO navigates`: GO on the log step → Settings visible and `scrollIntoView` called for `LOG`; dialog closed.
  - `GO scrolls the section again when Settings is open`: on Settings, open the guide, GO to `CAPTURE` twice (reopening between) → `scrollIntoView` called for `CAPTURE` twice.
- [ ] **Step 3: Run both** — expected FAIL.
- [ ] **Step 4: Implement.**
  - `App.tsx`: `guideOpen` state; a ref `autoDecided` — on the first render where `bca.state` and `bca.settings` are both non-null, set it, and if `shouldAutoOpen(...)` open the dialog and call `bca.updateSettings({ guideShown: true }).catch(() => undefined)`. Replace `shipFocus` with `settingsFocus: { section; n }`; `openShip` becomes `openSettingsAt('SHIP')`; `onGo(t)` closes the dialog and sets the screen (and `openSettingsAt(section)` for settings). Pass `onGuide={() => setGuideOpen(true)}` to `TopBand`. Render `<GuideDialog>` when open.
  - `GuideDialog.tsx`: two views (checklist / explainer id) in local state; copy from `GUIDE` / `EXPLAINERS`; terms render `HELP[id].title` and `.body`.
  - CSS (`theme.css`, existing tokens only): backdrop + dialog like `.notices-backdrop` / `.notices-dialog`; dialog `max-width: 720px`, `max-height` within the viewport, only the body scrolls; step rows, GO, cards, BACK, CLOSE `min-height: var(--touch)`; ✓ `var(--green)`, ○ `var(--amber)`, GO cyan; cards `repeat(4, 1fr)`, and 2 × 2 when the dialog is under 720 px (container or media query); `.guide-btn` is a `var(--control-h)` square.
- [ ] **Step 5: Run** the two new tests, `TopBand.test.tsx`, `App.shipShortcut.test.tsx`, then `npm test` and `npm run typecheck` — expected all pass (help coverage included).
- [ ] **Step 6: Commit** — `feat(guide): GETTING STARTED dialog, "?" button and first-open`

---

### Task 5: Real-browser verification (controller, not a subagent)

- [ ] Start a scratch instance on port 4799 with a fresh user-data dir: `npm run dev` with the port changed, or a build of this branch, never touching 4787. Settings file format from a fresh `settings.json`.
- [ ] At 1280×800: first open shows the guide; each GO lands on SHIP (search focused), LOG, CAPTURE, Manifest; each explainer opens and BACK returns; reload → no auto-open; "?" opens it on all four tabs; top band does not wrap.
- [ ] At 800×1280: same checks; dialog fits, its body scrolls, cards 2 × 2, all targets ≥ 56 px; top band with "?" does not wrap.
- [ ] Settings › SECOND SCREEN with LAN on (loopback only in the scratch instance, no firewall prompt — skip turning LAN on if it would prompt) and the `/setup` page: no "tablet".
- [ ] Record results in the ledger; fix anything found through a subagent, re-run `npm test`.
