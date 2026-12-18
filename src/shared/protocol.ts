import type { Body } from '@core/data/bodies'
import type { Ship, Location } from '@core/data/reference'
import type { Command } from '@core/model/commands'
import type { AppState, ArchivedRun, RunSummary } from '@core/model/types'
import type { PlanView } from '@core/plan/buildPlan'
import type { PlanDiff } from '@core/plan/diff'
import type { QtView } from '@core/plan/qt'
import type { CostSettings } from '@core/plan/travel'
import type { ReadResult, ReadTarget } from '@core/reader/types'
import type { HeldStop } from '@core/hold/stopWork'
import type { CameraDirection } from './camera'
import type { ViewId } from './nav'
import type { ActionLogEntry, FlightSkin, FlightView, HudFrame } from './telemetry'

/** The undo ack's error when there is no user change left to undo; clients show it as a notice, not an error. */
/** The ack error for an API key change from a LAN device. */
export const KEYS_LOCAL_ONLY = 'API KEYS CAN ONLY BE CHANGED ON THIS PC'
/** The ack error for a Claude workspace id change from a LAN device. */
export const WORKSPACE_LOCAL_ONLY = 'THE CLAUDE WORKSPACE ID CAN ONLY BE CHANGED ON THIS PC'
/** The ack error for turning LAN HTTPS on or off from a LAN device: turning it off is a security downgrade. */
export const LAN_HTTPS_LOCAL_ONLY = 'HTTPS CAN ONLY BE TURNED ON OR OFF ON THIS PC'
/** The ack error for a LAN port change from a LAN device. */
export const LAN_PORT_LOCAL_ONLY = 'THE LAN PORT CAN ONLY BE CHANGED ON THIS PC'
/** The ack error for the UNDO of an auto-added read once anything else was done since (the manifest's UNDO still works). */
export const TOO_LATE_TO_UNDO = 'TOO LATE TO UNDO HERE — USE UNDO'
/** The ack error for a second APPLY of a read (e.g. on the tablet that got the same read, or a client that auto-added it). */
export const READ_ALREADY_APPLIED = 'THIS READ WAS ALREADY APPLIED'
/** The ack error for a capture setting change (crop, display, hotkey, stored captures, auto-add) from a LAN device. */
export const CAPTURE_SETTINGS_LOCAL_ONLY = 'CAPTURE SETTINGS CAN ONLY BE CHANGED ON THIS PC'
/** The ack error for an in-game overlay setting change (on/off, hotkeys, layout) from a LAN device. */
export const OVERLAY_SETTINGS_LOCAL_ONLY = 'OVERLAY SETTINGS CAN ONLY BE CHANGED ON THIS PC'
/** A hotkey refused because the capture hotkey or another overlay action already uses it (compared ignoring case). */
export const hotkeyTaken = (accelerator: string): string => `HOTKEY ALREADY USED: ${accelerator}`
/** The ack error for a FLIGHT setting change (the game telemetry on/off) from a LAN device: it opens a connection from this PC. */
export const FLIGHT_LOCAL_ONLY = 'FLIGHT SETTINGS CAN ONLY BE CHANGED ON THIS PC'
export const PASSPHRASE_LOCAL_ONLY = 'THE TELEMETRY PASSPHRASE CAN ONLY BE CHANGED ON THIS PC'
/** flight.action refused: ALLOW BCA TO SEND ACTIONS TO THE GAME is off. */
export const ACTIONS_OFF = 'SENDING ACTIONS TO THE GAME IS OFF'
/** flight.action refused: the game did not list this control's action (or no list), or its state forbids it now. */
export const ACTION_UNAVAILABLE = 'THE GAME DOES NOT ACCEPT THIS ACTION NOW'
/** flight.action refused: this control already has an action in flight. */
export const ACTION_PENDING = 'WAITING FOR THE GAME'
/** flight.action refused: EJECT and EXIT come from this PC's window only. */
export const ACTION_GUARDED_LOCAL_ONLY = 'EJECT AND EXIT CAN ONLY BE USED ON THIS PC'
/** flight.action refused: four actions already wait their turn. */
export const ACTION_QUEUE_FULL = 'TOO MANY ACTIONS AT ONCE'
/** flight.action refused: the id is not a control, or the press does not name a valid half. */
export const ACTION_UNKNOWN = 'UNKNOWN ACTION'
export type ActionError =
  | typeof ACTIONS_OFF
  | typeof ACTION_UNAVAILABLE
  | typeof ACTION_PENDING
  | typeof ACTION_GUARDED_LOCAL_ONLY
  | typeof ACTION_QUEUE_FULL
  | typeof ACTION_UNKNOWN
/** What main tells this PC's window to play (spec §9): a press, a confirmation, a request sent, a new warning. */
export type FlightSound = 'press' | 'confirm' | 'request' | 'warning'
/** The ack error for a reader change (provider, models) from a LAN device: it decides where this PC's screen goes. */
export const READER_LOCAL_ONLY = 'THE READER CAN ONLY BE CHANGED ON THIS PC'
/** The ack error for a log file change (path or install) from a LAN device: it decides which file this PC opens. */
export const LOG_LOCAL_ONLY = 'THE LOG FILE CAN ONLY BE CHANGED ON THIS PC'
/** The ack error for a pairing code change from a LAN device. */
export const PAIRING_CODE_LOCAL_ONLY = 'THE PAIRING CODE CAN ONLY BE CHANGED ON THIS PC'
/** The ack error for UNPAIR ALL DEVICES (rotateToken) from a LAN device. */
export const UNPAIR_LOCAL_ONLY = 'DEVICES CAN ONLY BE UNPAIRED ON THIS PC'
/** The amber note on the PC after GLOBAL_WRONG_MAX wrong codes rotated the pairing code (src/main/pairing.ts). */
export const CODE_CHANGED_NOTICE = 'PAIRING CODE CHANGED AFTER MANY WRONG TRIES'
/** What a tablet shows where the PC shows the pairing code. */
export const CODE_ON_PC = 'THE PAIRING CODE IS SHOWN ON THE PC'
/** What a tablet shows next to the settings only this PC may change. */
export const CHANGE_ON_PC = 'CHANGE ON THE PC'

export const NOTHING_TO_UNDO = 'NOTHING TO UNDO'

export type NetworkProfile = 'Private' | 'Public' | 'Domain'

/** The ack error for FIX (firewall.fix) from a LAN device: it changes this PC's firewall. */
export const FIREWALL_LOCAL_ONLY = 'THE FIREWALL CAN ONLY BE FIXED ON THIS PC'

/** Windows Firewall status of the LAN port (PC only; absent while unknown). */
export interface FirewallStatus {
  state: 'allowed' | 'blocked' | 'fixing'
  /** the profile of the network carrying the LAN address */
  profile: NetworkProfile
}

/** A crop rectangle as fractions (0-1) of the captured frame, so it holds at any resolution. */
export interface CaptureCrop {
  x: number
  y: number
  w: number
  h: number
}

export interface CaptureSettings {
  /** display used when the game window cannot be captured; null = no display fallback */
  displayId: string | null
  /** contract panel region; null = not calibrated yet, and reads fail with CAPTURE_NO_CROP */
  crop: CaptureCrop | null
  /** FREIGHT MANAGER terminal region (Polish 2 §4.1); null = freight reads use the contract crop */
  freightCrop: CaptureCrop | null
  /** Electron accelerator for the capture hotkey */
  hotkey: string
  storeCaptures: boolean
  /** a clean screen read (nothing amber, no warning, one place it belongs) is applied without the review */
  autoAddClean: boolean
  /** a live Game.log "Contract Accepted" of a hauling contract scans the contract screen, as the hotkey does */
  autoScanOnAccept: boolean
  /** this PC's window plays a camera-shutter sound when a capture is taken */
  shutterSound: boolean
}

/** What an overlay hotkey does: EDIT MODE, PREVIOUS STEP, NEXT STEP, HIDE / SHOW. */
export type OverlayAction = 'edit' | 'prev' | 'next' | 'hide'
export const OVERLAY_ACTIONS: readonly OverlayAction[] = ['edit', 'prev', 'next', 'hide']

/**
 * The in-game overlay (this PC only). Positions are fractions of the overlay display: `x` is a piece's centre / the
 * display width, `y` its top / the display height; the card `width` is a fraction of the display width.
 */
export interface OverlaySettings {
  enabled: boolean
  /** an Electron accelerator per action; pairwise different, and different from the capture hotkey */
  hotkeys: Record<OverlayAction, string>
  bar: { visible: boolean; x: number; y: number }
  card: { visible: boolean; x: number; y: number; width: number }
  /** the overlay's opacity while playing, 0.15-1 */
  opacity: number
  hologram: boolean
}

/**
 * The overlay's runtime, kept by the main process and never saved: `playing` (click-through) or `editing` (the window
 * takes focus and the mouse), the pieces hidden by the hide hotkey, and `ticks`, a counter the previous / next hotkeys
 * and overlay.step move by −1 / +1 (the overlay page steps the hold by the change).
 */
export interface OverlayRuntime {
  mode: 'playing' | 'editing'
  hidden: boolean
  ticks: number
}

/** The ack error for an overlay control message (overlay.mode, overlay.step) from a LAN device. */
export const OVERLAY_LOCAL_ONLY = 'THE OVERLAY CAN ONLY BE CONTROLLED ON THIS PC'

export type OverlayPatch = Partial<Omit<OverlaySettings, 'hotkeys' | 'bar' | 'card'>> & {
  hotkeys?: Partial<OverlaySettings['hotkeys']>
  bar?: Partial<OverlaySettings['bar']>
  card?: Partial<OverlaySettings['card']>
}

export type ReaderProvider = 'claude' | 'openai' | 'ocr'
/** Providers whose API key can be stored. */
export type KeyProvider = 'claude' | 'openai'
/** Where a provider's key comes from: typed in the app, the environment, or nowhere. Never the key itself. */
export type KeySource = 'app' | 'env' | 'none'

export interface ReaderSettings {
  provider: ReaderProvider
  claudeModel: string
  /** sent as the anthropic-workspace-id header; needed by keys not scoped to a workspace. null: not sent */
  claudeWorkspaceId: string | null
  /** null until the owner picks a model */
  openaiModel: string | null
}

/** Reader settings as clients see them: only whether a Claude workspace id is set, like the keys. */
export type PublicReaderSettings = Omit<ReaderSettings, 'claudeWorkspaceId'> & { claudeWorkspaceIdSet: boolean }

/** The ack error for a CAPTURE whose contract is gone (removed, archived) by the time the server gets it. */
export const READ_TARGET_UNKNOWN = 'THAT CONTRACT IS GONE — NOTHING WAS READ'

/** REPORT READ of a read whose capture was pruned, never stored, or stored with capture storing off. */
export const CAPTURE_NOT_KEPT = 'CAPTURE NOT KEPT'

/** The ack error for OPEN FOLDER (Settings › CAPTURE) from a LAN device: the folder is on this PC. */
export const CAPTURES_FOLDER_LOCAL_ONLY = 'THE CAPTURES FOLDER CAN ONLY BE OPENED ON THIS PC'

/** A SCAN whose OCR worker did not answer in time (it is restarted); shown amber, the owner scans again. */
export const READ_TIMED_OUT = 'READ TIMED OUT — TRY AGAIN'

/** Capture errors shown to the user. */
export const CAPTURE_WINDOW_NOT_FOUND = 'STAR CITIZEN WINDOW NOT FOUND'
export const CAPTURE_BLACK_FRAME = 'SET THE GAME TO BORDERLESS WINDOWED'
/** A read before the contract crop is calibrated (or with a crop too small to use): nothing is captured or sent. */
export const CAPTURE_NO_CROP = 'SET THE CONTRACT CROP FIRST — SETTINGS › CALIBRATE'

/** Settings as seen by clients; never carries the LAN token. */
export interface PublicSettings {
  logPath: string | null
  channel: string
  costs: CostSettings
  lanEnabled: boolean
  /** tablets connect over HTTPS through BCA's local certificate authority (when it can run) */
  lanHttps: boolean
  /** the port tablets connect to (this PC's window uses whichever port BCA could bind) */
  lanPort: number
  capture: CaptureSettings
  reader: PublicReaderSettings
  /** CONFIRM STOPS FROM THE GAME LOG: ask on the stop card, or apply the same batch on its own */
  logConfirm: LogConfirmMode
  /** the first-run guide has opened by itself once, on this PC or a second screen */
  guideShown: boolean
  /** the in-game overlay; changed on this PC only (OVERLAY_SETTINGS_LOCAL_ONLY) */
  overlay: OverlaySettings
  /**
   * flight data: whether BCA reads the game's local telemetry service, whether it may send the owner's presses to
   * the game and whether second screens get the HUD readings (`lanTelemetry`, only over HTTPS) (all three changed on
   * this PC only, FLIGHT_LOCAL_ONLY; off by default), the FLIGHT tab's skin and FLIGHT SOUNDS (any device)
   */
  flight: { telemetry: boolean; allowActions: boolean; lanTelemetry: boolean; skin: FlightSkin; sounds: boolean }
}

/** how a game-log completion confirms its stop part (Polish 2 §1); 'ask' by default */
export type LogConfirmMode = 'ask' | 'automatic'
export const LOG_CONFIRM_MODES: readonly LogConfirmMode[] = ['ask', 'automatic']

export type SettingsPatch = Partial<Pick<PublicSettings, 'logPath' | 'channel' | 'costs' | 'logConfirm'>> & {
  /** fields to change; the merged result is validated as a whole */
  capture?: Partial<CaptureSettings>
  reader?: Partial<ReaderSettings>
  /** fields to change; validated by the settings controller. This PC only (OVERLAY_SETTINGS_LOCAL_ONLY) */
  overlay?: OverlayPatch
  /** `telemetry`, `allowActions` and `lanTelemetry` are this PC only (FLIGHT_LOCAL_ONLY); `skin` and `sounds` may come from any device */
  flight?: { telemetry?: boolean; allowActions?: boolean; lanTelemetry?: boolean; skin?: FlightSkin; sounds?: boolean }
  /** stores the game's telemetry passphrase encrypted; never echoed back. This PC only (PASSPHRASE_LOCAL_ONLY), sent alone */
  setPassphrase?: string
  /** forgets the stored passphrase: BCA goes back to the one in the game profile. This PC only, sent alone */
  clearPassphrase?: true
  /** stores an API key encrypted; the key is never echoed back */
  setKey?: { provider: KeyProvider; key: string }
  clearKey?: KeyProvider
  lanEnabled?: boolean
  lanHttps?: boolean
  /** an integer 1-65535; the server rebinds on it */
  lanPort?: number
  /** replaces the LAN pairing token (and the code); every paired device has to pair again. This PC only (UNPAIR_LOCAL_ONLY) */
  rotateToken?: true
  /** replaces the six-digit pairing code only; paired devices stay paired. This PC only (PAIRING_CODE_LOCAL_ONLY) */
  rotateCode?: true
  /** the owner saw CA_REPLACED_NOTICE; sent alone, it changes no setting */
  dismissCaNotice?: true
  /** the first-run guide opened by itself; true only, and a second screen may send it */
  guideShown?: true
}

/**
 * LAN HTTPS: `off` while LAN or the HTTPS setting is off; `unavailable` (tablets use HTTP) with `reason` in plain
 * words when it could not start.
 */
export interface LanHttpsStatus {
  state: 'on' | 'off' | 'unavailable'
  reason: string | null
  /** the plain-HTTP page that installs the CA on a tablet (no token); null unless on with a LAN address */
  setupUrl: string | null
  /** QR code of setupUrl as a data URL */
  setupQr: string | null
  /** the CA as a tablet lists it, and the first 8 bytes of its SHA-256 fingerprint ("AB:12:…"); null unless on */
  caName: string | null
  caFingerprint: string | null
  /** the stored CA could not be used and a new one was made: show CA_REPLACED_NOTICE until it is dismissed */
  caReplaced: boolean
  /** the CA ends within 30 days: show CA_EXPIRES_SOON_NOTICE */
  caExpiresSoon: boolean
}

export const CA_REPLACED_NOTICE = 'NEW DEVICE CERTIFICATE — INSTALL IT AGAIN ON EACH DEVICE'
export const CA_EXPIRES_SOON_NOTICE = 'DEVICE CERTIFICATE EXPIRES SOON — AFTER THAT BCA MAKES A NEW ONE TO INSTALL ON EACH DEVICE'

/** Auto-update progress; `disabled` in development and when the user turned updates off. */
export interface UpdateStatus {
  state: 'disabled' | 'checking' | 'none' | 'downloading' | 'ready' | 'unavailable'
  /** the version found or downloaded; null before one is known */
  version: string | null
  /** short message while unavailable, UPDATE_RESTART_FAILED while ready, else null */
  error: string | null
}

/** The update status error when BCA still runs a few seconds after the owner's RESTART (the installer did not start). */
export const UPDATE_RESTART_FAILED = 'RESTART FAILED'

/**
 * The view every screen shares, kept on the PC: the hold camera's direction (null until one is set), the stop whose
 * work the automatic tracking moved past and nobody confirmed yet, and whether a quantum arrival happened since the
 * last location was set.
 */
export interface ViewState {
  camera: CameraDirection | null
  held: HeldStop | null
  arrivedSince: boolean
}

/** What the game log says about arriving: a quantum jump ended, or the ship is at a place (with its inventory open). */
export type ArrivalSignal = { kind: 'quantum' } | { kind: 'location'; locationId: string; inventory: boolean }

/** What kind of screen a connection is: a BCA window on the PC, or a LAN device as its browser describes it. */
export type ScreenKind = 'window' | 'tablet' | 'phone' | 'browser'

/** One screen on the Connections view: what it is and the view it shows (spec §9). Read-only: no screen sets another's. */
export interface ScreenInfo {
  id: string
  /** a connection from this PC (it reads the game) */
  host: boolean
  kind: ScreenKind
  /** a BCA window on this PC: its storage slot, which names it (WINDOW 1 is the main window); null for any other screen */
  slot: number | null
  view: ViewId
  /** the HUD's context while `view` is the HUD (HUD › SHIP / ON FOOT); null otherwise */
  hud: 'ship' | 'foot' | null
  /** the screen this message was sent to */
  you: boolean
}

/**
 * A paired LAN device BCA remembers that is not connected now (Connections, "paired · not connected now"). PC windows
 * are not devices. `id` names it for device.forget only: it is not the id the device keeps.
 */
export interface AwayDevice {
  id: string
  kind: Exclude<ScreenKind, 'window'>
  /** the view it showed last, with the HUD's context while that was the HUD */
  view: ViewId
  hud: 'ship' | 'foot' | null
  /** when it was last connected (ISO) */
  lastSeen: string
}

/** The ack error for device.forget from a LAN device: the list is the PC's. */
export const DEVICE_FORGET_LOCAL_ONLY = 'DEVICES CAN ONLY BE FORGOTTEN ON THIS PC'

/** The ack error for window.open from a LAN device: the window opens on this PC. */
export const WINDOW_LOCAL_ONLY = 'NEW WINDOWS CAN ONLY BE OPENED ON THIS PC'

/** The ack error for a view.camera whose direction is not three finite numbers with a length. */
export const VIEW_CAMERA_INVALID = 'CAMERA DIRECTION INVALID'

/** requestIds must be globally unique (use UUIDs): the server dedupes by requestId across all connections. */
export type ClientMsg =
  | { type: 'command'; requestId: string; command: Command }
  /**
   * `readId`: the batch applies that screen read (Quick Fix APPLY); a read is applied at most once. `auto`: BCA applied
   * it on its own (a clean freight read), not a tap; work it moves past is held (ViewState.held)
   */
  | { type: 'batch'; requestId: string; commands: Command[]; readId?: string; auto?: true }
  | { type: 'preview'; requestId: string; commands: Command[] }
  /** `readId`: revert only the apply of that read, and only while it is the latest user action */
  | { type: 'undo'; requestId: string; readId?: string }
  /** REOPEN of a done stop: takes back every batch that recorded stop visit id (SA-R8); any paired client */
  | { type: 'stop.reopen'; requestId: string; id: string }
  | { type: 'settings.update'; requestId: string; patch: SettingsPatch }
  | { type: 'log.resync'; requestId: string }
  | { type: 'capture.preview'; requestId: string }
  /**
   * captures the game screen on this PC at once and queues the shot for reading (reads run one at a time, in capture
   * order); any authorized client may ask (the tablet's SCAN). The ack comes with this capture's own result, or fails
   * with READ_QUEUE_FULL when too many captures wait. `target`: a CAPTURE for one contract, which must exist; the
   * result carries it
   */
  | { type: 'read.request'; requestId: string; target?: ReadTarget }
  /** teaches the box size of tile `tile` (FreightTileRead.index) of freight read `readId` (Polish 2 §4.3) */
  | { type: 'freight.teach'; requestId: string; readId: string; tile: number; size: number }
  /** forgets the taught box sizes of one size, or all (null); this PC only */
  | { type: 'freight.forget'; requestId: string; size: number | null }
  /**
   * REPORT READ: keeps read `readId`'s capture (never pruned) with a report naming `contractId`, which must exist;
   * any paired client. Fails with CAPTURE_NOT_KEPT when the capture is gone
   */
  | { type: 'read.report'; requestId: string; readId: string; contractId: string }
  /** opens the captures folder in the file manager; this PC only (CAPTURES_FOLDER_LOCAL_ONLY) */
  | { type: 'captures.openFolder'; requestId: string }
  /**
   * FIX: allows the LAN port through Windows Firewall (an elevated PowerShell behind the UAC prompt); acks at once and
   * the status' `firewall` follows. This PC only (FIREWALL_LOCAL_ONLY)
   */
  | { type: 'firewall.fix'; requestId: string }
  /** restarts BCA into the downloaded update; only when update.state is 'ready', and only from this PC (it closes the app) */
  | { type: 'update.install'; requestId: string }
  /** checks for an update now (Settings › About); only from this PC, and not while checking, downloading or ready */
  | { type: 'update.check'; requestId: string }
  /** one archived run in full, for the HISTORY panel (Polish 4); read-only, any paired client */
  | { type: 'history.run'; requestId: string; id: string }
  /** turns the shared hold camera to `direction` (normalized by the PC); any paired client */
  | { type: 'view.camera'; requestId: string; direction: CameraDirection }
  /** drops the held stop (the owner dismissed it); any paired client */
  | { type: 'view.release'; requestId: string }
  /** asks for telemetry frames (the FLIGHT tab is open): the current one at once, then each change; any paired client */
  | { type: 'telemetry.subscribe'; requestId: string }
  /** stops the frames; any paired client */
  | { type: 'telemetry.unsubscribe'; requestId: string }
  /** switches the overlay between playing and editing; this PC only (OVERLAY_LOCAL_ONLY) */
  | { type: 'overlay.mode'; requestId: string; mode: 'playing' | 'editing' }
  /** moves the overlay's step ticks by one, as the previous / next hotkeys do; this PC only */
  | { type: 'overlay.step'; requestId: string; delta: 1 | -1 }
  /**
   * a press on a FLIGHT control: a ControlId, the half pressed (`on` / `off` on a split key, `nav` / `scm` on the mode
   * rocker) and, for ping, how long it was held. Never an action name. Acked ok when queued or sent, else an ActionError
   */
  | { type: 'flight.action'; requestId: string; id: string; half?: string; holdMs?: number }
  /** the action log (Settings); any paired client */
  | { type: 'flight.actionLog'; requestId: string }
  /**
   * what this screen shows, sent on open and on every change (Connections). `view` must be a VIEW_IDS member, else it
   * is refused; `hud` is the HUD's context while the view is the HUD. A connection from this PC is always a window.
   * `device`: the id this device keeps in its own storage (8-64 letters, digits, `-` or `_`, else the view is
   * refused); the PC remembers a LAN device by it (Connections' "paired · not connected now"), never a PC window
   */
  | { type: 'screen.view'; requestId: string; kind: ScreenKind; view: ViewId; hud?: 'ship' | 'foot'; device?: string }
  /** forgets a remembered device that is not connected now (its AwayDevice id); this PC only (DEVICE_FORGET_LOCAL_ONLY) */
  | { type: 'device.forget'; requestId: string; id: string }
  /** opens another BCA window on this PC; this PC only (WINDOW_LOCAL_ONLY) */
  | { type: 'window.open'; requestId: string }

export interface LogStatus {
  connected: boolean
  path: string | null
  error?: string
}

/** A Star Citizen install found on this machine. */
export interface InstallInfo {
  channel: string
  logPath: string
}

export type ServerMsg =
  /** `bodies`: the star, planets, moons and jump points the 3D route map draws */
  | {
      type: 'snapshot'
      state: AppState
      plan: PlanView
      settings: PublicSettings
      ships: Ship[]
      locations: Location[]
      bodies: Body[]
      /** the read whose apply is the latest user action: its banner UNDO may still revert it */
      undoableRead: string | null
      /**
       * Polish 4: a summary of every archived run, oldest first. `state.history` holds in full only the runs that
       * ended in the last 36 hours or since BCA opened (TODAY and SINCE BCA OPENED count from them); HISTORY asks
       * for any other with history.run
       */
      historyIndex: RunSummary[]
      /** ARCHIVE RUN is the latest user action: its banner UNDO reverts it */
      undoableArchive: boolean
      /** the done stop visits REOPEN can take back (recorded since BCA opened, SA-R8); absent from an older PC: none */
      reopenable?: string[]
    }
  /**
   * the screens connected now (those that said what they show), in the order they first did; sent on connect, and to
   * everyone when a screen comes, goes or changes its view. `you` is set per recipient. `hostName`: this PC's name.
   * `away`: the remembered LAN devices not connected now, last seen first
   */
  | { type: 'connections'; hostName: string; screens: ScreenInfo[]; away: AwayDevice[] }
  /** sent once per connection after the snapshot: whether this connection is from this PC (only those may change API keys) */
  | { type: 'session'; local: boolean }
  /** the shared view, sent after the session message and on every change */
  | { type: 'view'; view: ViewState }
  /** the overlay's runtime, sent after the session message and on every change (only when the PC runs the overlay) */
  | { type: 'overlay'; overlay: OverlayRuntime }
  /** the telemetry connection and the game-log flight state, sent after the view message and on every change */
  | { type: 'flight'; flight: FlightView }
  /** the action log, oldest first: the answer to flight.actionLog */
  | { type: 'flight.actionLog'; requestId: string; entries: ActionLogEntry[] }
  /** a sound for this PC's window to play (spec §9); sent to the main window's connection only (ruling N6) */
  | { type: 'flight.sound'; sound: FlightSound }
  /** a telemetry frame, only to clients that subscribed; `null` = no readings (the stream is down); never part of the snapshot */
  | { type: 'telemetry'; frame: HudFrame | null }
  /**
   * `readId`: on a read.request's ack only, the id of the read that answers this request (broadcast just before as
   * read.result), so the requester binds its own read by identity; absent when nothing was read (a refusal)
   */
  | { type: 'ack'; requestId: string; ok: boolean; error?: string; readId?: string }
  | { type: 'preview'; requestId: string; plan: PlanView; diff: PlanDiff }
  /** the answer to history.run: the run, or null when there is no such run */
  | { type: 'history.run'; requestId: string; run: ArchivedRun | null }
  /** full game frame (at most 1920 px wide) for calibrating the crop; dataUrl is null with an error when it failed */
  | { type: 'capture.preview'; requestId: string; dataUrl: string | null; error?: string }
  /** what the PC's reader is doing (captures waiting, reading, full, a failed capture); sent after the session message and on every change */
  | { type: 'readQueue'; queue: ReadQueueStatus }
  /** a contract read, sent to every client; when nothing was read the fields are empty and `error` says why */
  /**
   * `requestId`: only on the copy sent to the client whose read.request this read answers, so that client knows the
   * read is its own when it arrives (CF-R16: only it auto-applies an `apply` CAPTURE)
   */
  | { type: 'read.result'; result: ReadResult; requestId?: string }
  /** a read was applied (by any client): its banner and review are done everywhere */
  | { type: 'read.applied'; readId: string }
  /** this PC took a capture for a read (the shot itself, before the read finishes); sent to the main window's connection only */
  | { type: 'capture.taken' }
  | {
      type: 'status'
      log: LogStatus
      /** the address tablets open (no secret in it); null while LAN is off or without a LAN address */
      lanUrl: string | null
      /** the six-digit pairing code; only this PC's connections get it, LAN devices get null */
      pairingCode: string | null
      /** QR code of lanUrl with the pairing code (`?code=`) as a data URL; this PC only, like pairingCode */
      lanQr: string | null
      /**
       * this PC only (LAN devices get null): the code was rotated after too many wrong tries. `cooldownUntil` (ISO):
       * no device can pair before then. `notSaved`: why the new code could not be saved; it is then kept in memory
       * until BCA restarts. Cleared by a device pairing with a saved code, or a ROTATE CODE after the cooldown.
       */
      codeRotation: { cooldownUntil: string; notSaved: string | null } | null
      /** why the last LAN on/off change failed, or why the LAN port could not be bound; null once a change succeeds */
      lanError: string | null
      lanHttps: LanHttpsStatus
      installs: InstallInfo[]
      /** why the capture hotkey is not registered; null while it is */
      hotkeyError: string | null
      /** where each provider's key comes from; never the key */
      keys: Record<KeyProvider, KeySource>
      /** a key stored in the app cannot be decrypted on this PC; it has to be set again */
      keysUnreadable: Record<KeyProvider, boolean>
      /** "STATE NOT SAVED: <reason>" while changes are not being saved; null once a save succeeds */
      stateError: string | null
      /** startup problems the user should see (state reset, settings file unreadable) */
      warnings: string[]
      update: UpdateStatus
      /** the running BCA version (x.y.z) */
      appVersion: string
      /** taught freight box sizes: how many templates per size (Settings › CAPTURE › TAUGHT BOX SIZES); absent = none */
      taughtSizes?: Record<number, number>
      /** quantum travel time: the default and each ship's fit from the owner's jumps (Polish 3); null: unavailable */
      qt?: QtView | null
      /** when BCA started on the PC (ISO): the SINCE BCA OPENED earnings scope (Polish 4) */
      startedAt?: string
      /** the reads reported with REPORT READ (their captures are kept), oldest first; absent = none */
      reportedReads?: string[]
      /** Windows Firewall for the LAN port while LAN is on; null = unknown (LAN off, not Windows, the query failed) */
      firewall?: FirewallStatus | null
    }

/** What clients see when reading or capturing threw: never the exception's own text. */
export const READ_FAILED = 'READ FAILED'

/** a capture trigger refused because too many captures already wait to be read */
export const READ_QUEUE_FULL = 'READ QUEUE FULL'
/** captures that may wait for the reader at once (taken and not yet read, plus captures in flight) */
export const MAX_QUEUED_CAPTURES = 10

/** What the PC's reader is doing; idle = reading false, waiting 0, no fresh notice. */
export interface ReadQueueStatus {
  reading: boolean
  /** captures taken and not yet being read */
  waiting: number
  /** the last capture taken (ISO), for the short CAPTURED prefix */
  capturedAt: string | null
  /** the last trigger refused because the queue was full (ISO) */
  fullAt: string | null
  /** the last capture that failed, with its text (STAR CITIZEN WINDOW NOT FOUND ...) */
  failed: { error: string; at: string } | null
}

/**
 * Set by CONTINUE WITHOUT HTTPS: this device chose plain HTTP while LAN HTTPS runs. A preference, never a credential
 * (pairing is unchanged). Not HttpOnly: the app reads it to show THIS DEVICE · HTTP.
 */
export const HTTP_CHOICE_COOKIE = 'bca_http'
/** A tiny endpoint the entry page fetches over HTTPS: it loads only when the device trusts BCA's certificate. */
export const PROBE_PATH = '/https-probe'
