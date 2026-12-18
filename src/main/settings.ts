import * as crypto from 'node:crypto'
import { hotkeyTaken, LOG_CONFIRM_MODES, OVERLAY_ACTIONS, type CaptureSettings, type LogConfirmMode, type OverlayAction, type OverlaySettings, type ReaderSettings } from '../shared/protocol'
import type { FlightSkin } from '../shared/telemetry'
import { isValidAccelerator, isValidCrop } from './capture/cropMath'
import { DEFAULT_COSTS, type CostSettings } from '../core/plan/travel'
import { isObject, quarantine, readIfExists, UnreadableFileError, writeFileAtomic, writeFileAtomicSync } from './persistence'

export interface Settings {
  logPath: string | null
  channel: string
  costs: CostSettings
  /**
   * `https`: tablets connect over HTTPS through BCA's local certificate authority (src/main/tls.ts). `token`: the
   * long pairing secret a paired device's cookie carries. `code`: the six digits a new device types once to get it.
   */
  lan: { enabled: boolean; port: number; token: string; code: string; https: boolean }
  capture: CaptureSettings
  reader: ReaderSettings
  /** auto-update from GitHub Releases; edit settings.json to turn it off */
  updates: { enabled: boolean }
  /** CONFIRM STOPS FROM THE GAME LOG: ASK (the stop card asks) or AUTOMATIC */
  logConfirm: LogConfirmMode
  /** first-run guide: `shown` is saved once the guide has opened by itself, so it never does again */
  guide: { shown: boolean }
  /** the in-game overlay: on/off, its hotkeys and its layout; this PC only */
  overlay: OverlaySettings
  /**
   * flight data: `telemetry` reads the game's local telemetry service, `allowActions` lets BCA send the owner's
   * presses to the game and `lanTelemetry` sends the HUD readings to second screens over HTTPS (all off by default;
   * this PC only); `skin` is the look of the FLIGHT tab and `sounds` FLIGHT
   * SOUNDS (on by default), shared by every device
   */
  flight: { telemetry: boolean; allowActions: boolean; lanTelemetry: boolean; skin: FlightSkin; sounds: boolean }
}

export const isLogConfirmMode = (v: unknown): v is LogConfirmMode => typeof v === 'string' && (LOG_CONFIRM_MODES as readonly string[]).includes(v)

export const DEFAULT_CAPTURE: Readonly<CaptureSettings> = Object.freeze({ displayId: null, crop: null, freightCrop: null, hotkey: 'Ctrl+Shift+F9', storeCaptures: true, autoAddClean: true, autoScanOnAccept: true, shutterSound: true })

export const DEFAULT_OVERLAY: Readonly<OverlaySettings> = Object.freeze({
  enabled: false,
  hotkeys: Object.freeze({ edit: 'F6', prev: 'F7', next: 'F8', hide: 'F9' }),
  bar: Object.freeze({ visible: true, x: 0.5, y: 0.012 }),
  card: Object.freeze({ visible: true, x: 0.86, y: 0.55, width: 0.22 }),
  opacity: 0.4,
  hologram: true
})

export const DEFAULT_READER: Readonly<ReaderSettings> = Object.freeze({ provider: 'claude', claudeModel: 'claude-opus-5-5', claudeWorkspaceId: null, openaiModel: null })

/** Static defaults; the LAN token and code are empty here and generated per install by createDefaultSettings. */
export const DEFAULT_SETTINGS: Readonly<Settings> = Object.freeze({
  logPath: null,
  channel: 'LIVE',
  costs: Object.freeze({ ...DEFAULT_COSTS }),
  lan: Object.freeze({ enabled: false, port: 4787, token: '', code: '', https: true }),
  capture: DEFAULT_CAPTURE,
  reader: DEFAULT_READER,
  updates: Object.freeze({ enabled: true }),
  logConfirm: 'ask',
  guide: Object.freeze({ shown: false }),
  overlay: DEFAULT_OVERLAY,
  flight: Object.freeze({ telemetry: false, allowActions: false, lanTelemetry: false, skin: 'keycaps' as const, sounds: true })
})

export const generateToken = (): string => crypto.randomBytes(18).toString('base64url')

/** A pairing code: six digits, 000000-999999, crypto-random. */
export const generateCode = (): string => String(crypto.randomInt(0, 1_000_000)).padStart(6, '0')
export const isValidCode = (v: unknown): v is string => typeof v === 'string' && /^\d{6}$/.test(v)

export function createDefaultSettings(): Settings {
  return {
    logPath: DEFAULT_SETTINGS.logPath,
    channel: DEFAULT_SETTINGS.channel,
    costs: { ...DEFAULT_SETTINGS.costs },
    lan: { ...DEFAULT_SETTINGS.lan, token: generateToken(), code: generateCode() },
    capture: { ...DEFAULT_CAPTURE },
    reader: { ...DEFAULT_READER },
    updates: { ...DEFAULT_SETTINGS.updates },
    logConfirm: DEFAULT_SETTINGS.logConfirm,
    guide: { ...DEFAULT_SETTINGS.guide },
    overlay: mergeOverlay(DEFAULT_OVERLAY, undefined),
    flight: { ...DEFAULT_SETTINGS.flight }
  }
}

/** Field by field: an invalid field falls back to `base`, so one bad value never discards the rest. */
function mergeCapture(base: CaptureSettings, over: unknown): CaptureSettings {
  if (!isObject(over)) return { ...base }
  return {
    displayId: over.displayId === null || typeof over.displayId === 'string' ? over.displayId : base.displayId,
    crop: over.crop === null ? null : isValidCrop(over.crop) ? { x: over.crop.x, y: over.crop.y, w: over.crop.w, h: over.crop.h } : base.crop,
    freightCrop:
      over.freightCrop === null
        ? null
        : isValidCrop(over.freightCrop)
          ? { x: over.freightCrop.x, y: over.freightCrop.y, w: over.freightCrop.w, h: over.freightCrop.h }
          : base.freightCrop,
    hotkey: isValidAccelerator(over.hotkey) ? over.hotkey : base.hotkey,
    storeCaptures: typeof over.storeCaptures === 'boolean' ? over.storeCaptures : base.storeCaptures,
    autoAddClean: typeof over.autoAddClean === 'boolean' ? over.autoAddClean : base.autoAddClean,
    autoScanOnAccept: typeof over.autoScanOnAccept === 'boolean' ? over.autoScanOnAccept : base.autoScanOnAccept,
    shutterSound: typeof over.shutterSound === 'boolean' ? over.shutterSound : base.shutterSound
  }
}

const CAPTURE_KEYS = ['displayId', 'crop', 'freightCrop', 'hotkey', 'storeCaptures', 'autoAddClean', 'autoScanOnAccept', 'shutterSound']

/** Returns `current` with the patch applied; throws when a given field is invalid. */
export function applyCapturePatch(current: CaptureSettings, patch: Record<string, unknown>): CaptureSettings {
  for (const k of Object.keys(patch)) if (!CAPTURE_KEYS.includes(k)) throw new Error(`unknown capture setting: ${k}`)
  if ('displayId' in patch && patch.displayId !== null && typeof patch.displayId !== 'string') throw new Error('capture.displayId must be a string or null')
  if ('crop' in patch && patch.crop !== null && !isValidCrop(patch.crop)) throw new Error('capture.crop must be null or a fraction rect with w,h > 0 inside the frame')
  if ('freightCrop' in patch && patch.freightCrop !== null && !isValidCrop(patch.freightCrop)) {
    throw new Error('capture.freightCrop must be null or a fraction rect with w,h > 0 inside the frame')
  }
  if ('hotkey' in patch && !isValidAccelerator(patch.hotkey)) throw new Error('capture.hotkey is not a valid accelerator')
  if ('storeCaptures' in patch && typeof patch.storeCaptures !== 'boolean') throw new Error('capture.storeCaptures must be a boolean')
  if ('autoAddClean' in patch && typeof patch.autoAddClean !== 'boolean') throw new Error('capture.autoAddClean must be a boolean')
  if ('autoScanOnAccept' in patch && typeof patch.autoScanOnAccept !== 'boolean') throw new Error('capture.autoScanOnAccept must be a boolean')
  if ('shutterSound' in patch && typeof patch.shutterSound !== 'boolean') throw new Error('capture.shutterSound must be a boolean')
  return mergeCapture(current, patch)
}

const OPACITY_MIN = 0.15
const CARD_WIDTH_MIN = 0.12
const CARD_WIDTH_MAX = 0.45

const isFiniteNumber = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)
/** a finite number clamped to [min, max], else `fallback` */
const fraction = (v: unknown, fallback: number, min = 0, max = 1): number => (isFiniteNumber(v) ? Math.min(max, Math.max(min, v)) : fallback)
const flag = (v: unknown, fallback: boolean): boolean => (typeof v === 'boolean' ? v : fallback)

/** Field by field: a missing or invalid field falls back to `base`, so an old settings.json gains the section. */
function mergeOverlay(base: OverlaySettings, over: unknown): OverlaySettings {
  const o = isObject(over) ? over : {}
  const hotkeys = isObject(o.hotkeys) ? o.hotkeys : {}
  const bar = isObject(o.bar) ? o.bar : {}
  const card = isObject(o.card) ? o.card : {}
  return {
    enabled: flag(o.enabled, base.enabled),
    hotkeys: Object.fromEntries(OVERLAY_ACTIONS.map((a) => [a, isValidAccelerator(hotkeys[a]) ? hotkeys[a] : base.hotkeys[a]])) as Record<OverlayAction, string>,
    bar: { visible: flag(bar.visible, base.bar.visible), x: fraction(bar.x, base.bar.x), y: fraction(bar.y, base.bar.y) },
    card: {
      visible: flag(card.visible, base.card.visible),
      x: fraction(card.x, base.card.x),
      y: fraction(card.y, base.card.y),
      width: fraction(card.width, base.card.width, CARD_WIDTH_MIN, CARD_WIDTH_MAX)
    },
    opacity: fraction(o.opacity, base.opacity, OPACITY_MIN, 1),
    hologram: flag(o.hologram, base.hologram)
  }
}

const OVERLAY_KEYS = ['enabled', 'hotkeys', 'bar', 'card', 'opacity', 'hologram']
const OVERLAY_PIECE_KEYS = { bar: ['visible', 'x', 'y'], card: ['visible', 'x', 'y', 'width'] } as const

/** Throws unless `value` is a boolean (when `kind` is 'boolean') or a finite number. */
function checkField(path: string, value: unknown, kind: 'boolean' | 'number'): void {
  if (kind === 'boolean' ? typeof value !== 'boolean' : !isFiniteNumber(value)) throw new Error(`${path} must be a ${kind === 'boolean' ? 'boolean' : 'finite number'}`)
}

/**
 * Throws hotkeyTaken unless the four overlay hotkeys and `captureHotkey` all differ, ignoring case. The ones just
 * chosen (`chosen`: overlay actions, or the capture hotkey) are checked last, so a clash names one of them when it is
 * one of the pair.
 */
export function checkHotkeyClash(hotkeys: Record<OverlayAction, string>, captureHotkey: string, chosen: { actions?: readonly OverlayAction[]; capture?: boolean } = {}): void {
  const picked = (a: OverlayAction): boolean => chosen.actions?.includes(a) ?? false
  const keys = [
    ...(chosen.capture ? [] : [captureHotkey]),
    ...OVERLAY_ACTIONS.filter((a) => !picked(a)).map((a) => hotkeys[a]),
    ...OVERLAY_ACTIONS.filter(picked).map((a) => hotkeys[a]),
    ...(chosen.capture ? [captureHotkey] : [])
  ]
  const used = new Set<string>()
  for (const key of keys) {
    if (used.has(key.toLowerCase())) throw new Error(hotkeyTaken(key))
    used.add(key.toLowerCase())
  }
}

/**
 * Returns `current` with the patch applied; throws when a given field is invalid. Numbers are clamped (opacity
 * 0.15-1, card width 0.12-0.45, positions 0-1). When the patch touches the hotkeys, turns the overlay on, or comes
 * with a new capture hotkey (`captureChanged`), the four hotkeys and `captureHotkey` must all differ (checkHotkeyClash);
 * a layout change or turning the overlay off always passes, even with a clash loaded from an old file.
 */
export function applyOverlayPatch(current: OverlaySettings, patch: unknown, captureHotkey: string, captureChanged = false): OverlaySettings {
  if (!isObject(patch)) throw new Error('overlay must be an object')
  for (const k of Object.keys(patch)) if (!OVERLAY_KEYS.includes(k)) throw new Error(`unknown overlay setting: ${k}`)
  if ('enabled' in patch) checkField('overlay.enabled', patch.enabled, 'boolean')
  if ('hologram' in patch) checkField('overlay.hologram', patch.hologram, 'boolean')
  if ('opacity' in patch) checkField('overlay.opacity', patch.opacity, 'number')
  const hotkeys = 'hotkeys' in patch ? patch.hotkeys : {}
  if (!isObject(hotkeys)) throw new Error('overlay.hotkeys must be an object')
  for (const [k, v] of Object.entries(hotkeys)) {
    if (!(OVERLAY_ACTIONS as readonly string[]).includes(k)) throw new Error(`unknown overlay hotkey: ${k}`)
    if (!isValidAccelerator(v)) throw new Error(`overlay.hotkeys.${k} is not a valid accelerator`)
  }
  for (const piece of ['bar', 'card'] as const) {
    if (!(piece in patch)) continue
    const p = patch[piece]
    if (!isObject(p)) throw new Error(`overlay.${piece} must be an object`)
    const keys: readonly string[] = OVERLAY_PIECE_KEYS[piece]
    for (const [k, v] of Object.entries(p)) {
      if (!keys.includes(k)) throw new Error(`unknown overlay.${piece} setting: ${k}`)
      checkField(`overlay.${piece}.${k}`, v, k === 'visible' ? 'boolean' : 'number')
    }
  }
  const next = mergeOverlay(current, patch)
  if ('hotkeys' in patch || patch.enabled === true || captureChanged) {
    checkHotkeyClash(next.hotkeys, captureHotkey, { actions: OVERLAY_ACTIONS.filter((a) => a in hotkeys), capture: captureChanged })
  }
  return next
}

function mergeFlight(base: Settings['flight'], over: unknown): Settings['flight'] {
  const o = isObject(over) ? over : {}
  return {
    telemetry: flag(o.telemetry, base.telemetry),
    allowActions: flag(o.allowActions, base.allowActions),
    lanTelemetry: flag(o.lanTelemetry, base.lanTelemetry),
    skin: isFlightSkin(o.skin) ? o.skin : base.skin,
    sounds: flag(o.sounds, base.sounds)
  }
}

const FLIGHT_SKINS: readonly FlightSkin[] = ['keycaps', 'tiles']
const isFlightSkin = (v: unknown): v is FlightSkin => typeof v === 'string' && (FLIGHT_SKINS as readonly string[]).includes(v)
const FLIGHT_KEYS = ['telemetry', 'allowActions', 'lanTelemetry', 'skin', 'sounds']

/** Returns `current` with the patch applied; throws when a given field is invalid. */
export function applyFlightPatch(current: Settings['flight'], patch: unknown): Settings['flight'] {
  if (!isObject(patch)) throw new Error('flight must be an object')
  for (const k of Object.keys(patch)) if (!FLIGHT_KEYS.includes(k)) throw new Error(`unknown flight setting: ${k}`)
  if ('telemetry' in patch) checkField('flight.telemetry', patch.telemetry, 'boolean')
  if ('allowActions' in patch) checkField('flight.allowActions', patch.allowActions, 'boolean')
  if ('lanTelemetry' in patch) checkField('flight.lanTelemetry', patch.lanTelemetry, 'boolean')
  if ('sounds' in patch) checkField('flight.sounds', patch.sounds, 'boolean')
  if ('skin' in patch && !isFlightSkin(patch.skin)) throw new Error('flight.skin must be keycaps or tiles')
  return mergeFlight(current, patch)
}

const PROVIDERS = ['claude', 'openai', 'ocr']
const MAX_MODEL_LENGTH = 100
const modelName = (v: unknown): string | null => (typeof v === 'string' && v.trim() !== '' && v.trim().length <= MAX_MODEL_LENGTH ? v.trim() : null)
/** a workspace id goes into a request header, so only id characters are taken */
const workspaceId = (v: unknown): string | null => (typeof v === 'string' && /^[A-Za-z0-9_-]{1,100}$/.test(v.trim()) ? v.trim() : null)

function mergeReader(base: ReaderSettings, over: unknown): ReaderSettings {
  if (!isObject(over)) return { ...base }
  return {
    provider: typeof over.provider === 'string' && PROVIDERS.includes(over.provider) ? (over.provider as ReaderSettings['provider']) : base.provider,
    claudeModel: modelName(over.claudeModel) ?? base.claudeModel,
    claudeWorkspaceId: over.claudeWorkspaceId === null ? null : (workspaceId(over.claudeWorkspaceId) ?? base.claudeWorkspaceId),
    openaiModel: over.openaiModel === null ? null : (modelName(over.openaiModel) ?? base.openaiModel)
  }
}

const READER_KEYS = ['provider', 'claudeModel', 'claudeWorkspaceId', 'openaiModel']

/** Returns `current` with the patch applied; throws when a given field is invalid. */
export function applyReaderPatch(current: ReaderSettings, patch: Record<string, unknown>): ReaderSettings {
  for (const k of Object.keys(patch)) if (!READER_KEYS.includes(k)) throw new Error(`unknown reader setting: ${k}`)
  if ('provider' in patch && !(typeof patch.provider === 'string' && PROVIDERS.includes(patch.provider))) throw new Error('reader.provider must be claude, openai or ocr')
  if ('claudeModel' in patch && modelName(patch.claudeModel) === null) throw new Error(`reader.claudeModel must be a non-empty string of at most ${MAX_MODEL_LENGTH} characters`)
  if ('openaiModel' in patch && patch.openaiModel !== null && modelName(patch.openaiModel) === null) throw new Error(`reader.openaiModel must be null or a non-empty string of at most ${MAX_MODEL_LENGTH} characters`)
  if ('claudeWorkspaceId' in patch && patch.claudeWorkspaceId !== null && workspaceId(patch.claudeWorkspaceId) === null)
    throw new Error('reader.claudeWorkspaceId must be null or at most 100 letters, digits, "_" or "-"')
  return mergeReader(current, patch)
}

function validValue(key: string, value: unknown): boolean {
  if (typeof value !== 'number') return true
  if (!Number.isFinite(value)) return false
  if (key === 'port') return Number.isInteger(value) && value >= 1 && value <= 65535
  if (key === 'nearFullPct' || key === 'nearEmptyPct') return value >= 0 && value <= 1
  return value >= 0
}

/**
 * Returns `current` with the patch's known cost fields applied; unknown keys are ignored.
 * Throws when a known field is not a finite number >= 0 (near-full/near-empty also <= 1).
 */
export function applyCostsPatch(current: CostSettings, patch: Record<string, unknown>): CostSettings {
  const out = { ...current }
  for (const key of Object.keys(current) as (keyof CostSettings)[]) {
    if (!(key in patch)) continue
    const value = patch[key]
    if (typeof value !== 'number' || !validValue(key, value)) {
      const range = key === 'nearFullPct' || key === 'nearEmptyPct' ? 'between 0 and 1' : '>= 0'
      throw new Error(`costs.${key} must be a finite number ${range}`)
    }
    out[key] = value
  }
  return out
}

/** Keeps only keys present in `defaults`, taking file values of the same primitive type. */
function mergeKnown<T extends object>(defaults: T, over: unknown): T {
  const out = { ...defaults } as Record<string, unknown>
  if (isObject(over)) {
    for (const key of Object.keys(defaults)) {
      const value = over[key]
      if (typeof value === typeof out[key] && validValue(key, value)) out[key] = value
    }
  }
  return out as T
}

function merge(raw: unknown): Settings {
  const base = createDefaultSettings()
  if (!isObject(raw)) return base
  const lan = mergeKnown(base.lan, raw.lan)
  if (lan.token === '') lan.token = base.lan.token
  if (!isValidCode(lan.code)) lan.code = base.lan.code
  return {
    logPath: typeof raw.logPath === 'string' ? raw.logPath : null,
    channel: typeof raw.channel === 'string' ? raw.channel : base.channel,
    costs: mergeKnown(base.costs, raw.costs),
    lan,
    capture: mergeCapture(base.capture, raw.capture),
    reader: mergeReader(base.reader, raw.reader),
    updates: mergeKnown(base.updates, raw.updates),
    logConfirm: isLogConfirmMode(raw.logConfirm) ? raw.logConfirm : base.logConfirm,
    guide: { shown: isObject(raw.guide) && raw.guide.shown === true },
    overlay: mergeOverlay(base.overlay, raw.overlay),
    flight: mergeFlight(base.flight, raw.flight)
  }
}

/**
 * Loads settings, merging the file over defaults. A missing file or one without a token or a pairing code gets a
 * new one, persisted at once (a file from before pairing codes keeps its token: paired devices stay paired);
 * unparseable content is moved aside as `.bad`. A file that cannot be read at all throws UnreadableFileError and
 * is left untouched (see openSettings).
 */
export function loadSettings(file: string): Settings {
  const text = readIfExists(file)
  const exists = text !== null
  let raw: unknown = undefined
  if (text !== null) {
    try {
      raw = JSON.parse(text)
    } catch {
      quarantine(file)
    }
  }
  if (exists && raw !== undefined && !isObject(raw)) quarantine(file)
  const settings = merge(raw)
  const hadToken = isObject(raw) && isObject(raw.lan) && typeof raw.lan.token === 'string' && raw.lan.token !== ''
  const hadCode = isObject(raw) && isObject(raw.lan) && isValidCode(raw.lan.code)
  if (!exists || !hadToken || !hadCode) {
    // Persist immediately so the generated token and code stay stable across loads.
    try {
      writeFileAtomicSync(file, JSON.stringify(settings))
    } catch {
      // read-only location: keep running with the in-memory settings
    }
  }
  return settings
}

export interface OpenedSettings {
  settings: Settings
  /** false when the file exists but could not be read: it must never be saved over */
  writable: boolean
  /** why the file is not writable, for the log and the user */
  error: string | null
}

/**
 * Settings for startup. An unreadable file is left untouched: defaults in memory, no LAN token or code (so no
 * device can pair with a secret that was never saved) and `writable` false.
 */
export function openSettings(file: string): OpenedSettings {
  try {
    return { settings: loadSettings(file), writable: true, error: null }
  } catch (e) {
    if (!(e instanceof UnreadableFileError)) throw e
    const defaults = createDefaultSettings()
    return { settings: { ...defaults, lan: { ...defaults.lan, token: '', code: '' } }, writable: false, error: `SETTINGS NOT SAVED: ${e.message}` }
  }
}

export function saveSettings(file: string, s: Settings): Promise<void> {
  return writeFileAtomic(file, JSON.stringify(s))
}
