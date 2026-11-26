# BCA implementation roadmap

The v1 design ([spec](../specs/2026-11-26-bca-design.md)) spans several subsystems, so it is
built as a sequence of plans. Each plan ends with working, testable software.

| # | Plan | Delivers | Status |
|---|---|---|---|
| 1 | [Foundation](2026-11-26-plan-1-foundation.md) | Reference data, domain model with commands/undo, rolling route solver, log tracking, persistence, LAN server, Manifest / Route / Quick Fix (manual) / Settings on desktop and tablet | Done — branch `plan-1-foundation` |
| 2 | [Hold & Stop view](2026-11-27-plan-2-hold.md) | Grid packing per ship, unload order, 3D Stop view, partial pickups/turn-ins, box drag in 3D, priority-ship grid verification (Ironclad, Railen, C2, Hull B, Hull C) | Done — branch `plan-2-hold` |
| 3 | [Screen reading](2026-11-27-plan-3-reader.md) | Hotkey/button capture, crop calibration, `Reader` with Claude (default) / OpenAI providers and PaddleOCR baseline, Quick Fix integration, reader evaluation script | In final fix wave — branch `plan-3-reader` |
| 3b | [Multi-pickup & off-grid](2026-11-27-multi-pickup-offgrid.md) | Pickup legs with estimated SCU entered on arrival, reroute, off-grid cargo with drop-first routing, contract detail panel ([design](../specs/2026-11-27-multi-pickup-offgrid-design.md)) | In progress — branch `plan-3b-multipickup` |
| 3c | [3D route map](2026-11-27-route-3d-map.md) | Interactive 3D map of Stanton/Pyro/Nyx on the Route screen: route, waypoint cards, planet focus, all-systems view with jump lanes, 2D fallback ([design](../specs/2026-11-27-route-3d-map-design.md)) | Written |
| 4 | [Packaging & updates](2026-11-27-plan-4-packaging.md) | Windows installer, auto-update from GitHub Releases, public-repo readiness check | Written |
| — | Later | Overlay, Planner mode, 5.0 telemetry API | Not designed in detail |

Plans 2–4 are written after the previous plan ships, so they build on real code.
