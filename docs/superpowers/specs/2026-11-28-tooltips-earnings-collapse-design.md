# Polish 6 — Help tooltips and a collapsible EARNINGS panel

Date: 2026-11-28. Branch: `polish-6-tooltips` (from `main`). Mockup: `.superpowers/sdd/tooltips/mockup.html` (git-ignored).

## 1. Intent

The owner wants to distribute BCA to other players. Today many controls, Settings above all, say what they are
but not what they do: ROUTE COSTS, CALIBRATE HOLOGRAM, the CAPTURE toggles, TAUGHT BOX SIZES. A new user cannot
tell what changing them will do.

Separately, the Manifest's EARNINGS panel takes about 190 px and is not needed all the time.

### Goals

- A reusable help tooltip: any label or button can carry a short explanation of what it is and what changing it
  affects. Every help text lives in one catalog file.
- Help on every Settings control that needs it, on the EARNINGS panel, and on a short list of non-obvious controls
  on the other screens (§5).
- EARNINGS can collapse to a single line showing THIS RUN's EARNED, TIME and FLOWN. The state is remembered on
  each device.

### Non-goals

- No onboarding tour, no help page, no localisation.
- Tablets are secondary. Tooltips must not break touch, but they need not be as good there as on the PC.
- No change to what any setting does.

### Anti-goals

- Visual noise: no ⓘ icons next to every field.
- A tooltip that steals a tap. On a touch screen, a button must still act on the first tap.
- A tooltip that hides the control the owner is using: no hover trap, and it closes on Esc, scroll and leaving.

## 2. Approaches

Tooltip mechanism:

- **A. Native `title`.** Costs nothing, but it appears after about 1 s, has no styling, does nothing on touch and
  cannot be read from the keyboard.
- **B. A `<Tip>` component and one catalog (chosen).** A styled popover opens on hover after 2 s (owner, 2026-11-29; first built at 300 ms) or on
  keyboard focus. Labels that carry help get a subtle dotted underline. On touch, tapping a non-button label opens
  it.
- **C. B plus a ⓘ icon on each field.** Works best on touch, but puts dozens of icons on Settings.

The owner chose B: it gives the PC the most help without clutter.

Collapsed EARNINGS:

- **A. A fixed single line, always THIS RUN (chosen).** It shows EARNED, TIME and FLOWN, with no scope tabs.
- **B. A single line that follows the selected scope.** A chip cycles through the scopes.

The owner chose A, which is what they described.

## 3. The tooltip

### 3.1 Behaviour

- `<Tip help="costs.stopCost">…anchor…</Tip>` wraps one anchor element: a label span, a heading's text, or a
  button. `help` is a key of the catalog (§3.3), type-checked.
- **Mouse (fine pointer):**
  - The tip opens 2 s after the pointer enters the anchor (owner, 2026-11-29: 300 ms opened tips on every pass).
  - It closes on leave, after a short grace period (about 100 ms), so moving onto the tip does not close it.
  - A click on a button anchor still clicks the button and closes the tip.
- **Keyboard:** the tip opens at once on `:focus-visible` (not on a mouse-caused focus), closes on blur, and Esc
  closes it.
- **Touch (coarse pointer):**
  - A tap on a non-button anchor (labels and headings) toggles the tip.
  - Button anchors show no tip on touch: the tap acts as it does today.
  - An outside tap or a scroll closes the tip, as `useLabelPopover` does.
- Only one tip is open at a time across the app.
- **Disabled controls still show their tip.** Disabled buttons fire no pointer events, so the anchor is a wrapping
  `span` that receives them. This matters on tablets, where loopback-only settings are disabled.
- **Accessibility:**
  - the anchor gets `aria-describedby` pointing to the tip, which has `role="tooltip"`;
  - the tip text is in the DOM only while the tip is open;
  - the anchor's accessible name does not change, so existing tests that find buttons by name keep working.

### 3.2 Look

As in the mockup:

- **Position:** fixed to the viewport, rendered in a portal on `document.body`, so no panel's `clip-path` or
  overflow clips it. It opens below the anchor, left-aligned, with a small arrow, flips above when there is no room,
  and is clamped 8 px inside the window.
  - Reuse or extract the placement maths of `useLabelPopover` (`src/client/components/LabelPopover.tsx`) rather
    than writing a second copy.
- **Panel:** width up to 320 px (and no wider than the window minus 16 px), background slightly darker than
  `--panel`, a 1 px `--cyan` border and a soft shadow. Square corners: a chamfer is not needed at this size.
- **Content:**
  - a title line: `--font-label`, 13 px, uppercase, cyan;
  - a body of one or two sentences: a system UI sans, 14 px, line-height 1.45, sentence case, `--text`;
  - an optional meta line: 12 px, uppercase, `--text-2`, e.g. `DEFAULT 20 · CHANGES THE ROUTE ORDER` or
    `THIS PC ONLY`.
- **Anchor cue:**
  - non-button anchors get `text-decoration: underline dotted var(--text-2)` with a 4 px offset, and
    `cursor: help`; the underline turns cyan while the tip is open;
  - button anchors get no underline, since their hover border already marks them.
- The tip opens instantly, with no animation. Under `prefers-reduced-motion`, nothing changes.

### 3.3 The catalog

- `src/client/help/helpText.ts` exports `HELP: Record<HelpId, HelpEntry>`, where
  `HelpEntry = { title: string; body: string; meta?: string }`, and `HelpId` is the union of its keys.
- Every text in §5 goes there.
- The builder checks each text against the code it describes. The wording may be adjusted to be accurate, but not
  its intent. Any claim that turns out wrong is fixed in the text and noted in the ledger.
- A unit test checks that:
  - every entry has a non-empty title and body;
  - no body is longer than 260 characters;
  - every `HelpId` is used by at least one `<Tip>` in `src/client`, so no text is orphaned (a source scan of
    `help="…"` is fine).

## 4. EARNINGS collapse

- A 56 × 56 toggle sits at the right end of the head row, after ARCHIVE RUN.
  - Its glyph is `▴` when expanded and `▾` when collapsed.
  - Its `aria-label` is `COLLAPSE EARNINGS` or `EXPAND EARNINGS`, with `aria-expanded`.
- **Collapsed**, the panel is a single line about 58 px tall:
  - `THIS RUN`, then EARNED (with the amber `≈` when it is estimated, and green when paid, as on the card), TIME and
    FLOWN, each with its small label, separated by hairlines;
  - the toggle on the right;
  - the whole line is also a click target that expands the panel;
  - there are no scope tabs, HISTORY or ARCHIVE RUN;
  - the numbers are always THIS RUN, whatever scope the expanded view had selected;
  - between runs the line reads `THIS RUN · NO RUN YET` or `THIS RUN · LAST RUN · <date>`, using the same `between`
    text the expanded panel uses today.
- **Expanded**, the panel is today's layout, unchanged except for the toggle and the tips on the card labels and
  controls (§5).
- **Persistence:**
  - the state is kept in `localStorage` under `bca.earnCollapsed`, per device, like `bca.earnScope`;
  - the first-run default is **collapsed** (the owner does not need the full panel most of the time);
  - if `localStorage` is unavailable, the state lasts until the screen closes.
- **Banners** (the ARCHIVE confirmation, RUN ARCHIVED · UNDO, errors) render below the panel in both states, so the
  UNDO that follows an archive is never hidden by a collapse.
- **Narrow widths** (below 900 px, e.g. the Fire HD 10 at 800 × 1280):
  - the collapsed line must stay on one line;
  - the stat labels may shorten (EARNED → EARN is not wanted; drop the `aUEC` unit instead) before anything wraps;
  - the builder verifies this at 800 px width.

## 5. Help texts

Each entry shows: where it goes, the key, the title, the body, and the meta line in brackets. The keys are a
suggestion: the builder may rename them consistently.

### Settings › LOG

- `log.section` (section heading)
  - Title: LOG
  - Body: Where BCA reads Star Citizen's Game.log. It feeds your contracts, stop confirmations, your start location
    and quantum travel times. BCA only reads it.
- `log.installs` (DETECTED INSTALLS)
  - Title: DETECTED INSTALLS
  - Body: Star Citizen installs found on this PC (LIVE, PTU…). Pick one to read its Game.log.
  - Meta: [THIS PC ONLY]
- `log.manualPath` (MANUAL PATH)
  - Title: MANUAL PATH
  - Body: Read a Game.log from another folder. A manual path is used until you pick a detected install again.
  - Meta: [THIS PC ONLY]
- `log.resync` (RESYNC LOG)
  - Title: RESYNC LOG
  - Body: Reads the whole Game.log again to catch anything missed, then keeps following new lines. Safe to press at
    any time.
- `log.confirm` (CONFIRM STOPS FROM THE GAME LOG)
  - Title: CONFIRM STOPS FROM THE LOG
  - Body: When the log reports a pickup or drop-off as done. ASK: the stop card waits for your CONFIRM. AUTOMATIC:
    BCA marks it done by itself, and UNDO reverts it.
  - Meta: [DEFAULT ASK]

### Settings › TABLET / LAN

- `lan.section` (heading)
  - Title: TABLET / LAN
  - Body: Lets a tablet or phone on your home network open BCA as a second screen.
- `lan.access` (LAN ACCESS)
  - Title: LAN ACCESS
  - Body: Turns network access on or off. When off, only this PC can connect. The first time, Windows may ask to
    let BCA through the firewall.
- `lan.rotateCode` (ROTATE CODE)
  - Title: ROTATE CODE
  - Body: Makes a new 6-digit pairing code. Devices already paired stay connected.
- `lan.unpairAll` (UNPAIR ALL DEVICES)
  - Title: UNPAIR ALL DEVICES
  - Body: Disconnects every paired device and changes the code. Each one must pair again.
- `lan.https` (HTTPS)
  - Title: HTTPS
  - Body: Encrypts the connection to tablets. Each tablet installs BCA's certificate once, from TABLET SETUP. If
    anything fails, tablets fall back to plain HTTP.
  - Meta: [THIS PC ONLY]
- `lan.port` (PORT)
  - Title: PORT
  - Body: The network port tablets connect to. Change it only if another program already uses it.
  - Meta: [DEFAULT 4787 · THIS PC ONLY]

### Settings › SHIP

- `ship.section` (heading)
  - Title: SHIP
  - Body: The ship you haul with. Its cargo grids decide how much fits, the largest box it takes, and the hold plan.
- `ship.maxBox` (the `MAX BOX n` text in a ship line; optional, tip on the selected ship's line only)
  - Title: MAX BOX
  - Body: The largest container this ship's grids accept. Contracts are split into boxes no bigger than this.
- `ship.calibrateHologram` (CALIBRATE HOLOGRAM)
  - Title: CALIBRATE HOLOGRAM
  - Body: Lines up this ship's cargo grids inside its 3D hologram, so the Hold view draws boxes in the right place
    in the hull. Needed only if the grids look out of place.
  - Meta: [THIS PC ONLY · DOES NOT CHANGE THE HOLD PLAN]

### Settings › CAPTURE

- `capture.section` (heading)
  - Title: CAPTURE
  - Body: Reads contracts from the game screen. On a contract (or the Freight terminal), press the hotkey or SCAN.
    BCA takes a picture of the calibrated area and reads it.
- `capture.hotkey` (CAPTURE HOTKEY)
  - Title: CAPTURE HOTKEY
  - Body: A global key that scans the game screen while you play. It needs Ctrl, Alt or Shift, unless it is an
    F-key.
  - Meta: [THIS PC ONLY]
- `capture.store` (STORE CAPTURES)
  - Title: STORE CAPTURES
  - Body: Keeps a copy of each scanned image on this PC, so a bad read can be checked later. When off, only the
    text that was read is kept.
  - Meta: [THIS PC ONLY]
- `capture.autoAdd` (AUTO-ADD CLEAN SCANS)
  - Title: AUTO-ADD CLEAN SCANS
  - Body: A scan with nothing uncertain goes straight into the Manifest, with UNDO. When off, every scan opens the
    review first. Uncertain scans always open the review.
  - Meta: [THIS PC ONLY]
- `capture.calibrate` (CALIBRATE)
  - Title: CALIBRATE
  - Body: Marks where the contract details sit on your screen. Do it again after you change resolution or UI
    scale. Scans read only that area.
  - Meta: [NEEDED BEFORE THE FIRST SCAN]
- `capture.calibrateFreight` (CALIBRATE FREIGHT TERMINAL)
  - Title: CALIBRATE FREIGHT TERMINAL
  - Body: Marks where the Freight terminal's box list sits on screen, so a scan there reads the boxes waiting at a
    pickup and their sizes.
- `capture.taught` (TAUGHT BOX SIZES)
  - Title: TAUGHT BOX SIZES
  - Body: Box sizes you confirmed in Freight terminal reviews. BCA uses them to recognise boxes on later scans.
    FORGET a size that keeps being misread, then teach it again.

### Settings › ROUTE COSTS

- `costs.section` (heading)
  - Title: ROUTE COSTS
  - Body: How the route planner weighs stops. Each value counts as extra Gm flown, so a higher value makes the
    planner avoid that kind of stop even if the route gets longer.
- `costs.stopCost` (Stop cost (Gm))
  - Title: STOP COST
  - Body: Added for every stop, as if you flew this many extra Gm. Raise it for routes with fewer stops. Lower it
    to let the planner add a stop to save distance.
  - Meta: [DEFAULT 20 · CHANGES THE ROUTE ORDER]
- `costs.cityExtra` (City extra (Gm))
  - Title: CITY EXTRA
  - Body: Added on top for a stop in a landing-zone city, which costs more time on foot and in elevators. Raise it
    to visit cities less.
  - Meta: [DEFAULT 15 · CHANGES THE ROUTE ORDER]
- `costs.noElevator` (No-elevator extra (Gm))
  - Title: NO-ELEVATOR EXTRA
  - Body: Added on top for a place without an external freight elevator, where cargo is moved by hand. Raise it to
    avoid them.
  - Meta: [DEFAULT 10 · CHANGES THE ROUTE ORDER]
- `costs.gateHop` (Gate hop (Gm))
  - Title: GATE HOP
  - Body: The cost of a jump between systems through a gateway. Raise it to finish one system before crossing to
    the next.
  - Meta: [DEFAULT 50 · CHANGES THE ROUTE ORDER]
- `costs.nearFull` (Near-full %)
  - Title: NEAR FULL
  - Body: The Route's hold timeline marks a stop NEAR FULL when the hold is at least this full after it. It is a
    warning only and does not change the route.
  - Meta: [DEFAULT 90%]
- `costs.nearEmpty` (Near-empty %)
  - Title: NEAR EMPTY
  - Body: The hold timeline marks a stop NEAR EMPTY when the hold is this full or less after it, and also when it is
    completely empty, except after the last stop. It is a warning only and does not change the route.
  - Meta: [DEFAULT 30%]
- `costs.reset` (RESET DEFAULTS)
  - Title: RESET DEFAULTS
  - Body: Puts every route cost and both hold warnings back to BCA's defaults.

### Settings › SCREEN READING

- `reader.section` (heading)
  - Title: SCREEN READING
  - Body: Who reads a scanned image. CLAUDE or OPENAI: an AI model, which is more forgiving and needs your API key
    (each read costs a little). OCR ONLY: read on this PC, free, no key.
  - Meta: [THIS PC ONLY]
- `reader.claudeModel` (CLAUDE MODEL)
  - Title: CLAUDE MODEL
  - Body: The Claude model ID used for reads. Keep the default unless you know you want another.
- `reader.workspace` (CLAUDE WORKSPACE ID)
  - Title: CLAUDE WORKSPACE ID
  - Body: Needed only for an organisation API key that is not tied to one workspace. Most personal keys leave this
    empty.
- `reader.openaiModel` (OPENAI MODEL)
  - Title: OPENAI MODEL
  - Body: The OpenAI model ID used for reads, when OPENAI is chosen.
- `reader.key` (both API KEY rows)
  - Title: API KEY
  - Body: Your key for this provider. It is stored encrypted on this PC, never shown again and never sent to
    tablets. A key in the environment (ANTHROPIC_API_KEY / OPENAI_API_KEY) also works.

### Manifest › EARNINGS

- `earn.scope.run` (THIS RUN)
  - Title: THIS RUN
  - Body: Since your last ARCHIVE RUN.
- `earn.scope.opened` (SINCE BCA OPENED)
  - Title: SINCE BCA OPENED
  - Body: Since BCA was last started on this PC.
- `earn.scope.today` (TODAY)
  - Title: TODAY
  - Body: Since midnight, local time.
- `earn.scope.all` (ALL TIME)
  - Title: ALL TIME
  - Body: Every archived run plus the current one.
- `earn.history` (HISTORY)
  - Title: HISTORY
  - Body: Your archived runs and what each one earned.
- `earn.archive` (ARCHIVE RUN)
  - Title: ARCHIVE RUN
  - Body: Closes this run. Finished, failed and abandoned contracts move to HISTORY, and active ones stay. The next
    run starts its count from zero.
- `earn.earned` (EARNED)
  - Title: EARNED
  - Body: Rewards of the contracts completed in this view. Green: the game log shows the payment. Amber ≈: counted
    from the contract, and the payment has not been seen yet.
- `earn.toEarn` (STILL TO EARN)
  - Title: STILL TO EARN
  - Body: Rewards of the contracts still open. Contracts without a known reward are counted under it.
- `earn.delivered` (DELIVERED)
  - Title: DELIVERED
  - Body: Cargo dropped off in this view, in SCU and boxes.
- `earn.time` (TIME)
  - Title: TIME
  - Body: Time spent in runs within this view. A run starts when a contract becomes active and ends at ARCHIVE RUN;
    time between runs does not count. Below it: EARNED per hour of that time.
- `earn.flown` (FLOWN)
  - Title: FLOWN
  - Body: Distance between the stops you completed, the estimated quantum travel time, and the number of stops.
- `earn.toggle` (the ▴/▾ toggle)
  - Title: EARNINGS
  - Body: Shows or hides the details. When collapsed, the line shows only this run.

### Other screens (non-obvious controls only)

- `top.scan` (TopBand SCAN)
  - Title: SCAN
  - Body: Reads the contract (or Freight terminal) on the game screen now. It does the same as the capture hotkey.
- `route.stopDone` (STOP DONE)
  - Title: STOP DONE
  - Body: Opens the panel to finish the next stop. CONFIRM STOP records the pickups and drop-offs as planned. ADJUST
    SCU lets you enter the amounts that really moved.
- `route.autoOrder` (AUTO-ORDER)
  - Title: AUTO-ORDER
  - Body: BCA picks the cheapest stop order, using ROUTE COSTS.
- `route.manual` (MANUAL)
  - Title: MANUAL
  - Body: Keeps the current stop order and lets you rearrange it by dragging the stops. BCA stops re-optimising until
    you press AUTO-ORDER.
- `route.method` (the EXACT / HEURISTIC chip)
  - Title: EXACT / HEURISTIC
  - Body: EXACT: the best order was proven. HEURISTIC: there were too many stops to check every order, so a very
    good one was found.
- `route.start` (the START row's `START ·` label)
  - Title: START
  - Body: Where the route begins. It is read from the game log when you plot a quantum route or open a station's
    inventory. Set it by hand if it is wrong.
- `hold.before` (BEFORE)
  - Title: BEFORE
  - Body: The hold as you arrive at this stop. Numbered boxes come off, in that order.
- `hold.after` (AFTER LOADING)
  - Title: AFTER LOADING
  - Body: The hold after this stop's loads. Drag a box (or tap it, then tap a spot) to place it yourself.
- Manifest view tabs:
  - `manifest.contracts` (CONTRACTS)
    - Title: CONTRACTS
    - Body: One card per contract, with its drop-offs and pickups.
  - `manifest.pickups` (PICKUPS)
    - Title: PICKUPS
    - Body: What to collect, grouped by place.
  - `manifest.dropoffs` (DROP-OFFS)
    - Title: DROP-OFFS
    - Body: What to deliver, grouped by place.

The builder confirms each of these against the code (e.g. `HoldScreen`, `RouteHeader`, `StartRow`, `TopBand`,
`ManifestScreen`). An entry whose control does not exist as described is dropped and noted, not invented.

## 6. Constraints

- All UI copy is in English (repo rule). Touch targets stay at least 56 px. Tips add no height to any layout.
- Existing tests that query by role and name keep passing, so tips change no accessible names.
- The tooltip lives in the client only. There are no protocol, state or server changes.
- Settings stays loopback-gated exactly as today, and tips only explain.

## 7. Testing

- **`Tip`:**
  - hover opens it after the delay and leave closes it;
  - focus-visible opens it, and Esc and blur close it;
  - `aria-describedby` and `role="tooltip"` are set;
  - it works on a disabled button;
  - a tap on a label toggles it on a coarse pointer;
  - a button tap on a coarse pointer opens no tip and still fires `onClick`;
  - only one tip is open at a time.
- **The catalog test** (§3.3).
- **EarningsSummary:**
  - it is collapsed by default;
  - the toggle expands and collapses, and persists to `localStorage`;
  - the collapsed line shows THIS RUN's EARNED, TIME and FLOWN even when another scope is selected;
  - the between-runs text;
  - the UNDO banner stays visible after collapsing.
- **Controller check in a real browser:**
  - hover tips on Settings at 1920 px;
  - a tip near the right and bottom edges flips or clamps;
  - EARNINGS collapsed at 800 × 1280 stays on one line.

## 8. Calls made without the owner (check while reading)

- The collapsed EARNINGS state is the default on first run.
- Button anchors show no tip on touch, so the first tap keeps working.
- Tip bodies are sentence case, not the UI's uppercase, for readability.
- The Near-full and Near-empty tips say plainly that they are display warnings, not costs. They are not moved out of
  ROUTE COSTS in this pass.
- The tip set on other screens is kept to the list in §5. No tip on every Hold or Map control.
- The builder corrected five §5 texts against the code, and §5 now carries the shipped wording (`helpText.ts`):
  `route.stopDone` (STOP DONE opens the panel; CONFIRM STOP and ADJUST SCU finish the stop), `route.manual`
  (stops are rearranged by dragging until AUTO-ORDER), `manifest.contracts` (cards, not rows), `costs.nearEmpty`
  (an empty hold counts too, except after the last stop) and `earn.time` (time in runs only, from active contract
  to ARCHIVE RUN).
