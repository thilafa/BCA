# First-run guide ("GETTING STARTED") — design

Date: 2026-11-29. Branch: `first-run-guide` (from `main` at `99a1dbc`, release 0.3.0).

## 1. Intent

The owner wants to hand BCA to other Star Citizen players. A new player opens BCA, sees four empty tabs and a red
NO SHIP chip, and does not know that accepting a contract in the game is enough to add it, that SCAN needs a
calibration first, or that the route can live on a second screen. The guide gets a new player from a blank install
to a first planned run, and teaches the loop they will repeat: Route → Hold → Manifest.

Success: a player who never saw BCA can, from the guide alone, pick a ship, see the log connected, get a contract in,
and know what STOP DONE, BEFORE / AFTER LOADING and EARNINGS are for. An existing user (the owner) is never
interrupted by it.

## 2. Goals, non-goals, anti-goals

Goals:
- Appears by itself the first time BCA is opened on a fresh install, on the PC and on any second screen.
- Setup steps tick themselves from the real state, each with a GO button to the place where it is done.
- Short explainers for the run loop: Route, Hold, Manifest (with EARNINGS), Second screen.
- Opens by itself only the first time BCA is opened; closable at once; a "?" always on screen reopens it; remembered
  across devices and port changes.
- Touch targets ≥ 56 px; usable at 800×1280 (Fire HD 10, Silk) and on the PC window.

Non-goals:
- A spotlight / coach-mark tour over the live screens (alternative A, rejected below).
- Localisation, videos, screenshots inside the guide.
- A progress chip ("2 OF 4") in the top band: the plain "?" is enough.
- Teaching every setting: ROUTE COSTS, freight calibration, hologram calibration and the reader models stay in their
  help tips.

Anti-goals (a failure even if it works):
- It pops up for someone who already uses BCA (ship set, contracts, history).
- It tells the player to do something the code does not do (every claim below is checked against the code).
- It speaks of "tablet": the second screen is any device with a browser (owner, 2026-11-29). It may grow later.

## 3. Approaches considered

| | Approach | Trade-off |
|---|---|---|
| A | Coach marks: a dimmed overlay with a spotlight on real UI elements, step by step | Feels guided, but Route and Hold are empty for a new player (nothing to point at); every layout (PC, the two-row Route header below 900 px, portrait tablet) needs its own targets; most fragile to maintain |
| B | Welcome carousel: 6–7 modal cards with NEXT / BACK / SKIP | Simple and identical everywhere, but passive: it never checks whether the player did the step, and it is forgotten after one read |
| **C** | **Getting-started guide: a live checklist of setup steps (ticked from state, each with GO) plus four "how a run works" cards that open short explainers** | Drives action instead of reading; an existing user sees everything ticked; one layout that reflows; costs a small settings field and a pure model |

**Chosen: C** (owner, 2026-11-29), with the owner's adjustment: say SECOND SCREEN, never tablet.

## 4. What the player sees

### 4.1 The guide dialog

A modal dialog rendered into `<body>` (the `NoticesModal` pattern in `AboutSection.tsx`: backdrop, `role="dialog"`,
`aria-modal`, Escape and a backdrop click close it, focus goes to its first control). Only its body scrolls.

```
┌ GETTING STARTED ─────────────────────────── 2 OF 4 DONE ─ [ CLOSE ] ┐
│ BCA plans your hauling route, shows where every box goes in your      │
│ hold, and keeps a live manifest while you fly.                        │
│                                                                       │
│ SET UP                                                                │
│ ✓ PICK YOUR SHIP                                 C2 HERCULES  [ GO › ]│
│ ✓ CONNECT THE GAME LOG                           LIVE         [ GO › ]│
│ ○ SET UP SCANNING                                             [ GO › ]│
│   Mark where contracts sit on your screen once (CALIBRATE)…           │
│ ○ SCAN YOUR FIRST CONTRACT                                    [ GO › ]│
│   Accept a hauling contract in the game, then scan it…                │
│                                                                       │
│ HOW A RUN WORKS                                                       │
│ [ ROUTE ]  [ HOLD ]  [ MANIFEST ]  [ SECOND SCREEN ]                  │
└───────────────────────────────────────────────────────────────────────┘
```

- Header: title GETTING STARTED, a count of the steps done ("2 OF 4 DONE"; ALL SET when all are), CLOSE.
- One intro sentence (above).
- SET UP: the four steps of §4.2, in that order. A done step shows a green ✓ and a short value (the ship name, the
  log channel); an open step shows an amber ○ and its one- or two-sentence text. Done steps keep their GO (to change
  the ship, say) but drop the text.
- HOW A RUN WORKS: four cards. A card opens its explainer (§4.3) in the same dialog, with BACK to the checklist.
- Width: up to 720 px, centred; below 900 px it takes the screen width minus the panel gap; cards are 4 across at
  ≥ 720 px dialog width, else 2 × 2. Every row, button and card is ≥ 56 px tall.

### 4.2 Setup steps

"Done" is computed in the client from the snapshot it already has (`state`, `settings`, `status`, `local`). All four
count. Scanning is the normal way in, not an extra (owner, 2026-11-29): the log gives only part of a contract — its
title, its acceptance and its objectives (commodity, SCU, destination) as the game announces them — and never the
reward before it is paid, the max box size, or the amount at each pickup. The scan reads the contract in full; the log
then binds to it and tracks it (stops done, payment, end).

| # | Step | Done when | Text while open | GO (this PC) | GO (second screen) |
|---|---|---|---|---|---|
| 1 | PICK YOUR SHIP | `state.shipName !== null` | Its cargo grids decide how much fits, the largest box, and where each box goes in the hold. | Settings › SHIP, search focused (the ship chip's `openShip`) | same |
| 2 | CONNECT THE GAME LOG | `status.log.connected` | BCA finds Star Citizen's Game.log by itself and only reads it. It follows your contracts there: each stop you finish, each payment, and where you start. If it is not found, pick your install or a path. | Settings › LOG | none: shows DO THIS ON THE PC (the log path is loopback-only) |
| 3 | SET UP SCANNING | `settings.capture.crop !== null` | Mark where contracts sit on your screen, once (CALIBRATE). Reads run on this PC for free; an API key under SCREEN READING gives more forgiving reads. | Settings › CAPTURE | none: DO THIS ON THE PC (calibration is loopback-only) |
| 4 | SCAN YOUR FIRST CONTRACT | a contract in `state.contracts` the player scanned or typed in (`origin === 'user'`, `boundFrom` set once the log's mission bound it, or a `provenance` entry whose origin is not `log`, which is what a scan of a contract the log added leaves), or `state.history.length > 0`; contracts with log provenance only do not count | Accept a hauling contract in the game, then, with it on screen, press `<hotkey>` or SCAN. BCA reads it in full: cargo, amounts, reward and max box size. No scanner? Type it in with + CONTRACT on the Manifest. | Manifest | same |

`<hotkey>` is `settings.capture.hotkey` (default `Ctrl+Shift+F9`).

Step 4 counts only scanned or typed contracts (controller ruling R2, 2026-11-29): the log adds partial contracts for
any player who has played, and in the browser log-only ABANDONED contracts ticked the step.

Checked against the code: the log's `contract.accepted` carries title, acceptance and pickup text, and
`objective.added` commodity, SCU and destination (`src/core/log/toCommands.ts`); a scanned contract binds to the log's
mission when it is accepted (`bindScanned`, `src/core/model/commands.ts`); a scan
without a crop fails with `CAPTURE_NO_CROP` (`src/main/capture/capture.ts`); with no API key the read goes to OCR
(`src/main/reader/engine.ts`); log path and capture settings are loopback-only (AGENTS.md §4).

GO closes the guide and goes there; the "?" brings it back (§5). Settings gets a general "scroll this section
into view" request (today only SHIP has one, `focusShip`), so LOG and CAPTURE scroll into view the same way.

### 4.3 How a run works

Each explainer is an intro of one or two sentences, then a list of terms. Each term's title and body come from the
help catalog `HELP` (`src/client/help/helpText.ts`), so the guide and the tips never disagree. Only the intros and
the second-screen steps are new copy.

| Card | Intro (new copy) | Terms from `HELP` |
|---|---|---|
| ROUTE | The Route screen puts your stops in the order that flies the least. The next stop is on top; the map shows the whole run. | `route.start`, `route.stopDone`, `route.autoOrder`, `route.manual` |
| HOLD | Where every box goes, stop by stop, in your ship's hold. | `hold.before`, `hold.after` |
| MANIFEST | Every contract, what to pick up and what to deliver, and what the run has earned. | `manifest.contracts`, `manifest.pickups`, `manifest.dropoffs`, `earn.earned`, `earn.archive` |
| SECOND SCREEN | Keep BCA open on a second screen while you fly: any device with a browser on your home network. | numbered steps (new copy): 1. On this PC, open Settings › SECOND SCREEN and turn LAN ACCESS on. 2. On the other device, open the address shown there. 3. Enter the 6-digit pairing code (SHOW reveals it), or scan the QR code. Then the term `lan.https` |

The SECOND SCREEN explainer has a GO to Settings › SECOND SCREEN (on every client: a paired device is already a
second screen and sees the section read-only).

The explainers' terms are listed in a table of `{ help: '<id>' }` objects, so `tests/core/helpCoverage.test.ts` keeps
working (it matches `help: '<id>'`). No help id is added or removed.

## 5. When it appears, and remembering it

Owner, 2026-11-29: "it opens by itself only the first time you open BCA; a "?" on screen reopens it."

- **Stored on the PC**, in `settings.json`: `guide: { shown: boolean }`, default `false`. Exposed to clients as
  `PublicSettings.guideShown`; set with `SettingsPatch.guideShown: true`, allowed from any paired client (it is not a
  PC-only setting). Not `localStorage`: the PC window's origin includes the port, so a port change would show it
  again, and a second screen would show it again after the PC already did.
- **Opens by itself** on a client when all hold: settings and state have arrived; `guideShown` is false; the state is
  fresh — no ship and no history. Contracts do not count: the log ingests a returning player's contracts within
  seconds of the first launch, which would make the auto-open a race (controller ruling R3, 2026-11-29). On opening,
  the client sends `guideShown: true` at once, so it is the first open only: closing BCA with the guide still open
  does not bring it back. "Fresh" keeps it from ever opening for someone upgrading from 0.3.0 with a ship or history
  (their settings have no `guide` yet).
- **Closes** by CLOSE, Escape, a backdrop click, or a GO (which then navigates). Closing sends nothing.
- **"?" button** in the top band, always visible on every screen and client, next to the fullscreen button: a
  `--control-h` square, `aria-label="Getting started"`, with a help tip (new id `top.guide`: "GETTING STARTED — The
  setup steps and how a run works. Opens by itself only the first time."). It opens the guide whatever `guideShown`
  says. It must fit the top band's no-wrap rule at 800 px wide (Polish 5); if it does not, the log chip's text is what
  gives way (it already ellipsizes).
- Two clients open at once on a fresh install: the first to open it marks it shown; the other may also show it if its
  snapshot arrived first. Neither closes the other's.

## 6. "Tablet" out of the user-visible copy (owner, 2026-11-29)

The owner asked to clean every user-visible mention of "tablet": the second screen is any device with a browser.
Inventory (grep of `src/`, `docs/`, `README.md` on 2026-11-29):

| Where | Now | After |
|---|---|---|
| Settings section title and `aria-label` (`SettingsScreen.tsx`) | TABLET / LAN | SECOND SCREEN |
| Pairing line | ENTER THE PAIRING CODE ON THE TABLET, OR SCAN THE QR CODE | ENTER THE PAIRING CODE ON THE OTHER DEVICE, OR SCAN THE QR CODE |
| Setup sub-section (title, `aria-label`, two hint lines, QR `alt`) | TABLET SETUP · INSTALL ON EACH TABLET ONCE … · … ON EACH TABLET · "Tablet setup QR code" | DEVICE SETUP · INSTALL ON EACH DEVICE ONCE … · … ON EACH DEVICE · "Device setup QR code" |
| HTTPS fallback line | HTTPS UNAVAILABLE — TABLETS USE HTTP | HTTPS UNAVAILABLE — DEVICES USE HTTP |
| `CA_REPLACED_NOTICE`, `CA_EXPIRES_SOON_NOTICE` (`protocol.ts`) | … TABLET CERTIFICATE … EACH TABLET | … DEVICE CERTIFICATE … EACH DEVICE |
| Help `lan.section` (title and body), `lan.https`, `lan.port`, `reader.key` | TABLET / LAN; tablet(s) | SECOND SCREEN; other devices |
| Pairing page (`pairingPage.ts`) | … UNDER SETTINGS › TABLET / LAN … | … UNDER SETTINGS › SECOND SCREEN … |
| Setup page (`setupPage.ts`) title, heading, intro, two references | BCA tablet setup · this tablet · Settings › Tablet / LAN | BCA second screen setup · this device · Settings › Second screen |
| Setup page per-device sections | "Fire tablet (Silk)", "Android (Chrome)", "iPad", each with its menu path | one generic section: 1. Download the certificate. 2. In the device's settings, install it as a CA certificate (usually under Security, Certificates or Credentials). 3. If the device has a setting to trust certificates fully, turn it on for BCA. No device or browser names |
| `docs/TABLET-SETUP.md` (42 mentions) | Tablet setup, per-device sections | moved to `docs/SECOND-SCREEN-SETUP.md`, wording to "device" / "second screen", per-device sections folded into the same generic steps |
| `docs/RELEASING.md` | Reload any LAN tablets … | Reload any second-screen devices … |

No device or browser names anywhere in user-visible copy (owner, 2026-11-29). Kept on purpose: code identifiers and
comments, and the historical docs (`docs/superpowers/**`, `docs/research/**`, `docs/design/**`), which record what was
true then. `README.md` is being rewritten by a parallel session (told on 2026-11-29 to prefer "second screen"); a link
to the moved setup doc is fixed when this branch merges. Tests asserting these strings change with them.

## 7. Code shape (for the builder)

- `src/client/guide/guideModel.ts` — pure: `guideSteps(input) → Step[]` (id, done, value, pcOnly), `requiredDone`,
  `isFresh(state)`, `shouldAutoOpen(...)`. Unit-tested without React.
- `src/client/guide/guideText.ts` — the guide's own copy (intro, step texts, explainer intros, second-screen steps)
  and the explainer term tables (`{ help: HelpId }`).
- `src/client/guide/GuideDialog.tsx` — the dialog: checklist view and explainer view.
- `App.tsx` — owns `guideOpen`, the auto-open effect, and the GO navigation (screen + Settings section request).
- `SettingsScreen.tsx` — a section-focus request generalised from `focusShip` (SHIP keeps focusing its search).
- `TopBand.tsx` — the "?" button (`onGuide` prop) with its `Tip help="top.guide" button`; `helpText.ts` gains
  `top.guide`.
- `src/main/settings.ts`, `src/shared/protocol.ts`, `src/main/server.ts` — the `guide.shown` field: default, merge
  (an invalid value falls back), public projection, patch handling, not loopback-only.
- CSS in `theme.css`, using the existing tokens (`--touch`, `--panel`, `--hairline`, cyan for GO, green ✓, amber ○).

## 8. Tests and verification

- Unit: `guideModel` (each step's done rule; local vs second screen; fresh; auto-open rules).
- Main: settings default, merge of a bad value, patch from a LAN client allowed, public projection.
- Client (Testing Library): opens on a fresh snapshot (and sends `guideShown: true`) and not on a used one or once
  shown; CLOSE / Escape / GO close it; GO navigates; a second-screen client shows DO THIS ON THE PC for steps 2 and 4;
  an explainer lists the catalog titles; the "?" opens it on any screen.
- `npm test` and `npm run typecheck` clean.
- Real browser: a scratch BCA on port 4799 with a fresh user-data dir — first open shows it, every GO, every
  explainer, reload does not show it again, "?" reopens it on each screen, the top band does not wrap; at 1280×800
  and 800×1280.

## 9. Left to the builder

Exact CSS, focus order inside the dialog, how the Settings section-focus request is shaped, and test file layout.
