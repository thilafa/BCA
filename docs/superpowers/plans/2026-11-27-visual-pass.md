# BCA Visual Pass (round-2 feedback) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Apply the owner-approved round-2 visual direction: a 1-SCU floor grid in the 3D hold (with bay outline and a height ruler) so box sizes and free space are readable, and a semantic accent system with stronger typographic hierarchy across Manifest, Route and Hold.

**References (approved 2026-11-26):** `docs/design/mockups/round-2/BCA-r2-01-hold-grid_*.png`, `BCA-r2-02-manifest-accents_*.png`, `BCA-r2-03-route-accents_*.png`. Owner decisions: grid on the FLOOR only (the most granular, shows how much fits); bay outline box kept; height shown by a small ruler and by the boxes themselves — no wall lattice. Executed on branch `plan-3-reader` before Plan 3 Task 6.

## Global Constraints
- All earlier constraints (tokens, touch ≥ 56 px, magenta only for the route line, amber/red only for uncertainty/errors).
- Accent semantics: each destination's own color (`destinationColor`) on its name, group bar, chips and boxes everywhere; cyan = action / next stop / pickup; amber = edited/uncertain; red = error/doesn't fit. Values (SCU, reward, stop numbers, next stop name, unload order) larger and bolder than their labels; labels small, uppercase, steel grey.
- No new dependencies; performance of the 3D view must not regress noticeably on a C2/Ironclad hold (floor grid drawn as one merged line geometry per bay, not one mesh per cell).

### Task V1: Hold floor grid, ruler and box readability

**Files:** `src/client/components/hold/BayShell.tsx`, `BoxMesh.tsx`, `HoldCanvas.tsx`, `holdGeometry.ts` (+ tests), `src/client/screens/HoldScreen.tsx` / hold components (legend, list pills), theme.css.
- Floor of every bay: a lattice of 1-SCU squares on the bay's floor face (respect the bay frame/floor axis — wall-floored bays on Hull B/C/Railen get the grid on their real floor), drawn with `LineSegments` from one BufferGeometry per bay; bay outline box kept (brighter hairline edges); cyan EXIT strip kept.
- Height ruler: a small tick ruler with SCU numbers along one vertical edge of the selected/first bay (or each bay's exit-side edge), labels via drei `Html` or sprites; optional axis numbers along floor edges as in the mockup (1..L, 1..W) — include if cheap.
- Boxes: faces show subtle seams at every SCU cell boundary (texture or edge lines) and a size label on the top face ("32", "16", "8", …); destination color solid; unload boxes saturated + bone outline + order badge; others dimmed 30 %.
- Legend overlay in the canvas corner: "1 SQUARE = 1 SCU" + destination color keys.
- Right panel: box-size pills ("16 SCU") bordered monospace; totals ("112 SCU") large in the destination color; LOAD rows show "→ DESTINATION" in its color.
- Tests: pure helper that builds the floor grid segment positions for a bay (count = (w+1)+(l+1) lines in bay frame; wall-floored bay uses its floor axes), ruler tick positions, seam positions per BOX_DIMS; screen tests for pills/legend text.

### Task V2: Semantic accents and hierarchy (Manifest, Route, TopBand)

**Files:** `src/client/screens/ManifestScreen.tsx` + `components/manifest/*`, `src/client/screens/RouteScreen.tsx` + `components/route/*`, `HoldTimeline.tsx`, `TopBand.tsx`, `theme.css` (+ tests).
- Manifest: destination group header with the name large/bold in its color + left color bar spanning the group + bold totals; SCU "picked / total" with picked bright and total dim; pickup name tinted with that location's destination color when it is also a destination in the run, else bone; status pills filled (ABOARD cyan, EDITED amber, PLANNED cyan outline, UNMATCHED amber outline + glyph); notice wording emphasized ("+2 STOPS ADDED" in cyan); RUN values large bold monospace with small grey units/labels; NEXT STOP card with the name large in its color and PICK/DROP chips.
- Route: NEXT STOP block with the name large in cyan, PICK chip cyan, DROP chip in destination color, EXT ELEV chip, totals as big values with small labels; stop cards with huge stop number, destination color bar, "+SCU" cyan, "−SCU" destination color; chart stop squares filled with destination color; HoldTimeline bars with percentage above, amber outline when near-full.
- Keep all existing behavior and tests; add tests asserting the color/emphasis classes or inline color for destination names and the new pill variants.
