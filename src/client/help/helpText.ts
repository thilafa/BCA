/** One help tip: a title (uppercase), a body of one or two sentences, and an optional meta line. */
export interface HelpEntry {
  title: string
  body: string
  meta?: string
}

const entries = {
  // ---- Settings › LOG
  'log.section': {
    title: 'LOG',
    body:
      "Where BCA reads Star Citizen's Game.log. It feeds your contracts, stop confirmations, your start location and " +
      'quantum travel times. BCA only reads it.'
  },
  'log.installs': {
    title: 'DETECTED INSTALLS',
    body: 'Star Citizen installs found on this PC (LIVE, PTU…). Pick one to read its Game.log.',
    meta: 'THIS PC ONLY'
  },
  'log.manualPath': {
    title: 'MANUAL PATH',
    body: 'Read a Game.log from another folder. A manual path is used until you pick a detected install again.',
    meta: 'THIS PC ONLY'
  },
  'log.resync': {
    title: 'RESYNC LOG',
    body:
      'Reads the whole Game.log again to catch anything missed, then keeps following new lines. Safe to press at any ' +
      'time.'
  },
  'log.confirm': {
    title: 'CONFIRM STOPS FROM THE LOG',
    body:
      'When the log reports a pickup or drop-off as done. ASK: the stop card waits for your CONFIRM. AUTOMATIC: BCA ' +
      'marks it done by itself, and UNDO reverts it.',
    meta: 'DEFAULT ASK'
  },

  // ---- Settings › SECOND SCREEN
  'lan.section': {
    title: 'SECOND SCREEN',
    body: 'Lets any device with a browser on your home network open BCA as a second screen.'
  },
  'lan.access': {
    title: 'LAN ACCESS',
    body:
      'Turns network access on or off. When off, only this PC can connect. The first time, Windows may ask to let BCA ' +
      'through the firewall.'
  },
  'lan.rotateCode': {
    title: 'ROTATE CODE',
    body: 'Makes a new 6-digit pairing code. Devices already paired stay connected.'
  },
  'lan.unpairAll': {
    title: 'UNPAIR ALL DEVICES',
    body: 'Disconnects every paired device and changes the code. Each one must pair again.'
  },
  'lan.https': {
    title: 'HTTPS',
    body:
      "Encrypts the connection to other devices. Each device installs BCA's certificate once, from DEVICE SETUP. If " +
      'anything fails, devices fall back to plain HTTP.',
    meta: 'THIS PC ONLY'
  },
  'lan.port': {
    title: 'PORT',
    body: 'The network port other devices connect to. Change it only if another program already uses it.',
    meta: 'DEFAULT 4787 · THIS PC ONLY'
  },

  // ---- Settings › SHIP
  'ship.section': {
    title: 'SHIP',
    body: 'The ship you haul with. Its cargo grids decide how much fits, the largest box it takes, and the hold plan.'
  },
  'ship.maxBox': {
    title: 'MAX BOX',
    body: "The largest container this ship's grids accept. Contracts are split into boxes no bigger than this."
  },
  'ship.calibrateHologram': {
    title: 'CALIBRATE HOLOGRAM',
    body:
      "Lines up this ship's cargo grids inside its 3D hologram, so the Hold view draws boxes in the right place in the " +
      "hull. A ship nobody has calibrated starts from FleetYards' grid positions when they fit, else from an estimate " +
      '(ESTIMATED); SAVE keeps yours.',
    meta: 'THIS PC ONLY · DOES NOT CHANGE THE HOLD PLAN'
  },

  // ---- Settings › CAPTURE
  'capture.section': {
    title: 'CAPTURE',
    body:
      'Reads contracts from the game screen. On a contract (or the Freight terminal), press the hotkey or + CONTRACT › CAPTURE SCREEN. BCA ' +
      'takes a picture of the calibrated area and reads it.'
  },
  'capture.hotkey': {
    title: 'CAPTURE HOTKEY',
    body:
      'A key combination that scans the game screen while you play, even with the game focused. The game gets the ' +
      "keypress too, so pick one it doesn't use. It needs Ctrl, Alt or Shift, unless it is an F-key.",
    meta: 'THIS PC ONLY'
  },
  'capture.store': {
    title: 'STORE CAPTURES',
    body:
      'Keeps a copy of each scanned image on this PC, so a bad read can be checked later. When off, only the text ' +
      'that was read is kept.',
    meta: 'THIS PC ONLY'
  },
  'capture.autoAdd': {
    title: 'AUTO-ADD CLEAN SCANS',
    body:
      'A scan with nothing uncertain goes straight into the Manifest, with UNDO. When off, every scan opens the review ' +
      'first. Uncertain scans always open the review.',
    meta: 'THIS PC ONLY'
  },
  'capture.autoScan': {
    title: 'AUTO-SCAN ON CONTRACT ACCEPT',
    body:
      'When the game log shows you accepted a hauling contract, BCA scans the contract screen by itself. It needs ' +
      'CALIBRATE. With CLAUDE or OPENAI, each scan is a paid read.',
    meta: 'THIS PC ONLY'
  },
  'capture.sound': {
    title: 'CAPTURE SOUND',
    body: 'Plays a camera-shutter sound on this PC each time BCA takes a capture, so you know it worked while the game is in front.',
    meta: 'THIS PC ONLY'
  },
  'capture.calibrate': {
    title: 'CALIBRATE',
    body:
      'Marks where the contract details sit on your screen. Do it again after you change resolution or UI scale. ' +
      'Scans read only that area.',
    meta: 'NEEDED BEFORE THE FIRST SCAN'
  },
  'capture.calibrateFreight': {
    title: 'CALIBRATE FREIGHT TERMINAL',
    body:
      "Marks where the Freight terminal's box list sits on screen, so a scan there reads the boxes waiting at a pickup " +
      'and their sizes.'
  },
  'capture.taught': {
    title: 'TAUGHT BOX SIZES',
    body:
      'Box sizes you confirmed in Freight terminal reviews. BCA uses them to recognise boxes on later scans. FORGET a ' +
      'size that keeps being misread, then teach it again.'
  },

  // ---- Settings › OVERLAY
  'overlay.section': {
    title: 'OVERLAY',
    body:
      'Draws the next stop and the 3D hold over the game while you play. It is a window on top of the game, so the ' +
      'game must run in borderless windowed mode. Move and size its pieces in edit mode.',
    meta: 'THIS PC ONLY'
  },
  'overlay.enabled': {
    title: 'IN-GAME OVERLAY',
    body: 'Turns the overlay on or off. When off there is no overlay window, and its hotkeys do nothing.',
    meta: 'THIS PC ONLY · OFF BY DEFAULT'
  },
  'overlay.edit': {
    title: 'EDIT MODE',
    body:
      'Turns edit mode on or off: the overlay takes the mouse so you can move or resize its pieces. Press it again to ' +
      'give the mouse back to the game.',
    meta: 'THIS PC ONLY'
  },
  'overlay.prev': {
    title: 'PREVIOUS STEP',
    body: 'Shows the previous destination group in the overlay hold. The game gets the keypress too, so pick a key it does not use.',
    meta: 'THIS PC ONLY'
  },
  'overlay.next': {
    title: 'NEXT STEP',
    body: 'Shows the next destination group in the overlay hold. The game gets the keypress too, so pick a key it does not use.',
    meta: 'THIS PC ONLY'
  },
  'overlay.hide': {
    title: 'HIDE / SHOW',
    body: 'Hides both overlay pieces, leaving a small symbol in a corner; press it again to show them.',
    meta: 'THIS PC ONLY'
  },

  // ---- Settings › FLIGHT
  'flight.telemetry': {
    title: 'GAME TELEMETRY',
    // Star Citizen SDK, docs/telemetry-service.md
    body:
      'Reads the live readings from the game on this PC. In the game: Options › Comms, FOIP, VR & Head Tracking, ' +
      'set Game Telemetry to Yes, and Game Telemetry Actions to Yes for the FLIGHT keys.',
    meta: 'THIS PC ONLY · OFF BY DEFAULT · STAR CITIZEN 5.0+'
  },
  'flight.passphrase': {
    title: 'TELEMETRY PASSPHRASE',
    body:
      'The game asks for it on every connection. BCA reads it from the game profile by itself, also after a Regenerate. ' +
      'One pasted here wins: stored encrypted on this PC, never shown or sent to second screens. CLEAR goes back to the profile.',
    meta: 'THIS PC ONLY'
  },
  'flight.lanTelemetry': {
    title: 'SHOW TELEMETRY ON SECOND SCREENS',
    body:
      'Sends the FLIGHT readings to your own second screens, over HTTPS only. Off, they show the FLIGHT tab without ' +
      'readings; this PC and the overlay always have them.',
    meta: 'THIS PC ONLY · OFF BY DEFAULT'
  },
  'flight.allowActions': {
    title: 'ALLOW BCA TO SEND ACTIONS TO THE GAME',
    body:
      'Lets the FLIGHT keys and buttons send their action to the game, one per press. Off, every key still shows ' +
      'its state but sends nothing. EJECT and EXIT work from this PC only.',
    meta: 'THIS PC ONLY · OFF BY DEFAULT'
  },
  'flight.sounds': {
    title: 'FLIGHT SOUNDS',
    body:
      'Plays the FLIGHT sounds on this PC: a click for each key or button press, from any screen, a relay when the ' +
      'game confirms, a soft tone for a request and a chime for a new warning. Second screens stay silent unless their LOCAL SOUND is on.',
    meta: 'SHARED · ON BY DEFAULT'
  },
  'flight.localSound': {
    title: 'LOCAL SOUND',
    body: "Plays a click on this second screen for each of its own presses, besides the PC's sounds. Remembered by this browser.",
    meta: 'THIS DEVICE ONLY · OFF BY DEFAULT'
  },

  // ---- Settings › ROUTE COSTS
  'costs.section': {
    title: 'ROUTE COSTS',
    body:
      'How the route planner weighs stops. Each value counts as extra Gm flown, so a higher value makes the planner ' +
      'avoid that kind of stop even if the route gets longer.'
  },
  'costs.stopCost': {
    title: 'STOP COST',
    body:
      'Added for every stop, as if you flew this many extra Gm. Raise it for routes with fewer stops. Lower it to let ' +
      'the planner add a stop to save distance.',
    meta: 'DEFAULT 20 · CHANGES THE ROUTE ORDER'
  },
  'costs.cityExtra': {
    title: 'CITY EXTRA',
    body:
      'Added on top for a stop in a landing-zone city, which costs more time on foot and in elevators. Raise it to ' +
      'visit cities less.',
    meta: 'DEFAULT 15 · CHANGES THE ROUTE ORDER'
  },
  'costs.noElevator': {
    title: 'NO-ELEVATOR EXTRA',
    body:
      'Added on top for a place without an external freight elevator, where cargo is moved by hand. Raise it to avoid ' +
      'them.',
    meta: 'DEFAULT 10 · CHANGES THE ROUTE ORDER'
  },
  'costs.gateHop': {
    title: 'GATE HOP',
    body:
      'The cost of a jump between systems through a gateway. Raise it to finish one system before crossing to the ' +
      'next.',
    meta: 'DEFAULT 50 · CHANGES THE ROUTE ORDER'
  },
  'costs.nearFull': {
    title: 'NEAR FULL',
    body:
      "The Route's hold timeline marks a stop NEAR FULL when the hold is at least this full after it. It is a warning " +
      'only and does not change the route.',
    meta: 'DEFAULT 90%'
  },
  'costs.nearEmpty': {
    title: 'NEAR EMPTY',
    body:
      'The hold timeline marks a stop NEAR EMPTY when the hold is this full or less after it, and also when it is ' +
      'completely empty, except after the last stop. It is a warning only and does not change the route.',
    meta: 'DEFAULT 30%'
  },
  'costs.reset': {
    title: 'RESET DEFAULTS',
    body: "Puts every route cost and both hold warnings back to BCA's defaults."
  },

  // ---- Settings › SCREEN READING
  'reader.section': {
    title: 'SCREEN READING',
    body:
      'Who reads a scanned image. CLAUDE or OPENAI: an AI model, which is more forgiving and needs your API key (each ' +
      'read costs a little). OCR ONLY: read on this PC, free, no key.',
    meta: 'THIS PC ONLY'
  },
  'reader.claudeModel': {
    title: 'CLAUDE MODEL',
    body: 'The Claude model ID used for reads. Keep the default unless you know you want another.'
  },
  'reader.workspace': {
    title: 'CLAUDE WORKSPACE ID',
    body: 'Needed only for an organisation API key that is not tied to one workspace. Most personal keys leave this empty.'
  },
  'reader.openaiModel': {
    title: 'OPENAI MODEL',
    body: 'The OpenAI model ID used for reads, when OPENAI is chosen.'
  },
  'reader.key': {
    title: 'API KEY',
    body:
      'Your key for this provider. It is stored encrypted on this PC, never shown again and never sent to other devices. A ' +
      'key in the environment (ANTHROPIC_API_KEY / OPENAI_API_KEY) also works.'
  },

  // ---- Manifest › EARNINGS
  'earn.scope.run': {
    title: 'THIS RUN',
    body: 'Since your last ARCHIVE RUN.'
  },
  'earn.scope.opened': {
    title: 'SINCE BCA OPENED',
    body: 'Since BCA was last started on this PC.'
  },
  'earn.scope.today': {
    title: 'TODAY',
    body: 'Since midnight, local time.'
  },
  'earn.scope.all': {
    title: 'ALL TIME',
    body: 'Every archived run plus the current one.'
  },
  'earn.history': {
    title: 'HISTORY',
    body: 'Your archived runs and what each one earned.'
  },
  'earn.archive': {
    title: 'ARCHIVE RUN',
    body:
      'Closes this run. Finished, failed and abandoned contracts move to HISTORY, and active ones stay. The next run ' +
      'starts its count from zero.'
  },
  'earn.earned': {
    title: 'EARNED',
    body:
      'Rewards of the contracts completed in this view. Green: the game log shows the payment. Amber ≈: counted from ' +
      'the contract, and the payment has not been seen yet.'
  },
  'earn.toEarn': {
    title: 'STILL TO EARN',
    body: 'Rewards of the contracts still open. Contracts without a known reward are counted under it.'
  },
  'earn.delivered': {
    title: 'DELIVERED',
    body: 'Cargo dropped off in this view, in SCU and boxes.'
  },
  'earn.time': {
    title: 'TIME',
    body:
      'Time spent in runs within this view. A run starts when a contract becomes active and ends at ARCHIVE RUN; ' +
      'time between runs does not count. Below it: EARNED per hour of that time.'
  },
  'earn.flown': {
    title: 'FLOWN',
    body: 'Distance between the stops you completed, the estimated quantum travel time, and the number of stops.'
  },
  'finished.restore': {
    title: 'RESTORE',
    body: 'Bring this contract back to the route. One you completed here comes back with its cargo aboard.'
  },
  'finished.remove': {
    title: 'REMOVE',
    body: 'Delete this contract for good: it leaves FINISHED, history and earnings. UNDO brings it back.'
  },
  'earn.toggle': {
    title: 'EARNINGS',
    body: 'Shows or hides the details. When collapsed, the line shows only this run.'
  },

  // ---- Other screens
  'route.stopDone': {
    title: 'STOP DONE',
    body:
      'Asks FINISH <STOP>? for the next stop. DONE AS PLANNED records it as planned, estimates included; ADJUST lets ' +
      'you enter what really moved; SKIP moves on without recording it.'
  },
  'route.departure': {
    title: 'YOU LEFT',
    body:
      'The game log saw your ship leave a stop whose work was never recorded. DONE records it as planned, PARTIAL lets ' +
      'you enter what moved, NOT DONE keeps it in the route. Nothing is recorded on its own.'
  },
  'stops.finish': {
    title: 'DONE AS PLANNED',
    body: 'Records every pickup and drop-off of this stop as planned. An amount marked (EST) is an estimate: this tap records it as loaded.'
  },
  'stops.undo': {
    title: 'UNDO',
    body: 'Reverts the last change made on any screen, a stop included. The Manifest has the same UNDO.'
  },
  'stops.reopen': {
    title: 'REOPEN',
    body:
      'Takes this stop back: its cargo, its record and the START it set, as if it was never done. Only for stops done ' +
      'since BCA opened; a later stop that moved the same cargo is reopened first.'
  },
  'route.autoOrder': {
    title: 'AUTO-ORDER',
    body: 'BCA picks the cheapest stop order, using ROUTE COSTS.'
  },
  'route.manual': {
    title: 'MANUAL',
    body: 'Keeps the current stop order and lets you rearrange it by dragging the stops. BCA stops re-optimising until you press AUTO-ORDER.'
  },
  'route.method': {
    title: 'EXACT / HEURISTIC',
    body:
      'EXACT: the best order was proven. HEURISTIC: there were too many stops to check every order, so a very good ' +
      'one was found.'
  },
  'route.start': {
    title: 'START',
    body:
      "Where the route begins. It is read from the game log when you plot a quantum route or open a station's " +
      'inventory. Set it by hand if it is wrong.'
  },
  'hold.before': {
    title: 'BEFORE',
    body: 'The hold as you arrive at this stop. Numbered boxes come off, in that order.'
  },
  'hold.after': {
    title: 'AFTER LOADING',
    body: "The hold after this stop's loads. Drag a box (or tap it, then tap a spot) to place it yourself."
  },
  'hold.held': {
    title: 'NEXT STOP',
    body:
      'The game confirmed this stop by itself, so the hold keeps showing it until you arrive somewhere else. NEXT STOP ' +
      "lets it go now and shows the route's next stop, on every screen."
  },
  'hold.cargo': {
    title: 'CARGO',
    body:
      "In COLOR BY LOCATION a box's colour is where it goes; in CARGO, what is inside it. The two-letter mark on every " +
      'side is what is inside. Tap a chip or a box to see only that cargo; tap it again, an empty spot or Esc to let go.'
  },
  'hold.colorBy': {
    title: 'COLOR BY',
    body: "LOCATION paints each box in its drop-off's colour; CARGO paints it in its commodity's colour, and the CARGO chips become the legend."
  },
  'manifest.contracts': {
    title: 'CONTRACTS',
    body: 'One card per contract, with its drop-offs and pickups.'
  },
  'manifest.pickups': {
    title: 'PICKUPS',
    body: 'What to collect, grouped by place.'
  },
  'manifest.dropoffs': {
    title: 'DROP-OFFS',
    body: 'What to deliver, grouped by place.'
  },
  'manifest.capture': {
    title: 'CAPTURE',
    body:
      "Reads this contract from the game screen (keep it open in the contract list) and fills it in. A clean read is " +
      'added at once, with UNDO; anything uncertain opens the review.',
    meta: 'SAME CROP AND READER AS CAPTURE SCREEN'
  },
  'contract.confirmMaxBox': {
    title: 'CONFIRM MAX BOX',
    body:
      'The contract screen did not show the largest box size. BCA estimates the boxes largest first (up to 32 SCU) ' +
      'until you confirm it. The SCU total is right either way.'
  },
  'fix.capture': {
    title: 'CAPTURE FROM SCREEN',
    body:
      'Reads this contract from the game screen into the fields below. Nothing is saved until APPLY & RECALCULATE; ' +
      'amber values came from the capture.',
    meta: 'SAME CROP AND READER AS CAPTURE SCREEN'
  },
  'fix.addDestination': {
    title: '+ DESTINATION',
    body:
      'Adds a destination the log or the read missed: commodity, SCU and where it goes. Its pickup starts as the one ' +
      'above it. Nothing is saved until APPLY & RECALCULATE; ✕ takes a new row out again.'
  }
} satisfies Record<string, HelpEntry>

/** A key of the help catalog. */
export type HelpId = keyof typeof entries

/** Every help tip in the app, by id. */
export const HELP: Record<HelpId, HelpEntry> = entries
