# Visual direction — "Forged Avionics" (exploration, round 1)

Status: exploration. Mockups are AI-generated references, not final designs.

## Brief

A ship screen, not a website: militarized and brutalist like real naval and fighter
avionics, evolved for spaceflight, with technological refinement. Built tablet-first
(landscape) because the app runs as a second screen beside the keyboard.

## References

- **F-35 Panoramic Cockpit Display** — one large touch glass split into configurable
  "portals" with a function band on top. Basis for BCA's layout: top menu band + 2–3 portals
  per screen. Also a cautionary tale: pilots reported touch errors under turbulence, so BCA
  uses large hit targets and steppers instead of tiny inputs.
  - https://sldinfo.com/2012/04/the-f-35-cockpit-enabling-the-pilot-as-a-tactical-decision-maker/
  - https://www.militaryaerospace.com/sensors/article/14197121/avionics-f35-touchscreen
- **Naval ECDIS route planning** — graphical route editing, color coding read at a glance,
  wizard-like planning, filtering to reduce alarms. Basis for the Route screen's chart.
  - https://www.anschuetz.com/what-we-do/product-range/synapsis-ecdis-nx/
  - https://dmaib.dk/Media/637993612056337398/ecdis_application_and_usability.pdf
- **Glass-cockpit convention** — magenta is the active flight plan. BCA reserves magenta for
  the active route only.
- **Star Citizen's own UI** (MFDs, mobiGlas) — the in-universe reference; BCA should feel at
  home next to it without copying it.
  - https://www.hudsandguis.com/home/star-citizen-revisited-part-1
  - https://magazine.artstation.com/2020/10/the-importance-of-ui-in-star-citizen

## Tokens (draft)

| Role | Value |
|---|---|
| Background | `#0B0E10` gunmetal, faint brushed-steel texture |
| Panel | `#151A1D` |
| Hairline | `#2A3236` |
| Text primary | `#DCE0D8` bone |
| Text secondary | `#7D878C` steel |
| Interactive / selected | `#4FD1D9` cyan |
| Edited / unconfirmed | `#F2A53A` amber |
| Warning | `#E5484D` red |
| Active route only | `#D946EF` magenta |
| Destinations | muted categorical: sand, sage, slate blue, rust, lilac |

- Type: condensed technical grotesk, uppercase, wide tracking for labels (Barlow Condensed
  class); monospaced tabular numerals for every number (JetBrains Mono class).
- Shape: square corners, 45° chamfered panel corners, corner bracket ticks, 1px hairlines.
  No pills, no glassmorphism, no glow except the route line.
- Touch: minimum 56px targets; edge "option select" buttons like an MFD bezel.

## Round 1 mockups (`mockups/round-1/`)

1. `BCA-01-manifest_*.png` — manifest grouped by destination, inline SCU stepper in edit
   state, recalculation notice, hold load bar, run summary.
2. `BCA-02-route_*.png` — polar chart of Stanton with the magenta route, draggable stop list,
   auto-order vs manual.
3. `BCA-03-stop-unload_*.png` — current stop, 3D hold with this stop's boxes highlighted and
   numbered in unload order, unload/load checklists.
4. `BCA-04-quick-fix_*.png` — fix drawer: log-read value vs matched value, SCU stepper, max box
   size, reward, impact preview before applying.

Known inconsistencies in the generated images (to resolve in real design): tab style differs
on screen 4; route stop cards repeat identical numbers; the 3D hold is rendered more
realistically than an implementable box view would be.
