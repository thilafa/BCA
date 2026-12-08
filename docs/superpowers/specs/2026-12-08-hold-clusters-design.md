# Hold clusters — design

Status: owner-approved direction (F0 + Option 2 of the 2026-12-08 hold analysis), 2026-12-08. Conversation in
Portuguese; this record in English.

## 1. Intent

The owner hauls on a Drake Ironclad. In the 2026-12-08 run BCA kept proposing to **spread** one station's cargo over
new groups; the owner swapped many boxes by hand, and the next proposal spread them again. The owner's words:
"The ship often has an aisle to pull cargo even when it's blocked, so what matters is keeping boxes TOGETHER to help
loading and unloading. If it's all for one station, keep them together."

The analysis (scratch, not committed) found three causes:

1. Placement is per pickup, not per station: a pickup that does not fit whole into the station's bay opens a fresh
   bay.
2. The last delivery is pushed to the far wall of the smallest bay, leaving strips a 32 SCU box cannot use, so the
   next pickup "does not fit" and triggers cause 1.
3. Every pickup re-splits all boxes aboard for that objective (`objectiveBoxes` splits the aboard SCU as one total),
   so boxes whose size vanishes from the new split lose their confirmed spot — including boxes the owner moved by
   hand.

## 2. Goals, non-goals

**Goals**
- G1 (F0). Boxes already aboard never change size, and keep their confirmed spot, pin and off-grid toggle, across
  pickups, deliveries and corrections. A pickup adds its own boxes, split from that pickup's SCU; a delivery removes
  whole boxes.
- G2 (Option 2). Every destination gets **one region**: as few bays as possible, contiguous, grown from the boxes
  already aboard. Pickups pack inside their destination's region; boxes aboard never move.
- G3. A destination split into a separate group is a last resort and is said on the Hold screen.
- G4. Reordering the route does not reshuffle the plan for cargo not yet loaded beyond which region sits nearer the
  exit (M7 of the analysis).

**Non-goals**
- No change to the box size rule for cargo still waiting (each pickup leg is still split on its own).
- No UI change beyond one hold warning line.
- No change to the blocked-unload lines (HWC-R12 stays: a line only when cargo staying aboard rests on a delivery).
- No change to the off-grid rules (excess over the ship's SCU, owner toggles).

## 3. F0 — boxes aboard keep their sizes

**State.** `AppState.aboardBoxes?: Record<objectiveId, number[]>`: the sizes of an objective's boxes aboard, in box
index order (the aboard segment of `objectiveBoxes`). Optional: a state saved before it has none, and then the aboard
segment is split from the aboard SCU exactly as before, so the ids its placements are keyed by stay valid
(migration: nothing moves on load).

**Rule.** `objectiveBoxes` takes the list when it is *valid*: it sums to the aboard SCU and every size is one the ship
accepts within the contract's box limit. Otherwise (no list, an edit made it stale, a ship or box-limit change made a
size illegal) it splits as before. The route plan, the hold view and the reducer all pass the same list.

**Upkeep.** `rekeyObjective` is the single place every count change goes through (pickup, delivery, ADJUST ABOARD /
DELIVERED, a leg amount edit, a total edit, a box limit edit, a ship switch). After the change it writes the list:

1. the boxes still aboard, as they were and in their order (which boxes left: the `removed` hints, else pull order
   choosing whole boxes that sum exactly to the SCU that left, as today);
2. then the boxes that came aboard: the hinted waiting boxes when their sizes make up exactly the SCU that came
   aboard (STOP COMPLETE names them); else each pickup leg's collected increase split on its own; else the increase
   split on its own (ADJUST ABOARD up on a multi-leg objective).

When no whole set of boxes makes up a delivery (the owner corrects a count by an amount no box combination gives),
the boxes taken are the fewest covering it and the remainder comes back as new boxes split from it — the one case a
box "changes", recorded as a ruling. A ship switch or a box limit edit that makes a kept size illegal falls back to
today's re-split with spots carried by size.

Ids stay positional (`${objectiveId}#k`, delivered boxes first): a pickup appends, so no aboard id changes; a delivery
renumbers the remaining boxes, and their spots, pins and toggles follow them one to one (no size matching needed).

## 4. Option 2 — one region per destination

The grid planner (`placeOnGrid`, units in delivery order) is kept as the fallback. A new region planner runs first.

**Destination key.** `PlanBox.dest` (the objective's destination; boxes of an unknown destination key by their drop
event). All boxes for one destination — every objective and every pickup leg, aboard or planned, estimates included —
form one group.

**Bands.** In a bay that is one of several in its room (the Ironclad's four bays), destinations share it by bands
along the depth from the exit: a box never shares depth rows with a box of another destination aboard at the same
time. On the Ironclad every such band touches the side aisle ("columns along the aisle"). In a bay alone in its room
there is no row rule (as before, only stacking on another destination's cargo is barred) and a group grows across,
from the wall. This is the existing `sharesRow` rule keyed by destination instead of by delivery stop (HC-R4).

**Order.** Groups are placed one after the other, each whole, by total SCU, largest first, ties by key — never by what
is aboard or by route order, so every re-plan gives each destination the same bays (HC-R7; an earlier draft placed
groups with fixed boxes first, which let a small destination take the big bay a larger one needed at the next
re-plan). Boxes aboard are seeds either way and never move. First every destination with boxes aboard or pinned grows
inside the bays holding them; then every box still without a spot, largest group first. Inside a group, boxes go in
load order (aboard first, then by pickup), biggest first within a pickup.

**Bays of a group.** A box tries the bays already holding its group first (most of the group first). Only when none
has a legal spot does it open another bay, chosen to keep the group in as few bays as possible:
- a bay that can take the whole remainder of the group (free volume during the group's stay, rows used by other
  groups excluded), nearest the group's other bays first; for a group's first bay a whole empty bay before a shared
  one; then the tightest fit (for a remainder, a band in a shared neighbouring bay);
- else the bay with the most free volume (a whole bay), nearest first.

**Spot in a bay.** Among legal spots (no clash, support as today, bay box limit, band rule, never directly under a box
already aboard when it loads, HC-R9): least growth of the
group's extent along the band axis, then touching a box of its group, then fewer boxes of other groups in its way
toward the exit (delivery order as a **tie-break**), then lowest, then direction: a group's first box in a bay goes to
the deep end unless the group leaves first of the groups aboard with it (then the exit end); later boxes grow toward
the exit. Across the band, the wall side fills first and the aisle side last (the aisle is read from the grid markup's
`aisle` faces; bays without one fill from the low side as today).

**Concessions.** Strict first (no flank pair around an earlier delivery, no load behind or under cargo aboard), then
flank allowed, then dig allowed, own bays before new bays at each step. The band rule is relaxed only as the last
resort; such a box, and a box that touches none of its group while its group has other boxes in that bay, is a
**separate group**.

**Fallback.** When the region plan leaves boxes without a spot, the old planner runs too, and its plan is used when it
leaves fewer homeless boxes (a nearly full hold). Otherwise the region plan stands.

**Hold line.** Separate groups surface once per destination as a dismissible amber hold line:
`<n> BOX(ES) FOR <DESTINATION> SEPARATE FROM THEIR GROUP AT <STOP> — NO ROOM BESIDE IT`.

## 5. Testing

- Made-up Ironclad run of the same shape as the owner's (one destination with four pickups 179 / 280 / 179 / 280+179
  over several stops, two smaller destinations, one dropped mid-route), driven through the real reducer, plan and
  STOP COMPLETE (`tests/core/hold/cycleHarness.ts`): boxes aboard never move or change size; each destination ends in
  at most its minimal bay count + 1 and one cluster per bay; no new group while its region still has room.
- F0 unit tests on `rekeyObjective` (pickup appends; delivery keeps sizes; partial delivery; ADJUST ABOARD; legacy
  state; ship switch).
- Reorder test (M7), fallback test (nearly full), separate-group line test.
- The existing hold suites and the perf budget keep passing; tests that encoded the old per-pickup layout are
  updated only where the new rule intentionally differs, each listed in the report.
