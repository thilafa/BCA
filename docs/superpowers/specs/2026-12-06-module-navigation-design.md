# Module navigation (home, BCA key, menu, connections) — design (2026-12-06)

Status: built (2026-12-06), awaiting the owner's approval. The calls the builder made are in §14; the open owner
questions are marked there.
Each rule is tagged **[owner]** (the owner decided it) or **[call]** (the designer's call, open to correction).

Mockups (private to the owner): the design canvas https://claude.ai/artifact/1GcgQD19oc8negVuuDuD2N (pages "Corner
button", "Navigation options", "Launcher v1") and the phone-friendly comparison
https://claude.ai/artifact/BkDB7b496UiAo9NxNrqXCo. Where they disagree with this document, this document wins.

## 1. Intent

BCA is growing beyond hauling: the FLIGHT tab (now the HUD) is the second module, and an Auction House and crafting
may follow. The owner wants:

- the app organised as **modules**, each with its own views;
- every **screen** (a PC window, a second window on another monitor, a tablet, a phone) to pick its own module and
  view, independently;
- every view to use the **whole screen**: no top band and no side rail. [owner]

## 2. Words used here

- **Module**: a top-level area. Today: **CARGO** (views MANIFEST, ROUTE, HOLD) and **HUD** (views SHIP, ON FOOT).
  Later: MARKET, CRAFTING. [owner for HUD and its two views]
- **View**: one screen of a module.
- **Screen**: anything showing BCA: the PC's main window, more windows on the PC, paired tablets and phones.
- **Host**: the PC whose BCA reads the game and serves the other screens. Closing BCA there stops every screen.

## 3. Goals and non-goals

**Goals**

- G1. A home screen to choose a module and view. [owner]
- G2. A small **BCA key** in the top-left corner of every view, the only navigation drawn on a view. [owner]
- G3. The BCA key opens a **menu** with every view, the status that the top band shows today, and the app actions.
- G4. Each screen remembers the last view it showed and opens on it (the last module view; there is no start view).
  [owner, 2026-12-07]
- G5. A **Connections** screen listing the screens, with the host marked. [owner for marking the host]
- G6. More windows on the PC, for more monitors. [owner]

**Non-goals (this project)**

- A portrait/phone layout of the views. Wanted; designed separately. [owner]
- MARKET and CRAFTING. Not shown on the home screen until they exist (owner ruling 2026-12-07; was shown as "later").
- Assigning a screen's view from another screen. Views are never synced or pushed. [owner]

**Anti-goals**: a view loses space to navigation beyond the BCA key; a screen jumps to another view because something
happened on a different screen; the owner cannot find the way back home.

## 4. What stays shared and what does not

- Shared through the host, as today: game, cargo, hold and HUD state, settings, the hold camera direction (turning the
  hold on the tablet turns it in the overlay). [owner]
- Per screen, never shared: the current module and view, the drawer state, the HUD's pinned context. [owner] The last
  module view (a CARGO view or the HUD) is kept too: a reload comes back to it (§5.1). [owner] There is no start view
  (owner, 2026-12-07: "tira a caixa, que não faz sentido mesmo"); a start view stored by an older build is ignored.

## 5. Flow

1. **Opening BCA on any screen**, a reload included, shows the last module view that screen showed (a CARGO view or
   the HUD, with its pinned context), edge to edge, even when Home, Settings or Connections were shown after it; a
   screen that never showed a module view shows Home instead. [owner: "o telefone sempre é o HUD do piloto;
   recarregar a página deve abrir direto aquela tela"]
2. **No module view yet** (first time on that screen): the **home** screen. [owner]
3. **First run on the host** (no game log found, nothing paired): home shows a SET UP card first (game log, pairing),
   reusing today's first-run guide. [call]
4. **Home → module → view.** CARGO opens its last view; HUD shows SHIP and ON FOOT to pick from. No checkbox: the
   view opened becomes the screen's last module view like any other. [owner, 2026-12-07]
5. **Leaving a view**: always through the menu: another view (one tap) or HOME. [owner]
6. **The host goes away**: other screens keep their view, the BCA key's dot turns red, and the existing CONNECTION
   LOST state shows in the menu; screens reconnect by themselves as today. [call]

## 6. The BCA key [owner: top left]

- A keycap in the HUD's key style (raised plate with, left to right, a menu icon of three lines, the BCA wordmark and
  a status dot), **96×44 px**, at the start of the view's top strip; the strip shortens by 106 px. The menu icon makes
  clear that the key opens a menu. [owner] No other navigation is drawn on a view.
- Right after the key, inside the strip, a small dim label **MODULE › VIEW** (e.g. `HUD › SHIP`). [owner]
- The dot: green when everything is fine; amber when something needs a look (telemetry waiting, an update ready, a
  startup warning); red when the PC is not reachable, the log is not readable or state is not being saved. [call]
  Merged from main (2026-12-07): amber also for cargo off the grid and for the read queue's notices (READ QUEUE FULL, a
  failed capture, for the few seconds the chip shows them).
- [owner ruling, 2026-12-07] While the read queue is reading (READING n/m, no notice), the dot blinks slowly in its
  normal colour: about 1.2 s per cycle, two states like an LED (`steps()`), never a smooth fade. A read queue notice
  (amber) wins over the blink: amber and steady. Idle: as before. With `prefers-reduced-motion` the dot stays steady.
  While it blinks the key's accessible description and title say what it reads (`Reading 1 of 3`), so the state is
  not colour or motion only. The menu keeps its READING chip. The key and the chip each re-read the queue's line every
  second on their own; the shell around them does not re-render for it.
- Every view gets a top strip that starts with the key:
  - **HUD**: the existing strip (NEXT STOP, ship identity, SHIP / ON FOOT).
  - **CARGO**: a new strip in the same style: the key, `CARGO › ROUTE`, NEXT STOP with its pick/drop summary, then
    MANIFEST / ROUTE / HOLD as a segmented control, and **+ CONTRACT** at the right end. [call]
  - **Home, Settings, Connections**: a strip with the key and the screen's name. [call]
- Keyboard on the PC: Esc opens and closes the menu. [call]

## 7. The menu

A drawer from the left edge, 330 px, over the view, with a dimmed backdrop; tapping the backdrop or the × closes it.
Contents, top to bottom: [call for the order]

1. × and the BCA wordmark.
2. Status chips, as the top band has them today: LOG, TELEMETRY (only while game telemetry is on), the current ship,
   and, when present, UPDATE, OFF-GRID, STATE NOT SAVED, the read queue (READING 1/3, READ QUEUE FULL, a failed
   capture; merged from main 2026-12-07) and startup warnings.
3. HOME.
4. Each module with its views; the current view is lit.
5. CONNECTIONS, SETTINGS, FULL SCREEN, and "?" (the getting-started guide).

## 7a. Adding a contract [owner]

The top band's SCAN button goes away: its name did not say what it does. Adding a contract is one entry point,
**+ CONTRACT**, at the right end of the CARGO strip and in place of today's + CONTRACT on the Manifest. It opens a small
chooser with two buttons:

- **CAPTURE SCREEN**: what SCAN did (BCA captures the game screen on the PC and reads the contract).
- **ENTER BY HAND**: today's NEW CONTRACT form.

The capture hotkey is unchanged.

[owner ruling, 2026-12-07] The chooser closes on its own when CAPTURE SCREEN's shot is taken (or fails, is refused, or
times out); the read arrives later. That applies only to the chooser in which CAPTURE SCREEN was pressed: a chooser
closed and opened again while the shot is pending stays open, its CAPTURE SCREEN busy (READING…) until the release.

In the HUD, picking SHIP or ON FOOT in the menu behaves like pressing that button in the strip (it pins the
context). [call]

## 8. Home

- A strip with the BCA key and HOME, then only the cards: one per module, with icon, name, its views as chips, and
  "last here". SETTINGS is also a card. [call] No visible title and no LATER area (MARKET and CRAFTING are not shown);
  a new module adds its card once it exists; the card group keeps an accessible name. [owner ruling, 2026-12-07] The card of the module the
  screen reopens in (its last module view) is lit; there is no "opens at start" line and no start-view checkbox on
  the HUD picker. [owner, 2026-12-07]
- At 1280×800 the cards sit in a row of three; they wrap on narrower screens. [call]

## 9. Connections

Name: **CONNECTIONS**, reached from the menu. [owner proposed "conexões"; call for the English word]

- One row per device: the host first, tagged **HOST** with the line "reads the game · closing BCA here stops every
  screen", then its windows indented (WINDOW 1, WINDOW 2) each with the view it shows, then paired tablets and phones
  with their state (connected, paired but away) and view. The row of the screen you are on is tagged THIS SCREEN:
  on the PC, the WINDOW n row of the window you are in (HOST stays on the host row). [owner for the host tag and
  THIS SCREEN on the window; call for "HOST"]
- Paired but away [owner]: the PC remembers paired devices in a local file next to settings (`devices.json` in
  userData, no database): each device keeps a stable random id in its own browser storage and sends it with what it
  shows; the PC keeps, per device, its kind, last view, first seen and last seen (LAN devices only; PC windows are not
  devices), the 50 last seen. A remembered device not connected now is a dimmed row, as the mockup's PHONE row:
  "paired · not connected now · last seen …" and its last view. On the PC each has FORGET; a LAN device may not
  forget. A device whose browser storage is refused gets a new id on each load, so it shows as a new device.
- Actions: PAIR A SCREEN (today's pairing), and on the host only, NEW WINDOW. [owner for new windows]
- Read-only: no screen sets another's view.

## 10. Settings

SETTINGS becomes a view reached from the menu or home, with the same sections as today's tab. [call]

## 11. What changes in today's app

- The top band (wordmark, tabs, SCAN, full screen, ?, chips, ship chip) goes away; its parts move to the BCA key, the
  menu and the CARGO strip as above; SCAN becomes CAPTURE SCREEN under + CONTRACT.
- The FLIGHT tab becomes the HUD module.
- Each screen stores its current and last module view locally (the browser's storage on that device; the Electron window's
  own storage on the PC), never on the host. [owner]

## 12. Left to the builder

- Routing and storage keys; how a second PC window is opened and identified; the CARGO strip's exact contents at
  narrow widths; the menu's look in the Tiles skin; which existing tests move.

## 13. Answers from the owner (2026-12-06)

1. CONNECTIONS and HOST: approved.
2. The SET UP card on the first run: approved.
3. SCAN is replaced by + CONTRACT → CAPTURE SCREEN / ENTER BY HAND (§7a). [owner]
4. FULL SCREEN stays in the menu, in its foot as a square next to "?" (N3). [owner]
5. A reload opens the screen's last module view (§5.1): "o telefone sempre é o HUD do piloto; recarregar a página
   deve abrir direto aquela tela", also after a visit to Settings, Connections or Home. [owner] (2026-12-07) There is
   no start view and no OPEN THIS AT START checkbox: "tira a caixa, que não faz sentido mesmo". [owner]
6. Connections remembers paired devices and lists the away ones (§9); THIS SCREEN tags the PC window you are in.
   [owner]

The app is renamed **Beskar Companion App**; BCA stays the short name, the app id and the installer name. [owner]

## 14. Builder calls (2026-12-06)

Made while building, each open to the owner's correction. **Owner question** marks the ones that need an answer.

- **N1.** The list of view ids lives in `src/shared/nav.ts` (the client re-exports it), because the PC checks the view a
  screen reports for Connections.
- **N2.** The key's dot reads the log as "not known yet" (not red) until the first status arrives. The menu and Home
  tell HUD › SHIP from HUD › ON FOOT by the pinned context, never by the label.
- **N3.** Esc opens the menu only when nothing else wants it: not from a text field, not while a view has something
  Esc would cancel (a held box, a drag, an inline edit, an open tip or map card), not on a repeated key. With the menu
  open, Esc closes the menu, except under a modal dialog, which closes first. The menu takes the focus when it
  opens and gives it back to the key when it closes (without a focus ring until a key is pressed, as the mockup
  opens). FULL SCREEN sits in the menu's foot as a square next to "?" (§7 lists it; the mockup has no place for it).
  The owner keeps it there (§13.4).
- **N4.** The SETTINGS card on Home shows the mockup's chips GAME / SCREENS / ABOUT (descriptive only). SET UP shows
  on the PC while the guide's steps are not all done and no run has been completed yet, whatever the ship or the
  log's connection does; finishing the guide dismisses it.
- **N5.** The OPEN THIS AT START ON THIS SCREEN checkbox and the start view are gone (owner, 2026-12-07, §13.5).
  SET UP has no pairing step (a client cannot tell that nothing is paired).
- **N6.** Only the main window on the PC plays BCA's sounds (FLIGHT sounds, the capture shutter); extra windows are
  silent, so nothing plays twice.
- **N7.** A LAN row reads "paired · connected" instead of the mockup's "Wi-Fi · paired". Answered by the owner
  (§13.6): paired-but-away rows now come from the devices the PC remembers (§9), and on the PC THIS SCREEN tags the
  window's own row. An away row shows its last view in the mockup's dim "—" place, and "last seen" after its line;
  FORGET (PC only) uses the screen's action-button style.
- **NEXT STOP twice on Route.** NEXT STOP shows twice on Route (the CARGO strip and the Route's own header). Known:
  NEXT STOP and the current stop are being redesigned in another branch, which takes this up; nothing changes here.
  [owner]
- **HOLD drawers and Esc** (parked ruling N9). A HOLD drawer (ADJUST ABOARD, PARTIAL TURN-IN) closes on Esc as the
  other side panels do (newest only): with a contract detail open under it, one Esc closes the drawer, the next the
  detail.
- **Narrow CARGO strip** (§12). The stop name never shrinks below 8 characters; below 880 px wide the next stop
  leaves the strip whole (each CARGO view shows it in its own header), so MANIFEST / ROUTE / HOLD and + CONTRACT stay
  on screen down to about 600 px. **Owner question:** on a phone (narrower still) the strip cuts its buttons off; the
  menu still reaches every view and the Manifest keeps its own + CONTRACT, but Route and Hold have no
  other + CONTRACT there.
