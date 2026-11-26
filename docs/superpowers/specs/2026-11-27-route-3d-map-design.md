# 3D route map — design

Status: approved by the owner on 2026-11-26. The owner approved option A (our own 3D map) and the
round-3 mockups (`docs/design/mockups/round-3/`). This design builds on the v1 spec and the
multi-pickup/off-grid design.

## Why

The owner finds the Route screen's flat 2D chart the weakest part of the app. They want a 3D
map of the systems like the community starmap sites, with these controls:

- left-drag pans;
- right-drag rotates;
- clicks on waypoints show what BCA knows about them.

External sites offer no API for our waypoints and often block embedding, so BCA draws its own
map.

## Goals

- **G1. System view.** For the selected system (STANTON / PYRO / NYX tabs) the map shows:
  - the star at the origin, faint orbit rings and a faint polar grid on the ecliptic with
    distance rings in Gm;
  - planets and moons as matte spheres with light latitude/longitude lines (no photographic
    textures);
  - stations, outposts and gateways as chamfered-square markers with labels, plus a vertical drop
    line to the ecliptic for depth;
  - the active route as the magenta 3D polyline, with numbered stop badges in each stop's color.
    Pickup-only stops are steel, following the visual-pass rules.
- **G2. Controls.**
  - Mouse: left-drag = pan, right-drag = rotate, wheel = zoom, double-click on a body = focus it.
  - Touch: one finger = pan, two fingers = rotate and pinch zoom.
  - Buttons: FIT ROUTE (frame all stops), RESET VIEW, and a legend line naming the controls.
- **G3. Waypoint cards.** Clicking a stop opens a card anchored to it:
  - `STOP n · NAME`;
  - DROP and PICK lines with SCU and commodity, in destination colors;
  - EXT ELEV and the leg distance;
  - an `OPEN CONTRACTS` button, which opens the contract detail panel from the multi-pickup work;
  - for a stop with an unknown pickup leg, `PICK ? SCU <commodity> (EST n)` in amber and the
    `SCU HERE?` button.

  Hovering any non-stop location shows a tooltip: name, `NO STOP`, max box size and elevator.
- **G4. Planet focus.** Double-clicking a planet or moon (or a "focus" item in its card) moves
  the camera to that body, scaled to Mm. It shows the body's moons, orbital stations and surface
  outposts on the sphere. The breadcrumb reads `PYRO › PYRO V`, with a `◂ BACK TO SYSTEM` button.
- **G5. All systems.** The `ALL` tab shows Stanton, Pyro and Nyx as three schematic clusters:
  - the clusters are not placed to real galactic scale;
  - each cluster has its star, orbits, planets and the route stops in that system;
  - gateways are ring glyphs, joined between systems by dashed jump lanes labeled `JUMP`;
  - the route crosses the lanes;
  - each cluster carries a summary tag: `PYRO · 5 STOPS · 230 SCU DROP`, or `NYX · —` when the
    system has no stops.

  Clicking a cluster opens that system.
- **G6. List ↔ map sync.** The stop list stays beside the map:
  - selecting a stop in the list selects it on the map and pans to it, and the reverse;
  - the list gets a `— JUMP TO <SYSTEM> —` divider row where the route changes system.
- **G7. Fallback.** Without WebGL, the existing 2D chart renders instead, so the route screen
  never breaks.

## Non-goals

- Real galactic positions of systems; textured planets, CIG models or skyboxes (licensing).
- Navigation or quantum-travel planning beyond BCA's existing route. No in-game overlay.
- Editing the route by dragging on the map. Reordering stays in the list.

## Anti-goals

- Never place a location where BCA doesn't know it is. A body whose position is estimated is
  drawn with a dashed outline and labeled `≈` in its tooltip.
- Never make the Route screen slower to open. The map is a lazy chunk, like the 3D hold.

## Approaches (chosen: A)

- **A. Own three.js map (chosen):** reuses react-three-fiber/drei, already in the app (lazy
  chunk), and the coordinates we already have.
- **B. Embed or link an external site:** rejected. There is no waypoint API, embedding is often
  blocked, and the terms of use are unclear.
- **C. A plus CIG textures or models:** deferred, because the licensing is grey.

## Data

- **Locations:** stations, outposts and gateways already have system-frame `x,y,z` (meters) and a
  `body` field (102/103 Stanton, all Pyro and Nyx). Gateways come in pairs per system, e.g.
  `Stanton Gateway (Pyro)` and `Pyro Gateway (Stanton)`.
- **Bodies:** planets and moons have no coordinates in our data. They are derived at build time
  by a script, so no runtime fetch and no new source:
  - **Sphere fit:** a body with ≥ 4 surface outposts gets a least-squares sphere fit, which gives
    the center and radius from the outposts on its surface.
  - **Fewer outposts:** the body falls back to the centroid of its locations with a default radius
    per kind (planet or moon), and is marked `approx: true`.
  - **Orbital stations:** they don't constrain the fit, because they sit off-surface. They are
    still listed under their body for planet focus.
  - Output: `data/reference/bodies.json` with `{ id, name, system, kind: 'star'|'planet'|'moon', parent, x, y, z, radius, approx }`.
    Stars are at the origin. A moon's parent is the planet whose fitted center is nearest, or a
    name rule (Pyro moons are named after their parent).
  - The script is pure and tested on synthetic spheres. It is re-run when locations change.
- **Unlocated stops:** the 16 locations without coordinates appear in the stop list with a
  `NO MAP POSITION` note, and are not drawn.

## Rendering and scale

- System distances span 10⁹–10¹¹ m, while bodies are 10⁵–10⁷ m:
  - in system view, bodies are drawn with a minimum on-screen size (constant-pixel sprites or
    spheres scaled by camera distance);
  - markers and badges keep a constant pixel size;
  - the route line is a screen-space line (drei `Line`) with a constant pixel width;
  - in planet focus, true scale is used around the body.
- **Controls:** drei `OrbitControls` (or `MapControls`) with `mouseButtons = { LEFT: PAN, MIDDLE: DOLLY, RIGHT: ROTATE }` and touches `{ ONE: PAN, TWO: DOLLY_ROTATE }`. Zoom goes to the cursor, and the target is clamped to the system bounds.
- **Camera framing:** reuse the pure fit helper from the hold (bounds + aspect + fov → distance),
  extended for an arbitrary view direction.
- **Instancing:** markers are instanced, and labels are capped by zoom level (collision culling).
  Only cards, tooltips and the breadcrumb are DOM, which keeps the map usable on a mid-range
  tablet over LAN.

## Client structure

- `src/client/components/map/`:
  - `mapModel.ts` (pure): scene model from `PlanView` + locations + bodies — markers, per-system
    route segments, jump crossings, cluster layout for ALL, focus bounds, card content per stop;
  - `MapCanvas.tsx` with `LazyMapCanvas.tsx` (lazy chunk);
  - `MapControlsBar.tsx` (tabs, FIT ROUTE, RESET VIEW, legend);
  - `WaypointCard.tsx`, `LocationTooltip.tsx`.
- `RouteScreen.tsx`: map on the left (about 65%), stop list on the right, shared
  `selectedStop` state, and the WebGL check with the 2D fallback.

## Constraints

- All earlier global constraints and accent rules apply:
  - magenta only for the route line;
  - destination colors only for destinations;
  - cyan for actions and the next stop;
  - amber for EST/uncertain;
  - touch targets ≥ 56 px (map buttons and cards);
  - English UI copy.
- No new dependencies: drei/three/r3f are already in the app.
- The map chunk loads lazily, and the main chunk stays free of three.

## Left to the builder

- Exact label-culling thresholds, orbit ring styling and default camera angles, within the
  mockups' look.
- Whether bodies render as low-poly spheres with a lat/long `LineSegments` overlay or a single
  shader.

## Order

Plan 3c runs after Plan 3b, because it uses 3b's contract detail panel and `SCU HERE?` card, and
before Plan 4 (packaging).

## Owner scope update (2026-11-26) — binding, supersedes conflicting lines above

- **v1 shows space only:** the star, planets, moons (for reference) and every space station
  (orbital, Lagrange, gateways). Stations are the priority.
- **Surface outposts are not drawn as their own markers in v1.** A stop at a surface outpost is
  drawn at its planet or moon, labeled `<BODY> · <OUTPOST>`, and its card shows the outpost name.
  The time difference between surface points is accepted for v1.
- **Planet focus** shows the body, its moons and its orbital stations. Its surface outposts are
  listed in the body's card, not placed on the sphere. Mockup 2's surface markers are deferred.
- **Later:** surface deliveries and in-planet routing, i.e. outposts on the sphere and routes
  between them.
- **Body positions come from a real coordinate source** in the in-game frame (the same frame as
  our station coordinates), fetched at build time with attribution. Which source is decided by
  the research in `docs/research/` (to be added). The sphere fit from outposts stays as a fallback
  and as a cross-check, and bodies without either are drawn as `≈` estimates.
