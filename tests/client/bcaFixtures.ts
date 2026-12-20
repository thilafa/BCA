import { vi } from 'vitest'
import { fireEvent, screen, within } from '@testing-library/react'
import type { Location } from '@core/data/reference'
import type { AppState, Contract } from '@core/model/types'
import { withLocationColors } from '@core/model/locationColors'
import { emptyState } from '@core/model/types'
import type { CargoLine, PlanStop, PlanView } from '@core/plan/buildPlan'
import type { PlanDiff } from '@core/plan/diff'
import type { HoldBox, HoldView } from '@core/hold/types'
import type { OverlaySettings } from '@shared/protocol'
import type { HudFrame, ShipFrame } from '@shared/telemetry'
import type { BcaApi } from '../../src/client/BcaProvider'
import { objective } from '../builders'
import { setLocationColors } from '../../src/client/components/locationColors'
import type { ViewId } from '../../src/client/nav/nav'

const loc = (id: string, name: string, hasElevator = true): Location => ({
  id,
  name,
  system: 'stanton',
  pos: null,
  body: null,
  maxContainerSize: 32,
  hasElevator,
  isCity: false,
  isGateway: false,
  aliases: []
})

/** The overlay section of PublicSettings as a fresh install has it (src/main/settings.ts DEFAULT_OVERLAY). */
/** the FLIGHT settings of a PublicSettings: game telemetry and actions off, keycaps skin, sounds on */
export const FLIGHT_SETTINGS = { telemetry: false, allowActions: false, lanTelemetry: false, skin: 'keycaps' as const, sounds: true }

/** the actions part of a FlightView with actions off */
export const NO_FLIGHT_ACTIONS = { allowed: false, available: [], pending: [] }

export const OVERLAY_SETTINGS: OverlaySettings = {
  enabled: false,
  hotkeys: { edit: 'F6', prev: 'F7', next: 'F8', hide: 'F9' },
  bar: { visible: true, x: 0.5, y: 0.012 },
  card: { visible: true, x: 0.86, y: 0.55, width: 0.22 },
  opacity: 0.4,
  hologram: true
}

export const LOCATIONS: Location[] = [
  loc('seraphim', 'Seraphim Station'),
  loc('everus', 'Everus Harbor'),
  loc('everus-annex', 'Everus Harbor Annex', false),
  loc('tressler', 'Port Tressler')
]

export function contract(over: Partial<Contract> = {}): Contract {
  return {
    id: 'C1',
    title: 'CX-2291',
    status: 'active',
    origin: 'log',
    acceptedAt: '2026-11-26T10:00:00.000Z',
    reward: 210000,
    maxBoxSize: 16,
    objectives: [
      objective({
        id: 'C1:0',
        commodity: 'Agricium',
        scuTotal: 64,
        pickup: 'tressler',
        rawPickup: 'Port Tressler',
        destination: 'seraphim',
        rawDestination: 'Seraphim Station'
      })
    ],
    rawPickup: 'Port Tressler',
    provenance: {},
    conflicts: [],
    ...over
  }
}

export const line = (over: Partial<CargoLine> = {}): CargoLine => ({
  contractId: 'C1',
  objectiveId: 'C1:0',
  legId: null,
  commodity: 'Agricium',
  scu: 64,
  boxes: [16, 16, 16, 16],
  estimated: false,
  ...over
})

const stop = (locationId: string, over: Partial<PlanStop> = {}): PlanStop => ({
  locationId,
  picks: [],
  drops: [],
  loadAfter: 0,
  loadRange: { min: 0, max: 0 },
  mayNotFit: false,
  loadPct: 0,
  hasElevator: true,
  legGm: 1,
  flags: [],
  ...over
})

/**
 * A shipless hold view matching `stops`: box ids `${objectiveId}#k` (a pick line with a leg:
 * `${legId}#k`) numbered in the order the lines meet them; a drop takes the boxes picked earlier,
 * else boxes already aboard.
 */
export function holdViewOf(stops: PlanStop[]): HoldView {
  const boxSizes: Record<string, number[]> = {}
  const boxes: HoldBox[] = []
  const onboard = new Map<string, string[]>()
  const fresh = (l: CargoLine, size: number): string => {
    const owner = l.legId ?? l.objectiveId
    const sizes = (boxSizes[owner] ??= [])
    sizes.push(size)
    const id = `${owner}#${sizes.length - 1}`
    boxes.push({ id, size, objectiveId: l.objectiveId, contractId: l.contractId, destId: null, commodity: l.commodity })
    return id
  }
  const steps = stops.map((s, stopIndex) => {
    const unload = s.drops.flatMap((l) => {
      const queue = onboard.get(l.objectiveId) ?? []
      return l.boxes.map((size) => queue.shift() ?? fresh(l, size))
    })
    const load = s.picks.flatMap((l) => {
      const ids = l.boxes.map((size) => fresh(l, size))
      onboard.set(l.objectiveId, [...(onboard.get(l.objectiveId) ?? []), ...ids])
      return ids
    })
    return {
      stopIndex,
      placements: [],
      load,
      unload: unload.map((boxId, i) => ({ boxId, order: i + 1 })),
      offGrid: [],
      moveBack: [],
      unplaced: [],
      concessions: []
    }
  })
  return { hold: null, boxes, boxSizes, current: [], initial: { placements: [], offGrid: [], moveBack: [], unplaced: [], concessions: [] }, steps, warnings: [] }
}

export function planView(over: Partial<PlanView> = {}): PlanView {
  const stops = over.stops ?? [
    stop('tressler', { picks: [line()], loadAfter: 64, loadPct: 0.09 }),
    stop('seraphim', { drops: [line()], loadAfter: 0 })
  ]
  return {
    stops,
    nextStop: stops[0] ?? null,
    stopCount: 2,
    travelGm: 10,
    capacity: 696,
    offGridScu: 0,
    overflowForced: false,
    unfittable: [],
    unmatched: [],
    method: 'exact',
    hold: holdViewOf(stops),
    ...over
  }
}

export const diff = (over: Partial<PlanDiff> = {}): PlanDiff => ({
  stopCountDelta: 0,
  travelGmDelta: 0,
  reordered: false,
  changedLocations: [],
  ...over
})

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
  warnings: null,
  shields: { level: 0.82, faces: [1, 0.86, 1, 0.41] },
  hull: 0.87,
  masterMode: 'scm',
  quantum: { state: 'idle', spool: 0, calibration: 0, destination: null, etaSeconds: null },
  ...over
})

/** A fake telemetry store for BcaApi: `push` delivers a frame; `subscribes` / `unsubscribes` count the first / last holder, `holders` the open ones. */
export function fakeTelemetry(initial: HudFrame | null = null): BcaApi['telemetry'] & {
  push(frame: HudFrame | null): void
  subscribes: number
  unsubscribes: number
  holders: number
} {
  const listeners = new Set<(f: HudFrame | null) => void>()
  const store = {
    frame: initial,
    subscribes: 0,
    unsubscribes: 0,
    holders: 0,
    get telemetryFrame(): HudFrame | null {
      return store.frame
    },
    onTelemetry(fn: (f: HudFrame | null) => void): () => void {
      listeners.add(fn)
      return () => listeners.delete(fn)
    },
    subscribeTelemetry(): () => void {
      if (++store.holders === 1) store.subscribes++
      let released = false
      return () => {
        if (released) return
        released = true
        if (--store.holders === 0) store.unsubscribes++
      }
    },
    push(frame: HudFrame | null): void {
      store.frame = frame
      for (const l of listeners) l(frame)
    }
  }
  return store
}

export function bcaApi(over: Partial<BcaApi> = {}, state?: Partial<AppState>): BcaApi {
  const c = contract()
  const colored = withLocationColors({ ...emptyState(), contracts: { [c.id]: c }, ...state })
  // what the connection does when a snapshot arrives
  setLocationColors(colored.locationColors)
  return {
    connected: true,
    refused: null,
    state: colored,
    plan: planView(),
    settings: null,
    ships: [],
    locations: LOCATIONS,
    bodies: [],
    status: null,
    local: true,
    // the read on show waits alone, unless the test gives the queue
    reads: over.reads ?? (over.read ? [over.read] : []),
    read: null,
    ownRead: null,
    undoableRead: null,
    historyIndex: [],
    undoableArchive: false,
    reopenable: [],
    captures: 0,
    view: null,
    overlay: null,
    flight: null,
    connections: null,
    setScreenView: vi.fn(),
    openWindow: vi.fn().mockResolvedValue({ ok: true }),
    forgetDevice: vi.fn().mockResolvedValue({ ok: true }),
    readQueue: null,
    historyRun: vi.fn().mockResolvedValue(null),
    send: vi.fn().mockResolvedValue({ ok: true }),
    sendBatch: vi.fn().mockResolvedValue({ ok: true }),
    preview: vi.fn().mockResolvedValue({ plan: planView(), diff: diff() }),
    undo: vi.fn().mockResolvedValue(undefined),
    updateSettings: vi.fn().mockResolvedValue(undefined),
    resync: vi.fn().mockResolvedValue(undefined),
    readNow: vi.fn().mockResolvedValue({ ok: true }),
    teachFreight: vi.fn().mockResolvedValue(undefined),
    forgetFreight: vi.fn().mockResolvedValue(undefined),
    reportRead: vi.fn().mockResolvedValue({ ok: true }),
    openCapturesFolder: vi.fn().mockResolvedValue({ ok: true }),
    fixFirewall: vi.fn().mockResolvedValue({ ok: true }),
    installUpdate: vi.fn().mockResolvedValue({ ok: true }),
    checkForUpdate: vi.fn().mockResolvedValue({ ok: true }),
    capturePreview: vi.fn().mockResolvedValue('data:image/png;base64,AAAA'),
    setCamera: vi.fn().mockResolvedValue({ ok: true }),
    releaseHeld: vi.fn().mockResolvedValue({ ok: true }),
    reopenStop: vi.fn().mockResolvedValue({ ok: true }),
    overlayMode: vi.fn().mockResolvedValue({ ok: true }),
    overlayStep: vi.fn().mockResolvedValue({ ok: true }),
    flightAction: vi.fn().mockResolvedValue({ ok: true }),
    actionLog: vi.fn().mockResolvedValue([]),
    dismissRead: vi.fn(),
    showRead: vi.fn(),
    restoreRead: vi.fn(),
    contractDetailId: null,
    openContractDetail: vi.fn(),
    closeContractDetail: vi.fn(),
    telemetry: fakeTelemetry(),
    ...over
  }
}

/**
 * this screen's stored memory (src/client/nav/nav.ts) as if it last showed `view`: a CARGO view or the HUD is its last
 * module view and the app reopens there; Home, Settings or Connections are never reopened, so the app opens Home
 */
export function startAt(view: ViewId): void {
  const moduleView = view === 'hud' || view.startsWith('cargo/')
  localStorage.setItem('bca.nav.v1', JSON.stringify({ current: view, hudContext: null, lastCargo: null, lastModule: moduleView ? view : null }))
}

/** the open BCA menu */
export const menu = (): HTMLElement => screen.getByRole('dialog', { name: 'BCA menu' })

/** opens the BCA menu with the key on the current view */
export function openMenu(): void {
  fireEvent.click(screen.getByRole('button', { name: 'Open the BCA menu' }))
}

/** goes to a view through the BCA menu, by its entry's name (MANIFEST, ROUTE, HOLD, SHIP, ON FOOT, HOME, SETTINGS…) */
export function goTo(entry: string): void {
  openMenu()
  fireEvent.click(within(menu()).getByRole('button', { name: entry === 'HOME' ? /HOME/ : entry }))
}
