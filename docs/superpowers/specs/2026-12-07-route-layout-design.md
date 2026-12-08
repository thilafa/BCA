# Route screen layout: fixed cockpit

Date: 2026-12-07. Branch: `route-layout` (from `main` `db17e60`, release 0.3.14 with module navigation and the CARGO strip). Owner picked layout **A** from three mockups.

## Why

The owner found the Route screen broken after recent updates:

1. **Dead space.** `.route-body` is a two-column grid (65fr map / 35fr side). With no stops, `RouteScreen` does not
   render `.route-side`, but the grid keeps the empty column, so the map sits in two thirds of the screen and the
   rest is blank. The empty state (`NO ACTIVE CONTRACTS`, SHOW DONE, START) is a separate panel above the map.
2. **Things move.** The STOP DONE panel, the error banner, NOT ROUTED, the recalculation notice, the header's
   OFF-GRID / overflow banners, the header's GAME LOG lines and log notes, and the empty-state panel are all in
   the page flow above the map and the list. Adding or removing a contract changes which of them exist, so the map
   and list jump up and down.

Success: the screen's zones have the same size and position whatever the state (no contracts, one stop, many
stops, a banner, the STOP DONE panel open). Only their content changes. No blank zone, ever.

## Approaches considered

- **A · Fixed cockpit (picked).** Three zones that always exist: a fixed-height header, the map on the left, a
  fixed-width side column on the right (done stops, START, stops, hold timeline at its foot). Messages and the
  STOP DONE panel open over the map instead of pushing anything. Keeps the current map-left / list-right habit.
- **B · Full-bleed map + floating drawer.** More HUD-like, but the drawer covers the map and leaves little map in
  portrait on the Fire HD 10.
- **C · Itinerary first.** The list as the main piece, a small map. Fits a list-first player; the owner did not
  pick it.

## Design (A)

### Zones

```
┌ header (fixed height, never wraps on desktop) ─────────────────────────────┐
│ NEXT STOP <name|NO ACTIVE CONTRACTS>  chips  │ totals │ STOP DONE │ AUTO|MANUAL │
├────────────────────────────────────────┬───────────────────────────────────┤
│ map zone (fills)                       │ side column (fixed width)         │
│  ┌ message stack (over the map) ┐      │  ┌ scroll ───────────────────────┐ │
│  │ STOP DONE panel / banners    │      │  │ done stops (SHOW DONE)        │ │
│  └──────────────────────────────┘      │  │ START row                     │ │
│                                        │  │ stop cards | empty state      │ │
│  system tabs, map cards, controls      │  └───────────────────────────────┘ │
│                                        │  hold timeline (always present)   │
└────────────────────────────────────────┴───────────────────────────────────┘
```

- `.route-screen` is a grid: header row (auto, but fixed content so a fixed height in practice) and a body row
  (`1fr`). The body is always rendered.
- **Body grid**: `minmax(0, 1fr) <side width>`; side width 400 px (≥ 1101 px wide), 340 px (900–1100 px). The side
  column is rendered in every state; it is never conditional on `plan.stops.length`.
- **Map zone**: always rendered. 3D map when WebGL is available, the 2D `SystemChart` otherwise (as today). With
  no plan stops and no known position, the map still shows the current system (or Stanton) with no route line; if
  the map cannot draw anything at all, the zone shows a muted centred `NO POSITION YET` placeholder inside the
  same panel (the panel keeps its size). Concretely: wherever `showChart` is false today, the map zone shows
  `NO POSITION YET`; `RouteMap` is not made to render a new empty state (the 3D map is a non-goal).
  *(Builder-check call.)*

### Header

- One row on wide screens, one fixed height in every state (`--control-h` plus the panel padding; the 44 px name
  shrinks to fit that row). Overflow gives way in this order, as the short-viewport rules already do: the FROM
  line ellipsizes first, then the PICK/DROP chips (each ellipsized whole), then the name (ellipsized, full text in
  its title). Totals and buttons never shrink. *(Builder-check call.)*
- Same height in every state. With no next stop: the name slot shows the muted empty text
  (`NO ACTIVE CONTRACTS` or `NO ROUTABLE STOPS`), the totals show `—`, STOP DONE and MANUAL are disabled.
  Respect the owner rule "no `?` in place of values; missing values `—`".
- The header no longer holds variable rows:
  - GAME LOG lines (`LogHintLines`) are removed from the header; they already render on the next stop's card in
    the side column (`StopList`).
  - Log notes, OFF-GRID — DROP FIRST and NO ROUTE WITHOUT LOADING OVER THE GRID move to the message stack.
- Below 900 px wide (portrait tablet) the header keeps its existing two-row form, but both rows are fixed: content
  ellipsizes, never adds a row.

### Side column

- One scroller (`.stop-scroll`) holding, in order: done stops (`DoneStops`, collapsed behind SHOW DONE as today),
  the START row, then the stop cards — or, with no stops, the **empty state** inside the column: the empty text,
  one line of guidance (`ACCEPT A CONTRACT IN GAME, OR`), and one `+ CONTRACT` button that opens the same chooser
  as the CARGO strip's `+ CONTRACT` (`openAddContract` in `App.tsx`, passed to `RouteScreen` as a new
  `onAddContract` prop; the chooser already offers CAPTURE SCREEN, so no separate SCAN button).
- The hold timeline sits at the foot of the column, outside the scroller, always rendered. With no stops it shows
  its frame with empty bars (muted, dashed), so the column's layout does not change when the first contract
  arrives.
- The timeline box has one fixed height. Bars shrink with more stops down to a minimum width, then the bars scroll
  horizontally inside the box. With zero stops it shows 4 dashed placeholder bars. `NO SHIP SELECTED` shows as text
  inside the same box instead of the bars, never as an extra row. *(Builder-check call.)*

### Message stack (over the map)

- An absolutely positioned stack at the top-left of the map zone, width `min(560px, 100% − room for the system
  tabs)`, max height about 60 % of the map zone, scrolling inside itself. It never changes the size of any zone.
- The stack's wrapper passes pointer events through to the map (`pointer-events: none`); only the messages take
  them, so map drags and the empty-map click closer (`mapIntent.ts`) keep working. *(Builder-check call.)*
- The STOP DONE panel is exempt from the 60 % cap: it takes up to the map zone's height, its rows scroll inside it
  and its CONFIRM / CANCEL row stays visible (sticky at its foot). The other messages scroll below it.
  *(Builder-check call.)*
- Order, top to bottom: STOP DONE panel (when open), error, OFF-GRID / overflow (red), NOT ROUTED (amber), log
  notes (muted), recalculation notice. Each keeps its existing text, buttons, DISMISS behaviour and roles
  (`alert` / `status`).
- The map's own floating UI (system tabs, zoom-level place cards, FIT ROUTE / RESET VIEW, legend) stays reachable:
  the stack sits clear of the system tabs and the controls; a place card may sit under the stack only if the
  stack is empty — otherwise the card takes the map's other side (the builder picks the exact rule and verifies
  it in the browser).
- Below 900 px (map 32vh tall): the banners stay over the map zone (scrolling inside it). The STOP DONE panel opens
  as a sheet over the whole body (map and side column) with a dimmed backdrop that blocks taps underneath until
  CONFIRM or CANCEL. Nothing underneath moves. *(Builder-check call.)*

### Short viewports (≤ 820 px tall) and the Fire HD 10

- The existing compact rules (smaller header type, compact stop cards, shorter hold bars) stay. The zones keep the
  same rules: fixed header, always-present side column, overlay messages.
- Touch targets stay 56 px.

## Non-goals

- No change to route logic, stop card content, the 3D map itself, the STOP DONE panel's contents, or the hold
  timeline's data.
- No change to the Manifest or Hold screens.

## Anti-goals (failure even if it "works")

- Any zone resizing or moving when contracts are added/removed, a banner appears, or STOP DONE opens.
- A blank region with nothing in it.
- A message or the STOP DONE panel hiding the next-stop card or STOP DONE button.

## Tests and verification

- Update `tests/client/RouteScreen*.test.tsx` and `tests/client/routeLayout.test.ts` for the new structure: side
  column and timeline rendered with zero stops; header has no log lines; banners render inside the message stack.
- Controller checks in a real browser / the packaged build (port 4799, scratch user data) at 1920×1000,
  1280×690 (Fire HD 10 landscape with Silk bars) and 800×1280 (portrait): empty, 1 stop, 5+ stops, with a banner,
  with STOP DONE open, with 10+ stops — zone rectangles identical across states.

## Left to the builder

- Exact pixel widths within the ranges above, the message stack's collision rule with map place cards, and the
  empty-state copy beyond the line given.
