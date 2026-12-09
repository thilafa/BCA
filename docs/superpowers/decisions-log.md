# Decisions log (autonomous run, from 2026-11-26)

Decisions made while implementing without the owner available. Each entry: what was
decided, why, and what it costs if wrong. Items marked **REVIEW** are questions I would have
asked.

## Process
- **Stacked branches, no merge to main.** Plan 1 lives on `plan-1-foundation`; each later plan
  branches from the previous one. All are pushed to `origin` for backup. Merge into `main` is
  left to the owner. Cost if wrong: one merge per branch, in order.

## Plan 1
- **Atomic multi-command actions.** "Stop done" and "Apply & recalculate" send one batch that
  applies all-or-nothing and undoes as one step (plan text sent separate commands). Cost if
  wrong: small change in store/protocol/client.
- **Manual order + new contract.** When the route is in manual order and a new contract adds
  locations, they are inserted at their cheapest position; existing order is kept.
- **Location matching is strict.** A log/OCR place name only auto-matches a station when it is
  exact, or a close spelling variant that is clearly better than any other station and has the
  same numbers (so "ArcCorp Mining 046" never becomes "045"). Anything doubtful stays unmatched
  and shows amber for you to pick. Cost if wrong: a few more manual picks.
- **Reference data loader is node-only** (`src/core/data/load.ts`), so the tablet/web client can
  never pull filesystem code.
- **Objectives bigger than the hold** are split into box chunks so the route carries them over several fill/empty passes; only a single box that can never fit is flagged.
- **REVIEW — "Cargo Boxes" objectives.** Some contracts in your logs say "Deliver N/M Cargo Boxes to X"
  (counted in boxes, not SCU), and a few RSI Event Platform deliveries. Plan 1 does not turn those into
  cargo; they show up as amber parse warnings. Do these matter to your runs?
- **Parse warnings are narrow on purpose.** Only real contract notifications that fail to parse raise
  a warning; combat/travel objectives and UI echoes are ignored (they produced hundreds of false
  warnings on your logs).
- **Log fixtures** are extracted from your 129 logs with every player name/id replaced by fake
  values (PILOT_1, 1000001…); the reviewer verified no real identifier survived.
- **Tablet pairing uses a cookie after the QR link.** The QR URL carries the token once; the
  server then sets an HttpOnly, SameSite=Strict cookie so the tablet can load the app's files.
  (The plan required the token on every request, which would have left the tablet on a blank page.)
- **Web pages can't drive BCA.** The local server rejects requests whose Origin/Host isn't BCA's
  own address (blocks malicious websites from talking to 127.0.0.1). The review also found and
  fixed two ways a single bad request could crash the app.
- **QR prefers your real Wi-Fi/Ethernet adapter** over WSL/Hyper-V/VirtualBox ones, and the
  server accepts any of this PC's addresses, so typing another IP by hand also works.
- **Conflicts resolve with one tap.** When the log disagrees with a value you edited, the row
  shows both; "keep mine" re-confirms your value and "take incoming" accepts the log's.
- **Editing how much you already picked up** (partial pickups) is done per stop/box in Plan 2's
  Stop view; Plan 1's Quick Fix edits contract totals, destinations, box size and reward.
- **Contracts can be ended by hand** (COMPLETE / ABANDON in Quick Fix, undoable), and contracts
  accepted in an earlier game session keep receiving their end/reward events after a restart.
- **Game wording like "Ruin Station above Pyro VI"** is reduced to the station name and then must
  match exactly; anything still ambiguous stays amber for you to pick.
- **Route never claims "no contracts" while hiding cargo** - unroutable objectives get an amber
  banner pointing to the Manifest.
- **New pairing code** button in Settings rotates the tablet token (useful if you stream).

## Plan 2
- **Pickups/destinations from log coordinates.** The log's marker positions now fill origins and
  destinations the text couldn't (unmatched destinations 29 → 10 of 55, missing pickups 42 → 15 on
  your fixtures). Matching is exact to within 1 m on the marker's Z coordinate and refuses any
  place that shares coordinates with another (e.g. Orison/August Dunlow), so it never guesses.
  Only contracts with a single pickup or drop use this.
- **REVIEW — one-to-many "Pyro System" contracts.** Contracts whose drops all read "Pyro System"
  collapse into one objective; the per-drop destinations come from markers only for single-drop
  shapes. Worth looking at once you run such a contract.
- **Box identity is stable.** Each contract's boxes are numbered over its full total, so a
  partial delivery never renumbers them. When you pull boxes in unload order (nearest the ramp
  first), BCA re-assigns the remaining physical positions by box size, so the 3D view keeps
  showing where things really are.
- **REVIEW — cargo grids need an in-game check.** The grids of your five ships (Ironclad, Railen,
  C2, Hull B, Hull C) come from sc-cargo.space data (via SuperCargo). Hull C is modelled the way
  SuperCargo does it: 8 normal bays arranged around the spindle, each with its own floor and exit.
  Please compare the 3D view with the real ship on your next run.
- **REVIEW — 6 and 12 SCU containers.** The ship data lists 6 and 12 SCU container sizes for the
  Hull B (and 6 for the Tyilui), but BCA only knows the box dimensions of 1/2/4/8/16/24/32. Until
  the real 6/12 dimensions are confirmed in game, BCA plans those contracts with the known sizes.
- **Box identity is per segment.** Delivered, aboard and still-waiting cargo are each split into
  boxes on their own, so recording a partial pickup or turn-in in any order never shows a box that
  isn't there and never traps the route at a stop (found by fuzz-testing the full cycle).
- **REVIEW — ships with only large containers** (e.g. Gatac Hyun, 8 SCU only): an amount that isn't
  a multiple of the container size is rounded up to whole boxes, so the hold shows slightly more
  SCU than you carry. Tell me how the game actually packs those.
- **Known small issue carried into Plan 3:** if you untick a big box at pickup, a smaller box's
  planned spot on top of it could be confirmed "floating"; fixed as Plan 3's first task.
- **Merging after corrections (accepted).** If you correct amounts so that two aboard boxes now
  count as one bigger box (e.g. 16 aboard + a log pickup of 16 → one 32), BCA forgets their two
  confirmed spots and re-plans that box rather than inventing a position. A box whose support was
  pulled out from under it is also re-planned instead of being shown floating.
- **Later — ship hologram overlay (Cargo Vector style).** Research in
  `docs/research/2026-11-27-ship-hologram.md`: the likely source is FleetYards' holo GLB models
  (fetched at runtime from their API, not bundled). The models are CIG assets, so before using them
  ask FleetYards for an OK and keep attribution. Aligning the cargo grids to the hull also needs
  per-ship offsets. Proposed as a post-v1 item, not scheduled.
- **REVIEW — starmap.space data reuse.** The 3D map (Plan 3c) takes planet/moon/jump-point
  positions from the starmap.space object-container API at build time, committed as derived JSON
  with attribution. The API states no license; please ask its maintainer to confirm reuse.
- **Owner request (2026-11-26): HTTPS on the LAN** so tablets get a secure context (installable app,
  fullscreen app icon). Chosen approach (controller, pending owner objection): BCA creates its own small
  local certificate authority once, keeps its key encrypted with safeStorage, and issues a server
  certificate for the PC's LAN addresses (re-issued when they change). The owner installs the CA once on
  each tablet (download link + QR from Settings). Plain HTTP keeps working as a fallback. Scheduled as a
  Plan 4 task together with the web app manifest. Alternatives rejected: self-signed per-run certificate
  (warning every time, no PWA), public DNS tricks / tunnels (external services, published keys).
- **Public-readiness scan (2026-11-26, Plan 4 T4):** `scripts/check-public-ready.mjs` over every branch's
  history with 192 identifiers extracted locally from the owner's Game.log files (never committed):
  **0 findings** (no real keys, no player identifiers, no raw logs, no stray images).
- **Plan 4 done (2026-11-26).** Installer `dist/BCA-Setup-0.1.0.exe` builds locally (per-user, unsigned, x64);
  nothing was published or tagged. The scan was re-run after the last fix: **0 findings** across all refs.
  LAN HTTPS is on by default with a local CA; the pairing cookie uses its own name over HTTPS so the HTTP
  fallback keeps working.
- **REVIEW — tablet HTTPS.** On the Fire HD 10 open `http://<pc-ip>:4787/setup`, install the BCA tablet
  certificate (compare the fingerprint with Settings), then confirm `https://<pc-ip>:4787` opens without a
  warning. Then turn HTTPS off once and confirm the tablet still opens BCA over `http://`. If Silk rejects
  the certificate, the fallback is a CA without IP name constraints.
- **REVIEW — installer.** Run the installer once by hand: SmartScreen shows "More info → Run anyway"
  (unsigned); the install is per-user.
- **Polish 2 (2026-11-27), owner REVIEW items:**
  - **Gateway codes.** Confirm the Game.log inventory codes `RR_JP_StantonMagnus` → Nyx Gateway (Stanton) and
    `RR_JP_NyxCastra` → Stanton Gateway (Nyx). Both were inferred, because the codes use the systems' old names.
  - **Two Pyro outposts left unmapped.** One Pyro VI code is probably Canard View and one Pyro III code is probably
    Bueno Ravine. Confirm them.
  - **START after the upgrade.** On the first start after upgrading, a START set by hand is replaced once by the
    last location in the log.
  - **Stop confirmation from the log.** It defaults to ASK. AUTOMATIC is available in Settings once the log has
    proved consistent in play. A completion the log can't tie to a stop shows as a note only and never moves cargo.
  - **Hologram calibration.** The calibration for both Ironclads and the C2 is an estimate computed from the models
    (`verified: false`). Check it in game with Settings → SHIP → CALIBRATE HOLOGRAM and EXPORT the corrected values.
  - **Tablets.** The hologram is off by default on tablets until it has been tried on the Fire HD 10.
  - **Galaxy.** The RSI Galaxy has no cargo grid data yet.

## Reader asks (2026-12-05/06)

Owner decisions, in plain words. All of it ships in one package (branch `reader-asks`).

- **A missing value never blocks a contract.** If the game or a read leaves something out (for example the largest
  box size), BCA plans with a good estimate and asks clearly, when it matters.
- **The game's "location" placeholder is fixed quietly.** When a pickup says only "location", BCA takes it to be where
  the owner is. (Controller ruling RK-R4: pickups only.)
- **No question marks in place of values.** BCA states what it knows and shows "—" for what it does not. Only action
  cards ask. FRONT never shows "?".
- **One pad per destination, with a destination chip on each pad.** The chip names the destination (MIXED when a pad
  holds more than one).
- **Boxes the owner moved in the 3D hold are the reference** for where the next boxes go.
- **CONFIRM MAX BOX** is asked in both the Manifest and the stop card, named to say clearly what is asked, with a
  help tip.
- **REVIEW — in game and on the Fire HD 10.** Check CONFIRM MAX BOX at 360 px and on the tablet, the pad chips in
  landscape, and that moved boxes keep their place when the route is recalculated.

## LAN reachability, capture queue, contract drawer, hold COLOR BY (2026-12-06)

Owner decisions, in plain words. Spec `docs/superpowers/specs/2026-12-06-lan-capture-contract-design.md`, branch
`lan-capture-contract`; rulings LCC-R1..R25 and LCC-C1..C4 in `rulings.md`.

- **BCA finds a blocked firewall and offers FIX** (Settings › SECOND SCREEN). It never refuses a Public network; it
  only says PUBLIC NETWORK. FIX leaves the owner's hand-made "BCA (LAN tablet)" rule alone.
- **A device without the certificate is asked, not sent to a warning page.** It can install the certificate or
  CONTINUE WITHOUT HTTPS, and the device remembers the choice.
- **The shutter means "captured, move on".** Every press captures at once; reads run one after another, up to 10
  waiting.
- **Every value of a contract is editable in its drawer**, in PICK UP and DROP OFF groups (mockup B), with the
  capture it was read from and REPORT READ. The per-delivery TOTALS line is not in the drawer (mockup B has none).
- **COLOR BY · LOCATION | CARGO** in the hold, the cargo mark on every face, and x-ray instead of dimming. No pad
  letters in the 3D view.
- **REVIEW — FIX on the real PC.** With a Block rule or no rule for BCA, press FIX: the UAC prompt must come to the
  front. Accept it: the row turns `FIREWALL · OK`. Decline it: it stays `FIREWALL · NOT OK` with no error banner.
  (FIX's elevated path has only been tested with a fake PowerShell.)
- **REVIEW — entry page on the Fire HD 10 / Silk.** Without the BCA certificate: `http://<pc-ip>:4787` shows
  CERTIFICATE NOT INSTALLED with INSTALL CERTIFICATE and CONTINUE WITHOUT HTTPS. With the certificate: it moves to
  HTTPS by itself. A device that opened BCA with an older version may have cached the old permanent redirect (308)
  for "/": clear Silk's cache once on that device.
- **REVIEW — CONTINUE WITHOUT HTTPS.** Choose it on a device that was paired over HTTPS: it asks for the pairing code
  once more (LCC-R11), then stays paired over HTTP. Installing the certificate later moves it back to HTTPS on its own.
- **REVIEW — REPORT READ from the tablet.** Open a read contract's drawer on the tablet, press REPORT READ: the button
  reads REPORTED on every device, and Settings › CAPTURE on the PC counts it under REPORTED READS.
- **REVIEW — capture queue in game.** Press the capture hotkey five times quickly on five contracts: five shutters,
  the status shows `READING 1/n`, and five reads arrive in press order.
- **REVIEW — COLOR BY and x-ray on the tablet, with real finger taps.** Tap a chip and a box: the group is x-rayed.
  The first tap on a box only isolates its group; a second tap on the same box selects it for a move (LCC-R25); an
  empty tap never moves a box. Also check the x-ray frame rate with a full hold.
- **REVIEW — side marks on 1-SCU boxes.** Check that the 2-letter mark on the sides of a 1-SCU box is readable on the
  Fire HD 10, and that the 12 cargo colours in COLOR BY · CARGO tell apart in game light.
- **REVIEW — contract drawer on the Fire HD 10.** Groups, MAX BOX buttons, the capture thumbnail and VIEW in
  landscape and portrait.

## Stop advance (2026-12-08)

The owner chose model A (advancing is STOP DONE behind FINISH <STOP>?) plus model B's YOU LEFT card, after the record
fixes of model C, in one release (spec `docs/superpowers/specs/2026-12-08-stop-advance-design.md`, rulings SA-R1..R13).

- **REVIEW — YOU LEFT in game.** Leave a stop without confirming it and quantum away: the Route (and Hold) shows
  YOU LEFT <STOP> · <n> SCU NOT RECORDED; DONE records it without moving START; NOT DONE keeps it in the route.
- **REVIEW — overlay FINISH.** Press NEXT STEP past the last step: the card asks FINISH <STOP>?; a second press after
  a second records the stop as planned (SA-R13).
- **REVIEW — estimates on Hold.** STOP COMPLETE no longer asks ENTER SCU HERE FIRST: the FINISH check names the
  estimate (EST) and DONE AS PLANNED records it (SA-R5). Say if Hold should keep refusing estimates.
- **REVIEW — REOPEN.** Open a done stop on Route and press REOPEN: its cargo goes back and the stop is pending again;
  with a later stop that moved the same cargo it asks to reopen that one first (SA-R8).
