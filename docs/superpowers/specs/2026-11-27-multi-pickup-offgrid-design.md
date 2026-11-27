# Multi-pickup contracts and off-grid cargo — design

Status: approved by the owner on 2026-11-26 (conversation). Builds on the v1 spec
([2026-11-26-bca-design.md](2026-11-26-bca-design.md)) and Plans 1–3.

## Why

Tracking contracts with several pickups or several drop-offs is one of the hardest parts of
hauling, and BCA doesn't handle it today:

- The game has three hauling shapes: A→B, **multi→single** (several pickups, one drop-off)
  and **single→multi** (one pickup, several drop-offs).
- For multi→single, the SCU to collect at each pickup is **not shown until you arrive there**.
  The log only reports the delivery objective ("Deliver 0/300 SCU of X to D") plus one marker
  per pickup.
- Today BCA resolves a pickup only when the contract has exactly one. A multi-pickup contract
  ends up with no pickup (UNMATCHED), so the route can't plan it.
- The owner also often carries more than the cargo grid holds by stacking boxes **off-grid**
  (on the ramp or floor outside the grid). BCA must know about that and react: unload first.

## The owner's workflow

1. **Accept the contract.** BCA knows the stops (every pickup and the drop-off) but not the
   per-pickup SCU. It estimates them and plots the route.
2. **Arrive at a pickup.** The owner enters "this pickup had 100 SCU of the 300". BCA updates
   the estimates and recomputes route and hold, rerouting if needed (e.g. the hold got full).
3. **Last pickup.** Its amount is deduced (total minus what was collected). The owner only
   confirms it.
4. **Over the grid.** If what is aboard exceeds the grid, the excess is off-grid. BCA shows it,
   prioritizes drop-offs that free space, and holds back new pickups until the off-grid cargo
   is gone.

## Goals

- **G1. Contract detail panel.** Tap a contract (Manifest, Route stop cards, Hold lists) to see
  every pickup and every drop-off, each with:
  - its SCU: real, `EST` or `DEDUCED`;
  - what is aboard and what is delivered.

  Every field is editable there.
- **G2. Pickup legs.** Each objective has one or more pickup legs. A leg's SCU is either known
  (entered by the owner, read from the screen, or single-pickup = total) or unknown. Unknown legs
  get an **estimate**: the remainder (total − known legs) split evenly. When exactly one unknown
  leg remains, its amount is **deduced** (shown as DEDUCED and confirmed at the stop).
- **G3. Enter on arrival.** At a pickup stop with an unknown leg, the Stop/Hold view asks
  "SCU HERE?". The answer uses a stepper in box-size steps plus free entry. Confirming:
  - records the leg as known;
  - re-estimates the remaining legs;
  - recomputes route and hold (one user batch, undoable).
- **G4. Risk warning, not a rule.**
  - The hold bar shows a range when estimates are involved, e.g. "224–310 SCU".
  - An amber "MAY NOT FIT" flag appears at stops where the worst case would not fit. The worst
    case puts the whole remainder at one unknown leg.
  - The route itself is planned on the estimates.
- **G5. Off-grid.**
  - **Automatic:** when the SCU aboard exceeds the grid capacity, the excess boxes are off-grid.
    By default those are the boxes delivered soonest, because they are the easiest to leave on
    the ramp and the first to come off.
  - **Per-box toggle:** in the Stop checklist, any aboard box can be marked "OFF-GRID" or
    returned to the grid, to correct the automatic choice.
  - **Display:**
    - the hold bar shows more than 100% and "+N SCU OFF-GRID" in red;
    - the 3D view shows off-grid boxes in a separate "OFF-GRID" area beside the bays;
    - when space opens, the hold suggests moving them back.
- **G6. Off-grid route priority.** While anything is off-grid:
  - stops that only add cargo are not allowed unless they also drop more than they load;
  - the next stop is the drop-off that frees the most off-grid SCU per travel cost, with the
    off-grid cargo's own destination winning ties;
  - the route header shows "OFF-GRID — DROP FIRST".

  If no feasible route exists under that rule, BCA plans anyway and warns in red. It never
  hides cargo.
- **G7. Sources of pickup legs.**
  - **Log markers:** one leg per `pickup_<uuid>_N` marker, each resolved to a location with the
    existing strict marker rule. An unresolved marker leaves the leg's location null, shown as
    UNMATCHED for the owner to pick.
  - **Screen read:** the reader schema gains the contract's pickup list ("Collect X from A",
    "Collect X from B") and, when visible, per-pickup amounts.
  - **Manual:** the owner can add or remove legs in the detail panel.

## Non-goals

- Learning typical per-pickup amounts from history (later, maybe).
- Reading the freight elevator screen on arrival (later; Planner/overlay era).
- A per-ship "planned off-grid allowance" that lets the router overload on purpose. This was
  option 3 in the discussion; the owner deferred it.
- Any change to how single-pickup contracts behave for the owner. They become one known leg
  internally.

## Anti-goals

- **Never guess silently.** Every estimated or deduced number is labeled (EST / DEDUCED) and
  amber until known.
- **Never refuse what the owner says is aboard.** If the entered amount doesn't fit, it goes
  off-grid; BCA never errors the owner out of the truth.
- **Never move a confirmed box spot** because an estimate changed (Plan 2 rule).

## Approaches considered (implementation; the owner delegated the how)

1. **Legs inside the objective (chosen).** `Objective` keeps commodity, total and destination,
   which is what the log and the contract state. It gains `pickups: PickupLeg[]`, and the route
   solver gets one job per leg. Delivery stays per objective, since there is one destination.
   The model matches the game's contract structure, single-pickup objectives are a one-leg
   special case, and log delivery progress keeps mapping to one objective.
2. **Split into sibling objectives per pickup.** Simpler for the solver, but the log's single
   "Deliver 0/300" objective would have to be spread across siblings. Undo, provenance and
   dedupe would all get a second identity, and the detail panel would have to regroup them.
   Rejected.
3. **Plan only the known legs (unknown = 0).** Cheapest, but the hold and route would be wrong
   until arrival. The owner rejected it (option 3 in the discussion).

Estimation policy: the owner chose estimate + warning over worst-case reservation.

## Design

### Model (core)

- `PickupLeg`: `{ id: string; location: string | null; rawLocation: string | null; scu: number | null; source: 'log' | 'reader' | 'user' | 'single' }`.
  - `scu` null means unknown.
  - Ids are stable: `${objectiveId}~p${n}`, where `n` is the marker index when known.
- `Objective` gains `pickups: PickupLeg[]`. The existing `pickup`/`rawPickup` stay as
  derived/compat fields for single-leg objectives during migration, then are read from
  `pickups[0]`.
- **Aboard and collected:** `state.aboard[objectiveId]` stays the source of truth for SCU aboard
  (unchanged semantics), and `state.delivered` likewise. A new `collected: Record<legId, number>`
  records what each leg yielded; it tells which legs are done and is never used to derive aboard.
  See "Decisions after the builder check" for box identity.
- **Estimates:** the pure function `legAmounts(objective, collected)` returns, per leg,
  `{ scu, kind: 'known' | 'estimated' | 'deduced' }`. Known legs keep their value. When exactly
  one leg is unknown it is `deduced` = total − Σ known (floored at 0). Otherwise the remainder
  is split evenly across unknown legs, integer SCU, with leftovers going to the earliest legs
  in route order. Nothing else in the system computes estimates.
- **Commands:**
  - `leg.setScu { objectiveId, legId, scu }` (user/reader).
  - `leg.add` / `leg.remove` / `leg.setLocation` (user).
  - `box.setOffGrid { boxIds, offGrid }` (user).
  - The `cargo.pickedUp` hint gains an optional `legId`.
- **Validation:** Σ known legs ≤ scuTotal. A violating `leg.setScu` is rejected with
  "MORE THAN THE CONTRACT TOTAL (300 SCU)". Editing scuTotal is the way out, and it stays
  user-wins.
- **State migration:** version 2 → 3. Each objective gets one leg built from its
  pickup/rawPickup, with `scu = scuTotal`, `source: 'single'`; aboard maps onto that leg's
  collected. Round-trip tested on real Plan 1–3 state files.

### Log (core)

- Multi-pickup markers create one leg per marker index, each with a resolved location or null.
- An objective added by the log for a contract with N pickup markers gets N unknown legs. With
  one marker it gets one known leg.
- Delivery progress from the log is applied per objective, as today.

### Route (core)

- `buildPlan` expands each objective into one `RouteJob` per leg that still has cargo to
  collect, using the leg's known or estimated SCU, plus one delivery-only job for cargo already
  aboard. The precedence "deliver after all its legs are collected" is NOT required: partial
  delivery is fine, because the delivery is per objective. Each leg job delivers its own SCU.
- **Off-grid:**
  - `RouteInput` gains `gridCapacity` and `offGridScu`. The start load may exceed capacity.
  - While load > capacity, a stop may not increase load.
  - The evaluator, exact DP and heuristic all apply this rule. If no route satisfies it, the
    solver plans with the rule relaxed and sets `overflowForced: true`; the client shows it in
    red.
- **Risk:** `PlanStop` gains `loadRange: { min; max }` and a `mayNotFit` flag, computed from
  `legAmounts` with the worst case (the remainder placed at each unknown leg in turn).
  - `min` = the plan's load. `max` = the largest load across those worst-case placements.
  - Pure; tested with the owner's example: total 300, three legs, entries 150 then 120, last
    deduced as 30.

### Hold (core + client)

- The hold planner places aboard boxes on the grid. Whatever doesn't fit becomes
  `offGrid: BoxPlacement[]`, using `bay: 'offgrid'`.
  - Choice order: owner-toggled off-grid boxes first, then the boxes delivered soonest.
  - A confirmed grid spot is never moved to make room (Plan 2 rule): the excess comes from
    unconfirmed boxes.
- When space frees up, the step suggests "MOVE BACK TO GRID" for off-grid boxes (a suggestion,
  not automatic).
- 3D: an "OFF-GRID" pad drawn outside the bays, red outline, holding the off-grid boxes with
  their usual destination colors and size labels.

### Client

- **Contract detail panel** (drawer, reachable from Manifest rows, Route stop cards and Hold
  lists):
  - pickups table: location, SCU with its kind badge (EST/DEDUCED amber, known plain),
    collected;
  - drop-offs table: destination, SCU, delivered;
  - totals.

  All fields editable with the existing pickers and steppers. APPLY sends one user batch with
  the impact preview.
- **Stop view:** for each unknown leg at this stop, a "SCU HERE?" card with:
  - a stepper by box sizes and free entry;
  - the current estimate prefilled in amber;
  - CONFIRM, which emits `leg.setScu` + `cargo.pickedUp` with the `legId` hint in one batch.
- **Manifest:**
  - a multi-pickup row shows "3 PICKUPS" with a chip of the remaining unknown count, instead of
    one pickup name;
  - single→multi contracts show "2 DROP-OFFS" with the destinations;
  - tapping either opens the detail panel.
- **Hold bar / TopBand:**
  - the range and MAY NOT FIT come from `loadRange`;
  - the off-grid excess shows as >100% with "+N SCU OFF-GRID" in red, plus an "OFF-GRID" chip
    in the TopBand.
- **Route header:** "OFF-GRID — DROP FIRST" while off-grid, and red "NO ROUTE WITHOUT LOADING
  OVER THE GRID" when `overflowForced`.

### Reader

- `ContractReadSchema` gains:
  - `pickups: { location: string | null; scu: number | null }[]`;
  - the per-objective pickup list for multi→single.
- Normalize: each pickup goes through the strict location matcher. Quick Fix prefill creates or
  updates legs. Amounts read from the screen count as `source: 'reader'`, known but amber until
  APPLY.
- The prompt states that per-pickup amounts are usually not shown, and that null is expected.

## Constraints

- All earlier global constraints apply: English in repo and app, user edits win,
  uncertainty is amber, touch ≥ 56 px, magenta only for the route line.
- Performance: the exact DP is 3^n over jobs, and legs increase n. Keep the existing
  heuristic fallback threshold and add a test that a 10-contract run with three 3-pickup
  contracts plans within the current perf budget (the `perf` Vitest project).
- No new dependencies.

## Left to the builder (decided by the controller, marked as such)

- Exact visuals of the detail drawer and the OFF-GRID pad, within the round-2 visual direction.
- The stepper's step set for "SCU HERE?". Proposed: box sizes allowed by the contract's max box
  size, plus ±1.
- Whether the "MOVE BACK TO GRID" suggestion appears in the checklist or as a banner.

## Open (to confirm in game by the owner; REVIEW items)

- Whether the game ever shows per-pickup amounts on the contract screen. If it does, the
  reader fills them.
- Whether delivery progress lines in the log ever name the pickup. If they do, we could map
  collected per leg automatically.

## Decisions after the builder check (controller's calls)

1. **Box identity.**
   - Aboard and delivered boxes stay per objective, exactly as in Plan 2: segments are delivered,
     aboard and waiting, with ids `${objectiveId}#k`. The leg doesn't matter once cargo is aboard,
     because it has the same commodity and destination.
   - Only **waiting** cargo is per leg: each uncollected leg's amount (known or estimated) is split
     with the same size rule (`splitIntoBoxes` with the contract's max box) into ids
     `${legId}#k`.
   - On pickup, the reducer's existing re-key-by-size moves the picked boxes into the objective's
     aboard segment.
   - Consequence: v2 → v3 migration keeps every aboard box id, so confirmed spots survive.
     Delivery, the pull order and `cargo.delivered` hints are unchanged and per objective.
2. **Delivery vs legs.** The route has one pickup job per uncollected leg, each delivering its
   SCU at the objective's destination, plus one drop-only job for SCU already aboard. Partial
   delivery before all legs are collected is fine. The log's objective total and the owner's
   entries both write per-objective aboard/delivered as today; legs never hold delivered SCU.
3. **Known vs collected.**
   - "SCU HERE?" records one number: the leg's `scu` and its `collected` are the same value, set
     in one batch (`leg.setScu` + `cargo.pickedUp {legId}`).
   - Editing a collected leg's `scu` later (detail panel) also adjusts aboard by the difference.
     This is a user write, undoable.
   - **Skipped leg** (the route passed it without collecting): it stays in the plan as a pickup
     job. The owner can mark it "NONE HERE", which sets scu to what was collected there (0 if nothing; ruling MP-R10), or remove it.
   - **Reordered pickups:** no special rule. Legs are independent jobs.
4. **Deduced and invalid totals.**
   - A deduced leg is planned with its deduced value, exactly like a known one. Picking it up is
     never blocked: the stop shows the value prefilled, not amber, and CONFIRM records it.
   - Remainder ≤ 0 → deduced 0, and the leg shows amber "NOTHING LEFT TO COLLECT?".
   - Validation Σ known ≤ total counts known legs only, never estimates.
   - A reader value exceeding it is shown red in Quick Fix and blocks APPLY of that field, with
     the same message as the command.
5. **Off-grid in the solver.**
   - Load means total SCU aboard (grid + off-grid).
   - Rule: while load > grid capacity, every stop must leave the ship with load ≤ its arrival
     load. Mixed drop+pick stops are allowed when the net change is ≤ 0.
   - `offGridScu` is not a solver input: the solver only sees the start load, which may exceed
     capacity.
   - With `overflowForced`, the rule is dropped and the plain cost objective applies, with the
     usual tie-breaks.
   - Off-grid toggles are a hold-planner concern only and don't change the solver's load.
6. **Off-grid toggles.**
   - A toggled box stays off-grid until the owner moves it back or it is delivered; toggles
     persist in state (`boxOffGrid: string[]`, pruned when the box id disappears).
   - Toggled boxes count toward the load like any aboard box.
   - `'offgrid'` is a pseudo-bay: no geometry, never support-checked, rendered on the 3D pad.
   - The automatic excess is recomputed every plan; toggles always win over it.
7. **Log markers.**
   - Legs are created or updated whenever the contract's marker entries change, keyed by marker
     index N (`~p${N}`), so new markers add legs and existing ids never renumber.
   - Two markers resolving to the same location stay two legs, because the game lists them
     separately.
   - Dedupe and provenance follow the objective rules: leg fields carry provenance, and user
     writes win.
8. **Reader shape.** There is one field: each read objective gets
   `pickups: { location: string | null; scu: number | null }[]`, which replaces its single pickup.
   An eval label without `pickups` is still valid. Scoring compares the matched location set and
   any non-null amounts.
9. **Perf.** The exact-search size threshold stays as it is (dense table 3^jobs × nodes;
   `solveExact` returns `too-big` and the heuristic answers). Add a perf case under the
   existing `BUDGET_MS` in `tests/perf/plan.perf.test.ts`: ten contracts, three of them with
   three pickups each, through `buildPlan`.
