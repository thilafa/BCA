# BCA — Beskar Companion App

A Star Citizen hauling assistant for Windows. Take a stack of hauling contracts and BCA plans the delivery route,
plans where every box goes in your ship's hold, and keeps a live manifest of what is aboard, so every stop is
obvious: what to pick up, what to drop, and which boxes come off first. Use it on the PC next to the game, or open it on a
second screen: any tablet, phone or other device with a browser.

![The Route screen: next stop, stop order and the 3D route map](docs/images/readme/route.webp)

> BCA is an unofficial Star Citizen community tool, not endorsed by or affiliated with Cloud Imperium Games or
> Roberts Space Industries. All screenshots on this page show made-up contracts.

## Contents

- [What BCA does](#what-bca-does)
- [Download and install](#download-and-install)
- [Getting around](#getting-around)
- [First setup](#first-setup)
- [Adding contracts](#adding-contracts)
- [The Route screen](#the-route-screen)
- [The Hold screen](#the-hold-screen)
- [The Manifest screen](#the-manifest-screen)
- [The HUD](#the-hud)
- [Pickups with unknown amounts](#pickups-with-unknown-amounts)
- [Using a second screen](#using-a-second-screen)
- [In-game overlay](#in-game-overlay)
- [Privacy and security](#privacy-and-security)
- [FAQ and troubleshooting](#faq-and-troubleshooting)
- [For developers](#for-developers)
- [Credits](#credits)
- [License](#license)

## What BCA does

- **Route first.** BCA orders the stops of all your contracts into the cheapest route, shows it on a 3D map of the
  system, and tracks it stop by stop. You can let it pick the order or set the order yourself.
- **Hold planning.** For each stop it shows, in 3D, where the boxes sit in your ship's cargo grids: which ones come
  off here and in what order, and where the new ones go.
- **Live manifest.** Every contract, pickup and drop-off with what has been collected and delivered, plus your
  earnings for the run.
- **Everything is editable.** Any amount, place or reward can be corrected in place, and the route, hold plan and
  manifest recalculate at once.
- **Second screen.** Any device with a browser on your home network (a tablet, a phone, another PC) can open BCA
  while you play.

**BCA reads the game; it sends only what you press.** BCA never touches the game: no injection, no memory reading,
no writes to game files. It learns about your contracts from three sources only:

1. the game's own `Game.log` file, which it reads but never changes;
2. an optional screen capture of the contract screen, taken only when you press the capture hotkey or
   **+ CONTRACT › CAPTURE SCREEN**,
   and read by local OCR or, if you choose, by an AI model (Claude or OpenAI) with your own API key;
3. your manual edits.

Separately, BCA can optionally read the game's own local telemetry service on this PC (Star Citizen 5.0 and later, see
[Game telemetry](#game-telemetry)). It is off by default (Settings › FLIGHT › GAME TELEMETRY), connects only to your
own PC (loopback) and sends nothing to the internet. While it is on, BCA asks the game for its telemetry stream and,
once per connection, which actions the game accepts (asking sends no action to the game). BCA sends an action to the game only when you press its key on the HUD, and
only while **Settings › FLIGHT › ALLOW BCA TO SEND ACTIONS TO THE GAME** is on (off by default, changed on the PC
only). It never sends an action you did not press, never sends one twice, and never sends self-destruct. Settings ›
FLIGHT shows the connection state, what `Game.log` says about your ship and position, and the last actions sent.

## Download and install

BCA runs on 64-bit Windows.

1. Open the [latest release](https://github.com/thilafa/BCA/releases/latest) and download `BCA-Setup-<version>.exe`.
2. Run it. The installer is not code-signed, so Windows SmartScreen shows **"Windows protected your PC"**. Choose
   **More info**, then **Run anyway**.
3. The installer is per-user and needs no administrator rights. On **Choose Installation Options**, keep
   **Only for me** (the "Anyone who uses this computer" option is disabled unless the installer itself is run as
   administrator, and a per-machine install would make every later update ask for administrator rights).

**Updates.** BCA checks GitHub Releases shortly after it starts and every 6 hours, downloads a new version in the
background, and shows **UPDATE READY — RESTART TO APPLY**. It never restarts by itself, so a run in progress is not
interrupted. To check right away, use **Settings › About › CHECK FOR UPDATES** on the PC. Your contracts and settings
are kept across updates.

Your data lives in `%APPDATA%\BCA` (settings, the current run, history, stored captures, the paired screens
Connections remembers and the second-screen certificate). To remove BCA, uninstall it from Windows Settings › Apps, and delete that folder too if you want
nothing left behind.

## Getting around

BCA has two modules, **CARGO** (Manifest, Route and Hold) and the **HUD** (Ship and On foot), plus Settings and
Connections. Each view fills the screen; the only navigation on it is the **BCA key** at the top left.

- **Home.** The first time BCA opens on a screen it shows Home: one card per module with its views and where you were
  last, and **SETTINGS**. CARGO opens its last view; HUD asks **SHIP** or **ON FOOT**. The card of the module this
  screen comes back to is lit. On the PC, until the first run is done, a **SET UP** card opens the getting-started
  guide.
- **The BCA key** opens the menu. Its dot sums up BCA's state: green all fine, amber something needs a look
  (telemetry waiting, an update ready, a startup warning, cargo off the grid, a full read queue or a failed capture),
  red when the PC is not reachable, the game log cannot be read or changes are not being saved. While a capture is
  being read the dot blinks slowly (steady with reduced motion; hover or a screen reader says `Reading 1 of 3`). A dim label after the
  key says where you are (`CARGO › ROUTE`, `HUD › SHIP`).
- **The menu** slides in from the left: the status chips (**LOG**, **TELEMETRY** while game telemetry is on, your
  ship, and when present the update, off-grid, state, the read queue and startup warnings), **HOME**, each module's
  views (the one on screen is lit), then **CONNECTIONS**, **SETTINGS**, full screen and **?** (the getting-started
  guide). Press the ship chip to change ship. Tap outside the menu or **×** to close it. With a keyboard, **Esc** opens
  and closes it; in a dialog, Esc closes the dialog first.
- **The CARGO strip** at the top of Manifest, Route and Hold shows the next stop with what to pick and drop, switches
  between **MANIFEST**, **ROUTE** and **HOLD**, and ends with **+ CONTRACT** (see [Adding contracts](#adding-contracts)).
- **Connections** lists every screen showing BCA and the view each one is on: the PC first, tagged **HOST** (it reads
  the game; closing BCA there stops every screen), its windows under it, then the paired tablets and phones. The
  screen you are looking at is tagged **THIS SCREEN** (on the PC, the window you are in). Tablets and phones that
  have connected before but are not connected now stay listed, dimmed, as "paired · not connected now" with the view
  they were last on and when they were last seen; on the PC, **FORGET** removes one from the list (the PC keeps
  the list in `devices.json`; a device that cannot keep browser storage, such as a private window, shows up as a new
  one each time). **PAIR A SCREEN** goes to the pairing settings; on the PC, **NEW WINDOW** opens another BCA
  window, for example to keep the HUD on one monitor and the Route on another.
- **Each screen keeps its own view.** The PC, every extra window and every tablet have their own view and remember
  it: opening or reloading BCA on a screen comes back to the last CARGO or HUD view it showed (the HUD with its
  SHIP or ON FOOT pin), even after a visit to Home, Settings or Connections, so a phone kept as the pilot's HUD
  reloads straight into it. A screen that never showed a CARGO or HUD view opens Home. There is no separate start
  view to set. Moving on one screen never moves another.
  Everything else (contracts, route, hold camera, settings) is shared.

## First setup

Everything below is under **SETTINGS** (in the BCA menu, or the SETTINGS card on Home). Hover (or focus) any label in
BCA for a short help tip.

1. **Pick your ship** under **SHIP**, or press the ship chip in the BCA menu. The ship's cargo grids decide how much
   fits, the largest box it takes and the hold plan. **CALIBRATE HOLOGRAM** is only needed if the 3D ship model looks
   misaligned with the grids.
2. **Check the log.** Under **LOG**, BCA lists the Star Citizen installs it found on your drives (**LIVE**, **PTU**…)
   and reads that install's `Game.log`. **CONNECTED** means it is following the log. Use **MANUAL PATH** if your
   install lives somewhere it did not find. **CONFIRM STOPS FROM THE GAME LOG** decides what happens when the log
   reports a pickup or drop-off as done: **ASK** (default; the stop card waits for your confirm) or **AUTOMATIC**.
3. **Set up screen capture** (optional, but it saves typing). Under **CAPTURE**:
   - The **CAPTURE HOTKEY** scans the game screen while you play, also while the game has focus. The default is
     `Ctrl+Shift+F9`; it needs Ctrl, Alt or Shift unless it is an F-key. BCA only watches the keys, so the game gets
     the keypress too: pick a combination the game doesn't use. It fires only with exactly those modifiers held.
   - Open a contract in the game, then press **CALIBRATE** and drag a box around the contract panel. Scans read only
     that area. Calibrate again after changing the game's resolution or UI scale.
   - **CALIBRATE FREIGHT TERMINAL** does the same for the Freight terminal's box list, so a scan there reads the
     boxes waiting at a pickup and their sizes.
   - **AUTO-ADD CLEAN SCANS** (on by default) adds a scan with nothing uncertain straight to the Manifest, with UNDO.
     **STORE CAPTURES** keeps a copy of each scanned image on this PC so a bad read can be checked later.
4. **Choose who reads scans** under **SCREEN READING**:
   - **OCR ONLY** reads on your PC. It is free and needs no key.
   - **CLAUDE** or **OPENAI** sends the scanned area to that AI model, which is more forgiving of odd layouts. Each
     read costs a little on your own API key. Paste the key under **CLAUDE API KEY** / **OPENAI API KEY**; it is
     stored encrypted on this PC and never shown again. A key in the environment (`ANTHROPIC_API_KEY` /
     `OPENAI_API_KEY`) also works. **CLAUDE WORKSPACE ID** is only for organisation keys that are not tied to one
     workspace.
   - Without a key, or if the AI read fails, BCA falls back to local OCR.

<img src="docs/images/readme/settings-reading.webp" alt="Settings: SCREEN READING with CLAUDE, OPENAI and OCR ONLY" width="380">

## Adding contracts

There are three ways in, and you can mix them:

- **From the game log.** When you accept a contract in game, BCA picks it up from `Game.log` on its own.
- **CAPTURE SCREEN.** With a contract open in the game, press the capture hotkey (or **+ CONTRACT › CAPTURE SCREEN**
  in BCA). BCA reads the
  calibrated area and fills in or checks the contract: reward, largest box size, commodities, amounts and places. A
  clean read is added directly (with UNDO); anything uncertain opens a review first. If a read could belong to more
  than one contract, BCA asks **WHICH CONTRACT?** instead of adding a duplicate. **NOTHING RECOGNIZED — CHECK THE
  CROP** means the calibrated area missed the panel. Every press takes its own picture and the reads run one after
  another. Each picture takes about 1–2 s and pictures are taken one at a time, so wait for the shutter, then change
  the screen; **CAPTURE SCREEN** is free again as soon as its picture is taken. The BCA menu's status chips show
  **READING 1/3** while reads wait (the BCA key's dot blinks slowly meanwhile), and **READ QUEUE FULL** after 10 (the
  BCA key's light turns amber for that, steady). If you close the + CONTRACT chooser before the picture is taken and open
  it again, it stays open; only the chooser you pressed CAPTURE SCREEN in closes by itself.
- **ENTER BY HAND.** **+ CONTRACT** (at the right end of the CARGO strip, or on the Manifest) then **ENTER BY HAND**
  opens a form: commodity, destination, pickup, reward and max box size. Press **APPLY & RECALCULATE**.

<img src="docs/images/readme/new-contract.webp" alt="The NEW CONTRACT form" width="480">

## The Route screen

The header shows the **NEXT STOP**, what to **PICK** and **DROP** there, the number of stops, total distance and an
estimated quantum travel time. **ROUTE · EXACT** means the best order was proven; **HEURISTIC** means there were too
many stops to check every order, so a very good one was found.

- **STOP DONE** finishes the next stop. **CONFIRM STOP** records the pickups and drop-offs as planned; **ADJUST SCU**
  lets you enter what really moved.
- **AUTO-ORDER** lets BCA pick the cheapest stop order. **MANUAL** keeps the current order and lets you rearrange
  stops (drag them, or use the ▲ ▼ buttons); BCA stops re-optimising until you press **AUTO-ORDER** again.
- **START** is where the route begins. BCA reads it from the game log when you plot a quantum route or open a
  station's inventory; set it by hand with **SET** / **CHANGE** if it is wrong.
- Each stop card lists the boxes to pick and drop and the contracts involved. A small boxes icon marks a place with
  an external freight elevator.
- Done stops stay in the list as `✓ <time> · <place>`. Open one to see what moved there and what happened to it
  afterwards; **SHOW IN HOLD** lights that stop's boxes in today's hold. The map's place card lists a place's done
  stops too, with **OPEN**.
- **HOLD AFTER EACH STOP** shows how full the hold will be after every stop, and marks stops that come out near full
  or near empty.
- **Settings › ROUTE COSTS** tunes how the planner weighs stops (per-stop cost, cities, places without an elevator,
  gateway jumps).

![STOP DONE: CONFIRM STOP, ADJUST SCU or CANCEL](docs/images/readme/stop-done.webp)

**3D map.** **STANTON**, **PYRO**, **NYX** and **ALL** switch systems; **FIT ROUTE** frames the whole route and
**RESET VIEW** goes back to the default view. Left drag pans, right drag rotates around the point under the cursor,
the wheel zooms, and a double-click flies to a place. Click a place to open its list of stations and outposts. If
the 3D view cannot run, BCA shows a 2D chart instead.

## The Hold screen

![The Hold screen BEFORE a stop: numbered boxes come off in that order](docs/images/readme/hold.webp)

The Hold screen shows one stop at a time; step through the route with ◀ ▶.

- **BEFORE** is the hold as you arrive. Numbered boxes come off, in that order.
- **AFTER LOADING** is the hold after this stop's loads. Drag a box (or tap it, then tap a spot) to place it
  yourself; **ROTATE** or the **R** key turns the box you are holding.
- **ISO**, **TOP** and **SIDE** change the camera. **HOLOGRAM** draws the ship's 3D model around the grids (on by
  default with a mouse, off on touch screens).
- **UNLOAD HERE** and **LOAD HERE** list the boxes by drop-off, with a letter and colour per destination.
- **PARTIAL TURN-IN**, **ADJUST ABOARD** and **STOP COMPLETE →** record what actually happened at the stop.

BCA also allows cargo beyond the ship's grids when you need it; those boxes are planned to come off first.

- **COLOR BY · LOCATION | CARGO** (above the 3D view) chooses what a box's colour means: where it goes (the
  destination chips are the legend) or what is inside it (the cargo chips get a colour swatch and become the legend).
  Each device remembers its choice.
- Every visible side of a box shows its 2-letter commodity mark, on a small plate of the box's colour.
- Tap a chip or a box to **x-ray** its group: every other box turns into a faint outline, so a covered box shows
  whole. Tap it again, tap an empty spot or press **Esc** to go back. On a touch screen the first tap on a box only
  x-rays; tap the same box again to pick it up and move it.
- BCA keeps destinations on separate pads when the hold allows it. The pads carry no letters in the 3D view; the
  letters are in the destination chips and the UNLOAD / LOAD lists.
- Boxes you move in AFTER LOADING are remembered: the next boxes are planned around them.

## The Manifest screen

![The Manifest: contracts, hold load, route ahead and next stop](docs/images/readme/manifest.webp)

- **CONTRACTS** shows one card per contract; **PICKUPS** and **DROP-OFFS** group the same cargo by place.
- Click an amount to correct it, or **EDIT** a contract to fix its commodity, places, reward or max box size, or to
  end it (**COMPLETE** / **ABANDON**). **UNDO** reverts the last change. The UNDO history does not survive a restart.
- The side panels show the **HOLD LOAD**, the **ROUTE AHEAD** and the **NEXT STOP**.
- **EARNINGS** (the line at the top, ▾ expands it) shows what you earned and still have to earn, cargo delivered,
  time and distance flown, for **THIS RUN**, **SINCE BCA OPENED**, **TODAY** or **ALL TIME**. A green amount means the
  game log shows the payment; an amber **≈** means it is counted from the contract and the payment has not been seen
  yet. **ARCHIVE RUN** closes the run: finished contracts move to **HISTORY**, active ones stay.

## The HUD

The **HUD** is a ship HUD: speed, heading and altitude, G, the warning and status lamps, shields, hull and fuel, the
POWER, SHIP and FLIGHT keys, the requests and the quantum state. Its readings come from the game's local telemetry
service (**Settings › FLIGHT › GAME TELEMETRY**, off by default; see [Game telemetry](#game-telemetry)) and, where the
log says it, from `Game.log` (your ship's class, the quantum target, armistice). Every key and button is drawn with
the state the game reports. BCA never invents a reading: one the game did not send shows `—` (altitude away from a
planet, quantum fuel on a ship without a quantum drive), and a key whose state is unknown shows its two actions
unlit, so with telemetry off that is most of the HUD.

### Game telemetry

BCA uses the telemetry service that Cloud Imperium Games documents for third-party tools in the
[Star Citizen SDK](https://github.com/cig-oss/starcitizen-sdk). It needs Star Citizen 5.0 or later.

1. In the game, open **Options › Comms, FOIP, VR & Head Tracking** and scroll to the end. Set **Game Telemetry** to
   **Yes**. For the HUD keys to send actions, also set **Game Telemetry Actions** to **Yes**.
2. In BCA, turn on **Settings › FLIGHT › GAME TELEMETRY**.
3. The game asks for a **passphrase** on every connection. BCA reads it by itself from your game profile, in the
   game folder next to the `Game.log` BCA reads, and picks up a new one after you press **Regenerate** in the game.
   If Settings › FLIGHT says **NO PASSPHRASE**, copy it in the game with the **Game Telemetry Passphrase** button and
   paste it under **Settings › FLIGHT › TELEMETRY PASSPHRASE** (PC only). A pasted passphrase is stored encrypted
   on the PC, never shown again, never written to logs and never sent to second screens; **CLEAR** goes back to the
   profile's.

Settings › FLIGHT says what is wrong when the game refuses: **WRONG PASSPHRASE** (copy it again; BCA does not retry a
refused passphrase, so it cannot lock the game's service), **GAME HAS NO PASSPHRASE YET** (Game Telemetry is not on
in the game) or **WAITING FOR THE GAME**. Leave the game's **Local Services Access** option on **Local Only**: BCA
connects only to `127.0.0.1`.

**Ship and position from the game.** While telemetry is connected, BCA also fills in two things you would
otherwise set by hand. When you sit in the pilot seat of a cargo ship BCA knows, it becomes the current ship (only
while no box is placed in the hold, since switching ship clears placements). When you are on foot, or in a landed
ship, at a station, city or outpost BCA knows, it becomes your position (START on the ROUTE screen), and the stop you
left gets its **YOU LEFT** card as with a `Game.log` location. A reading counts once it has held for 5 seconds. You
can still change either by hand; the game's next change wins again.

**On a second screen.** The HUD readings go to your second screens only when you turn on **Settings › FLIGHT › SHOW
TELEMETRY ON SECOND SCREENS** (PC only, off by default), and only to screens connected over HTTPS. Otherwise a
second screen shows the FLIGHT tab without readings. Your telemetry never leaves your own devices.
**SHIP / ON FOOT** at the top follows where you are (a change shows after it has held for 2 seconds, so a quick
seat change does not flicker); press one to pin it. **Settings › FLIGHT › FLIGHT SKIN** picks
the look, **KEYCAPS** (backlit keys) or **TILES** (flat lit tiles), from any device. While GAME TELEMETRY is on, a
**TELEMETRY** chip in the BCA menu shows the connection: green connected, amber waiting for the game, red on an error
or changed game data; the BCA key's dot turns amber while it is not connected.

**Actions.** With **Settings › FLIGHT › ALLOW BCA TO SEND ACTIONS TO THE GAME** on (PC only, off by default), the
keys and buttons send their action to the game, from the PC or a paired tablet. Each time the telemetry connects BCA
asks the game once which actions it accepts (it asks even with the setting off; asking only reads), and only the keys
whose actions the game lists light up for pressing; with the setting off, on today's LIVE build or with telemetry
off, every key shows its state and stays unavailable. A key whose state the game does not report stays dark with a
dimmer legend and cannot be pressed (BCA could not tell which way to send it); the NAV / SCM halves still send their
own mode. A key you set (lights, gear, doors, power…) sends the explicit ON or OFF the game should go to, not a
toggle, and pulses amber until the game reports the new state, for at most 3 seconds; a second press meanwhile is
ignored and nothing is retried. **EJECT** and **EXIT** fire only after a 2-second hold, and only from the PC. Holding
**PING** for 0.7 seconds or more sends a held ping (up to 2 seconds). Self-destruct is not offered anywhere.
**Settings › FLIGHT › ACTION LOG** lists the last 200 actions (time, key, action, the game's answer, PC or LAN); it
lives in memory only and is not shown on the HUD. **FLIGHT SOUNDS** (on by default) plays a key click, the game's
confirmations and new warnings on the PC, whichever device pressed; a tablet plays its own presses only when its
**LOCAL SOUND** is on.

**On foot.** ON FOOT shows your character instead of the ship: **HEALTH** (a ring with the percentage, a pulse trace
that follows your heart rate, and the `bpm`), **BODY** (oxygen, food, water and sobriety meters, body temperature,
and your wallet in aUEC), **OUTSIDE** (temperature, gravity, pressure, radiation, whether the air is breathable, and
the jurisdiction, from the game or else from `Game.log`), and twelve cells under **WARNINGS · STATUS**: EVA and
ARMISTICE (green, status), then NO AIR, RADIATION, TOO HOT, TOO COLD, LOW OXYGEN, HUNGRY, THIRSTY, DRUNK, WANTED and
DOWNED (amber minor, red major). The game sends the readings; when a cell lights is BCA's own choice (for example
LOW OXYGEN, HUNGRY and THIRSTY under 25 % minor and under 10 % major, TOO HOT from 38.5 °C), listed in the design
spec and open to change. Sobriety follows the game's intoxication level (sober, mild, intoxicated, overdosed);
DRUNK lights from "intoxicated". Some units are still assumed: body temperature in °C and gravity in g. WANTED
follows the game's crime stat. **DOWNED** stays unavailable: the game reports going down but nothing says when you
are back up. As everywhere on the HUD, a reading the game did not send shows
`—` and its cell stays unlit. The twenty **EMOTES** (greetings, signals, reactions, fun) send like the ship's
buttons: only with **ALLOW BCA TO SEND ACTIONS TO THE GAME** on, only those the game lists, pending until the game
answers, in the action log, with the same sounds.

The speed dial is scaled to your ship: in SCM the scale runs to the boosted speed, with a red line at the SCM speed
and a blue band from there to boost; in NAV it runs to the ship's top speed. The speeds come from a per-ship table
shipped with BCA (`data/reference/ship-speeds.json`), generated from the
[Star Citizen Wiki API](https://api.star-citizen.wiki) (credit: api.star-citizen.wiki); BCA never calls the API
while it runs. A ship the table does not know, by its exact game class name, gets no scale: the dial shows the
number and `M/S` only. When the game does not report the master mode, the dial reads it from the
QDRV warning lamp: off means SCM, lit in any way means NAV (a community finding: NAV switches the quantum drive's lamp
on). Without the warnings it infers the mode from the speed: NAV once the speed has stayed above the boosted speed
for a second, SCM once it has stayed below the SCM speed for two. The NAV / SCM key still shows only what the game
reports.

## Pickups with unknown amounts

Some contracts collect cargo from several places, and the game often does not say how much waits at each one. BCA
plans with what it knows:

- an amount you or a scan entered is used as is;
- an amount that follows from the others is shown as **DEDUCED**;
- otherwise BCA uses an estimate, shown in amber.

![A contract with two pickups: one known, one deduced](docs/images/readme/manifest-multipickup.webp)

When you reach such a pickup, its stop asks **SCU HERE?** with the estimate filled in. Enter the real amount and
**CONFIRM** (or **NONE HERE**), and the route and hold plan are recalculated. A scan of the Freight terminal can fill
in the amounts for you. BCA never records an estimate as a known amount on its own.

**CONFIRM MAX BOX** appears in the Manifest (an amber chip on the contract) and on the stop card when a contract does
not show its largest box size, which often scrolls out of view on the contract screen. Until you confirm it, BCA
estimates the boxes largest first, up to 32 SCU. The SCU total is right either way; only the mix of box sizes can differ.

## Using a second screen

<p>
  <img src="docs/images/readme/tablet-route.webp" alt="The Route screen on a second screen, 800×1280" width="300">
  <img src="docs/images/readme/tablet-hold.webp" alt="The Hold screen AFTER LOADING on a second screen, 800×1280" width="300">
</p>

BCA runs on the PC; any device with a browser on the same home network can open it as a second screen. The
settings below are under **Settings › SECOND SCREEN**. In short:

1. On the PC, turn on **Settings › SECOND SCREEN › LAN ACCESS**. The first time, Windows may ask to let BCA through
   the firewall. Under LAN ACCESS, BCA then shows **FIREWALL · OK**, or **FIREWALL · NOT OK** when Windows Firewall
   blocks other devices on this network: press **FIX** on the PC and accept the Windows prompt. **PUBLIC NETWORK**
   only notes that Windows treats this network as public; BCA still works there.
2. Press **SHOW** to see a six-digit **pairing code**, a QR code and the address to open
   (port **4787** by default).
3. Open the address on the device and type the code, or scan the QR code. A paired device stays paired.
4. Optional but recommended: with **HTTPS** on (the default), install BCA's local certificate on each device once,
   from the **SECOND SCREEN SETUP** page (`/setup`) whose QR code BCA shows. A device without the certificate shows
   **CERTIFICATE NOT INSTALLED** with **INSTALL CERTIFICATE** and **CONTINUE WITHOUT HTTPS**; the second works the
   same over plain HTTP, and the device remembers the choice. A device paired over HTTPS asks for the pairing code
   once more after that choice. If HTTPS is unavailable, devices fall back to plain HTTP.

Each second screen opens on its own view and keeps it, whatever the PC shows; **CONNECTIONS** in the BCA menu lists
every connected screen and its view, and the paired devices that are away. Settings that only make sense on the PC
(keys, capture, log, port, HTTPS, firewall FIX) are shown on second screens but can only be changed on the PC. The full
guide, with steps for Fire tablets (Silk), Android (Chrome) and iPad, is in
[docs/SECOND-SCREEN-SETUP.md](docs/SECOND-SCREEN-SETUP.md).

## In-game overlay

The overlay draws BCA over the game, so you can see where the next boxes go without alt-tabbing. Turn it on with
**Settings › OVERLAY › IN-GAME OVERLAY** on the PC (it is off by default; off means no overlay window at all). It
only works with the game in **borderless windowed** mode: exclusive fullscreen hides it.

It shows two pieces, each of which can be turned off:

- the **next-stop bar** (top centre by default): `AT <where you are> · NEXT ▸ <where to fly next>`;
- the **hold card** (lower right by default): the 3D hold for one stop, as a list of steps you walk with ◀ ▶:
  **UNLOAD** for what comes off there, then one step per destination of the cargo picked up there (the destination
  delivered last first), with its commodities, boxes, contracts and SCU, and its boxes lit at their planned spots.

When BCA starts, the two pieces are hidden: press the hide hotkey (`F9` by default) to show them. Turning the overlay
on in Settings shows them straight away.

While you play, the overlay is see-through and every click outside the small corner symbol (bottom left) goes to the
game. Four hotkeys work while the game has focus:

| Default | Action |
|---|---|
| `F6` | Edit mode on / off |
| `F7` | Previous step |
| `F8` | Next step |
| `F9` | Hide / show both pieces (a small symbol stays in the bottom-left corner) |

BCA only watches the keys, so **the game receives them too**: pick keys the game does not use. They are changed under
**Settings › OVERLAY** with the same rule as the capture hotkey, and two BCA hotkeys cannot share a combination. They
also fire while Shift, Ctrl or Alt is held (sprinting, crouching), unless the combination is another BCA hotkey.

**Edit mode** (`F6`) dims the game and gives the overlay the mouse: drag either piece by its **DRAG** tab, resize the
hold card by its corner or with **S / M / L**, and drag in the hold to turn the camera. The menu on the corner symbol
turns the **NEXT-STOP BAR**, the **HOLD** card and the **HOLOGRAM** on or off, sets the **PLAYING OPACITY**, and has
**DONE**. Press `F6` again, or switch to another window, to leave edit mode. The layout is saved with the settings.

**The hold stays on the stop you are at.** When BCA confirms a stop on its own (**CONFIRM STOPS FROM THE GAME LOG**
set to **AUTOMATIC**, or a clean Freight terminal scan added automatically), the route and the bar move on, but the
overlay's hold card and the Hold screen keep showing that stop, with every box's spot, under the banner
**HOLDING <PLACE> · CONFIRMED FROM THE GAME**. It is let go when you arrive somewhere else (the end of a quantum jump,
or a terminal opened at another known place), when you confirm cargo by hand, or with **NEXT STOP** (on the Hold
screen, or in the overlay's edit menu). The hold camera angle is shared: turning the hold on one device turns it on
the overlay and on every other device.

## Privacy and security

- **No telemetry, no accounts.** BCA has no server of its own and sends no usage data anywhere. Your contracts,
  captures and settings stay in `%APPDATA%\BCA` on your PC.
- **The game's telemetry service is a different thing.** BCA can optionally read the game's own local telemetry service
  on this PC. It is off by default, connects only to `127.0.0.1` and sends nothing to the internet. It reads the
  telemetry stream and, once per connection, the list of actions the game accepts. It sends an action to the game
  only when you press its key, and only while **ALLOW BCA TO SEND ACTIONS TO THE GAME** is on (PC only, off by
  default); EJECT and EXIT need a 2-second hold on the PC, and self-destruct is never sent. A reading changing on
  screen never sends an action.
- **What BCA does with your telemetry.** It shows it to you, on this PC, in the overlay and, only if you turn on
  **SHOW TELEMETRY ON SECOND SCREENS**, on your own second screens over HTTPS. It keeps no history of it on disk (the
  developer recorder runs only when started by hand with `BCA_FLIGHT_RECORD`, and leaves your aUEC balance out), never
  sends it to the internet, never to an AI provider, never to other players, and never combines it with anyone
  else's. The telemetry passphrase is read from your game profile or stored encrypted on the PC, and never leaves it.
- **What goes over the internet**, and only this:
  - **AI reads**, only if you chose CLAUDE or OPENAI and set a key: the scanned area of the screen goes to that
    provider with your key. With **OCR ONLY**, scans never leave the PC.
  - **Update checks** against this repository's GitHub Releases.
  - **Ship models** for the hologram, downloaded once per ship from FleetYards.net and cached on the PC.
- **API keys** are encrypted on the PC with Windows' own protection, never shown again after you save them, never
  written to logs and never sent to second screens.
- **Second-screen access is off by default.** When on, it is limited to your home network: devices pair with a six-digit
  code (with limits on wrong tries), and HTTPS uses a local certificate that only works for private network
  addresses and whose private key never leaves the PC.
- **The game.** BCA reads `Game.log` and, when you ask it to, takes a picture of the calibrated screen area. It
  never writes to game files, injects anything or reads game memory; the only things it sends to the game are the
  actions you press, through the game's own local service, with the setting above on.
- **Support and privacy questions.** Open an issue in this repository's
  [issue tracker](https://github.com/thilafa/BCA/issues). Don't post your telemetry passphrase, API keys or other
  private details in an issue. BCA keeps nothing about you outside your PC, so there is nothing for us to export or
  delete: uninstalling BCA and deleting `%APPDATA%\BCA` removes everything it stored.

## FAQ and troubleshooting

**Settings › About says UPDATES UNAVAILABLE.**
BCA could not reach GitHub (for example, the PC is offline); it keeps working and tries again later. Copies installed
with the 0.2.0 to 0.3.0 installers are also missing the file the updater needs, so they always show this.
Download the newest installer from [Releases](https://github.com/thilafa/BCA/releases/latest) and run it once over
your current install: your data is kept, and from 0.3.1 on updates arrive by themselves.

**Windows says "Windows protected your PC".**
The installer is not code-signed. Choose **More info**, then **Run anyway**.

**HOTKEY … NOT REGISTERED (KEY WATCHER UNAVAILABLE; ALREADY IN USE?)**
BCA could not watch the keyboard directly, so it tried a Windows shortcut instead, and another program holds that key
combination. Record another one under **Settings › CAPTURE › CAPTURE HOTKEY**. (Such a shortcut may not fire while the
game has focus; use **+ CONTRACT › CAPTURE SCREEN** there.)

**A scan reads nothing, or the wrong part of the screen.**
Calibrate again (**Settings › CAPTURE › CALIBRATE**), especially after changing resolution or UI scale. The game
window must be the one titled "Star Citizen".

**The LOG is not connected, or contracts don't appear from the log.**
Check **Settings › LOG**: pick the right install (LIVE, PTU…) or set a **MANUAL PATH** to your `Game.log`.
**RESYNC LOG** reads the whole log again to catch anything missed; it is safe at any time.

**My second screen cannot connect.**
Check that **LAN ACCESS** is on, that the device is on the same network, and that Settings shows **FIREWALL · OK**
(press **FIX** on the PC if it says NOT OK). If Settings shows **PORT 4787 IS IN USE — CHOOSE ANOTHER**, set another
port under **SECOND SCREEN › PORT** and open the new address on the device. More in
[docs/SECOND-SCREEN-SETUP.md](docs/SECOND-SCREEN-SETUP.md).

**A second screen shows an old version after an update.**
Reload the page on that device.

**Can I go back to an older version?**
Not safely: an older BCA may not read data written by a newer one. It then moves the file aside as `state.json.bad`
(nothing is deleted) and starts empty.

## For developers

BCA is an Electron + React + TypeScript app. Its main process runs a small local HTTP/WebSocket server; the PC window
and second screens load the same client from it.

```
npm ci
npm run fetch:ocr   # downloads the OCR models (pinned, hash-checked)
npm run dev         # run in development
npm test            # all tests
npm run typecheck
npm run dist        # build the Windows installer into dist/
```

- **Flight data without the game.** `npm run fake:game` starts a stand-in for the game's local telemetry service on
  `127.0.0.1:2942` (`-- --live` serves a LIVE 4.10-shaped frame and has no action RPCs, `-- --replay <file>` plays a
  recording), so Settings › FLIGHT › GAME TELEMETRY and the actions can be tried without Star Citizen. Start BCA
  with `BCA_FLIGHT_RECORD=<file>` set to record every message the real service sends, one JSON line each, for
  `--replay`; it records only while GAME TELEMETRY is on.
- **Views without a server.** `npm run preview:flight` serves fixture pages for visual checks: `/` is the HUD alone
  (its query switches are listed in `scripts/flight-preview/main.tsx`), `/app.html` the whole app with the BCA key and
  menu (`?view=home|cargo/route|hud|connections…`, `menu=open`, `chooser=open`, `local=0` for a tablet, `reading=3` for a read in progress; see
  `scripts/flight-preview/app.tsx`).
- **Ship speeds.** `npm run fetch:ship-speeds` regenerates `data/reference/ship-speeds.json` (the FLIGHT dial's
  per-ship SCM, boost and top speeds) from the Star Citizen Wiki API; run it by hand after a game version changes the
  speeds, and commit the file. Raw pages are cached under `.cache/`.

**Git worktrees.** A worktree must be a complete, independent copy. Create it, then set it up from inside it:

```
git worktree add ../BCA-my-branch -b my-branch
cd ../BCA-my-branch
npm run setup:worktree   # npm ci + copies the OCR models (and .cache/holo, AGENTS.md) from the main checkout
```

Tests and `npm run dist:dir` then work there. Never give a worktree a `node_modules` junction or symlink to the main
checkout: electron-builder packs an incomplete app from it, and `git worktree remove --force` can delete the main
checkout's `node_modules` through it. `npm run setup:worktree -- --check` reports whether a worktree is ready.

- [docs/RELEASING.md](docs/RELEASING.md): how releases are built and published.
- [docs/EVALUATING-THE-READER.md](docs/EVALUATING-THE-READER.md): scoring OCR and AI readers on your own labelled
  captures.
- [docs/research/2026-11-26-prior-art.md](docs/research/2026-11-26-prior-art.md): prior art and why BCA exists.
- Design specs and plans live in [docs/superpowers/](docs/superpowers/).

## Credits

- [SuperCargo](https://github.com/AquatikJustice/SuperCargo) (MIT): BCA adapts its log parsing, route solver, cargo
  grids, box geometry and OCR parsing.
- [UEX](https://uexcorp.space): location, ship and commodity data, via SuperCargo.
- [starmap.space](https://starmap.space): planet, moon and station positions for the 3D map.
- [FleetYards.net](https://fleetyards.net): the ship hologram models.
- [Star Citizen Wiki API](https://api.star-citizen.wiki) (api.star-citizen.wiki): the per-ship speeds that scale the
  HUD's speed dial.
- PaddleOCR models (Apache 2.0) for local OCR, and Lucide for the elevator icon.
- [Star Citizen SDK](https://github.com/cig-oss/starcitizen-sdk) (Cloud Imperium Games, Star Citizen Developer Terms
  and Licence): the telemetry schema in `src/core/telemetry/proto/`, used unchanged.

Full notices and license texts: [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md), also shown in BCA under
**Settings › About › THIRD-PARTY NOTICES**.

## License

[MIT](LICENSE), except the telemetry schema files in `src/core/telemetry/proto/`, which are Cloud Imperium Games'
and come under the Star Citizen Developer Terms and Licence ([its text](src/core/telemetry/proto/LICENSE)). BCA is
free, with no ads, paid features or donations.

BCA is an unofficial Star Citizen community tool, independent of and not endorsed, supported by or affiliated with
Cloud Imperium Games or Roberts Space Industries. Star Citizen is a trademark of Cloud Imperium Games.
