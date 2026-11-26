# Decisions log (autonomous run, from 2026-11-26)

Decisions made while implementing without the owner available. Each entry: what was
decided, why, and what it costs if wrong. Items marked **REVIEW** are questions I would have
asked.

## Process
- **Stacked branches, no merge to main.** Plan 1 lives on `plan-1-foundation`; each later plan
  branches from the previous one. All are pushed to `origin` for backup. Merge into `main` is
  left to the owner. Cost if wrong: one merge per branch, in order.

## Plan 1
- **Atomic multi-command actions.** "Stop done" and "Apply & recalculate" send one batch that
  applies all-or-nothing and undoes as one step (plan text sent separate commands). Cost if
  wrong: small change in store/protocol/client.
- **Manual order + new contract.** When the route is in manual order and a new contract adds
  locations, they are inserted at their cheapest position; existing order is kept.
- **Location matching is strict.** A log/OCR place name only auto-matches a station when it is
  exact, or a close spelling variant that is clearly better than any other station and has the
  same numbers (so "ArcCorp Mining 046" never becomes "045"). Anything doubtful stays unmatched
  and shows amber for you to pick. Cost if wrong: a few more manual picks.
- **Reference data loader is node-only** (`src/core/data/load.ts`), so the tablet/web client can
  never pull filesystem code.
- **Objectives bigger than the hold** are split into box chunks so the route carries them over several fill/empty passes; only a single box that can never fit is flagged.
- **REVIEW — "Cargo Boxes" objectives.** Some contracts in your logs say "Deliver N/M Cargo Boxes to X"
  (counted in boxes, not SCU), and a few RSI Event Platform deliveries. Plan 1 does not turn those into
  cargo; they show up as amber parse warnings. Do these matter to your runs?
- **Parse warnings are narrow on purpose.** Only real contract notifications that fail to parse raise
  a warning; combat/travel objectives and UI echoes are ignored (they produced hundreds of false
  warnings on your logs).
- **Log fixtures** are extracted from your 129 logs with every player name/id replaced by fake
  values (PILOT_1, 1000001…); the reviewer verified no real identifier survived.
- **Tablet pairing uses a cookie after the QR link.** The QR URL carries the token once; the
  server then sets an HttpOnly, SameSite=Strict cookie so the tablet can load the app's files.
  (The plan required the token on every request, which would have left the tablet on a blank page.)
- **Web pages can't drive BCA.** The local server rejects requests whose Origin/Host isn't BCA's
  own address (blocks malicious websites from talking to 127.0.0.1). The review also found and
  fixed two ways a single bad request could crash the app.
- **QR prefers your real Wi-Fi/Ethernet adapter** over WSL/Hyper-V/VirtualBox ones, and the
  server accepts any of this PC's addresses, so typing another IP by hand also works.
- **Conflicts resolve with one tap.** When the log disagrees with a value you edited, the row
  shows both; "keep mine" re-confirms your value and "take incoming" accepts the log's.
- **Editing how much you already picked up** (partial pickups) is done per stop/box in Plan 2's
  Stop view; Plan 1's Quick Fix edits contract totals, destinations, box size and reward.
- **Contracts can be ended by hand** (COMPLETE / ABANDON in Quick Fix, undoable), and contracts
  accepted in an earlier game session keep receiving their end/reward events after a restart.
- **Game wording like "Ruin Station above Pyro VI"** is reduced to the station name and then must
  match exactly; anything still ambiguous stays amber for you to pick.
- **Route never claims "no contracts" while hiding cargo** - unroutable objectives get an amber
  banner pointing to the Manifest.
- **New pairing code** button in Settings rotates the tablet token (useful if you stream).
