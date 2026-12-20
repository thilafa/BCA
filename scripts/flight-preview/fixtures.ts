// Fixtures of the dev-only FLIGHT preview (npm run preview:flight): the four frames the page can show and a fake
// BcaApi handed to the tab through a stand-in `useBca` (vite.config.mts aliases src/client/BcaProvider to this
// file). A browser-side copy of what tests/client/bcaFixtures.ts builds, without vitest.
import { createContext, createElement, useContext, type ReactNode } from 'react'
import type { Location } from '@core/data/reference'
import { withLocationColors } from '@core/model/locationColors'
import { emptyState } from '@core/model/types'
import type { PlanStop, PlanView } from '@core/plan/buildPlan'
import { DEFAULT_COSTS } from '@core/plan/travel'
import type { PublicSettings } from '@shared/protocol'
import { CONTROL_IDS, type ActorView, type ControlId, type FlightContext, type FlightSkin, type FlightState, type FlightView, type HudFrame, type LogFlightState, type ShipFrame } from '@shared/telemetry'
import type { BcaApi } from '../../src/client/BcaProvider'

export const FRAME_NAMES = ['full', 'live', 'none', 'changed'] as const
export type FrameName = (typeof FRAME_NAMES)[number]
/** which ship the speeds table knows the frame's ship as: `unknown` gives the dial no scale */
export const SHIP_NAMES = ['c2', 'gladius', 'unknown'] as const
export type ShipName = (typeof SHIP_NAMES)[number]
/** the master mode the frame reports; `inferred` reports none, so the dial infers it from the speed */
export const MODE_NAMES = ['scm', 'nav', 'inferred'] as const
export type ModeName = (typeof MODE_NAMES)[number]

/** what the query can change about the frame, beyond its name */
export interface FrameOptions {
  ship: ShipName
  /** `null`: the frame's own master mode (the LIVE frame has none) */
  mode: ModeName | null
  /** a speed in m/s in place of the frame's */
  speed: number | null
  /** actions allowed with every control available (as if the game listed them all); off: the setting off */
  actions: boolean
  /** controls drawn pending (an action in flight); implies `actions` */
  pending: ControlId[]
  /** `foot`: the frame is the on-foot actor (no ship section); a `none` frame stays null */
  context: FlightContext
}
export const DEFAULT_OPTIONS: FrameOptions = { ship: 'c2', mode: null, speed: null, actions: false, pending: [], context: 'ship' }

/** `pending=` as control ids; anything that is not one is dropped */
export function parsePending(value: string | null): ControlId[] {
  if (!value) return []
  return value.split(',').filter((id): id is ControlId => (CONTROL_IDS as readonly string[]).includes(id))
}

/** main's view of the actions the options ask for */
function actionsView(options: FrameOptions): FlightView['actions'] {
  const allowed = options.actions || options.pending.length > 0
  return { allowed, available: allowed ? [...CONTROL_IDS] : [], pending: allowed ? options.pending : [] }
}

/** A complete 5.0-shaped ship frame (every field the HUD reads is present), with `over` applied. */
export const shipFrame = (over: Partial<ShipFrame> = {}): ShipFrame => ({
  name: 'Ironclad Assault',
  className: 'DRAK_Ironclad',
  speed: 212.4,
  heading: 66.2,
  altitude: 1840.3,
  radarAltitude: 312.2,
  verticalSpeed: 4.21,
  g: 1.24,
  gMax: 2.08,
  hydrogen: 0.62,
  quantumFuel: 0.21,
  boost: { engaged: false, reserves: 0.95 },
  landed: false,
  gear: 'retracted',
  vtol: 'retracted',
  doorsOpen: false,
  doorsLocked: true,
  lights: false,
  power: { all: true, shields: true, thrusters: true, weapons: true },
  assists: { decoupled: false, gSafe: true, proximity: true, esp: true },
  warnings: { pwr: 'nominal', wpn: 'nominal', thr: 'nominal', shld: 'nominal', cool: 'minor', qdrv: 'off', radr: 'nominal', prox: 'nominal', hit: 'major', misl: 'off' },
  shields: { level: 0.82, faces: [1, 0.86, 1, 0.41] },
  hull: 0.87,
  masterMode: 'scm',
  quantum: { state: 'idle', spool: 0, calibration: 0, destination: 'Everus Harbor', etaSeconds: null },
  ...over
})

const seated: ActorView = {
  locomotion: 'seated',
  health: 1,
  oxygen: 0.98,
  hunger: 0.8,
  thirst: 0.7,
  bodyTemperature: 36.6,
  heartRate: 72,
  intoxication: 0,
  wallet: 184_200,
  crimeStat: 0,
  outside: { temperature: -41, radiation: 0, breathable: false, gravity: 0, pressure: 0 },
  jurisdiction: 'Crusader',
  place: null,
  crewRole: 'pilot',
  armistice: false
}

/** A complete on-foot actor: the prototype's ON FOOT demo values (5.0-shaped, so crimeStat is 0, not null). */
export const ON_FOOT: ActorView = {
  locomotion: 'onFoot',
  health: 0.92,
  oxygen: 1,
  hunger: 0.71,
  thirst: 0.24,
  bodyTemperature: 36.8,
  heartRate: 78,
  intoxication: 0,
  wallet: 1_284_500,
  crimeStat: 0,
  outside: { temperature: 22, radiation: 0, breathable: true, gravity: 1, pressure: 1 },
  jurisdiction: 'Hurston Dynamics',
  place: 'Lorville',
  crewRole: null,
  armistice: true
}

/** ON_FOOT as LIVE 4.10 sends it: vitals, but no crime stat, jurisdiction or armistice (those come from the log). */
const ON_FOOT_LIVE: ActorView = { ...ON_FOOT, crimeStat: null, jurisdiction: null, armistice: null }

/** The log's say on foot on LIVE, so its fallbacks show: armistice, the jurisdiction and a CrimeStat increase (WANTED). */
const LIVE_FOOT_LOG: Pick<LogFlightState, 'armistice' | 'jurisdiction' | 'crimeStatRaisedAt'> = {
  armistice: true,
  jurisdiction: 'Hurston Dynamics',
  crimeStatRaisedAt: '2026-12-05T18:42:10.000Z'
}

/** What LIVE 4.10 does not send: the 5.0 sections. */
const LIVE_MISSING: Partial<ShipFrame> = { shields: null, hull: null, masterMode: null, quantum: null }
/** The vehicle instruments, as a frame whose instrument bytes the schema could not read leaves them. */
const INSTRUMENTS_MISSING: Partial<ShipFrame> = { speed: null, heading: null, altitude: null, radarAltitude: null, verticalSpeed: null, g: null, gMax: null, hydrogen: null, quantumFuel: null, boost: null }

/** `full`: 5.0, every field; `live`: a LIVE vehicle; `none`: telemetry waiting; `changed`: instruments nulled, status schema-mismatch. */
export const FRAMES: Record<FrameName, HudFrame | null> = {
  full: { ship: shipFrame(), actor: seated },
  live: { ship: shipFrame(LIVE_MISSING), actor: seated },
  none: null,
  changed: { ship: shipFrame(INSTRUMENTS_MISSING), actor: seated }
}

/** The preview's ships in the speeds table: the C2 Hercules and Gladius rows of data/reference/ship-speeds.json. */
export const C2_SPEEDS: FlightView['speeds'] = { className: 'CRUS_Starlifter_C2', name: 'C2 Hercules Starlifter', scm: 160, boost: 320, max: 950 }
export const GLADIUS_SPEEDS: FlightView['speeds'] = { className: 'AEGS_Gladius', name: 'Gladius', scm: 226, boost: 520, max: 1193 }
const SPEEDS: Record<ShipName, FlightView['speeds']> = { c2: C2_SPEEDS, gladius: GLADIUS_SPEEDS, unknown: null }

/**
 * The named frame with the options applied: on foot, the on-foot actor (LIVE-shaped on `live`) and no ship; else to
 * its ship the chosen ship's name and class, the reported mode, the speed.
 */
export function frameWith(name: FrameName, options: FrameOptions): HudFrame | null {
  const frame = FRAMES[name]
  if (frame !== null && options.context === 'foot') return { ship: null, actor: name === 'live' ? ON_FOOT_LIVE : ON_FOOT }
  if (frame === null || frame.ship === null) return frame
  const speeds = SPEEDS[options.ship]
  const ship: ShipFrame = {
    ...frame.ship,
    ...(speeds ? { className: speeds.className, name: speeds.name } : {}),
    ...(options.mode !== null ? { masterMode: options.mode === 'inferred' ? null : options.mode } : {}),
    ...(options.speed !== null ? { speed: options.speed } : {})
  }
  return { ...frame, ship }
}

const STATUS: Record<FrameName, FlightView['telemetry']> = {
  full: { state: 'connected', port: 2942, build: '5.0.203.46557', changed: [], error: null },
  live: { state: 'connected', port: 2942, build: '4.10.201.48085', changed: [], error: null },
  none: { state: 'waiting', port: 2942, build: null, changed: [], error: null },
  changed: { state: 'schema-mismatch', port: 2942, build: '5.0.203.46557', changed: ['VehicleState'], error: null }
}

/** A telemetry store that holds one frame; `push` delivers another. */
export function fakeTelemetry(initial: HudFrame | null): BcaApi['telemetry'] & { push(frame: HudFrame | null): void } {
  const listeners = new Set<(f: HudFrame | null) => void>()
  let frame = initial
  return {
    get telemetryFrame() {
      return frame
    },
    onTelemetry(fn) {
      listeners.add(fn)
      return () => listeners.delete(fn)
    },
    subscribeTelemetry: () => () => {},
    push(next) {
      frame = next
      for (const l of listeners) l(next)
    }
  }
}

const loc = (id: string, name: string): Location => ({ id, name, system: 'stanton', pos: null, body: null, maxContainerSize: 32, hasElevator: true, isCity: false, isGateway: false, aliases: [] })
const LOCATIONS: Location[] = [loc('seraphim', 'Seraphim Station'), loc('tressler', 'Port Tressler')]

const stop = (locationId: string): PlanStop => ({ locationId, picks: [], drops: [], loadAfter: 0, loadRange: { min: 0, max: 0 }, mayNotFit: false, loadPct: 0, hasElevator: true, legGm: 1, flags: [] })

/** A two-stop plan whose next stop is Port Tressler; the hold is empty (the FLIGHT tab reads only nextStop). */
function planView(): PlanView {
  const stops = [stop('tressler'), stop('seraphim')]
  return {
    stops,
    nextStop: stops[0]!,
    stopCount: 2,
    travelGm: 10,
    capacity: 696,
    offGridScu: 0,
    overflowForced: false,
    unfittable: [],
    unmatched: [],
    method: 'exact',
    hold: { hold: null, boxes: [], boxSizes: {}, current: [], initial: { placements: [], offGrid: [], moveBack: [], unplaced: [], concessions: [] }, steps: [], warnings: [] }
  }
}

function settings(skin: FlightSkin, allowActions: boolean): PublicSettings {
  return {
    logPath: 'C:/Program Files/Roberts Space Industries/StarCitizen/LIVE/Game.log',
    channel: 'LIVE',
    costs: { ...DEFAULT_COSTS },
    lanEnabled: false,
    lanHttps: true,
    lanPort: 4787,
    capture: { displayId: null, crop: null, freightCrop: null, hotkey: 'Ctrl+Shift+F9', storeCaptures: true, autoAddClean: true, autoScanOnAccept: true, shutterSound: true },
    reader: { provider: 'claude', claudeModel: 'claude-opus-5-5', claudeWorkspaceIdSet: false, openaiModel: null },
    logConfirm: 'ask',
    guideShown: true,
    overlay: { enabled: false, hotkeys: { edit: 'F6', prev: 'F7', next: 'F8', hide: 'F9' }, bar: { visible: true, x: 0.5, y: 0.012 }, card: { visible: true, x: 0.86, y: 0.55, width: 0.22 }, opacity: 0.4, hologram: true },
    flight: { telemetry: true, allowActions, lanTelemetry: false, skin, sounds: true }
  }
}

/** A press with actions on: accepted and dropped, so the ring and flash show; the preview sends nothing anywhere. */
const acceptPress: BcaApi['flightAction'] = () => Promise.resolve({ ok: true })

/** The preview never sends anything: an action called here is a bug in the tab. */
const notInPreview = ((): never => {
  throw new Error('the FLIGHT preview sends no command')
}) as never

/** the preview's BcaApi, whose telemetry store can be fed another frame */
export type PreviewApi = BcaApi & { telemetry: ReturnType<typeof fakeTelemetry> }

/**
 * The BcaApi the preview serves: the frame's telemetry and status (with `options` applied), the skin, a plan with a
 * next stop, the log's ship class (and on foot on `live` its armistice, jurisdiction and CrimeStat increase) and the
 * chosen ship's speeds (none for `unknown`).
 */
export function previewApi(skin: FlightSkin, frame: FrameName, options: FrameOptions = DEFAULT_OPTIONS): PreviewApi {
  const state: FlightState = STATUS[frame].state
  const actions = actionsView(options)
  return {
    connected: true,
    refused: null,
    state: withLocationColors(emptyState()),
    plan: planView(),
    settings: settings(skin, actions.allowed),
    ships: [],
    locations: LOCATIONS,
    bodies: [],
    status: null,
    local: true,
    read: null,
    reads: [],
    ownRead: null,
    undoableRead: null,
    historyIndex: [],
    undoableArchive: false,
    reopenable: [],
    captures: 0,
    view: null,
    overlay: null,
    readQueue: null,
    connections: null,
    flight: {
      telemetry: { ...STATUS[frame], state },
      passphrase: { source: 'profile', profileMiss: null, unreadable: false },
      log: {
        armistice: null,
        jurisdiction: null,
        monitored: null,
        shipClass: 'DRAK_Ironclad',
        quantum: { destination: null, calibrating: false, arrivedAt: null },
        hangarGrantedAt: null,
        crimeStatRaisedAt: null,
        ...(frame === 'live' && options.context === 'foot' ? LIVE_FOOT_LOG : {})
      },
      speeds: SPEEDS[options.ship],
      actions
    },
    historyRun: notInPreview,
    send: notInPreview,
    sendBatch: notInPreview,
    preview: notInPreview,
    undo: notInPreview,
    updateSettings: notInPreview,
    resync: notInPreview,
    readNow: notInPreview,
    teachFreight: notInPreview,
    forgetFreight: notInPreview,
    installUpdate: notInPreview,
    checkForUpdate: notInPreview,
    capturePreview: notInPreview,
    setCamera: notInPreview,
    releaseHeld: notInPreview,
    reopenStop: notInPreview,
    overlayMode: notInPreview,
    overlayStep: notInPreview,
    flightAction: actions.allowed ? acceptPress : notInPreview,
    actionLog: notInPreview,
    setScreenView: () => {},
    openWindow: notInPreview,
    forgetDevice: notInPreview,
    reportRead: notInPreview,
    openCapturesFolder: notInPreview,
    fixFirewall: notInPreview,
    dismissRead: notInPreview,
    showRead: notInPreview,
    restoreRead: notInPreview,
    contractDetailId: null,
    openContractDetail: notInPreview,
    closeContractDetail: notInPreview,
    telemetry: fakeTelemetry(frameWith(frame, options))
  }
}

// ---- the stand-in for src/client/BcaProvider (see vite.config.mts) ----

const PreviewApi = createContext<BcaApi | null>(null)
export const PreviewApiProvider = PreviewApi.Provider

/** the api the app preview's `<BcaProvider>` serves; app.tsx sets it before rendering `<App />` */
let appApi: BcaApi | null = null
export function setAppApi(api: BcaApi): void {
  appApi = api
}

/** The stand-in for the real provider, which `<App />` mounts (app.html): serves the api set by `setAppApi`. */
export function BcaProvider({ children }: { children: ReactNode }): React.JSX.Element {
  if (!appApi) throw new Error('setAppApi before rendering <App />')
  return createElement(PreviewApi.Provider, { value: appApi }, children)
}

/** What the tab's components get for `useBca()` in the preview. */
export function useBca(): BcaApi {
  const api = useContext(PreviewApi)
  if (!api) throw new Error('useBca must be used inside <PreviewApiProvider>')
  return api
}
