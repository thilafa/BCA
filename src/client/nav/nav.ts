import { VIEW_IDS, isViewId, type ViewId } from '@shared/nav'
import type { FlightState } from '@shared/telemetry'
import { isReadQueueNotice, readingDescription } from '../components/readQueueLine'

export { VIEW_IDS, type ViewId }

export type HudContext = 'ship' | 'foot'

/** the modules on the home screen and in the menu; HUD's two entries are one view with a pinned context (`hudContext`) */
export const MODULES: { id: 'cargo' | 'hud'; label: string; views: { id: ViewId; label: string; hudContext?: HudContext }[] }[] = [
  {
    id: 'cargo',
    label: 'CARGO',
    views: [
      { id: 'cargo/manifest', label: 'MANIFEST' },
      { id: 'cargo/route', label: 'ROUTE' },
      { id: 'cargo/hold', label: 'HOLD' }
    ]
  },
  {
    id: 'hud',
    label: 'HUD',
    views: [
      { id: 'hud', label: 'SHIP', hudContext: 'ship' },
      { id: 'hud', label: 'ON FOOT', hudContext: 'foot' }
    ]
  }
]

/**
 * what one screen remembers about its own navigation; never shared with other screens. There is no start view: a
 * screen reopens its last module view (memory stored with an old `start` field loads without it)
 */
export interface NavMemory {
  current: ViewId | null
  hudContext: HudContext | null
  lastCargo: ViewId | null
  /** the last module view (a CARGO view or the HUD) this screen showed; Home, Settings and Connections never set it */
  lastModule: ViewId | null
}

const NAV_KEY = 'bca.nav.v1'

/** this device's browser storage; reading it can throw (private window, blocked site data) */
function defaultStorage(): Storage | null {
  try {
    return globalThis.localStorage ?? null
  } catch {
    return null
  }
}

function field<T>(v: unknown, ok: (v: unknown) => v is T): T | null {
  return ok(v) ? v : null
}

const isHudContext = (v: unknown): v is HudContext => v === 'ship' || v === 'foot'
const isCargoView = (v: unknown): v is ViewId => isViewId(v) && v.startsWith('cargo/')
/** a view of a module (CARGO's views, the HUD): Home, Settings and Connections are not */
export const isModuleView = (v: unknown): v is ViewId => isViewId(v) && (v === 'hud' || v.startsWith('cargo/'))

/** the stored memory; anything unreadable or unknown (a view removed by an update) comes back null */
export function loadNav(storage: Storage | null = defaultStorage()): NavMemory {
  let raw: unknown = null
  try {
    const text = storage?.getItem(NAV_KEY)
    raw = text ? JSON.parse(text) : null
  } catch {
    raw = null
  }
  const o = raw !== null && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {}
  return {
    current: field(o.current, isViewId),
    hudContext: field(o.hudContext, isHudContext),
    lastCargo: field(o.lastCargo, isCargoView),
    lastModule: field(o.lastModule, isModuleView)
  }
}

/** best effort: without storage the app still works, it just forgets */
export function saveNav(m: NavMemory, storage: Storage | null = defaultStorage()): void {
  try {
    storage?.setItem(NAV_KEY, JSON.stringify(m))
  } catch {
    // storage refused: keep going
  }
}

/**
 * the view a screen opens on (a reload included): the last module view it showed, even when Home, Settings or
 * Connections were shown since; else home (the first time). Home, Settings and Connections are never restored as the
 * last view. A memory stored before `lastModule` existed falls back to its `current` when that is a module view. The
 * HUD comes back with its pinned context (`hudContext`, kept as it is)
 */
export function initialView(m: NavMemory): ViewId {
  return m.lastModule ?? (isModuleView(m.current) ? m.current : null) ?? 'home'
}

const SCREEN_LABELS: Record<'home' | 'settings' | 'connections', string> = {
  home: 'HOME',
  settings: 'SETTINGS',
  connections: 'CONNECTIONS'
}

/** the label of the calibration screens, reached from Settings */
export const CALIBRATE_LABEL = 'SETTINGS › CALIBRATE'

/** the dim MODULE › VIEW label after the BCA key */
export function viewLabel(v: ViewId, hudContext: HudContext | null): string {
  if (v === 'hud') return `HUD › ${hudContext === 'foot' ? 'ON FOOT' : 'SHIP'}`
  if (v === 'home' || v === 'settings' || v === 'connections') return SCREEN_LABELS[v]
  const view = MODULES[0].views.find((x) => x.id === v)
  return `CARGO › ${view?.label ?? ''}`
}

export interface KeyLightInput {
  /** this screen reaches the PC */
  connected: boolean
  /** the game log is readable; null while not known yet */
  logOk: boolean | null
  /** state is not being saved */
  stateError: boolean
  telemetry: FlightState | null
  /** GAME TELEMETRY is turned on */
  telemetryOn: boolean
  updateReady: boolean
  /** startup warnings */
  warnings: number
  /** cargo is aboard off the grid */
  offGrid: boolean
}

/** the BCA key's status dot: red when something is broken, amber when something needs a look */
export function keyLight(input: KeyLightInput): 'ok' | 'attention' | 'down' {
  if (!input.connected || input.logOk === false || input.stateError) return 'down'
  if ((input.telemetryOn && input.telemetry !== 'connected') || input.updateReady || input.warnings > 0 || input.offGrid) return 'attention'
  return 'ok'
}

/**
 * the read queue's part of the key (owner ruling 2026-12-07), applied by the key itself as its line ticks: a notice
 * (READ QUEUE FULL, a failed capture, for the few seconds its chip says so) turns a green key amber, steady; while a
 * read is in progress the dot keeps its colour and blinks, and `reading` says what it reads (`Reading 1 of 3`)
 */
export function keyWithReadQueue(light: 'ok' | 'attention' | 'down', line: string | null): { light: 'ok' | 'attention' | 'down'; reading: string | null } {
  if (isReadQueueNotice(line)) return { light: light === 'ok' ? 'attention' : light, reading: null }
  return { light, reading: readingDescription(line) }
}
