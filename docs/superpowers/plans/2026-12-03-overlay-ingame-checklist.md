# In-game overlay — the owner's checklist (2026-12-03)

What only the owner can check, over the live game, for the
[in-game overlay](2026-12-03-overlay.md) ([design](../specs/2026-12-03-overlay-design.md)). Window focus,
click-through and FPS cannot be tested automatically.

Before starting: Star Citizen in **borderless windowed** mode; in BCA, **Settings › OVERLAY › IN-GAME OVERLAY · ON**;
the default hotkeys (`F6` edit, `F7` previous step, `F8` next step, `F9` hide / show). Items marked **Unverified** are
the open points of the design (§7): their result decides whether a follow-up change is needed (dropping the corner
symbol's click, or adjusting how focus returns to the game).

For each item, note PASS, FAIL or what happened instead.

1. **Overlay on.** Settings › OVERLAY › ON with the game in borderless windowed.
   Expected: the next-stop bar and the hold card appear over the game.
2. **Click-through.** Playing: aim, shoot and use the tractor beam with the pointer over the card.
   Expected: the game behaves as if the overlay were not there.
3. **Edit mode and layout.** `F6`: drag the bar, drag the card, resize the card by its corner and with S / M / L, orbit
   the hold. `F6` again; then restart BCA.
   Expected: on `F6` the game dims and the mouse appears; after `F6` again the positions and size are kept; after the
   restart they are still kept.
4. **Unverified — focus back to the game.** Leave edit mode with `F6`.
   Expected: the game responds to mouse and keys without a click. If not: note whether one click on the game restores
   it.
5. **Unverified — the corner symbol.** With the game showing a cursor (mobiGlas or a terminal), click the corner symbol
   (bottom left); then click the game just beside it.
   Expected: edit mode starts; beside the symbol the click reaches the game.
6. **Alt-tab while editing.** In edit mode, alt-tab to another window.
   Expected: edit mode ends by itself.
7. **Hotkeys while playing.** Press `F7` / `F8` while playing, also while sprinting or crouched; press `Ctrl+Shift+F9`
   (capture); press `F9`, then `F9` again.
   Expected: `F7` / `F8` walk the steps in every case; `Ctrl+Shift+F9` captures and does not hide the overlay; `F9`
   hides both pieces down to the corner symbol and shows them again.
8. **Held stop after an automatic log confirmation.** At a pickup, with CONFIRM STOPS FROM THE GAME LOG on AUTOMATIC,
   call the freight elevator.
   Expected: the route and the bar's NEXT move on; the hold card and the tablet's Hold screen stay on this stop with
   the boxes' spots, and the card stays on the step you were on.
9. **Release on arrival.** Quantum to the next stop.
   Expected: at the arrival the card and the tablet change to the new stop; the bar shows only `NEXT ▸ …` (no AT) until
   a terminal is opened there.
10. **Manual confirmation and NEXT STOP.** Give a manual STOP DONE on the tablet; separately, with a stop held, press
    NEXT STOP (overlay edit menu, then tablet banner).
    Expected: STOP DONE advances overlay and tablet at once; NEXT STOP releases a held stop.
11. **Shared camera.** Rotate the hold on the tablet; then rotate it in the overlay's edit mode.
    Expected: the overlay turns with the tablet; the tablet turns with the overlay.
12. **Unverified — FPS.** With `r_displayinfo 1`, read the FPS with the overlay OFF, ON with the card shown, and ON
    hidden (`F9`).
    Expected: note the three numbers; no noticeable drop while nothing on the overlay changes.
13. **Whole screen.** In edit mode, drag the bar and the card to the very bottom of the screen.
    Expected: the overlay covers the whole display, including the strip where the Windows taskbar would be; both pieces
    reach the bottom edge.
14. **Another monitor while editing.** In edit mode, click BCA's own window on another monitor.
    Expected: edit mode ends and focus stays on BCA's window (the game is not pulled back to the front).
15. **A dropped piece stays put.** In edit mode, drag the bar or the card and let go.
    Expected: the piece stays where it was dropped (no jump back).
16. **The Hold screen while a stop is held.** With a held stop (item 8), look at the tablet's Hold screen, then press
    its NEXT STOP.
    Expected: the banner reads `HOLDING <PLACE> · CONFIRMED FROM THE GAME`; there is no STOP COMPLETE; NEXT STOP
    releases it.
17. **Held stop after a freight terminal read.** At a pickup's freight elevator terminal, with AUTO-ADD CLEAN SCANS on,
    press the capture hotkey so a clean read is added on its own.
    Expected: the stop is held as in item 8 (card and Hold screen stay on this stop).
18. **Mouse feel.** With the overlay ON, aim and look around while BCA processes game-log events (accept a contract,
    call an elevator).
    Expected: no stutter or lag in aim.
19. **UNDO right after an automatic confirmation.** With a stop held (item 8), press UNDO on the tablet at once.
    Expected: the hold view returns to normal for that stop (the checklists and STOP COMPLETE are back), and the card's
    counts are not doubled.
