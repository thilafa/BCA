import * as crypto from 'node:crypto'
import * as fs from 'node:fs'
import * as http from 'node:http'
import * as https from 'node:https'
import * as net from 'node:net'
import * as os from 'node:os'
import * as path from 'node:path'
import type * as stream from 'node:stream'
import type * as tls from 'node:tls'
import QRCode from 'qrcode'
import { WebSocketServer, type WebSocket } from 'ws'
import type { ReferenceData } from '../core/data/reference'
import type { Command } from '../core/model/commands'
import type { QtView } from '../core/plan/qt'
import { stopWork } from '../core/hold/stopWork'
import type { Store } from '../core/model/store'
import { historyForClients } from '../core/model/run'
import { READ_TARGET_MODES, type ReadResult, type ReadTarget } from '../core/reader/types'
import { ACTION_UNKNOWN, ACTIONS_OFF, CAPTURE_SETTINGS_LOCAL_ONLY, DEVICE_FORGET_LOCAL_ONLY, FLIGHT_LOCAL_ONLY, OVERLAY_SETTINGS_LOCAL_ONLY, LOG_CONFIRM_MODES, READ_ALREADY_APPLIED, READ_BUSY, READ_TARGET_UNKNOWN, KEYS_LOCAL_ONLY, LAN_HTTPS_LOCAL_ONLY, LAN_PORT_LOCAL_ONLY, LOG_LOCAL_ONLY, NOTHING_TO_UNDO, OVERLAY_LOCAL_ONLY, TOO_LATE_TO_UNDO, PAIRING_CODE_LOCAL_ONLY, READER_LOCAL_ONLY, UNPAIR_LOCAL_ONLY, VIEW_CAMERA_INVALID, WINDOW_LOCAL_ONLY, WORKSPACE_LOCAL_ONLY, type ClientMsg, type FlightSound, type InstallInfo, type KeyProvider, type KeySource, type LanHttpsStatus, type LogStatus, type OverlayRuntime, type UpdateStatus, type PublicSettings, type ScreenInfo, type ScreenKind, type ServerMsg, type SettingsPatch } from '../shared/protocol'
import { isDeviceId, type DeviceStore } from './deviceStore'
import { isViewId } from '../shared/nav'
import { parseClientCommand } from './clientCommand'
import { createPairingGuard } from './pairing'
import { pairingPage, PAIRING_PAGE_CSP, TOO_MANY_TRIES, WRONG_CODE } from './pairingPage'
import type { HoloRoutes } from './holo/routes'
import type { ActionLogEntry, FlightView, HudFrame } from '../shared/telemetry'
import type { ActionPress } from './telemetry/actionGate'
import { createFanout, type Fanout } from './telemetry/fanout'
import type { OverlayEvent } from './overlay/machine'
import { failedRead } from './reader/orchestrator'
import { validateKey } from './secrets'
import { CA_FILE_NAME, setupPage } from './setupPage'
import { generateCode, type Settings } from './settings'
import { TLS_FAILED, TlsUnavailableError, type Tls } from './tls'
import type { ViewStore } from './viewStore'

/**
 * A finished contract read. `error` is set when the read could not run (the capture failed, or "READ FAILED");
 * the requester's ack fails with it and the result carries it too.
 */
export interface ReadOutcome {
  result: ReadResult
  error?: string
}

/** What clients see when reading threw: never the exception's own text. */
export const READ_FAILED = 'READ FAILED'
export { READ_ALREADY_APPLIED, READ_BUSY, READ_TARGET_UNKNOWN }

export interface ServerOptions {
  store: Store
  ref: ReferenceData
  settings: () => Settings
  staticDir: string
  onSettings: (patch: SettingsPatch) => Promise<void>
  onResync: () => void
  getLogStatus?: () => LogStatus
  getInstalls?: () => InstallInfo[]
  /** why the last LAN on/off change failed, if it did */
  getLanError?: () => string | null
  /** state save error and startup warnings for the status message */
  /** captures the full game frame for calibration; absent = capture unavailable */
  onCapturePreview?: () => Promise<{ dataUrl: string } | { error: string }>
  /**
   * captures the contract and reads it; absent = reading unavailable. It calls `captured` once the screenshot is
   * taken (not when a capture fails), so this PC's window can play the shutter sound before the read finishes
   */
  onRead?: (captured: () => void) => Promise<ReadOutcome>
  /** stores a freight read's tile as a template of `size` (Polish 2 §4.3); resolves to an error text or null */
  onFreightTeach?: (readId: string, tile: number, size: number) => Promise<string | null>
  /** forgets the taught box sizes of one size, or all (null) */
  onFreightForget?: (size: number | null) => Promise<void>
  /** how many taught templates each box size has; absent = none */
  getTaughtSizes?: () => Record<number, number>
  /** why the capture hotkey is not registered, if it is not */
  getHotkeyError?: () => string | null
  /** where each provider's key comes from (never the key); absent = none */
  getKeyStatus?: () => Record<KeyProvider, KeySource>
  /** stored keys that cannot be decrypted on this PC; absent = none */
  getKeysUnreadable?: () => Record<KeyProvider, boolean>
  /** auto-update progress for the status message; absent = disabled */
  getUpdateStatus?: () => UpdateStatus
  /** saves state, quits and installs the downloaded update; resolves false when none is ready; absent = false */
  onUpdateInstall?: () => boolean | Promise<boolean>
  /** checks for an update now; false when it did not start (getUpdateStatus says why); absent = false */
  onUpdateCheck?: () => boolean
  /** the running BCA version for the status message and the About section */
  appVersion?: string
  /** quantum travel time estimates for the status (qtLearning.ts); absent = none */
  getQt?: () => QtView | null
  /** when BCA started (ISO), for the SINCE BCA OPENED earnings (Polish 4); absent = when the server started */
  startedAt?: string
  /** the ship hologram's /holo/ routes (src/main/holo/routes.ts), behind the pairing check; absent = they are 404 */
  holo?: HoloRoutes
  /** the text GET /notices serves (third-party notices, license, bundled packages); absent = the route is 404 */
  readNotices?: () => Promise<string>
  getNotices?: () => { stateError: string | null; warnings: string[] }
  /** opens the LAN certificate authority (src/main/tls.ts); absent = LAN HTTPS is unavailable and tablets use HTTP */
  openTls?: () => Promise<Tls>
  /** how often the LAN addresses and the server certificate's expiry are checked; default 60 s */
  tlsCheckMs?: number
  /** this PC's network interfaces; default os.networkInterfaces (tests change the addresses) */
  networkInterfaces?: () => InterfaceMap
  /** Overrides settings().lan.port (tests use 0 for an ephemeral port). */
  port?: number
  /** the clock of the pairing code's attempt limits; default Date.now (tests move it) */
  now?: () => number
  /** Extra browser origins allowed to connect (e.g. the Vite dev server), beyond the server's own. */
  allowedOrigins?: string[]
  /** the shared view (camera, held stop); absent = no view message is sent and view.* messages are refused */
  view?: ViewStore
  /** reports what goes wrong after a change was applied (the client is told it went through); default console.error */
  logError?: (what: string, e: unknown) => void
  /**
   * the in-game overlay's runtime (src/main/overlay/machine.ts) and its control; absent = no overlay message is sent and
   * overlay.* messages are refused with OVERLAY_LOCAL_ONLY, as they are from a LAN device
   */
  overlay?: {
    runtime(): OverlayRuntime
    event(e: OverlayEvent): void
  }
  /** the flight data clients show; absent = no flight message is sent */
  flight?: {
    view(): FlightView
    /** the frame clients show now; null while the stream is not live */
    frame(): HudFrame | null
    /** a client's press (the action gate): null when queued or sent, else the ActionError; absent = ACTIONS_OFF */
    action?(req: ActionPress): string | null
    /** the action log, oldest first */
    actionLog?(): ActionLogEntry[]
  }
  /** opens another BCA window on this PC (NEW WINDOW); absent = window.open is refused */
  onOpenWindow?: () => void
  /** this PC's name on the Connections view; default os.hostname */
  hostName?: () => string
  /** the paired LAN devices remembered across restarts (Connections' away rows); absent = none are remembered */
  devices?: DeviceStore
}

export interface ServerHandle {
  port: number
  close(): Promise<void>
  /**
   * Closes and listens again with the current settings. A configured port that cannot be bound is no failure: this
   * PC keeps its port on loopback (see listen). If even that fails, rebinds with the previous host and port and
   * rejects with the error; the caller must then revert its LAN settings.
   */
  restart(): Promise<void>
  /** the address tablets open, with no secret in it; null while there is no LAN address */
  lanUrl(): string | null
  /** QR code of lanUrl with the pairing code (`?code=`), which the pairing page submits */
  qrDataUrl(): Promise<string | null>
  broadcastStatus(): void
  /** sends the shared view to every client (the view store's onChange) */
  broadcastView(): void
  /** sends the overlay's runtime to every client (after it changed); nothing without the overlay option */
  broadcastOverlay(): void
  /** sends the flight view to every client (the telemetry status or the game-log state changed); nothing without the flight option */
  flightChanged(): void
  /** pushes the current frame into every subscriber's fan-out (a frame arrived or the telemetry status changed) */
  telemetryFrame(): void
  /** how many clients are subscribed to telemetry frames (for tests) */
  telemetrySubscribers(): number
  /** tells this PC's main window to play a FLIGHT sound (spec §9); LAN devices and NEW WINDOW's windows are not told */
  flightSound(sound: FlightSound): void
  /** Reads the contract (the hotkey's path) and sends the result to every client; joins a read already running. */
  requestRead(): Promise<ReadOutcome>
}

type Ack = Extract<ServerMsg, { type: 'ack' }>

const LOOPBACK = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1'])
const MESSAGE_TYPES = ['command', 'batch', 'preview', 'undo', 'settings.update', 'log.resync', 'capture.preview', 'read.request', 'freight.teach', 'freight.forget', 'update.install', 'update.check', 'history.run', 'view.camera', 'view.release', 'telemetry.subscribe', 'telemetry.unsubscribe', 'overlay.mode', 'overlay.step', 'flight.action', 'flight.actionLog', 'screen.view', 'window.open', 'device.forget']
const SCREEN_KINDS: readonly string[] = ['window', 'tablet', 'phone', 'browser']
/** the storage slot of BCA's main window on this PC (src/main/index.ts); NEW WINDOW's take 2, 3… */
const MAIN_WINDOW_SLOT = 1
/** a `?window=N` slot: a whole number 1-99, else none */
function windowSlotOf(raw: string | null): number | null {
  if (raw === null || !/^[1-9]\d?$/.test(raw)) return null
  return Number(raw)
}
const OVERLAY_MESSAGES: readonly string[] = ['overlay.mode', 'overlay.step']
/** the ack error for freight.forget from a LAN device */
export const FORGET_LOCAL_ONLY = 'TAUGHT BOX SIZES CAN ONLY BE FORGOTTEN ON THIS PC'
const UPDATE_LOCAL_ONLY = 'UPDATES CAN ONLY BE INSTALLED ON THIS PC'
/** window.open on a PC whose main process opens no windows (tests, a server without the option) */
const WINDOWS_UNAVAILABLE = 'NEW WINDOWS ARE NOT AVAILABLE'
const NO_UPDATE_READY = 'NO UPDATE IS READY'
const UPDATE_CHECK_LOCAL_ONLY = 'UPDATES CAN ONLY BE CHECKED ON THIS PC'
/** why update.check did not start, by update state; the updater's own messages never reach a client */
function updateCheckRefusal(state: UpdateStatus['state']): string {
  switch (state) {
    case 'disabled':
      return 'UPDATES ARE OFF'
    case 'checking':
      return 'ALREADY CHECKING'
    case 'downloading':
      return 'AN UPDATE IS ALREADY DOWNLOADING'
    case 'ready':
      return 'UPDATE ALREADY DOWNLOADED — RESTART TO APPLY'
    default:
      return 'CANNOT CHECK FOR UPDATES YET'
  }
}
const READ_UNAVAILABLE = 'contract reading is not available'
const VIEW_UNAVAILABLE = 'the shared view is not available'

/** A read request's target as a client sent it; undefined when it is malformed. */
function readTargetOf(raw: unknown): ReadTarget | undefined {
  if (typeof raw !== 'object' || raw === null) return undefined
  const { contractId, mode } = raw as Record<string, unknown>
  if (typeof contractId !== 'string' || contractId === '' || !READ_TARGET_MODES.includes(mode as ReadTarget['mode'])) return undefined
  return { contractId, mode: mode as ReadTarget['mode'] }
}
const SETTINGS_KEYS = ['logPath', 'channel', 'costs', 'lanEnabled', 'lanHttps', 'lanPort', 'rotateToken', 'rotateCode', 'dismissCaNotice', 'capture', 'reader', 'setKey', 'clearKey', 'logConfirm', 'guideShown', 'overlay', 'flight']
const CAPTURE_LOCAL_ONLY = 'CAPTURE PREVIEW IS ONLY AVAILABLE ON THIS PC'
/** lanError while LAN is on and its port could not be bound (in use, or reserved by Windows) */
export const portInUse = (port: number): string => `PORT ${port} IS IN USE — CHOOSE ANOTHER`
/** the pairing cookie over plain HTTP */
const COOKIE_NAME = 'bca_token'
/** the pairing cookie over HTTPS (see pairingCookies) */
const SECURE_COOKIE_NAME = '__Host-bca_token'
const ACK_CACHE_SIZE = 1000
const APPLIED_READS_SIZE = 100
const MAX_PAYLOAD = 1024 * 1024
const TLS_CHECK_MS = 60_000
/** a connection that sends nothing for this long is closed before it reaches either server */
const FIRST_BYTE_TIMEOUT_MS = 60_000
/** the first byte of a TLS handshake record */
const TLS_HANDSHAKE = 0x16
/** a POST /pair body is `code=` and six digits; anything much longer is refused unread */
const MAX_PAIR_BODY = 256
export const HTTPS_NOT_SET_UP = 'HTTPS IS NOT SET UP IN THIS BUILD'

export function isAuthorized(remoteAddress: string | undefined, providedToken: string | null, token: string): boolean {
  if (remoteAddress && LOOPBACK.has(remoteAddress)) return true
  if (!providedToken || !token) return false
  const a = Buffer.from(providedToken)
  const b = Buffer.from(token)
  return a.length === b.length && crypto.timingSafeEqual(a, b)
}

const CONTENT_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
  '.webmanifest': 'application/manifest+json',
  '.json': 'application/json; charset=utf-8',
  '.ico': 'image/x-icon',
  '.webp': 'image/webp',
  '.map': 'application/json; charset=utf-8',
  '.woff': 'font/woff',
  '.txt': 'text/plain; charset=utf-8',
  '.wav': 'audio/wav'
}

/** Parses the request target; null when it is not a valid URL (e.g. `//`). */
function safeUrl(req: http.IncomingMessage): URL | null {
  try {
    return new URL(req.url ?? '/', 'http://localhost')
  } catch {
    return null
  }
}

/**
 * The pairing cookies a response sets. A Secure cookie set over HTTPS cannot be replaced over plain HTTP while one
 * of the same name exists ("leave secure cookies alone", RFC 6265bis 5.7), and is never sent over HTTP: with one
 * name, a tablet paired over HTTPS stayed locked out after HTTPS was turned off. So HTTPS uses its own name, and
 * expires the plain-HTTP one, which the browser would otherwise keep sending over HTTP.
 */
export function pairingCookies(secure: boolean, token: string): string[] {
  const attrs = 'HttpOnly; SameSite=Strict; Path=/'
  if (!secure) return [`${COOKIE_NAME}=${encodeURIComponent(token)}; ${attrs}`]
  // __Host-: the browser takes it only with Secure, Path=/ and no Domain
  return [`${SECURE_COOKIE_NAME}=${encodeURIComponent(token)}; Secure; ${attrs}`, `${COOKIE_NAME}=; Max-Age=0; ${attrs}`]
}

/** The pairing tokens a Cookie header carries, under either name; a value that does not decode is skipped. */
export function pairingCookieValues(header: string | undefined): string[] {
  const out: string[] = []
  for (const part of (header ?? '').split(';')) {
    const i = part.indexOf('=')
    const name = i > 0 ? part.slice(0, i).trim() : ''
    if (name !== COOKIE_NAME && name !== SECURE_COOKIE_NAME) continue
    try {
      out.push(decodeURIComponent(part.slice(i + 1).trim()))
    } catch {
      // not a token this server set
    }
  }
  return out
}

const hasCookie = (req: http.IncomingMessage, name: string): boolean =>
  (req.headers.cookie ?? '').split(';').some((part) => part.split('=')[0]!.trim() === name)

const isPlainObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

/**
 * Why a LAN device may not send this patch, or null. These settings decide what this PC does with its screen, its
 * keys, its files and its network: the key setup, the reader (where screen crops are sent, which paid model reads
 * them), the capture (crop, display, stored captures and the capture hotkey), the in-game overlay, the flight telemetry and actions (not the skin or sounds), the log file it opens, and the LAN's
 * HTTPS and port. Checked before the ack cache, so a cached ack can never let one through.
 */
function localOnlyError(patch: Record<string, unknown>): string | null {
  if ('setKey' in patch || 'clearKey' in patch) return KEYS_LOCAL_ONLY
  if (isPlainObject(patch.reader) && 'claudeWorkspaceId' in patch.reader) return WORKSPACE_LOCAL_ONLY
  if ('lanHttps' in patch) return LAN_HTTPS_LOCAL_ONLY
  if ('lanPort' in patch) return LAN_PORT_LOCAL_ONLY
  if ('rotateCode' in patch) return PAIRING_CODE_LOCAL_ONLY
  if ('rotateToken' in patch) return UNPAIR_LOCAL_ONLY
  if ('reader' in patch) return READER_LOCAL_ONLY
  if ('capture' in patch) return CAPTURE_SETTINGS_LOCAL_ONLY
  if ('overlay' in patch) return OVERLAY_SETTINGS_LOCAL_ONLY
  // the skin and sounds are cosmetic: any device; a patch with both kinds is refused whole
  if (isPlainObject(patch.flight) && ('telemetry' in patch.flight || 'allowActions' in patch.flight)) return FLIGHT_LOCAL_ONLY
  if ('logPath' in patch || 'channel' in patch) return LOG_LOCAL_ONLY
  return null
}

/** Returns a sanitized patch, or an error message. */
function checkPatch(patch: unknown): { patch: SettingsPatch } | { error: string } {
  if (!isPlainObject(patch)) return { error: 'patch must be an object' }
  for (const k of Object.keys(patch)) if (!SETTINGS_KEYS.includes(k)) return { error: `unknown setting: ${k}` }
  const out: SettingsPatch = {}
  if (('setKey' in patch || 'clearKey' in patch) && Object.keys(patch).length > 1) return { error: 'setKey and clearKey must be sent alone' }
  if ('dismissCaNotice' in patch) {
    if (patch.dismissCaNotice !== true || Object.keys(patch).length > 1) return { error: 'dismissCaNotice must be true and sent alone' }
    return { patch: { dismissCaNotice: true } }
  }
  if ('logPath' in patch) {
    if (patch.logPath !== null && typeof patch.logPath !== 'string') return { error: 'logPath must be a string or null' }
    out.logPath = patch.logPath
  }
  if ('channel' in patch) {
    if (typeof patch.channel !== 'string' || patch.channel.trim() === '') return { error: 'channel must be a non-empty string' }
    out.channel = patch.channel
  }
  if ('costs' in patch) {
    if (!isPlainObject(patch.costs)) return { error: 'costs must be an object' }
    out.costs = patch.costs as unknown as SettingsPatch['costs']
  }
  if ('capture' in patch) {
    if (!isPlainObject(patch.capture)) return { error: 'capture must be an object' }
    out.capture = patch.capture as SettingsPatch['capture'] // field values are validated by the settings controller
  }
  if ('reader' in patch) {
    if (!isPlainObject(patch.reader)) return { error: 'reader must be an object' }
    out.reader = patch.reader as SettingsPatch['reader'] // field values are validated by the settings controller
  }
  if ('overlay' in patch) {
    if (!isPlainObject(patch.overlay)) return { error: 'overlay must be an object' }
    out.overlay = patch.overlay as SettingsPatch['overlay'] // field values are validated by the settings controller
  }
  if ('flight' in patch) {
    if (!isPlainObject(patch.flight)) return { error: 'flight must be an object' }
    out.flight = patch.flight as SettingsPatch['flight'] // field values are validated by the settings controller
  }
  if ('setKey' in patch) {
    const k = patch.setKey
    if (!isPlainObject(k) || Object.keys(k).some((f) => f !== 'provider' && f !== 'key')) return { error: 'setKey must be { provider, key }' }
    if (k.provider !== 'claude' && k.provider !== 'openai') return { error: 'setKey.provider must be claude or openai' }
    const problem = validateKey(k.key)
    if (problem) return { error: problem }
    out.setKey = { provider: k.provider, key: k.key as string }
  }
  if ('clearKey' in patch) {
    if (patch.clearKey !== 'claude' && patch.clearKey !== 'openai') return { error: 'clearKey must be claude or openai' }
    out.clearKey = patch.clearKey
  }
  if ('lanEnabled' in patch) {
    if (typeof patch.lanEnabled !== 'boolean') return { error: 'lanEnabled must be a boolean' }
    out.lanEnabled = patch.lanEnabled
  }
  if ('lanHttps' in patch) {
    if (typeof patch.lanHttps !== 'boolean') return { error: 'lanHttps must be a boolean' }
    out.lanHttps = patch.lanHttps
  }
  if ('lanPort' in patch) {
    if (typeof patch.lanPort !== 'number') return { error: 'lanPort must be a number' }
    out.lanPort = patch.lanPort // the range is checked by the settings controller
  }
  if ('rotateToken' in patch) {
    if (patch.rotateToken !== true) return { error: 'rotateToken must be true' }
    out.rotateToken = true
  }
  if ('rotateCode' in patch) {
    if (patch.rotateCode !== true) return { error: 'rotateCode must be true' }
    out.rotateCode = true
  }
  if ('logConfirm' in patch) {
    if (!(LOG_CONFIRM_MODES as readonly unknown[]).includes(patch.logConfirm)) return { error: 'logConfirm must be ask or automatic' }
    out.logConfirm = patch.logConfirm as SettingsPatch['logConfirm']
  }
  if ('guideShown' in patch) {
    if (patch.guideShown !== true) return { error: 'guideShown must be true' }
    out.guideShown = true
  }
  return { patch: out }
}

export type InterfaceMap = Record<string, os.NetworkInterfaceInfo[] | undefined>

const VIRTUAL_ADAPTER = /vEthernet|WSL|Hyper-V|VirtualBox|VMware|Loopback|Docker/i

function privateRank(address: string): number {
  const [p, q] = address.split('.').map(Number)
  if (p === 192 && q === 168) return 0
  if (p === 10) return 1
  if (p === 172 && q >= 16 && q <= 31) return 2
  return -1
}

/** Picks the address to advertise: real adapters before virtual ones, then 192.168/16, 10/8, 172.16/12. */
export function pickLanAddress(interfaces: InterfaceMap): string | null {
  let best: { address: string; key: number } | null = null
  for (const [name, addrs] of Object.entries(interfaces)) {
    for (const a of addrs ?? []) {
      if (a.family !== 'IPv4' || a.internal) continue
      const rank = privateRank(a.address)
      if (rank < 0) continue
      const key = (VIRTUAL_ADAPTER.test(name) ? 10 : 0) + rank
      if (!best || key < best.key) best = { address: a.address, key }
    }
  }
  return best?.address ?? null
}

function localIPv4Addresses(interfaces: InterfaceMap): string[] {
  const out: string[] = []
  for (const addrs of Object.values(interfaces)) {
    for (const a of addrs ?? []) if (a.family === 'IPv4' && !a.internal) out.push(a.address)
  }
  return out
}

const toPublic = (s: Settings): PublicSettings => ({
  logPath: s.logPath,
  channel: s.channel,
  costs: s.costs,
  lanEnabled: s.lan.enabled,
  lanHttps: s.lan.https,
  lanPort: s.lan.port,
  capture: s.capture,
  // the workspace id stays on this PC; clients only learn whether one is set
  reader: { provider: s.reader.provider, claudeModel: s.reader.claudeModel, claudeWorkspaceIdSet: s.reader.claudeWorkspaceId !== null, openaiModel: s.reader.openaiModel },
  logConfirm: s.logConfirm,
  guideShown: s.guide.shown,
  overlay: s.overlay,
  flight: s.flight
})

const errorText = (e: unknown): string => (e instanceof Error ? e.message : String(e))

/** Validates a client's command list (one command or a batch) into user commands, or explains the first problem. */
function clientCommands(msg: ClientMsg): { commands: Command[] } | { error: string } {
  const list: unknown = msg.type === 'command' ? [msg.command] : 'commands' in msg ? msg.commands : null
  if (!Array.isArray(list)) return { error: 'commands must be a list' }
  const commands: Command[] = []
  for (let i = 0; i < list.length; i++) {
    const r = parseClientCommand(list[i])
    if ('error' in r) return { error: msg.type === 'command' ? `invalid command: ${r.error}` : `${i}: invalid command: ${r.error}` }
    commands.push(r.command)
  }
  return { commands }
}

export async function startServer(opts: ServerOptions): Promise<ServerHandle> {
  const startedAt = opts.startedAt ?? new Date().toISOString()
  const { store, ref } = opts
  const interfaces = opts.networkInterfaces ?? os.networkInterfaces
  const clients = new Set<WebSocket>()
  /** clients that asked for telemetry frames, each with its own pacing */
  const subscribers = new Map<WebSocket, Fanout>()
  function dropSubscriber(ws: WebSocket): void {
    subscribers.get(ws)?.dispose()
    subscribers.delete(ws)
  }
  const acks = new Map<string, Ack>() // LRU: hits refresh recency
  const pending = new Map<string, Promise<Ack>>()
  /** reads a batch has applied (oldest first): a read is applied once, whichever client sends it */
  const appliedReads = new Set<string>()
  let lastBind = { host: '127.0.0.1', port: 0 }
  /** the listener (it hands each connection to `plainServer` or `secureServer`) and every socket it accepted */
  let frontServer: net.Server | null = null
  const rawSockets = new Set<net.Socket>()
  let plainServer: http.Server | null = null
  let secureServer: https.Server | null = null
  let wss: WebSocketServer | null = null
  let boundPort = 0
  /** the listener takes LAN connections (it may be loopback-only with LAN on: see portError) */
  let lanBound = false
  /** why LAN is on but the listener is loopback-only: its port could not be bound */
  let portError: string | null = null
  /** the CA once opened (kept across restarts); `tlsInUse` is set while the current listener serves HTTPS */
  let tlsOpened: Promise<Tls> | null = null
  let tlsInUse: Tls | null = null
  let httpsState: { state: LanHttpsStatus['state']; reason: string | null } = { state: 'off', reason: null }
  let tlsTimer: ReturnType<typeof setInterval> | null = null
  const now = opts.now ?? Date.now
  const logError = opts.logError ?? ((what: string, e: unknown) => console.error(`BCA: ${what}:`, errorText(e)))
  /** UNDO reverted a batch: the held stop goes back to what it was before an automatic one (viewStore.afterUndo) */
  const undoView = (): void => {
    try {
      opts.view?.afterUndo()
    } catch (e) {
      logError('updating the shared view failed', e)
    }
  }
  /**
   * The last lockout (too many wrong codes): when its cooldown ends, and why its new code could not be saved. The PC
   * shows it (codeRotation) once the rotation is done.
   */
  let lockout: { until: number; notSaved: string | null } | null = null
  /** the code made in memory when saving the lockout's rotation failed; used while the saved code is still `over` */
  let memoryCode: { code: string; over: string } | null = null
  let cooldownTimer: ReturnType<typeof setTimeout> | null = null
  /** the code in force: the saved one, or the one in memory after a rotation that could not be saved */
  const currentCode = (): string => {
    const saved = opts.settings().lan.code
    if (memoryCode && memoryCode.over === saved) return memoryCode.code
    memoryCode = null
    return saved
  }
  /**
   * Rotates the code after a lockout. The notice shows only once the new code is saved; when the save fails the code
   * still changes, in memory (the defence holds until BCA restarts), and the notice says NOT SAVED with the reason.
   */
  async function rotateAfterLockout(until: number): Promise<void> {
    const before = currentCode()
    try {
      await opts.onSettings({ rotateCode: true })
      lockout = { until, notSaved: null }
    } catch (e) {
      let code = generateCode()
      while (code === before) code = generateCode()
      memoryCode = { code, over: opts.settings().lan.code }
      lockout = { until, notSaved: errorText(e) }
    }
    // the PC's notice drops its "until" when the cooldown is over
    if (cooldownTimer) clearTimeout(cooldownTimer)
    cooldownTimer = setTimeout(broadcastStatus, Math.max(0, until - now()))
    cooldownTimer.unref()
    broadcastStatus()
  }
  /** kept across restarts: a LAN on/off or port change does not reset the attempt limits */
  const pairing = createPairingGuard({ now, onLockout: (until) => void rotateAfterLockout(until) })

  /** Host must be one of this server's own addresses (DNS-rebinding guard); a present Origin must match it or be allowed. */
  const hostAndOriginOk = (req: http.IncomingMessage): boolean => {
    const host = req.headers.host
    if (!host) return false
    const own = [`127.0.0.1:${boundPort}`, `localhost:${boundPort}`, `[::1]:${boundPort}`]
    if (lanBound) {
      for (const ip of localIPv4Addresses(interfaces())) own.push(`${ip}:${boundPort}`)
    }
    if (!own.includes(host.toLowerCase())) return false
    const origin = req.headers.origin
    if (origin === undefined) return true
    return origin.toLowerCase() === `${isSecure(req) ? 'https' : 'http'}://${host.toLowerCase()}` || (opts.allowedOrigins ?? []).includes(origin)
  }
  const isSecure = (req: http.IncomingMessage): boolean => (req.socket as Partial<tls.TLSSocket>).encrypted === true
  const isLoopback = (req: http.IncomingMessage): boolean => req.socket.remoteAddress !== undefined && LOOPBACK.has(req.socket.remoteAddress)
  /** the certificate covers the Host's address (Host was already checked to be one of this server's own) */
  const certCovers = (ca: Tls, req: http.IncomingMessage): boolean => {
    const host = (req.headers.host ?? '').toLowerCase()
    const name = host.slice(0, host.lastIndexOf(':'))
    return name === 'localhost' || name === '127.0.0.1' || ca.ips().includes(name)
  }
  /**
   * plain HTTP from a LAN device while HTTPS runs: it gets only /ca.crt and /setup, everything else goes to HTTPS.
   * Not for an address the certificate cannot cover (outside the private ranges, e.g. Tailscale, or new and not
   * re-issued yet): HTTPS could never validate there, so it stays on HTTP as before
   */
  const mustUpgrade = (req: http.IncomingMessage): boolean => tlsInUse !== null && !isSecure(req) && !isLoopback(req) && certCovers(tlsInUse, req)
  const authorizedBy = (req: http.IncomingMessage, url: URL): 'query' | 'cookie' | 'loopback' | null => {
    const addr = req.socket.remoteAddress
    const token = opts.settings().lan.token
    if (isAuthorized(addr, null, token)) return 'loopback'
    if (isAuthorized(addr, url.searchParams.get('token'), token)) return 'query'
    if (pairingCookieValues(req.headers.cookie).some((value) => isAuthorized(addr, value, token))) return 'cookie'
    return null
  }

  const send = (ws: WebSocket, msg: ServerMsg): void => {
    if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(msg))
  }
  const broadcast = (msg: ServerMsg): void => {
    const data = JSON.stringify(msg)
    for (const ws of clients) if (ws.readyState === ws.OPEN) ws.send(data)
  }
  const snapshot = (): ServerMsg => {
    // Polish 4 (I5): every archived run as a summary, in full only the recent ones (HISTORY fetches the rest)
    const { recent, index } = historyForClients(store.state.history, now(), Date.parse(startedAt))
    return {
      type: 'snapshot',
      state: { ...store.state, history: recent },
      plan: store.plan,
      settings: toPublic(opts.settings()),
      ships: ref.ships,
      locations: ref.locations,
      bodies: ref.bodies,
      undoableRead: store.undoableRead,
      historyIndex: index,
      undoableArchive: store.undoableArchive
    }
  }
  const lanIp = (): string | null => (lanBound ? pickLanAddress(interfaces()) : null)
  const lanUrl = (): string | null => {
    const ip = lanIp()
    return ip ? `${tlsInUse ? 'https' : 'http'}://${ip}:${boundPort}/` : null
  }
  /** what the QR code opens: the pairing page submits the code (and the attempt limits apply as to a typed one) */
  const pairingUrl = (): string | null => {
    const url = lanUrl()
    const code = currentCode()
    return url && code ? `${url}?code=${code}` : null
  }
  /** the CA install page, over plain HTTP so a tablet without the CA can open it */
  const setupUrl = (): string | null => {
    const ip = tlsInUse ? lanIp() : null
    return ip ? `http://${ip}:${boundPort}/setup` : null
  }
  /** a QR code maker that keeps the last code it drew */
  const cachedQr = () => {
    let cache: { url: string; dataUrl: string } | null = null
    return async (url: string | null): Promise<string | null> => {
      if (!url) return null
      if (cache?.url !== url) cache = { url, dataUrl: await QRCode.toDataURL(url) }
      return cache.dataUrl
    }
  }
  const qrFor = cachedQr()
  const setupQrFor = cachedQr()
  /** what the last status said about the addresses and the CA's expiry, to tell when a new status is due */
  const advertised = (): string => JSON.stringify([lanUrl(), setupUrl(), tlsInUse?.caExpiresSoon() ?? false])
  let lastAdvertised = ''
  /**
   * The status for this PC's connections (`local`) and for LAN devices. Only this PC gets the pairing code and the
   * QR code that carries it: a paired tablet has no use for it, and an unpaired one must type it.
   */
  const statusMsgs = async (): Promise<{ local: ServerMsg; lan: ServerMsg }> => {
    lastAdvertised = advertised()
    const url = lanUrl()
    const setup = setupUrl()
    const { enabled, token } = opts.settings().lan
    const code = currentCode()
    const codeRotation = lockout && { cooldownUntil: new Date(lockout.until).toISOString(), notSaved: memoryCode ? lockout.notSaved : null }
    const base = {
      type: 'status' as const,
      log: opts.getLogStatus?.() ?? { connected: false, path: null },
      lanUrl: url,
      lanError: opts.getLanError?.() ?? portError,
      lanHttps: {
        ...httpsState,
        setupUrl: setup,
        setupQr: await setupQrFor(setup).catch(() => null),
        caName: tlsInUse?.caName ?? null,
        caFingerprint: tlsInUse?.caFingerprint ?? null,
        caReplaced: tlsInUse?.caReplaced ?? false,
        caExpiresSoon: tlsInUse?.caExpiresSoon() ?? false
      },
      installs: opts.getInstalls?.() ?? [],
      hotkeyError: opts.getHotkeyError?.() ?? null,
      keys: opts.getKeyStatus?.() ?? { claude: 'none', openai: 'none' },
      keysUnreadable: opts.getKeysUnreadable?.() ?? { claude: false, openai: false },
      update: opts.getUpdateStatus?.() ?? { state: 'disabled', version: null, error: null },
      appVersion: opts.appVersion ?? 'unknown',
      taughtSizes: opts.getTaughtSizes?.() ?? {},
      qt: opts.getQt?.() ?? null,
      startedAt,
      ...(opts.getNotices?.() ?? { stateError: null, warnings: [] })
    }
    return {
      // no token (settings that could not be read): no code pairs, so none is shown
      local: { ...base, pairingCode: enabled && token && code ? code : null, lanQr: await qrFor(pairingUrl()).catch(() => null), codeRotation },
      lan: { ...base, pairingCode: null, lanQr: null, codeRotation: null }
    }
  }
  const sendStatus = (ws: WebSocket): void =>
    void statusMsgs().then(
      (m) => send(ws, localSockets.has(ws) ? m.local : m.lan),
      () => {}
    )
  /** status broadcasts go out in the order they were asked for (a QR code can take longer than the next one) */
  let statusChain: Promise<void> = Promise.resolve()
  function broadcastStatus(): void {
    statusChain = statusChain.then(() =>
      statusMsgs().then(
        (m) => {
          for (const ws of clients) send(ws, localSockets.has(ws) ? m.local : m.lan)
        },
        () => {}
      )
    )
  }

  /** Executes a state-changing message and returns its ack. */
  async function execute(msg: ClientMsg): Promise<Ack> {
    const requestId = msg.requestId
    try {
      switch (msg.type) {
        case 'command':
        case 'batch': {
          const checked = clientCommands(msg)
          if ('error' in checked) return { type: 'ack', requestId, ok: false, error: checked.error }
          const readId: unknown = msg.type === 'batch' ? msg.readId : undefined
          if (readId !== undefined && (typeof readId !== 'string' || readId === '')) return { type: 'ack', requestId, ok: false, error: 'readId must be a non-empty string' }
          if (readId !== undefined && appliedReads.has(readId)) return { type: 'ack', requestId, ok: false, error: READ_ALREADY_APPLIED }
          // only the route's next stop: the plan lists the stop the owner is at first, so that is the only stop whose
          // work a batch can move past (and hold)
          const before = stopWork(store.plan)
          const r = typeof readId === 'string' ? store.dispatchAll(checked.commands, readId) : store.dispatchAll(checked.commands)
          if (!r.ok) return { type: 'ack', requestId, ok: false, error: r.error }
          // BCA's own change (a clean freight read) holds the work it moved past; the owner's settles it. The batch is
          // applied whatever happens to the view: a failure there is logged, never acked as a refusal
          try {
            if (msg.type === 'batch' && msg.auto === true) {
              // the view gets every automatic batch (one undo entry each), even when the work after it cannot be read
              let after = before
              try {
                after = stopWork(store.plan)
              } finally {
                opts.view?.afterAuto(before, after, new Date(now()).toISOString())
              }
            } else opts.view?.afterManual(checked.commands)
          } catch (e) {
            logError('updating the shared view failed', e)
          }
          if (readId !== undefined) {
            appliedReads.add(readId)
            if (appliedReads.size > APPLIED_READS_SIZE) appliedReads.delete(appliedReads.values().next().value as string)
            broadcast({ type: 'read.applied', readId })
          }
          return { type: 'ack', requestId, ok: true }
        }
        case 'undo': {
          const readId: unknown = msg.readId
          if (readId === undefined) {
            if (!store.undo()) return { type: 'ack', requestId, ok: false, error: NOTHING_TO_UNDO }
            undoView()
            return { type: 'ack', requestId, ok: true }
          }
          if (typeof readId !== 'string' || readId === '') return { type: 'ack', requestId, ok: false, error: 'readId must be a non-empty string' }
          if (!store.undoRead(readId)) return { type: 'ack', requestId, ok: false, error: TOO_LATE_TO_UNDO }
          // undone, the read can be applied again from its review
          appliedReads.delete(readId)
          undoView()
          return { type: 'ack', requestId, ok: true }
        }
        case 'settings.update': {
          const checked = checkPatch(msg.patch)
          if ('error' in checked) return { type: 'ack', requestId, ok: false, error: checked.error }
          if (checked.patch.dismissCaNotice) {
            await tlsInUse?.acknowledgeReplaced()
            broadcastStatus()
            return { type: 'ack', requestId, ok: true }
          }
          await opts.onSettings(checked.patch)
          if (checked.patch.rotateCode || checked.patch.rotateToken) {
            // a new code was saved: the one in memory is done, and after the cooldown so is the notice
            memoryCode = null
            if (lockout && now() >= lockout.until) lockout = null
            broadcastStatus()
          }
          return { type: 'ack', requestId, ok: true }
        }
        case 'log.resync':
          opts.onResync()
          return { type: 'ack', requestId, ok: true }
        case 'view.camera':
          if (!opts.view) return { type: 'ack', requestId, ok: false, error: VIEW_UNAVAILABLE }
          return opts.view.setCamera(msg.direction) ? { type: 'ack', requestId, ok: true } : { type: 'ack', requestId, ok: false, error: VIEW_CAMERA_INVALID }
        case 'view.release':
          if (!opts.view) return { type: 'ack', requestId, ok: false, error: VIEW_UNAVAILABLE }
          opts.view.release()
          return { type: 'ack', requestId, ok: true }
        // overlay.*: refused before this from a LAN device and without the overlay option (handle)
        case 'overlay.mode':
          if (msg.mode !== 'playing' && msg.mode !== 'editing') return { type: 'ack', requestId, ok: false, error: 'mode must be playing or editing' }
          opts.overlay!.event({ type: 'mode', mode: msg.mode })
          return { type: 'ack', requestId, ok: true }
        case 'overlay.step':
          if (msg.delta !== 1 && msg.delta !== -1) return { type: 'ack', requestId, ok: false, error: 'delta must be 1 or -1' }
          opts.overlay!.event({ type: 'step', delta: msg.delta })
          return { type: 'ack', requestId, ok: true }
        default:
          return { type: 'ack', requestId, ok: false, error: 'unsupported message' }
      }
    } catch (e) {
      return { type: 'ack', requestId, ok: false, error: errorText(e) }
    }
  }

  let capturing: Promise<{ dataUrl: string } | { error: string }> | null = null
  /** connections from this PC; screenshots are never sent to LAN devices */
  const localSockets = new WeakSet<WebSocket>()

  /** the screens that said what they show (screen.view), in the order they first did; per connection, never saved */
  const screens = new Map<WebSocket, Omit<ScreenInfo, 'host' | 'slot' | 'you'>>()
  let screenIds = 0
  const hostName = opts.hostName ?? os.hostname
  /** the device id each LAN screen sent (screen.view); PC windows have none */
  const screenDevices = new Map<WebSocket, string>()
  const connectionsFor = (ws: WebSocket): ServerMsg => ({
    type: 'connections',
    hostName: hostName(),
    screens: [...screens].map(([s, info]) => ({ ...info, host: localSockets.has(s), slot: windowSlots.get(s) ?? null, you: s === ws })),
    away: opts.devices?.away(new Set(screenDevices.values())) ?? []
  })
  /** every screen gets the list, each with its own row marked `you` */
  const broadcastConnections = (): void => {
    for (const ws of clients) send(ws, connectionsFor(ws))
  }
  /** a socket went away: its row goes from every list */
  const dropScreen = (ws: WebSocket): void => {
    if (!screens.delete(ws)) return
    leave(ws)
    broadcastConnections()
  }
  /** a LAN screen's device was last seen now (its socket closed) */
  const leave = (ws: WebSocket): void => {
    const device = screenDevices.get(ws)
    if (device === undefined) return
    screenDevices.delete(ws)
    // the same device may still be open in another tab
    if (![...screenDevices.values()].includes(device)) opts.devices?.left(device)
  }
  /**
   * screen.view: what this screen shows now. A view that is not one, or a kind or HUD context that is not one, is
   * refused and changes nothing, as is a device id that is not one. This PC's connections are its windows; a LAN
   * device is never one. A LAN device that sends its id is remembered (devices.json); a PC window never is
   */
  function screenView(ws: WebSocket, msg: Extract<ClientMsg, { type: 'screen.view' }>): Ack {
    const requestId = msg.requestId
    const { kind, view, hud, device } = msg as { kind: unknown; view: unknown; hud: unknown; device: unknown }
    if (!isViewId(view) || typeof kind !== 'string' || !SCREEN_KINDS.includes(kind) || (hud !== undefined && hud !== 'ship' && hud !== 'foot')) {
      return { type: 'ack', requestId, ok: false, error: 'screen.view needs a kind and a view' }
    }
    if (device !== undefined && !isDeviceId(device)) return { type: 'ack', requestId, ok: false, error: 'screen.view: the device id is not one' }
    const local = localSockets.has(ws)
    const shown: ScreenKind = local ? 'window' : kind === 'window' ? 'browser' : (kind as ScreenKind)
    const id = screens.get(ws)?.id ?? `s${++screenIds}`
    const shownHud = view === 'hud' ? ((hud as 'ship' | 'foot' | undefined) ?? null) : null
    screens.set(ws, { id, kind: shown, view, hud: shownHud })
    if (!local && device !== undefined && opts.devices && shown !== 'window') {
      // a device that changed its id on this socket (storage cleared) leaves its old one behind
      if (screenDevices.get(ws) !== device) leave(ws)
      screenDevices.set(ws, device)
      opts.devices.seen(device, { kind: shown, view, hud: shownHud })
    }
    broadcastConnections()
    return { type: 'ack', requestId, ok: true }
  }

  /**
   * this PC's windows by their storage slot (`?window=N` on the page, passed on to the socket; the main window is 1).
   * Trusted from loopback sockets only: a LAN device's claim is ignored
   */
  const windowSlots = new WeakMap<WebSocket, number>()
  /** the main window's sockets (normally one): the only ones that play sounds, so the PC hears each once (ruling N6) */
  const mainSockets = (): WebSocket[] => [...clients].filter((ws) => windowSlots.get(ws) === MAIN_WINDOW_SLOT)

  /** the shutter sound plays in this PC's main window only (spec 2026-11-29 §3.2): LAN devices are not told */
  const captureTaken = (): void => {
    for (const ws of mainSockets()) send(ws, { type: 'capture.taken' })
  }

  let reading: Promise<ReadOutcome> | null = null
  /** what the running read was asked for: its target, or null for a free scan */
  let readingTarget: ReadTarget | null = null
  const sameTarget = (a: ReadTarget | null, b: ReadTarget | null): boolean => a?.contractId === b?.contractId && a?.mode === b?.mode
  /**
   * One read at a time: a request while one runs gets the same outcome, and the result is broadcast once. A targeted
   * read (CAPTURE on one contract) carries its target and is matched to that contract; the hotkey joins whatever runs.
   */
  const requestRead = (target: ReadTarget | null = null): Promise<ReadOutcome> => {
    if (reading) return reading
    readingTarget = target
    reading = (async (): Promise<ReadOutcome> => {
      let outcome: ReadOutcome
      const failed = (error: string): ReadOutcome => ({ result: failedRead(error, { provider: () => opts.settings().reader.provider }), error })
      try {
        outcome = opts.onRead ? await opts.onRead(captureTaken) : failed(READ_UNAVAILABLE)
      } catch {
        outcome = failed(READ_FAILED)
      }
      if (target) outcome = { ...outcome, result: { ...outcome.result, target, matchedContractId: target.contractId } }
      broadcast({ type: 'read.result', result: outcome.result })
      return outcome
    })().finally(() => {
      reading = null
      readingTarget = null
    })
    return reading
  }

  /**
   * A press on a FLIGHT control, checked for shape only: the action gate decides (src/main/telemetry/actionGate.ts).
   * `local` comes from the socket, never from the message.
   */
  function flightAction(ws: WebSocket, msg: Extract<ClientMsg, { type: 'flight.action' }>): Ack {
    const requestId = msg.requestId
    const { id, half, holdMs } = msg as { id: unknown; half: unknown; holdMs: unknown }
    if (typeof id !== 'string' || (half !== undefined && typeof half !== 'string') || (holdMs !== undefined && typeof holdMs !== 'number')) {
      return { type: 'ack', requestId, ok: false, error: ACTION_UNKNOWN }
    }
    const press = opts.flight?.action
    if (!press) return { type: 'ack', requestId, ok: false, error: ACTIONS_OFF }
    const error = press({ id, ...(half !== undefined && { half }), ...(holdMs !== undefined && { holdMs }), local: localSockets.has(ws) })
    return error === null ? { type: 'ack', requestId, ok: true } : { type: 'ack', requestId, ok: false, error }
  }

  async function handle(ws: WebSocket, msg: ClientMsg): Promise<void> {
    const requestId = msg.requestId
    if (msg.type === 'history.run') {
      // read-only: one archived run in full for the HISTORY panel (Polish 4)
      const run = typeof msg.id === 'string' ? (store.state.history.find((r) => r.id === msg.id) ?? null) : null
      return send(ws, { type: 'history.run', requestId, run })
    }
    if (msg.type === 'preview') {
      try {
        const checked = clientCommands(msg)
        if ('error' in checked) return send(ws, { type: 'ack', requestId, ok: false, error: checked.error })
        const r = store.preview(checked.commands)
        send(ws, 'error' in r ? { type: 'ack', requestId, ok: false, error: r.error } : { type: 'preview', requestId, plan: r.plan, diff: r.diff })
      } catch (e) {
        send(ws, { type: 'ack', requestId, ok: false, error: errorText(e) })
      }
      return
    }
    if (msg.type === 'capture.preview') {
      // a screen grab changes no state: no ack caching; requests arriving during a grab share it
      if (!localSockets.has(ws)) return send(ws, { type: 'ack', requestId, ok: false, error: CAPTURE_LOCAL_ONLY })
      capturing ??= (async (): Promise<{ dataUrl: string } | { error: string }> => {
        try {
          return opts.onCapturePreview ? await opts.onCapturePreview() : { error: 'capture is not available' }
        } catch (e) {
          return { error: errorText(e) }
        }
      })().finally(() => (capturing = null))
      const result = await capturing
      if ('error' in result) {
        send(ws, { type: 'ack', requestId, ok: false, error: result.error })
        return send(ws, { type: 'capture.preview', requestId, dataUrl: null, error: result.error })
      }
      send(ws, { type: 'ack', requestId, ok: true })
      return send(ws, { type: 'capture.preview', requestId, dataUrl: result.dataUrl })
    }
    if (msg.type === 'read.request') {
      // allowed from LAN devices too: only the cropped contract is read and clients get structured fields, never
      // the image; a read changes no state, so no ack caching
      if (!opts.onRead) return send(ws, { type: 'ack', requestId, ok: false, error: READ_UNAVAILABLE })
      const raw: unknown = msg.target
      const target = raw === undefined ? null : readTargetOf(raw)
      if (target === undefined) return send(ws, { type: 'ack', requestId, ok: false, error: 'target must be { contractId, mode: apply | fill }' })
      if (target !== null && !Object.hasOwn(store.state.contracts, target.contractId)) return send(ws, { type: 'ack', requestId, ok: false, error: READ_TARGET_UNKNOWN })
      // a request for something else than the running read waits for the owner to ask again
      if (reading && !sameTarget(readingTarget, target)) return send(ws, { type: 'ack', requestId, ok: false, error: READ_BUSY })
      const outcome = await requestRead(target)
      return send(ws, outcome.error === undefined ? { type: 'ack', requestId, ok: true } : { type: 'ack', requestId, ok: false, error: outcome.error })
    }
    if (msg.type === 'freight.teach') {
      // allowed from LAN devices too (the review is often on the tablet): it only stores the tile's features
      const { readId, tile, size } = msg
      if (typeof readId !== 'string' || readId === '' || !Number.isInteger(tile) || tile < 0 || !Number.isInteger(size)) {
        return send(ws, { type: 'ack', requestId, ok: false, error: 'freight.teach needs readId, tile and size' })
      }
      if (!opts.onFreightTeach) return send(ws, { type: 'ack', requestId, ok: false, error: READ_UNAVAILABLE })
      const error = await opts.onFreightTeach(readId, tile, size).catch(() => 'THE SIZE COULD NOT BE SAVED')
      if (error === null) broadcastStatus()
      return send(ws, error === null ? { type: 'ack', requestId, ok: true } : { type: 'ack', requestId, ok: false, error })
    }
    if (msg.type === 'freight.forget') {
      // the owner's taught sizes shape every later read: only this PC may drop them
      if (!localSockets.has(ws)) return send(ws, { type: 'ack', requestId, ok: false, error: FORGET_LOCAL_ONLY })
      const size: unknown = msg.size
      if (size !== null && !Number.isInteger(size)) return send(ws, { type: 'ack', requestId, ok: false, error: 'freight.forget needs a size or null' })
      const ok = await (opts.onFreightForget?.(size as number | null) ?? Promise.resolve()).then(
        () => true,
        () => false
      )
      if (ok) broadcastStatus()
      return send(ws, ok ? { type: 'ack', requestId, ok: true } : { type: 'ack', requestId, ok: false, error: 'THE TAUGHT SIZES COULD NOT BE SAVED' })
    }
    if (msg.type === 'update.install') {
      // restarts the app on this PC, so a tablet may not; no ack caching: a repeat re-checks that an update is ready
      if (!localSockets.has(ws)) return send(ws, { type: 'ack', requestId, ok: false, error: UPDATE_LOCAL_ONLY })
      return send(ws, (await opts.onUpdateInstall?.()) ? { type: 'ack', requestId, ok: true } : { type: 'ack', requestId, ok: false, error: NO_UPDATE_READY })
    }
    if (msg.type === 'update.check') {
      // the update downloads to this PC and its RESTART is this PC's alone: a tablet may not start it either;
      // no ack caching, like update.install: a repeat asks the updater again
      if (!localSockets.has(ws)) return send(ws, { type: 'ack', requestId, ok: false, error: UPDATE_CHECK_LOCAL_ONLY })
      if (opts.onUpdateCheck?.()) return send(ws, { type: 'ack', requestId, ok: true })
      const state = opts.getUpdateStatus?.().state ?? 'disabled'
      return send(ws, { type: 'ack', requestId, ok: false, error: updateCheckRefusal(state) })
    }
    if (msg.type === 'telemetry.subscribe' || msg.type === 'telemetry.unsubscribe') {
      // per connection, so no ack caching: a repeat subscribes again and gets the current frame again
      if (msg.type === 'telemetry.unsubscribe') {
        dropSubscriber(ws)
        return send(ws, { type: 'ack', requestId, ok: true })
      }
      if (!opts.flight) return send(ws, { type: 'ack', requestId, ok: false, error: 'telemetry is unavailable' })
      dropSubscriber(ws)
      const fanout = createFanout({ send: (frame) => send(ws, { type: 'telemetry', frame }) })
      subscribers.set(ws, fanout)
      send(ws, { type: 'ack', requestId, ok: true })
      fanout.push(opts.flight.frame())
      return
    }
    if (msg.type === 'screen.view') {
      // per connection, so no ack caching: a screen that reconnects says it again
      return send(ws, screenView(ws, msg))
    }
    if (msg.type === 'device.forget') {
      // the PC's list: a tablet may not; no ack caching, forgetting twice finds nothing the second time
      if (!localSockets.has(ws)) return send(ws, { type: 'ack', requestId, ok: false, error: DEVICE_FORGET_LOCAL_ONLY })
      const id = (msg as { id: unknown }).id
      if (typeof id !== 'string' || !opts.devices?.forget(id)) return send(ws, { type: 'ack', requestId, ok: false, error: 'NO SUCH DEVICE' })
      send(ws, { type: 'ack', requestId, ok: true })
      return broadcastConnections()
    }
    if (msg.type === 'window.open') {
      // the window opens on this PC: a tablet may not; no ack caching, each press is a window
      if (!localSockets.has(ws)) return send(ws, { type: 'ack', requestId, ok: false, error: WINDOW_LOCAL_ONLY })
      if (!opts.onOpenWindow) return send(ws, { type: 'ack', requestId, ok: false, error: WINDOWS_UNAVAILABLE })
      try {
        opts.onOpenWindow()
      } catch (e) {
        return send(ws, { type: 'ack', requestId, ok: false, error: errorText(e) })
      }
      return send(ws, { type: 'ack', requestId, ok: true })
    }
    if (msg.type === 'flight.actionLog') {
      // read-only, any paired client
      return send(ws, { type: 'flight.actionLog', requestId, entries: opts.flight?.actionLog?.() ?? [] })
    }
    if (msg.type === 'flight.action') {
      // a repeated requestId (a client sending again) gets the first ack: one press reaches the gate once
      const cachedPress = acks.get(requestId)
      if (cachedPress) return send(ws, cachedPress)
      const ack = flightAction(ws, msg)
      acks.set(requestId, ack)
      if (acks.size > ACK_CACHE_SIZE) acks.delete(acks.keys().next().value as string)
      return send(ws, ack)
    }
    // the overlay window runs on this PC: a tablet may not drive it
    if (OVERLAY_MESSAGES.includes(msg.type) && (!localSockets.has(ws) || !opts.overlay)) {
      return send(ws, { type: 'ack', requestId, ok: false, error: OVERLAY_LOCAL_ONLY })
    }
    if (msg.type === 'settings.update' && isPlainObject(msg.patch) && !localSockets.has(ws)) {
      const error = localOnlyError(msg.patch)
      if (error !== null) return send(ws, { type: 'ack', requestId, ok: false, error })
    }
    const cached = acks.get(requestId)
    if (cached) {
      acks.delete(requestId)
      acks.set(requestId, cached)
      return send(ws, cached)
    }
    const inflight = pending.get(requestId)
    if (inflight) return send(ws, await inflight)
    const run = execute(msg)
    pending.set(requestId, run)
    const ack = await run
    pending.delete(requestId)
    acks.set(requestId, ack)
    if (acks.size > ACK_CACHE_SIZE) acks.delete(acks.keys().next().value as string)
    send(ws, ack)
    if (msg.type === 'settings.update' && ack.ok) {
      try {
        broadcast(snapshot())
      } catch {
        // a failed broadcast must not turn a successful ack into a second one
      }
    }
  }

  function onMessage(ws: WebSocket, raw: string): void {
    let msg: unknown
    try {
      msg = JSON.parse(raw)
    } catch {
      return
    }
    const m = msg as { type?: unknown; requestId?: unknown } | null
    if (!m || typeof m !== 'object' || typeof m.requestId !== 'string') return
    if (typeof m.type !== 'string' || !MESSAGE_TYPES.includes(m.type)) {
      return send(ws, { type: 'ack', requestId: m.requestId, ok: false, error: `unknown message type: ${String(m.type)}` })
    }
    handle(ws, msg as ClientMsg).catch(() => {})
  }

  /** GET /notices: the notices text, read fresh on every request (it changes with the app version). */
  function serveNotices(req: http.IncomingMessage, res: http.ServerResponse): void {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405, { Allow: 'GET, HEAD' }).end()
      return
    }
    if (!opts.readNotices) {
      res.writeHead(404).end()
      return
    }
    const headers = { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff' }
    opts.readNotices().then(
      (text) => {
        res.writeHead(200, { ...headers, 'Content-Length': Buffer.byteLength(text) })
        res.end(req.method === 'HEAD' ? undefined : text)
      },
      () => res.writeHead(500, { 'Content-Type': 'text/plain' }).end('NOTICES UNAVAILABLE')
    )
  }

  function serveStatic(req: http.IncomingMessage, url: URL, res: http.ServerResponse): void {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405, { Allow: 'GET, HEAD' }).end()
      return
    }
    let pathname: string
    try {
      pathname = decodeURIComponent(url.pathname)
    } catch {
      res.writeHead(400).end()
      return
    }
    if (pathname.includes('\0')) {
      res.writeHead(400).end()
      return
    }
    const root = path.resolve(opts.staticDir)
    let file = path.resolve(root, '.' + pathname)
    if (file !== root && !file.startsWith(root + path.sep)) {
      res.writeHead(403).end()
      return
    }
    if (!path.extname(pathname)) file = path.join(root, 'index.html')
    fs.stat(file, (err, st) => {
      if (err || !st.isFile()) {
        res.writeHead(404).end()
        return
      }
      res.writeHead(200, {
        'Content-Type': CONTENT_TYPES[path.extname(file).toLowerCase()] ?? 'application/octet-stream',
        'Content-Length': st.size,
        'X-Content-Type-Options': 'nosniff'
      })
      if (req.method === 'HEAD') return void res.end()
      fs.createReadStream(file)
        .on('error', () => res.destroy())
        .pipe(res)
    })
  }

  /** The pairing page (`error`: why the last try failed), never cached, with nothing but its own script allowed. */
  function servePairingPage(res: http.ServerResponse, status: number, error?: string, extra: http.OutgoingHttpHeaders = {}): void {
    const body = pairingPage(error)
    res.writeHead(status, {
      'Content-Type': 'text/html; charset=utf-8',
      'Content-Length': Buffer.byteLength(body),
      'Content-Security-Policy': PAIRING_PAGE_CSP,
      'Cache-Control': 'no-store',
      // not no-referrer: with it a browser posts the form with `Origin: null`, which the Origin check refuses
      'Referrer-Policy': 'same-origin',
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'DENY',
      ...extra
    })
    res.end(body)
  }

  /**
   * POST /pair from an unpaired LAN device: the six-digit code, through the attempt limits (src/main/pairing.ts).
   * The right code sets the long-lived pairing cookie (the token, as a `?token=` link does) and goes on to `/`.
   * Neither the code nor the token is ever logged or put into a response body.
   */
  function servePair(req: http.IncomingMessage, res: http.ServerResponse): void {
    const chunks: Buffer[] = []
    let size = 0
    let tooLarge = false
    req.on('data', (chunk: Buffer) => {
      if (tooLarge) return
      size += chunk.length
      if (size <= MAX_PAIR_BODY) return void chunks.push(chunk)
      tooLarge = true
      res.writeHead(413, { 'Content-Type': 'text/plain', Connection: 'close' }).end('Payload Too Large')
    })
    req.on('end', () => {
      if (tooLarge) return
      const submitted = new URLSearchParams(Buffer.concat(chunks).toString('utf8')).get('code') ?? ''
      const { token } = opts.settings().lan
      // no token (settings that could not be read): there is nothing to pair with
      const result = pairing.check(req.socket.remoteAddress ?? '', submitted, token ? currentCode() : '')
      if (result === 'limited') return servePairingPage(res, 429, TOO_MANY_TRIES, { 'Retry-After': '60' })
      if (result === 'wrong') return servePairingPage(res, 401, WRONG_CODE)
      res.writeHead(303, { Location: '/', 'Set-Cookie': pairingCookies(isSecure(req), token), 'Cache-Control': 'no-store' }).end()
      // a device paired with a saved code: the lockout notice is done (an unsaved one stays until ROTATE CODE)
      if (lockout && !memoryCode) {
        lockout = null
        broadcastStatus()
      }
    })
    req.on('error', () => res.destroy())
  }

  /** GET /ca.crt and GET /setup while HTTPS runs: public by nature, so served without pairing. */
  function serveTabletSetup(req: http.IncomingMessage, url: URL, res: http.ServerResponse, ca: Tls): void {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405, { Allow: 'GET, HEAD' }).end()
      return
    }
    const cert = url.pathname === '/ca.crt'
    // PEM: Android's and iOS's certificate installers take it as readily as DER, and it is readable text.
    // `?download` is the same file as a plain download: Android 11+ and Fire OS hand the certificate type to their
    // installer, which refuses CA certificates from a browser and may not keep the file
    const certType = url.searchParams.has('download') ? 'application/octet-stream' : 'application/x-x509-ca-cert'
    const body = cert ? ca.caPem : setupPage(req.headers.host!, ca.caName, ca.caFingerprint)
    const headers: http.OutgoingHttpHeaders = cert
      ? { 'Content-Type': certType, 'Content-Disposition': `attachment; filename="${CA_FILE_NAME}"` }
      : { 'Content-Type': 'text/html; charset=utf-8', 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'", 'Referrer-Policy': 'no-referrer' }
    res.writeHead(200, { ...headers, 'Content-Length': Buffer.byteLength(body), 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff' })
    res.end(req.method === 'HEAD' ? undefined : body)
  }

  function onRequest(req: http.IncomingMessage, res: http.ServerResponse): void {
    const url = safeUrl(req)
    if (!url) {
      res.writeHead(400, { 'Content-Type': 'text/plain' }).end('Bad Request')
      return
    }
    if (!hostAndOriginOk(req)) {
      res.writeHead(403, { 'Content-Type': 'text/plain' }).end('Forbidden')
      return
    }
    const ca = tlsInUse
    if (ca && (url.pathname === '/ca.crt' || url.pathname === '/setup')) return serveTabletSetup(req, url, res, ca)
    if (mustUpgrade(req)) {
      // the Host is one of this server's own addresses (checked above); a pairing token in the query goes along.
      // No HSTS: the LAN must keep working over HTTP when HTTPS is turned off or unavailable.
      res.writeHead(308, { Location: `https://${req.headers.host!}${url.pathname}${url.search}` }).end()
      return
    }
    const how = authorizedBy(req, url)
    if (url.pathname === '/pair' && req.method === 'POST') {
      // already paired (or this PC): nothing to check
      if (how) return void res.writeHead(303, { Location: '/' }).end()
      return servePair(req, res)
    }
    if (!how) {
      // the app's pages get the code form; anything else (assets, notices) stays a plain 401
      if ((req.method === 'GET' || req.method === 'HEAD') && !path.extname(url.pathname) && url.pathname !== '/notices') return servePairingPage(res, 401)
      res.writeHead(401, { 'Content-Type': 'text/plain' }).end('Unauthorized')
      return
    }
    // over HTTPS a device still holding the plain-HTTP cookie (paired before HTTPS) gets the HTTPS one instead
    const secure = isSecure(req)
    if (how === 'query' || (how === 'cookie' && secure && hasCookie(req, COOKIE_NAME))) {
      res.setHeader('Set-Cookie', pairingCookies(secure, opts.settings().lan.token))
    }
    if (url.pathname === '/notices') serveNotices(req, res)
    else if (url.pathname.startsWith('/holo/')) {
      if (opts.holo) opts.holo(req, res, url, isLoopback(req))
      else res.writeHead(404).end()
    } else serveStatic(req, url, res)
  }

  function onUpgrade(sockets: WebSocketServer, req: http.IncomingMessage, socket: stream.Duplex, head: Buffer): void {
    socket.on('error', () => {})
    const url = safeUrl(req)
    if (!url || url.pathname !== '/ws') {
      socket.destroy()
      return
    }
    sockets.handleUpgrade(req, socket, head, (ws) => {
      ws.on('error', () => {
        clients.delete(ws)
        dropSubscriber(ws)
        dropScreen(ws)
      })
      const reject = (code: number, reason: string): void => {
        ws.close(code, reason)
        setTimeout(() => ws.terminate(), 1000).unref()
      }
      if (!hostAndOriginOk(req)) return reject(4403, 'Forbidden')
      // a LAN page still open over plain HTTP gets nothing: reloading it goes to HTTPS
      if (mustUpgrade(req)) return reject(4403, 'HTTPS required')
      if (!authorizedBy(req, url)) return reject(4401, 'Unauthorized')
      clients.add(ws)
      if (isLoopback(req)) {
        localSockets.add(ws)
        const slot = windowSlotOf(url.searchParams.get('window'))
        if (slot !== null) windowSlots.set(ws, slot)
      }
      ws.on('close', () => {
        clients.delete(ws)
        dropSubscriber(ws)
        dropScreen(ws)
      })
      ws.on('message', (data) => onMessage(ws, data.toString()))
      send(ws, snapshot())
      send(ws, { type: 'session', local: localSockets.has(ws) })
      if (opts.view) send(ws, { type: 'view', view: opts.view.state })
      if (opts.overlay) send(ws, { type: 'overlay', overlay: opts.overlay.runtime() })
      if (opts.flight) send(ws, { type: 'flight', flight: opts.flight.view() })
      send(ws, connectionsFor(ws))
      sendStatus(ws)
    })
  }

  /** The CA for the next listener, or null with httpsState saying why not (off, or unavailable with a plain reason). */
  async function tlsForListen(): Promise<Tls | null> {
    const { lan } = opts.settings()
    if (!lan.enabled || !lan.https) {
      httpsState = { state: 'off', reason: null }
      return null
    }
    try {
      const open = opts.openTls
      if (!open) throw new TlsUnavailableError(HTTPS_NOT_SET_UP)
      tlsOpened ??= open().catch((e: unknown) => {
        tlsOpened = null // a later restart tries again
        throw e
      })
      const ca = await tlsOpened
      await ca.refresh()
      httpsState = { state: 'on', reason: null }
      return ca
    } catch (e) {
      // never the error's own text: it may carry a path with the Windows user name
      httpsState = { state: 'unavailable', reason: e instanceof TlsUnavailableError ? e.message : TLS_FAILED }
      return null
    }
  }

  /** Re-issues the server certificate when the addresses changed or expiry nears; new handshakes get it, open connections stay. */
  async function refreshTls(): Promise<void> {
    const ca = tlsInUse
    const server = secureServer
    if (!ca || !server) return
    try {
      if ((await ca.refresh()) && secureServer === server) server.setSecureContext(ca.credentials())
    } catch {
      // keep serving the current certificate; the next check tries again
    }
    // the advertised addresses change with the network: clients get them without waiting for another status
    if (secureServer === server && advertised() !== lastAdvertised) broadcastStatus()
  }

  async function listen(bind?: { host: string; port: number }): Promise<void> {
    const { lan } = opts.settings()
    const { host, port } = bind ?? { host: lan.enabled ? '0.0.0.0' : '127.0.0.1', port: opts.port ?? lan.port }
    let ca = await tlsForListen()
    const plain = http.createServer(onRequest)
    let secure: https.Server | null = null
    try {
      if (ca) secure = https.createServer(ca.credentials(), onRequest)
    } catch {
      // certificates Node refuses: the LAN stays on HTTP, never closed
      ca = null
      httpsState = { state: 'unavailable', reason: TLS_FAILED }
    }
    const sockets = new WebSocketServer({ noServer: true, maxPayload: MAX_PAYLOAD })
    for (const server of secure ? [plain, secure] : [plain]) {
      server.on('clientError', (_err, socket) => {
        if (socket.writable) socket.end('HTTP/1.1 400 Bad Request\r\n\r\n')
        else socket.destroy()
      })
      server.on('upgrade', (req, socket, head) => onUpgrade(sockets, req, socket, head))
    }
    // One port for both: a connection whose first byte starts a TLS handshake goes to the HTTPS server, any other
    // to the HTTP server. The byte is put back first, so the chosen server reads the stream from its start.
    const front = net.createServer((socket) => {
      rawSockets.add(socket)
      socket.on('close', () => rawSockets.delete(socket))
      socket.on('error', () => {})
      const idle = (): void => void socket.destroy()
      socket.setTimeout(FIRST_BYTE_TIMEOUT_MS)
      socket.once('timeout', idle)
      socket.once('data', (chunk) => {
        socket.setTimeout(0)
        socket.off('timeout', idle)
        socket.pause()
        socket.unshift(chunk)
        const target = chunk[0] === TLS_HANDSHAKE ? secure : plain
        if (!target) return void socket.destroy()
        target.emit('connection', socket)
        process.nextTick(() => socket.resume())
      })
    })
    const bindTo = (p: number, h: string): Promise<void> =>
      new Promise<void>((resolve, reject) => {
        front.once('error', reject)
        front.listen(p, h, () => {
          front.off('error', reject)
          resolve()
        })
      })
    let boundHost = host
    try {
      await bindTo(port, host)
      portError = null
    } catch (e) {
      // an explicit rebind (restart's way back) is not retried
      if (bind) throw e
      // A configured port in use, or reserved (Hyper-V, WSL2 and Docker reserve port ranges on Windows), never
      // stops BCA: it goes on loopback-only, on the port this PC's window already uses when there is one, else
      // on any free port (the window is opened on whichever port is bound)
      boundHost = '127.0.0.1'
      try {
        await bindTo(boundPort, boundHost)
      } catch {
        await bindTo(0, boundHost)
      }
      portError = lan.enabled ? portInUse(port) : null
    }
    // the inner servers never listen themselves: this starts their request-timeout tracking, as listen() would
    plain.emit('listening')
    secure?.emit('listening')
    boundPort = (front.address() as net.AddressInfo).port
    lastBind = { host: boundHost, port: boundPort }
    lanBound = boundHost !== '127.0.0.1'
    frontServer = front
    plainServer = plain
    secureServer = secure
    tlsInUse = ca
    wss = sockets
    if (ca) {
      tlsTimer = setInterval(() => void refreshTls(), opts.tlsCheckMs ?? TLS_CHECK_MS)
      tlsTimer.unref()
    }
  }

  async function shutdown(): Promise<void> {
    const front = frontServer
    const sockets = wss
    if (tlsTimer) clearInterval(tlsTimer)
    tlsTimer = null
    frontServer = null
    wss = null
    if (!front) return
    for (const ws of clients) ws.terminate()
    clients.clear()
    for (const ws of [...screenDevices.keys()]) leave(ws)
    screens.clear()
    for (const fanout of subscribers.values()) fanout.dispose()
    subscribers.clear()
    sockets?.close()
    // stops their request-timeout timers; the connections themselves are the front's sockets
    plainServer?.close()
    secureServer?.close()
    plainServer = null
    secureServer = null
    tlsInUse = null
    await new Promise<void>((resolve) => {
      front.close(() => resolve())
      for (const socket of rawSockets) socket.destroy()
    })
  }

  let unsubscribe: (() => void) | null = store.subscribe(() => broadcast(snapshot()))
  try {
    await listen()
  } catch (e) {
    unsubscribe()
    throw e
  }

  return {
    get port() {
      return boundPort
    },
    async close() {
      unsubscribe?.()
      unsubscribe = null
      if (cooldownTimer) clearTimeout(cooldownTimer)
      await shutdown()
    },
    async restart() {
      const previous = lastBind
      await shutdown()
      try {
        await listen()
      } catch (e) {
        await listen(previous).catch(() => {})
        throw e
      }
    },
    lanUrl,
    qrDataUrl: () => qrFor(pairingUrl()),
    broadcastStatus,
    broadcastView: () => {
      if (opts.view) broadcast({ type: 'view', view: opts.view.state })
    },
    broadcastOverlay: () => {
      if (opts.overlay) broadcast({ type: 'overlay', overlay: opts.overlay.runtime() })
    },
    flightChanged: () => {
      if (opts.flight) broadcast({ type: 'flight', flight: opts.flight.view() })
    },
    telemetryFrame: () => {
      if (!opts.flight) return
      const frame = opts.flight.frame()
      for (const fanout of subscribers.values()) fanout.push(frame)
    },
    telemetrySubscribers: () => subscribers.size,
    flightSound: (sound) => {
      for (const ws of mainSockets()) send(ws, { type: 'flight.sound', sound })
    },
    requestRead
  }
}
