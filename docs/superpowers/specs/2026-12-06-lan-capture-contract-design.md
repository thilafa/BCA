# LAN reachability, capture queue, contract drawer — design

Date: 2026-12-06. Branch `lan-capture-contract` from `main` (`cf497a5`, 0.3.11). Owner-approved in conversation; the
mockups live in `.superpowers/brainstorm/firewall-mockup/` (scratch, git-ignored): `index.html` (firewall row),
`entry.html` (HTTPS entry page), `contract.html` (contract drawer, variant **B** chosen). A fourth part (hold commodity
textures + x-ray) is still being mocked and will be added to this spec as §5 when the owner approves it.

All four parts ship together in one release (0.3.12).

## Why

The owner tried to pair the Fire HD 10 after a long break and nothing loaded. Two separate causes, each of which
every other player will hit:

1. **Windows Firewall.** The only inbound rules for `BCA.exe` were the ones Windows creates from its first-run
   prompt ("TCP/UDP Query User…"), allowing the **Public** profile only. The Wi-Fi is now **Private**, so the
   tablet's packets were dropped silently. Windows never asks again once a rule for the program exists, and a
   Cancel on that prompt writes Block rules that also never go away. BCA cannot see this by testing itself: the
   PC's own connections bypass the firewall. Fixed by hand on 2026-12-06 with
   `New-NetFirewallRule -DisplayName "BCA (LAN tablet)" … -LocalPort 4787 -Profile Private`.
2. **HTTPS certificate warning.** With LAN HTTPS on, every HTTP page request 308-redirects to HTTPS
   (`server.ts` `mustUpgrade`), so a device that has not installed the BCA CA lands on Chrome's red
   "Your connection is not private" page. Some screens and apps can never install a CA.

And from play:

3. **Captures lost when taking contracts quickly.** A read takes ~4.8 s with Claude (max 8.5 s) and ~7.5 s with
   local OCR (owner's 56 stored captures). Reads are one at a time and a hotkey press during a read joins the
   running read: no new capture, no sound (ruling CF-R6). An auto-scan accept during a read waits for the read and
   is then dropped by `AUTO_SCAN_MAX_AGE_MS` (1.5 s). The owner hears the shutter for the first contract, moves on,
   and the next contracts are silently missed.
4. **Contract drawer.** The Manifest's contract drawer (`ContractDetail.tsx`) only edits pickup locations and SCU.
   Reward, max box, title, commodity, destination and totals are not shown as editable, max box is not shown at all,
   and pickups / drop-offs are not visibly grouped. The owner also wants to see the capture a contract was read
   from, to tell "I moved the screen" from "the reader got it wrong", and to keep the bad ones as reports.

## Goals

- A player can always get a tablet connected without knowing what a firewall rule or a CA is.
- The shutter sound means "the capture is taken, move on" — always.
- Every value BCA keeps about a contract can be seen and corrected in one place.
- A wrong read can be traced to its capture and kept for later.

## Non-goals / anti-goals

- BCA is not the player's firewall: it never refuses to open on a Public network, it only notes it.
- No automatic upload of captures anywhere. GitHub issue reporting is a later step (screenshots may carry the
  player's name; the repo is public; any upload must be reviewed by the player first).
- No change to the route solver, hold planner or log parsing.

## Approaches considered (owner picked)

- Firewall: docs only / installer creates the rule / **BCA detects and offers a FIX button** (picked: only players
  who use the LAN see a UAC prompt; it also fixes network changes and an earlier Cancel).
- HTTPS warning: **probe before redirecting** (picked) / HTTPS off by default / better instructions only.
- Captures: **capture always, read in a queue** (picked) / keep one-at-a-time and only show "busy".
- Drawer grouping: one box per delivery (A) / **pick up and drop off groups (B, picked)**.

## 1. Firewall status and FIX (Settings › SECOND SCREEN)

Mockup `index.html`. One row right under **LAN ACCESS · ON**, shown only while LAN is on:

| State | Row |
|---|---|
| allowed | `FIREWALL · OK` (green label) |
| blocked | `FIREWALL · NOT OK` (amber label) + amber **FIX** button |
| fixing | same label + disabled **WAITING…** while Windows' UAC prompt is open |
| unknown (query failed, not Windows) | row hidden |

On a Public network the row adds a muted `PUBLIC NETWORK` note; FIX still works there (owner: "a gente não tá
tentando ser o firewall dele").

**Detection** (main process, no admin needed): for the network(s) carrying the LAN address, find the profile
(Private / Public / Domain) and whether Windows Firewall is enabled for it. The LAN is "allowed" when the firewall is
off for that profile, or an enabled inbound Allow rule covers TCP on the LAN port for this executable
(`process.execPath`; in dev that is `electron.exe`) or for the port alone, **and** no enabled inbound Block rule for
this executable covers that profile (Block wins in Windows Firewall). Run it when LAN turns on, when the port
changes, after FIX, and on a slow poll while LAN is on, so a network change shows up: every 30 s while the status is
NOT OK, fixing or unknown, every 5 min once OK (LCC-R26). A PowerShell
`Get-NetFirewall*` query is fine; it must never block the server and must time out.

**FIX** (PC only — loopback-only like every LAN setting; tablets see the status and `CHANGE ON THE PC`): one
elevated PowerShell (`Start-Process -Verb RunAs`) that (a) removes BCA's own earlier rule by its fixed name,
(b) removes enabled inbound **Block** rules for this executable, and (c) adds `New-NetFirewallRule -DisplayName
"BCA (LAN)" -Direction Inbound -Action Allow -Protocol TCP -LocalPort <port> -Program <execPath> -Profile
<current profile>`. A declined UAC prompt returns to `NOT OK` with no error banner. After FIX the status is
re-checked.

## 2. HTTPS entry check

Mockup `entry.html`. Applies only while LAN HTTPS is on and to non-loopback HTTP requests that `mustUpgrade` would
redirect today. `/setup` and `/ca.crt` stay plain HTTP as now; the PC's loopback HTTP is never touched.

- An HTTP page request with no HTTP-choice cookie gets a small self-contained **entry page** instead of the 308.
  It shows `BCA · CONNECTING…` and probes HTTPS on the same host and port (a no-cors fetch of a tiny endpoint, about
  2.5 s timeout). Success → `location.replace` to the HTTPS URL, keeping path and query (the pairing token goes
  along). Failure → the card: amber `CERTIFICATE NOT INSTALLED`, cyan **INSTALL CERTIFICATE** (→ `/setup`, note
  `ONCE PER DEVICE · ABOUT A MINUTE`), **CONTINUE WITHOUT HTTPS** (note `WORKS THE SAME · THE CONNECTION IS NOT
  ENCRYPTED`).
- **CONTINUE WITHOUT HTTPS** sets a long-lived cookie remembering the choice on that device (owner: "pode só
  lembrar") and reloads. With that cookie the server serves the app, pairing and the WebSocket over HTTP for that
  device (today the WS rejects HTTP with 4403 when HTTPS is on). Auth is unchanged: the cookie is a preference, not
  a credential.
- A device that chose HTTP keeps probing quietly; once its certificate is installed it moves to HTTPS by itself.
- Settings on such a device shows a line `THIS DEVICE · HTTP` with **INSTALL CERTIFICATE** (→ `/setup`).
- The entry page is served without a token and reveals nothing (no code, no addresses beyond the host it was asked
  on). Host-header allowlist checks still run first.

## 3. Capture queue and status

Replaces ruling CF-R6's "one read at a time; the hotkey joins whatever runs".

- Every trigger — hotkey, AUTO-SCAN ON CONTRACT ACCEPT, SCAN, targeted CAPTURE — **captures immediately**, plays the
  shutter (same rule as today: after the frame is taken, PC window only), and puts `{shot, target, at}` in a FIFO.
  Captures run one at a time and each takes about 1–2 s, so the rule is "wait for the shutter, then change the
  screen"; reading is serialized and runs from the FIFO.
- Queue cap 10 captures waiting (matches the reads queue). A trigger with the queue full takes no capture and shows
  `READ QUEUE FULL` in the status; no shutter.
- Auto-scan: each accept schedules its own capture after `AUTO_SCAN_DELAY_MS`; the "one more after the read" logic
  and the max-age drop that existed because of the read lock go away (the max-age guard against capturing a
  browsed offer stays relevant only to the delay itself).
- Results enter the existing reads queue (`READ n/N`) in capture order. A targeted CAPTURE keeps its target.
- **Status**, broadcast to every client and the overlay: idle → nothing; otherwise one compact line, e.g.
  `CAPTURED · READING 1/3`, `READ QUEUE FULL`, or the existing capture-failed text. Shown in the top band on the PC
  and tablets and on the overlay bar. Exact placement and copy: builder's call within existing patterns.
- The owner's mental model this guarantees: shutter heard ⇒ safe to change the game screen.

## 4. Contract drawer (variant B) and captures

Mockup `contract.html`, right-hand variant. The drawer keeps its frame, APPLY & RECALCULATE / DISCARD CHANGES,
the impact preview and ABANDON. Its body becomes bordered groups, each with a heading row:

1. **CONTRACT** — heading row shows status and accepted time. Editable: TITLE (text), REWARD (aUEC, number), MAX BOX
   (buttons 1 · 2 · 4 · 8 · 16 · 24 · 32, the set one in cyan; none set → no button selected and the existing
   "—" convention). All go through `field.edit` in the drawer's one batch.
2. **READ** — the capture this contract was read from: thumbnail, heading row `<ENGINE> · <time> · <seconds> S`,
   **VIEW** (full-size image), **REPORT READ** (amber). No read → the group shows that the contract came from the
   game log. Capture pruned or storing off → `CAPTURE NOT KEPT`.
3. **↑ PICK UP** (cyan heading) — one row per pickup leg: cargo mark, location (picker as today), SCU, collected,
   NONE HERE and remove as today. With more than one delivery a small `FOR <destination>` line under the location
   says which delivery the leg belongs to. **+ PICKUP** asks which delivery when there are several.
4. **↓ DROP OFF** — one row per delivery (objective): cargo mark + commodity (editable), destination (location
   picker), SCU total (editable), delivered.

**Source tags.** Next to each edited value a small tag from its provenance: `READ`, `LOG`, or amber `EDITED`
(user). Owner kept them.

**Linking reads to contracts.** A contract records the ids of the reads applied to it (manual Quick Fix APPLY,
targeted fills and auto-applied clean scans), newest last; the drawer shows the newest. Contracts from before this
change have none. Captures are served to the PC and paired devices from an authenticated route by read id
(`SAFE_ID` only); a missing file is a 404 the UI turns into `CAPTURE NOT KEPT`.

**The read's warnings.** Where a read needs attention today (the reads queue banner / Quick Fix, and READ FAILED),
show the same thumbnail with VIEW, so "I moved the screen" is obvious at a glance.

**REPORT READ.** Writes `<id>.report.json` next to the capture (time, contract id, the read's fields) and makes the
capture exempt from pruning, like a labelled one. The button then reads `REPORTED`. Settings › CAPTURE shows
`REPORTED READS · <n>` with OPEN FOLDER on the PC. Sending a report anywhere is out of scope.

## 5. Hold: COLOR BY switch and x-ray

Mockup `hold2.html` (approved 2026-12-06). Problem seen in play: boxes of different commodities going to the same
destination share one colour, the cargo mark sits only on the top face (tiny on a 1 SCU box), and the CARGO-chip
highlight only dims other boxes to 70 %, so a copper box on top still hides the quartz under it. A first proposal
(one texture per commodity inside the destination colour) was rejected by the owner as too noisy.

- **COLOR BY · LOCATION | CARGO** — a two-way switch above the hold view (Hold screen and the tablet's held view).
  LOCATION is today's colouring (one colour per destination) and its chips are the destinations. CARGO gives each
  commodity on board its own colour and the chips become the cargo legend (mark + name + swatch). Remembered per
  device (browser storage, wrapped in try/catch); default LOCATION.
- **Cargo colours** reuse the existing 12-colour location set (`--loc-1…12`), handed out in the order each commodity
  first appears in the hold, stable while that commodity is aboard or waiting (same lifetime rule as the cargo marks).
  No new palette. The switch and the legend are always visible so the meaning of a colour is never ambiguous.
- **Cargo mark on every visible face** (sides as well as top), in both modes, sized to the face, on a small plate of
  the box's own colour so it stays readable.
- **X-ray** in both modes: tapping a chip (cargo chip in CARGO, destination chip in LOCATION) or a box isolates it —
  every other box becomes a faint outline (fill ~6 %, edge lines ~45 %), so a covered box shows whole. Tapping it
  again, an empty spot, or Esc returns to normal. This replaces today's 70 % dim for cargo highlighting.
- The overlay card and held view keep their current behaviour except that marks show on the sides too.

Non-goals: textures/patterns; a third colouring mode; changing destination colours elsewhere in the app.

## 6. Hold: no letter badges in the 3D view

Seen in play: every pad with cargo gets its own destination-letter badge (`PadChips.tsx`, RK-R15), pinned at the pad's
top centre as an HTML overlay. It is never hidden by the hull or the cargo, so letters from the far side of the hold
show through, and a hold with six pads for A shows six A's that repeat what the colour already says.

Owner's call (option A, no mockup needed): remove the pad badges from the 3D view. Letters stay where they link a list
to the hold — the destination chips and the LOAD/UNLOAD lists (A1, A2 pull order). Finding one destination's boxes is
the x-ray of §5 on its destination chip. Supersedes RK-R15's pad badges.

## Constraints

- English UI copy and docs; touch targets ≥ 56 px; colours per AGENTS.md §3 (amber = uncertain/attention, cyan =
  action, one colour per location).
- Loopback-only rules (AGENTS.md §4) apply to FIX and to anything that writes files on the PC (REPORT READ may be
  pressed from a tablet: it only marks a capture, so it is allowed from paired devices).
- No real network in tests (`tests/setup/noNetwork.ts`); firewall/PowerShell calls behind an injectable seam.
- Screenshots never enter the repo.

## Left to the builder

Exact status-line placement, the probe endpoint's name, the cookie name, the firewall query's exact commands, how
the full-size VIEW opens, and test structure — within existing patterns.

## Rulings

- LCC-R1: CF-R6's read lock is replaced by capture-now / read-in-a-FIFO — why: captures were lost during reads —
  cost if wrong: more paid reads queued when the owner presses repeatedly (capped at 10).
- LCC-R2: FIX allows the current profile even when it is Public — why: owner, BCA is not the player's firewall —
  cost if wrong: the app is reachable on a hotel network (still behind pairing).
- LCC-R3: the HTTP choice is remembered per device by a cookie — why: owner, devices that cannot install a CA must
  not be asked every time — cost if wrong: an unencrypted LAN session continues until the certificate is installed.
