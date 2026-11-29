# Auto-scan on contract accept, and a shutter sound

Date: 2026-11-29.

## 1. Why

The owner pressed the capture hotkey in game and saw nothing happen, so they believed the hotkey was broken.

The controller checked this on 2026-11-29. A system-wide key press made an isolated BCA read at once, so the hotkey
works. What is missing is any feedback: the result, or the "SET THE CONTRACT CROP FIRST" error, appears only in the
BCA window, which sits behind the game.

The Game.log also often names a contract without its objectives. "Contract Accepted" appears with no "New Objective"
line, so the contract has no commodity or SCU until someone scans it. When the owner accepts a contract, its screen is
still open, which is the right moment to scan it.

## 2. What the owner decided

- **A camera-shutter sound** on every capture, so the player knows the shot was taken.
- **Automatic scan when a contract is accepted**, as an option the user can switch off.

## 3. Design

### 3.1 Auto-scan

New setting `capture.autoScanOnAccept: boolean`.
- Default: true.
- Like the rest of `capture`, it can be changed only on the PC.
- It is a toggle in Settings › CAPTURE, `AUTO-SCAN ON CONTRACT ACCEPT · ON/OFF`, with a help tip (§3.3).

When it is on, a **live** Game.log line "Contract Accepted" triggers one read, just as the hotkey does
(`server.requestRead()`).
- Only live lines count. The startup pass, RESYNC LOG and lines read back after a restart never scan.
- The `logPipeline` already tells live lines from replayed ones for AUTOMATIC stop confirmation; reuse that
  distinction.
- It fires only for hauling contracts (`isHauling` in `src/core/log/parser.ts`).
- It waits about 400 ms, so the game finishes drawing.
- Several accepts in a row are serialized, one read at a time, as the hotkey already is. Never more than one read is
  queued per accept.

It does nothing when no contract crop is set: no read, no error banner, and no sound. The hotkey path keeps its current
error. An auto-scan is a normal read: AUTO-ADD CLEAN SCANS and the scan→accept binding (P3-BIND) apply as today, so the
read fills the contract that the log just created.

### 3.2 Shutter sound

Every capture plays a short camera-shutter sound: the hotkey, SCAN and the auto-scan.
- It plays in this PC's BCA window only, never on tablets. The PC window is usually in the background while the game
  runs, so audio must play in a background window. Electron windows can play Web Audio unfocused; verify that the
  window's `backgroundThrottling` or autoplay policy doesn't block it (set `autoplayPolicy: 'no-user-gesture-required'`
  if needed).
- The sound is made with Web Audio (a filtered noise burst with a click, about 150 ms). There is no audio file, so
  there is nothing to license.
- It plays when the capture is taken, not when the AI read finishes.
- New setting `capture.shutterSound: boolean`, default true, toggled with `CAPTURE SOUND · ON/OFF` in Settings ›
  CAPTURE. It can be changed on the PC only.
- When a capture fails before the shot (no crop, the game window not found), there is no shutter sound. The existing
  error banner stays.

### 3.3 Help texts

Two new entries in `src/client/help/helpText.ts`, with every id used, as Polish 6 requires.
- `capture.autoScan`
  - Title: AUTO-SCAN ON CONTRACT ACCEPT
  - Body: When the game log shows you accepted a hauling contract, BCA scans the contract screen by itself. It needs
    CALIBRATE. With CLAUDE or OPENAI, each scan is a paid read.
  - Meta: THIS PC ONLY
- `capture.sound`
  - Title: CAPTURE SOUND
  - Body: Plays a camera-shutter sound on this PC each time BCA takes a capture, so you know it worked while the
    game is in front.
  - Meta: THIS PC ONLY

## 4. Approaches

For when to scan:
- **A. Scan on the live "Contract Accepted" line (chosen).** It needs no new input, and it uses what the log already
  sees.
- **B. Watch the screen continuously for the contract UI.** It is heavy, adds an OCR loop, and can produce false
  triggers.
- **C. Scan only when the log gave no objectives.** The objectives line may arrive after the accept, so this would need
  a timer and a guess; A is simpler.

For the sound:
- **A. A Web Audio shutter in the PC window (chosen).**
- **B. A native OS sound from the main process.** Electron has no simple cross-platform API for it.
- **C. A Windows toast notification.** It is visual noise in game, and the owner asked for a sound.

## 5. Non-goals

- No change to the read pipeline or matching.
- No auto-scan for freight terminal screens.

## 6. Testing

- **Settings:** defaults, validation and patch for both booleans; they are loopback-only.
- **logPipeline:**
  - a live accepted hauling line calls the scan hook once;
  - startup and resync lines don't;
  - a non-hauling accept doesn't;
  - with no crop, the hook doesn't read.
- **Client:**
  - the shutter plays on a capture event only when `shutterSound` is on, and only in a local (PC) client;
  - the toggles render with their tips.
- **Controller check:**
  - in an isolated instance, an appended "Contract Accepted" line triggers a read and the sound;
  - the owner checks in game that the contract screen is still visible right after Accept.
