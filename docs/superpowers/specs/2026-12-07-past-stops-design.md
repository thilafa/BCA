# Past stops — design

Status: draft for owner review, 2026-12-07. Conversation in Portuguese; this record in English.

## 1. Intent

The owner sometimes holds a box in game and needs to know whether it is in the right place: where it was loaded and
where it goes. Since 0.3.12 the destination, COLOR BY and the x-ray answer most of that. What is still missing is the
**history**: today a stop leaves the route once it is done, the done rows on the Route screen cannot be opened, and
nothing links a box aboard to the stop where it came aboard.

The goal is to make the run's past **followable**: the whole route stays drawn, done stops stay greyed out, and
tapping a done stop shows what happened there and what came after, with a way to see its boxes in the hold. This
should keep a mistake from blocking a run and make the flow feel more natural.

## 2. Goals, non-goals, anti-goals

**Goals**
- G1. Every done stop of the current run can be opened from the Route list and from the 3D route map.
- G2. A past stop's detail shows what was picked up and dropped there (commodity mark, SCU, boxes, destination or
  origin) and what happened to that cargo afterwards.
- G3. SHOW IN HOLD opens the hold **as it is now** and lights the boxes loaded at that stop. Boxes from that stop that
  were already delivered are listed beside the hold.
- G4. The route on the map is always drawn in full: visited stops greyed but visible, in order.

**Non-goals (this package)**
- A "current stop" concept, or a single NEXT STOP place. Discussed and deferred; the owner chose to start with the
  history only.
- A departure confirmation. Owner ruling: pressing NEXT STOP already confirms. The log may advance on its own, and
  the existing `CONFIRM STOPS FROM THE GAME LOG: ASK | AUTOMATIC` setting already covers "fully automatic".
- Tapping a box in the hold to see where it was loaded (option C of the brainstorm). Left for later; the only entry
  point now is the route.
- Past stops of archived runs (HISTORY panel). Current run only.
- Restoring old box positions. Owner decision: a past stop always shows the current arrangement, which is assumed to
  be the most correct.

**Anti-goals**
- Looking at the past must never hide or change the present. The next stop stays visible while a past stop is open,
  and no planning or cargo state changes from opening one.
- No new global "viewing the past" mode across screens.

## 3. Constraints

- Existing done-stop data: `Run.stops: StopRecord[]` (`src/core/model/types.ts`), recorded by `trackRun` /
  `recordStop` (`src/core/model/run.ts`). A record has `place`, `at`, `cargo: StopCargo[]` (per **contract** and side,
  SCU and box count) and `leg`. It does **not** say which objective, pickup leg or boxes moved.
- Aboard box ids (`${objectiveId}#k`) are recomputed per segment, so they are not a stable identity across stops.
- Commands already carry what is needed: `cargo.pickedUp { objectiveId, scu, legId?, boxIds? }` and
  `cargo.delivered { objectiveId, scu, boxIds? }`.
- Saved state must stay loadable: runs recorded before this change have no new fields.
- Touch targets at least 56 px; works on the Fire HD 10 (Silk) and at 360 px wide; colours as in AGENTS.md (cyan for
  action and next stop, amber for estimates, magenta only for the route line).
- Clients receive state snapshots; anything derived for display should be computed from the snapshot, without new
  server commands.

## 4. Approaches considered

- **A. Past stops clickable in the route (Route list + map).** The done row opens in place; the map highlights the
  same stop; SHOW IN HOLD lights that stop's boxes in the current hold. Medium cost. **Chosen by the owner.**
- **B. One timeline across the app.** A 1…N strip on Route and Hold; picking a stop puts every screen into "viewing
  stop k". Most unified, but a global mode makes it easy to act on the past by mistake, and it costs the most.
  Rejected (anti-goal).
- **C. From the box.** Tap a box in the hold for LOADED AT STOP k → GOES TO …. Smallest, answers the box question
  directly, but leaves the map out. Deferred (owner: "deixa só clicar na rota").

Within A, two layouts were mocked (`.superpowers/brainstorm/934-1796626448/content/past-stops.html`). The owner chose
**A: the detail opens inside the list (accordion)**, over B, which replaced the top panel with a "VIEWING STOP n"
bar.

## 5. Design (owner decisions)

### 5.1 Route list

- The done stops stay in the list above the remaining ones, in completion order and numbered in run order (1, 2, 3…).
  The remaining stops continue the numbering. Today's `DoneStops` HIDE/SHOW DONE toggle stays.
- Each done row is a button. Tapping it expands it **in place** (accordion). Only one done row is open at a time;
  tapping it again, or opening another, closes it.
- The open detail shows one line per movement:
  - `PICK  [mark] 32 SCU · 2 BOXES → <DESTINATION>`
  - `DROP  [mark] 32 SCU · 2 BOXES · FROM <PICKUP PLACE>`
- An **AFTER** line follows: what happened later to the cargo picked up here. For example: `AG delivered at stop 3 ·
  ST still aboard`.
- A **SHOW IN HOLD** button (cyan) ends the detail.
- The next stop's card and the rest of the list stay where they are while a detail is open.

### 5.2 Map

- The route is always drawn in full: the flown part as the faded trail (already there, Polish 4), the rest as the
  magenta route.
- Each visited stop has a grey marker with its run number and a check (`2 ✓`).
- Tapping a visited marker opens that stop's detail in the list (scrolling it into view) and rings the marker in
  cyan. Opening a done row in the list rings its marker the same way.

### 5.3 SHOW IN HOLD

- Opens the Hold screen with the hold **as it is now**, plus a bar: `BOXES LOADED AT STOP 2 · <PLACE>` with
  **CLEAR**.
- The boxes loaded at that stop and still aboard are lit. Everything else is dimmed, using the 0.3.12 x-ray /
  focus-pin mechanism.
- A side panel lists:
  - **LOADED AT STOP n**: per commodity, the boxes aboard and where they go;
  - **ALREADY DELIVERED**: the boxes from that stop that are gone, with the stop and place where they were delivered.
- CLEAR, or any other focus choice in the hold, ends the highlight.

## 6. Proposals filled in by the controller (owner may correct)

- **P1. Record what moved, per objective and leg.** `StopRecord` gains an optional list,
  `moves?: { objectiveId, legId: string | null, side: 'pick' | 'drop', scu, boxes }[]`, filled by `recordStop` from the
  command (merged within a stop like `cargo`). `cargo` stays as it is for the existing views and archived runs.
  Reason: the detail and the AFTER line need the objective and leg; the contract alone is not enough.
- **P2. "Loaded at stop k" is derived, not a new box identity.** A box aboard belongs to stop k when its objective
  was picked up at stop k. When the same objective was picked up at more than one stop, all its aboard boxes light up,
  and the side panel says `PART LOADED HERE (n of m SCU)`. Reason: aboard box ids are not stable across stops, and
  stable identity would be a much larger change for a rare case.
- **P3. Older records.** A stop recorded before P1 has no `moves`. Its detail falls back to `cargo` (per contract,
  without marks per objective when a contract has several commodities). AFTER and SHOW IN HOLD are then based on the
  contract's objectives at that place. A stop without enough data hides SHOW IN HOLD rather than showing a wrong
  highlight.
- **P4. Which stop is open is per device** (screen state, like the HIDE/SHOW toggle). It is not shared through the
  server and not persisted. The Hold highlight from SHOW IN HOLD is per device too.
- **P5. Unknown place.** A done stop with `place: null` reads `UNKNOWN PLACE`, still opens, and has no map marker.
- **P6. Visiting the same place twice** gives two numbered markers at the same spot. They are drawn as one marker
  labelled `2 · 5 ✓`; tapping it opens the most recent one.
- **P7. UNDO.** Done stops are derived from `run.stops`, which UNDO and replay already keep consistent. An open
  detail whose stop disappears after UNDO simply closes.

### 6.1 Builder-check answers (controller's calls)

- **P8. Numbering does not change anywhere.** Remaining stops keep 1…N on every screen (Route, Hold header,
  HoldTimeline, overlay, map). Done stops carry **no number**: they are named by check, time and place
  (`✓ 13:21 · HDMS-EDMOND`), in the list, on the map, in the SHOW IN HOLD bar
  (`BOXES LOADED AT HDMS-EDMOND · 13:21`) and in AFTER (`AG delivered at Port Tressler 13:44`). This supersedes the
  "2 ✓" / "STOP 2" labels of §5 and the mockup. Reason: continuing the numbering only on Route would make the next
  stop "4" there and "STOP 1 / 3" in the Hold; changing every screen is out of scope. Cost if wrong: relabelling later.
- **P9. "The hold as it is now"** = the boxes aboard right now, drawn where they sit now: the next stop's BEFORE
  LOADING view. SHOW IN HOLD switches the Hold to the next stop and BEFORE, then pins the highlight. With no remaining
  stops the hold is drawn empty (or with what is still aboard) and the side panel still lists the stop's boxes as
  delivered. The highlight is a new focus-pin kind (`{ kind: 'stop', at }`) in `useHoldFocus`; leaving BEFORE or
  browsing to another stop keeps the pin while any of its boxes is on view, as pins do today.
- **P10. Map tap reuses the place card.** Tapping a place still opens its existing card (map-click-pivot). When the
  place has done stops, the card gains one row per done stop there (`✓ 13:21 · PICK 64 · DROP 32 — OPEN`); OPEN expands
  that stop in the Route list and scrolls to it. A place that is both done and still to come shows both, the
  remaining stop first. Surface outposts folded into a body list their own rows. This supersedes "tapping a visited
  marker opens the detail" in §5.2; the cyan ring on the open stop's marker stays. Reason: the map's tap already
  means "open the place card"; a second meaning would break it.
- **P11. Deliveries are not split between pickup stops.** `cargo.delivered` has no leg. When an objective was picked
  up at more than one stop, AFTER and ALREADY DELIVERED speak at objective level (`AG: 32 of 64 SCU delivered at Port
  Tressler 13:44`) under each of those stops, without guessing which pickup the delivery consumed.
- **P12. `moves` records counts only, not box ids.** Aboard ids change between stops, so stored ids could not light
  boxes later. Option C (tap a box) would need stable box identity anyway and is a separate package.

## 7. Left to the builder

- Component structure, file split, and how the map's tap reaches the list (shared screen state on the Route screen
  is enough).
- The exact AFTER wording for edge cases (partly delivered, abandoned or removed contract), within the style above.
- How the hold side panel fits at 360 px (stacked under the hold is fine).
- Tests: unit tests for the record (P1), the derivations (P2/P3) and the list/map interaction; existing suites must
  keep passing.
