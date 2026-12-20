# Role MFD layout for the FLIGHT tab — design (2026-12-20)

Status: built (branch claude/project-thread-nbyht2); open questions 1–4 follow the defaults below until the owner says otherwise. Each rule is tagged **[owner]** (the owner decided it) or
**[call]** (the builder's call, open to correction).

Reference material:

- The owner's mockup "BCA Role MFD v2" (claude.ai artifact, 2026-12-08) and its notes page: the visual and behavioural
  reference for everything below. Where this document and the mockup disagree, this document wins.
- [2026-12-04-flight-hud-design.md](2026-12-04-flight-hud-design.md): the FLIGHT tab as shipped (Keycaps / Tiles
  skins, controls, telemetry, actions). Everything in it still holds for the current layout.

## 1. Intent

The FLIGHT tab today is one layout: instrument row, key row, bottom row, in two skins. The owner reviewed a second
layout, the ship HUD as a **role MFD** (a bezel with page keys and action keys around a glass, plus a side console of
physical switches), and wants **both** in BCA with a switch in Settings: each works better for some uses. [owner]

## 2. Goals and non-goals

**Goals**

- G1. A new FLIGHT layout, **MFD**, next to the current one, **PANELS**. Settings › FLIGHT chooses. [owner]
- G2. Roles PILOT · SYSTEMS · COMBAT · ON FOOT as tabs in the strip, saved per device. [owner]
- G3. Bezel keys: L1–L5 choose the page (L5 is STATUS in every role), R1–R5 are the page's actions (R5 the main one),
  each action in the same slot wherever it appears (mockup "Key grammar"). [owner]
- G4. MASTER CAUTION lamp-key (first press: STATUS with the new cell flashing; next press or R5 ACK acknowledges) and
  DIM (night brightness of the glass). [owner]
- G5. The console: POWER toggles (ALL, SHLD, THR, WPN on the bus) and FLIGHT READY; SHIP toggles (DOORS, LOCKS,
  LIGHTS, VTOL); the gear lever with IN TRANSIT / NOSE / LEFT / RIGHT lamps; the NAV/SCM rotary; EJECT and EXIT under
  covers that must be dragged open and close by themselves after 5 s. [owner]
- G6. Views: tablet **MFD + CONSOLE** (recommended) or **MFD**; phone **MFD** or **CONSOLE**. [owner]
- G7. No EJECT or EXIT on the MFD in any view. [owner]

**Non-goals**

- Removing or changing the PANELS layout. It stays exactly as shipped, both skins. [owner]
- New game actions. The MFD uses the controls that exist (`CONTROLS` in `src/core/flight/actions.ts`); every press
  goes through `useControl`, so the same rules apply: only a press by the user sends, a double tap is one press,
  EJECT / EXIT only from the PC. [owner, CIG licence]
- Automatic master-mode switching. See §6. [owner]

## 3. The setting

- **FLIGHT LAYOUT · THIS SCREEN**, PANELS | MFD, in Settings › FLIGHT beside FLIGHT SKIN. Kept per device in the
  browser's storage (`bca.flightLayout`), like LOCAL SOUND: the PC may stay on PANELS while the tablet runs the MFD.
  PANELS is the default. [owner, 2026-12-20: "por aparelho"]
- The skin applies to PANELS only (its heading says so while MFD is chosen); the MFD has one look, the mockup's. [call]
- The VIEW (tablet MFD + CONSOLE / MFD, phone MFD / CONSOLE) and the ROLE are per device too. A landscape screen gets
  the tablet views, a portrait one the phone views. [owner: "saved per device kind"; call for the orientation rule]
- A role tab pins nothing: the SHIP / ON FOOT context stays automatic. [call]

## 4. Structure

- `FlightScreen` keeps the strip, the context hook and the stage. With `layout === 'mfd'` the stage holds `MfdView`
  instead of `ShipView` / `FootView`. [call]
- The ON FOOT role is the existing on-foot context: leaving the seat switches the MFD to ON FOOT, sitting down returns
  it to the device's saved ship role; the strip's SHIP / ON FOOT pair becomes the four ROLE tabs in MFD. [owner]
- New code under `src/client/components/mfd/`: `MfdView`, `Bezel` (lanes, L/R keys, MASTER CAUTION, DIM), one page
  component per page, `Console` (`Toggle`, `GearLever`, `ModeRotary`, `GuardedCover`). The pure parts (role and page
  tables, which R key holds which action, what the console owns in MFD + CONSOLE, caution state) go in
  `src/core/flight/mfdModel.ts` so they are unit-tested without React. [call]
- Instruments are reused from `components/flight/` (SpeedDial, HeadingAltitude, ShieldsHullFuel, WarningMatrix,
  FootMatrix, HealthPanel, EmotePanel, Meter, Readout) and resized to the page grid, not redrawn. [call]
- Pages, readings and key maps: as the mockup notes' "Roles, pages and key labels" table. [owner]

## 5. Behaviour kept from the mockup

- Page change: the 90 ms BLANK scan; reduced motion makes it a cut. [owner]
- Toggle flip through the panel plane (`--ang`, 150 ms); LED blinks amber while the action is pending (the existing
  `pending` from `flight.actions`). [owner]
- In MFD + CONSOLE the console's actions leave the MFD keys (dark, unlabelled). [owner; open, §8 Q1]
- Emotes: R1–R4 open a group, the next press sends one. [owner]
- Keyboard keys of the study (1–5, Q–T, 7–0 …) are for desktop testing only and are not shipped. [call]

## 6. Quantum aligning in SCM

The game will not align quantum in SCM. When a quantum destination is set and the master mode is SCM, the MFD shows
**QUANTUM ALIGNING · NAV NEEDED** on the QUANTUM page and lights the MODE key (MFD) or the NAV side of the rotary
(console). BCA never switches the mode by itself: the user presses. [owner]

## 7. Tests and checks

- Unit: `mfdModel` (key maps per role and view, console-owned keys, caution press sequence, emote two-press, seat →
  ON FOOT → saved role).
- Component: every role × page renders in each view; a press on an R key calls `useControl().press` once; EJECT /
  EXIT absent from the MFD in every view; the cover must be opened before its key works; the setting switches layouts
  and PANELS renders as before.
- Settings: the FLIGHT LAYOUT pair writes this browser's choice and sends no setting.
- The whole existing suite passes, plus typecheck. [owner: every test must pass]
- An overlap audit in the browser (Playwright) over every page in every view, like the mockup's `__checkAll()`, with
  screenshots for the owner.

## 8. Open questions for the owner

From the mockup:

1. In MFD + CONSOLE, LAND, POWER and SHIP have a dark right column because the console beside them holds those
   actions. Keep dark (no duplicates), or repeat them on the MFD keys? Default: keep dark.
2. Tablet in MFD alone has no EJECT or EXIT. Confirm. Default: confirmed (as he asked).
3. Wide readings: four equal windows matching the instrument's height, or shorter windows with wider gaps? Default:
   equal.
4. FUEL has no actions: its right keys are dark everywhere. Confirm. Default: confirmed.

New:

5. ~~Is the PANELS / MFD choice one setting for every screen, or per device?~~ Per device (owner, 2026-12-20).
