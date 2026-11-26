# BCA — Beskar Cargo Assistant

A personal Star Citizen hauling assistant: take a stack of hauling contracts, plan the best
delivery route, plan how the cargo is distributed in the hold, and keep a live manifest of
where every box is so unloading at each stop is obvious (3D hold view).

**Status:** design exploration. No application code yet.

## Why this exists

Existing community tools (SuperCargo, CargoVector, and others) cover this workflow but are
hard to correct mid-run: a contract captured wrong, or a cargo amount that needs changing,
takes an awkward flow to fix, and the route and load plan do not simply recalculate. BCA is
our own codebase so we can fix what blocks us.

Core principles (working draft):

- **Editing is first-class.** Any number on screen can be corrected in place, and the route,
  load plan, and manifest recalculate immediately.
- **Route first.** The main value is the delivery route across many contracts; load
  distribution and the 3D view follow from it.
- **Second screen.** Usable from a tablet or browser on the same network while the game runs.
- **Read-only toward the game.** No injection, no memory reading. Inputs are the game log,
  optional screen capture, the game's local telemetry API where available, and manual edits.

## Docs

- [Prior art and integration research](docs/research/2026-11-26-prior-art.md)

---

BCA is an unofficial Star Citizen community tool, not endorsed by or affiliated with Cloud
Imperium Games or Roberts Space Industries.
