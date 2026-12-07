# In-game overlay — design (2026-12-03)

Status: design agreed with the owner in conversation; awaiting the owner's approval of this document. Nothing is
built. Each rule is tagged **[owner]** (the owner decided it) or **[call]** (the designer's call, open to correction).

## 1. Intent

While loading cargo in Star Citizen the owner carries one box at a time with the tractor beam and needs to see where
that box goes in the hold. Today that means looking at the tablet or alt-tabbing. The overlay puts "a second screen
inside the game screen": the 3D hold and the next stop, drawn over the game, usable without leaving it.

The owner pulls cargo from the freight elevator **one destination at a time**: everything at this station that goes
to the same drop-off comes up together, whatever contracts it belongs to. The overlay follows that habit.

## 2. Goals, non-goals, anti-goals

**Goals**

- G1. See, over the game, where the boxes of the destination being loaded go in the hold, and what comes off here.
- G2. See where the owner is and where to fly next.
- G3. Operate it without leaving the game: hotkeys while playing, the mouse only in an explicit edit mode.
- G4. The hold stays on the stop the owner is physically at until they arrive somewhere else, on the overlay and on
  the tablet's Hold screen alike.
- G5. The hold camera angle is one shared value across the overlay and every tablet.

**Non-goals (this project)**

- Marking a destination group as loaded, or a ✓ per group. Pressing ▶ is the owner's "done with this one". [owner]
- Syncing the selected group between overlay and tablet. Camera only for now; may be added later. [owner]
- Driving the selection from the Freight Manager reader or any other automatic source. [owner]
- A Windows system-tray entry. BCA has no tray today. [call, accepted]
- Telling commodities apart in 3D inside one destination group. [owner] (The cargo marks of 0.3.9 now come with the
  shared hold rendering; the overlay adds nothing of its own for this, see §5.5.)
- Changing the capture hotkey's default (`Ctrl+Shift+F9`). The owner noted Ctrl is "go prone" in their bindings; it
  is already configurable. Worth a follow-up, not part of this work. [call]
- Exclusive-fullscreen support, non-Windows platforms, moving boxes or editing cargo from the overlay.

**Anti-goals** — it fails, even if it works technically, when:

- the hold view moves on to the next stop while the owner is still loading (the problem that started G4);
- the overlay ever traps the mouse or keyboard so the game cannot be played;
- anything is injected into the game, or the game's memory is read (BCA is read-only toward the game);
- it costs noticeable FPS while nothing on it is changing.

## 3. Constraints

- **Read-only toward the game.** The overlay is an ordinary top-level window. Hotkeys are read by key-state polling
  (`src/main/capture/keyStateHotkey.ts`), which does not consume the key: **the game receives every overlay hotkey
  too**, so they must be keys with no function in the owner's bindings.
- **Borderless windowed only** (the owner's mode). Exclusive fullscreen hides any overlay. Settings says so.
- **Architecture as it is:** all state in the main process, clients receive snapshots over the WebSocket; the overlay
  is one more client of the same React app.
- Repository content and UI copy in English.
- The existing accelerator rule stands: a hotkey needs a modifier unless it is an F-key (`src/shared/accelerator.ts`).

## 4. Approaches

| | Approach | Trade-off |
|---|---|---|
| **A — chosen** [owner] | **One transparent window the size of the game's display**, both pieces inside it, loading the same client at an `/overlay` route. Click-through while playing; takes the mouse while editing. | One window and one renderer; drag, resize and dimming are plain CSS. If it stuck in edit mode it would cover the screen, so leaving edit mode must be fail-safe (§5.3). |
| B | Two small windows, one per piece. | A stuck window blocks only its own area, but: two renderers (~100 MB more RAM), positions to sync, a third window for the dimming. |
| Dropped | Hooking the game's renderer. | Breaks the read-only rule and risks the anti-cheat. |
| Dropped | Xbox Game Bar widget. | A different platform (UWP), opens only with Win+G. |

**Spike (2026-12-03, throwaway, run by the owner over the live game, borderless, display 1920×1080):** a transparent
always-on-top full-display Electron window shows over the game; clicks pass through while it ignores mouse events;
taking focus for edit mode works and the page receives clicks; key-state polling fires with the game focused.
Findings that shape the design:

- Leaving edit mode with `blur()` alone did **not** give focus back to the game in three tries; the game regained it
  about 1–2 s later (most likely a click). Returning focus with `SetForegroundWindow` was **not exercised**.
- FPS was **not measured** across hidden / static / animated. The owner noticed no problem with the static overlay.

The spike lives outside git (`C:\Projects\BCA\.superpowers\brainstorm\overlay-spike\`) and is not to be built upon.

## 5. Design

### 5.1 The window

- Created by the main process only when the overlay is enabled in Settings; **off by default**; disabled = no window
  at all. [owner: on/off lives in Settings]
- Transparent, frameless, always on top (above a borderless game), not in the taskbar, covering the display the game
  is on. Which display: the builder's choice of mechanism, falling back to the primary display. [call]
- Loads the local client at an overlay route. It renders only the overlay: no app chrome, transparent background.

### 5.2 Two pieces [owner]

1. **Next-stop bar** — thin, default top centre.
2. **Hold card** — the 3D hold with the ◀ ▶ selector, default lower right.

Each is shown or hidden on its own. **Both can be moved** in edit mode (the owner asked for this explicitly after the
spike, where only the card moved). The hold card can also be resized: by dragging a corner, and by S / M / L presets.
Positions, card size, visibility, playing opacity are saved and survive a restart.

### 5.3 Two states [owner]

**Playing** (default)

- Pieces at about 40 % opacity (adjustable in edit mode). [call: the default value]
- The whole window ignores the mouse: every click reaches the game. The window cannot take focus.
- Nothing animates. The 3D redraws only when what it shows changes.

**Editing** (toggled by the edit hotkey)

- The game dims slightly; pieces turn opaque with a dashed border; the window takes focus and the mouse.
- The owner can: drag either piece by a DRAG tab; resize the hold card (corner, S / M / L); rotate the hold camera
  by dragging in it (§5.8); and, from a menu on the corner symbol, toggle the bar, toggle the hold card, toggle the
  hologram, set the playing opacity, and move the hold on to the next stop (§5.7).
- Leaving: the same hotkey. **Fail-safe [call]:** the hotkey is read by key-state polling, which works whatever
  window has focus, so it cannot be swallowed by the overlay; and edit mode also ends whenever the overlay window
  loses focus (alt-tab, a click on another monitor). There is no state in which the window keeps the mouse without
  the owner being able to leave with one key.
- **Focus back to the game [call, not objected to, unverified]:** on entering edit mode the overlay remembers which
  window was in front; on leaving it asks Windows to bring that window forward again (`SetForegroundWindow`). This is
  a window-manager request, not input sent to the game. Windows may refuse it; then one click on the game restores
  focus, which is the behaviour the spike showed. The builder must have the owner verify this in game.

**Hidden** — the hide hotkey hides both pieces; only a small symbol stays in a corner. [owner: "just a small symbol"]
Pressing it again shows them. Hidden-by-hotkey is not saved: BCA starts with the pieces hidden, and the hide hotkey
shows them [owner ruling 2026-12-07; was "starts with the pieces shown"]. Turning the overlay on in Settings after it
was off shows them.

**The corner symbol** [call, accepted]: always present while the overlay is enabled. Clicking it enters edit mode,
which can only work when the game has released the mouse cursor; the edit hotkey is the main way in. Whether a
click-through window can make one small region clickable over the game is **unverified**; if it cannot, the symbol
is display-only and nothing else changes.

### 5.4 Hotkeys [owner: defaults; call: the rest]

| Default | Action | Works in |
|---|---|---|
| F6 | Edit mode on / off | both states |
| F7 | ◀ previous step | both states |
| F8 | ▶ next step | both states |
| F9 | Hide / show both pieces | both states |

- No modifier, because every modifier does something in the game (the owner: Ctrl is prone). The owner confirmed
  F6–F9 are free in their bindings.
- All four are configurable in Settings with the same key recorder and rule as the capture hotkey.
- Two actions (the capture hotkey included) cannot have the identical combination; Settings refuses the clash.
- **Held modifiers [call]:** an overlay hotkey without a modifier fires even while Shift, Ctrl or Alt is held (the
  owner may be sprinting or crouched when pressing ▶), except when the full combination pressed is another BCA
  hotkey: `Ctrl+Shift+F9` captures and does not also hide. Today's poller matches modifiers exactly
  (`src/main/capture/keyCombo.ts`), so this is a change for the overlay's keys only.
- Watched only while the overlay is enabled, with the same key-state polling and the same fallback as capture.

### 5.5 The hold card

The card shows **one stop** (which one: §5.7) as a short list of **steps** the owner walks with ◀ ▶:

1. **UNLOAD**, when the stop delivers anything: one step for everything that comes off here. [owner]
2. **One step per destination** of the cargo picked up here: all boxes leaving this station for the same drop-off,
   across contracts. A contract with several destinations splits by itself (its Agricium in the Ruin Station step,
   its Processed Food in the Gaslight step). [owner]

This is the grouping the Hold screen's LOAD HERE already uses (`groupByDestination`), with the same destination
letters and colours, so overlay and tablet name things the same way.

**Order of the destination steps [call, accepted]:** the destination delivered **last** comes first, because the
planner puts it deepest; walking ▶ in order then loads back to front. Concretely: the reverse of the route's drop
order, which is the reverse of the tablet's letter order (unknown destinations last). It is the drop order that
decides, not measured depth, so the order is predictable on multi-bay ships and with pinned or off-grid boxes. The owner may select any step at any time;
the order is only a suggestion built into the list. ◀ ▶ wrap around. [call] Arriving at a new stop selects step 1.

**What a step shows**

```
┌──────────────────────────────────┐
│ ◀   A · RUIN STATION    2 / 3  ▶ │
│  Agricium        4 × 8 SCU       │
│  Titanium        2 × 32 SCU      │
│  3 contracts · 96 SCU            │
│                                  │
│   [3D hold]                      │
└──────────────────────────────────┘

┌──────────────────────────────────┐
│ ◀   UNLOAD · 5 boxes    1 / 3  ▶ │
│  88 SCU                          │
│   [3D hold]                      │
└──────────────────────────────────┘
```

- Header: the step (letter and destination, or UNLOAD), and `n / N` — only the position in the list, never progress.
  [owner]
- For a destination step: what the group is made of, one line per commodity with boxes per size, then the number of
  contracts and the total SCU — so the owner knows what to call up on the elevator. [owner]
- With one step only, ◀ ▶ are not drawn.
- No stop to show (no route): the card shows the hold as it is, no steps.

**The 3D view**

- The same hold rendering as the Hold screen (`src/client/components/hold/`), including the FRONT / RAMP marks and
  the ship hologram when the ship has one. [owner] The hologram has its own on/off in the edit menu, on by default.
  [call]
- Destination step selected: that group's boxes lit in the destination's colour at their planned spots, with their
  size marked; the stop's other pickups as outlines; cargo already aboard dimmed. [owner]
- UNLOAD selected: the hold as on arrival, the boxes that come off here lit (with the pull order the Hold screen
  shows), the cargo that stays dimmed. [owner: lit / dimmed; call: pull-order badges]
- Since cargo marks (0.3.9, [design](2026-12-03-cargo-marks-design.md)) merged in: every box top carries its
  commodity's 2-character mark instead of its size, on the card and the tablet's held stop as on the Hold screen
  (held boxes too), and each commodity line of a destination step starts with the same mark badge. No CARGO chips on
  the card or the held stop.
- Display only: no box moving, no ticking, no selection by click.
- Playing: the camera does not move. Redraws only on a change of data, step, camera or size (the canvas already
  renders on demand).

### 5.6 The next-stop bar [owner: content; call: wording]

`AT EVERUS HARBOR · NEXT ▸ RUIN STATION`

- **AT** — where BCA believes the owner is: the held stop's location when a stop is held (§5.7), else the app's
  current location (`currentLocation`) — unless a quantum arrival came after the last location signal (below).
- **NEXT** — the next place to fly to: the first stop of the route that is not at the AT location. As soon as the
  current stop is confirmed (by hand or by the log) NEXT already names the following destination, so the owner can
  set the route while still loading.
- **After a quantum arrival there is no AT** until a location signal names a place again: the arrival line does not
  say where the ship arrived, and `currentLocation` is never cleared on departure, so it would be stale. The bar
  then reads `NEXT ▸ RUIN STATION`. During the jump itself the bar and card still show the place just left; they
  change at the arrival. [call] This needs a small "arrived since the last location signal" fact in the main process.
- No route: `NO ROUTE`.

### 5.7 Which stop the hold shows — the hold rule [owner]

This rule applies to **both** the overlay's hold card and the tablet's Hold screen, so they always show the same stop.

Background: the game logs a pickup objective as completed when the cargo leaves the warehouse (the freight elevator
comes up), before any box is in the ship. With CONFIRM STOPS FROM THE GAME LOG set to AUTOMATIC, BCA then confirms
the stop and the plan moves on — the Hold view jumps to the next stop while the owner still needs to see where this
stop's boxes go. The plan lists only the stops still ahead, so a confirmed stop's hold step is otherwise gone.

Rules:

1. **Manual STOP DONE advances at once**, everywhere. The owner asked for it; nothing is held.
2. **An automatic confirmation never moves the hold view.** The confirmation itself is recorded as
   today (cargo counted, route and bar move on); only the hold view keeps showing the stop the owner is at — its
   unload and its loads, with every box's spot — as it was before the automatic confirmation.
3. **The held stop is released when the owner arrives somewhere else**, from the game log: the end of a quantum jump
   (`Quantum Drive Arrived`), or a station inventory / terminal opened at a different location
   (`RequestLocationInventory` with another location's code). Plotting a route does **not** release it: the owner
   sets the route while still loading.
4. **Manual way out [call, accepted]:** a control releases the held stop by hand — in the overlay's edit menu, and
   on the Hold screen next to the held stop — for when BCA misses an arrival (a short hop without quantum travel).
5. A manual STOP DONE given while a stop is held (for a part still open) releases it too. [call, from rule 1]
6. After release, or when nothing is held, the hold view shows the route's next stop, as today. So after arriving
   the card shows the new stop's work, and with nothing held it shows what waits at the stop being flown to. [owner]

**What counts as automatic and what as manual [call, from the owner's principle "what I tap may advance; what BCA
does on its own must not"]:**

| Confirmation | Counts as | Hold view |
|---|---|---|
| Game log completion applied by AUTOMATIC (`autoConfirmBatch`, `src/main/logPipeline.ts`) | automatic | held |
| A clean freight terminal read applied on its own (`src/core/reader/freight/apply.ts`) | automatic | held |
| CONFIRM tapped on a GAME LOG line in ASK mode | manual | advances |
| STOP DONE / STOP COMPLETE, SCU HERE? CONFIRM / NONE HERE, PARTIAL TURN-IN | manual | advances when it completes the stop |

All of these reach the store as `origin: 'user'` batches today, so the distinction has to be made where each batch
is dispatched, not in the reducer.

Requirements the mechanism must meet (the mechanism is the builder's):

- An automatic confirmation of only **part** of a stop (the pickup done, a delivery still open) must not shrink
  what the held view lights: the boxes it just counted as collected still show as this stop's work.
- Work that appears for the same place while it is held (a contract accepted at that station) must appear in the
  held view too.
- The held stop is state of the main process shared with every client, and survives a BCA restart.
- The Hold screen shows plainly that it is holding a confirmed stop, with the control from rule 4. Its preview of
  later stops keeps working.
- **A held stop is display-only on the Hold screen [call]:** no ticking, no dragging boxes, no STOP COMPLETE on it —
  the automatic confirmation already recorded the cargo. It is still strictly more than today, where the stop
  vanishes. Correcting where boxes really went stays possible after release with the existing tools for cargo
  aboard. Making a held stop editable is a possible follow-up.

Known limits of the release signals, to be budgeted in the plan:

- `Quantum Drive Arrived` is matched today only for travel-time learning (`src/core/log/qtJumps.ts`), for the owner's
  own vehicle; it is not in the log-to-commands path and does not name the place. Rule 3 needs it wired in.
- Inventory codes resolve only for locations listed in `data/reference/location-codes.json`; elsewhere that signal
  is absent, which is what the manual release (rule 4) is for.

### 5.8 Shared camera [owner]

The hold camera's viewing angle is one value kept by the main process: rotating the hold on a tablet turns it in the
overlay, and rotating it in the overlay (edit mode only) turns it on the tablets. It is saved across restarts.

- Consequence, stated to the owner: every connected device now shows the same angle; today each keeps its own.
- What is shared is the direction the camera looks from (the Hold screen's ISO / TOP / SIDE presets and free orbit
  both set it). Each client still frames the hold to fit its own size. [call]
- Last change wins. [call]
- The owner wants to try camera-only sync first and may ask for more (the selected group) later.

### 5.9 Settings (this PC only, like the capture settings) [call]

A new OVERLAY section: on/off, the four hotkeys, a note that the game must be in borderless windowed mode. Layout
values (positions, size, visibility, opacity, hologram on/off) are edited in the overlay's edit mode and saved with
the settings.

## 6. Left to the builder

- How the overlay window finds the game's display; how positions are stored so they survive a resolution change.
- The route and component structure of the overlay client; reuse versus extraction of Hold screen code. The step
  list (UNLOAD + destinations, their order and contents) should be pure, tested logic shared where it makes sense.
- Where the held stop and the shared camera live (app state or beside it), the snapshot format, and the exact log
  signals wiring, within the requirements of §5.7 and §5.8.
- How camera changes are sent (on release, throttled while dragging) so two devices do not fight.
- Visual design of the pieces, within the app's existing look; minimum and maximum card size; the S / M / L sizes.
- Tests: pure logic by unit tests as the project does; window focus, click-through and FPS can only be checked by
  the owner in game — the plan must end with a checklist for that, including the two unverified points below.

## 7. Unverified — the owner must check these in game during the build

1. Leaving edit mode returns focus to the game through `SetForegroundWindow` (else: one click).
2. The corner symbol is clickable when the game shows a cursor.
3. FPS with the real overlay: hidden versus shown, with the 3D hold on screen.

## 8. Decisions log

| Decision | By |
|---|---|
| Layout: separate bar and hold card, each toggled alone | owner |
| Selection always by hand; `n / N` is position only | owner |
| Hidden state is a small corner symbol | owner |
| Playing / editing states, edit by hotkey | owner |
| Both pieces movable; hold card resizable | owner |
| One full-display transparent window (approach A), after a spike | owner |
| Hotkeys F6 / F7 / F8 / F9, no modifier, configurable | owner |
| Steps grouped by destination, not by contract; UNLOAD first | owner |
| No "loaded" mark; no commodity distinction in 3D within a destination | owner |
| Hold stays on the current stop after an automatic confirmation, until arrival; manual STOP DONE advances | owner |
| The hold rule applies to the tablet's Hold screen too | owner |
| FRONT / RAMP marks and hologram shown; camera still while playing | owner |
| Camera angle shared between overlay and tablets; camera only for now | owner |
| On/off in Settings; no system tray; symbol click as a secondary way in | designer, accepted |
| Deepest-first step order; wrap-around; step 1 on arrival | designer |
| `SetForegroundWindow` on leaving edit mode; edit mode ends on focus loss | designer |
| Automatic = AUTOMATIC log confirmation and auto-applied freight reads; every tap is manual | designer |
| A held stop is display-only on the tablet's Hold screen | designer |
| No AT on the bar between a quantum arrival and the next location signal | designer |
| Overlay hotkeys fire with modifiers held, unless the combination is another BCA hotkey | designer |
| Step order is reverse drop order, not measured depth | designer |
| Overlay off by default; hidden-by-hotkey not saved; hologram toggle in the edit menu | designer |
| The pieces start hidden at BCA start; the hide hotkey shows them (enabling in Settings shows them) | owner, 2026-12-07 |

## 9. Amendments after the build review (2026-12-03)

- UNDO right after an automatic confirmation restores the hold as it was before that batch (in memory only; any
  manual batch ends it), so the stop is no longer held and its counts are not doubled.
- The corner symbol is detected by polling the cursor every 100 ms against its square, shared by the page and the
  main process; the window installs no mouse hook (no `forward` on `setIgnoreMouseEvents`).
- The step selection is anchored on the stop's place only: it survives the first automatic confirmation (the stop
  becoming held where the owner is) and NEXT STOP at the same place; a window made again opens on step 1.
- The hotkey clash check runs only when a change touches the overlay hotkeys or the capture hotkey, or turns the
  overlay on; a layout change and turning it off always pass, even with a clash loaded from an old settings file.
