// Fixtures of the whole-app preview (app.html): a cargo run planned by core's own buildPlan over the reference
// data (so Home, the CARGO strip and the cargo views show real stops), the Connections list, and the BcaApi the
// whole Shell reads. Builds on the FLIGHT preview's previewApi; browser-only, never part of the production build.
import type { Commodity, ReferenceData, Ship } from '@core/data/reference'
import { normalizeLocationCodes, normalizeLocations, normalizeQtDefaults } from '@core/data/reference'
import { normalizeShipSpeeds, shipSpeedsByClass } from '@core/data/shipSpeeds'
import type { Body } from '@core/data/bodies'
import { singleLeg } from '@core/model/legs'
import { withLocationColors } from '@core/model/locationColors'
import { emptyState, type AppState, type ArchivedRun, type Contract, type Objective } from '@core/model/types'
import { buildPlan } from '@core/plan/buildPlan'
import { DEFAULT_COSTS } from '@core/plan/travel'
import type { ScreenInfo } from '@shared/protocol'
import type { ViewId } from '@shared/nav'
import locationsJson from '../../data/reference/locations.json'
import shipsJson from '../../data/reference/ships.json'
import commoditiesJson from '../../data/reference/commodities.json'
import bodiesJson from '../../data/reference/bodies.json'
import gridsJson from '../../data/reference/cargo-grids.json'
import facesJson from '../../data/reference/grid-faces.json'
import codesJson from '../../data/reference/location-codes.json'
import qtJson from '../../data/reference/qt-defaults.json'
import speedsJson from '../../data/reference/ship-speeds.json'
import type { BcaApi } from '../../src/client/BcaProvider'
import { previewApi, type FrameName, type FrameOptions } from './fixtures'

/** what src/core/data/load.ts builds from data/reference, from the same files imported by Vite */
function reference(): ReferenceData {
  const locations = normalizeLocations(locationsJson.locations)
  const locationById = new Map(locations.map((l) => [l.id, l]))
  return {
    locations,
    ships: (shipsJson.ships as Ship[]).map((s) => ({ name: s.name, scu: s.scu, containerSizes: s.containerSizes ?? [] })),
    commodities: (commoditiesJson.commodities as Commodity[]).map((c) => ({ name: c.name, code: c.code })),
    bodies: bodiesJson.bodies as unknown as Body[],
    locationById,
    holdData: { grids: gridsJson, faces: facesJson },
    locationCodes: normalizeLocationCodes(codesJson, locationById),
    qtDefaults: normalizeQtDefaults(qtJson),
    shipSpeeds: shipSpeedsByClass(normalizeShipSpeeds(speedsJson))
  }
}

const SHIP = 'Crusader C2 Hercules Starlifter'

/** one finished run, so the app is past its first run (Home shows no SET UP) */
const PAST_RUN: ArchivedRun = {
  id: 'R1',
  startedAt: '2026-12-05T18:00:00.000Z',
  endedAt: '2026-12-05T20:10:00.000Z',
  stops: [],
  contracts: [],
  totals: { earned: 412000, earnedEstimated: 0, scu: 192, boxes: 12, ms: 7_800_000, gm: 41, stops: 3, contracts: 2 },
  systems: ['stanton']
}

/** two active contracts out of Port Tressler, one to Seraphim Station and one to Everus Harbor; `firstRun`: no past run */
function cargoState(ref: ReferenceData, firstRun: boolean): AppState {
  const id = (name: string): string => {
    const l = ref.locations.find((x) => x.name === name)
    if (!l) throw new Error(`no location named ${name}`)
    return l.id
  }
  const objective = (oid: string, commodity: string, scu: number, from: string, to: string): Objective => ({
    id: oid,
    commodity,
    rawCommodity: commodity,
    scuTotal: scu,
    pickups: [singleLeg(oid, id(from), from, scu)],
    destination: id(to),
    rawDestination: to
  })
  const contract = (cid: string, title: string, reward: number, objectives: Objective[]): Contract => ({
    id: cid,
    title,
    status: 'active',
    origin: 'log',
    acceptedAt: '2026-12-06T10:00:00.000Z',
    reward,
    maxBoxSize: 16,
    objectives,
    rawPickup: 'Port Tressler',
    provenance: {},
    conflicts: []
  })
  return withLocationColors({
    ...emptyState(),
    shipName: SHIP,
    currentLocation: id('Port Tressler'),
    history: firstRun ? [] : [PAST_RUN],
    contracts: {
      C1: contract('C1', 'CX-2291', 210000, [objective('C1:0', 'Agricium', 64, 'Port Tressler', 'Seraphim Station')]),
      C2: contract('C2', 'HX-1180', 148500, [objective('C2:0', 'Titanium', 96, 'Port Tressler', 'Everus Harbor')])
    }
  })
}

/**
 * the Connections list: the PC (the main window and a second one on the HUD), a tablet on the Route, and a phone
 * paired but away (the mockup's dimmed PHONE row), last seen two hours ago on the HUD
 */
function connections(local: boolean, view: ViewId): NonNullable<BcaApi['connections']> {
  const screens: ScreenInfo[] = [
    { id: 'w1', host: true, kind: 'window', slot: 1, view: local ? view : 'cargo/manifest', hud: null, you: local },
    { id: 'w2', host: true, kind: 'window', slot: 2, view: 'hud', hud: 'ship', you: false },
    { id: 't1', host: false, kind: 'tablet', slot: null, view: local ? 'cargo/route' : view, hud: null, you: !local }
  ]
  return { hostName: 'ARTEMIS-PC', screens, away: [{ id: 'p1', kind: 'phone', view: 'hud', hud: 'ship', lastSeen: new Date(Date.now() - 2 * 3600_000).toISOString() }] }
}

const resolved = <T>(value: T) => () => Promise.resolve(value)

/**
 * The whole app's BcaApi: the FLIGHT preview's (telemetry, settings, flight view) with a planned cargo run, the
 * Connections list, `local` as asked, and harmless answers for whatever a view calls on its own; NEW WINDOW and a
 * capture are accepted and go nowhere. `firstRun`: no past run yet, so Home shows SET UP on the PC.
 */
export function appApi(local: boolean, view: ViewId, frame: FrameName, options: FrameOptions, firstRun = false): BcaApi {
  const base = previewApi('keycaps', frame, options)
  const ref = reference()
  const state = cargoState(ref, firstRun)
  const plan = buildPlan(state, ref, DEFAULT_COSTS)
  const ok = resolved({ ok: true })
  return {
    ...base,
    state,
    plan,
    locations: ref.locations,
    bodies: ref.bodies,
    local,
    connections: connections(local, view),
    status: {
      log: { connected: true, path: base.settings!.logPath },
      warnings: [],
      stateError: null,
      update: { state: 'none', version: null, error: null }
    } as unknown as BcaApi['status'],
    send: ok,
    sendBatch: ok,
    undo: resolved(undefined),
    updateSettings: resolved(undefined),
    resync: resolved(undefined),
    readNow: () => new Promise(() => {}),
    setCamera: ok,
    releaseHeld: ok,
    actionLog: resolved([]),
    openWindow: ok,
    forgetDevice: ok,
    historyRun: resolved(null),
    capturePreview: () => new Promise(() => {}),
    dismissRead: () => {},
    restoreRead: () => {},
    openContractDetail: () => {},
    closeContractDetail: () => {}
  } as BcaApi
}
