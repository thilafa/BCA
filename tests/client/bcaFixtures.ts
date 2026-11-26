import { vi } from 'vitest'
import type { Location } from '@core/data/reference'
import type { AppState, Contract } from '@core/model/types'
import { emptyState } from '@core/model/types'
import type { CargoLine, PlanStop, PlanView } from '@core/plan/buildPlan'
import type { PlanDiff } from '@core/plan/diff'
import type { BcaApi } from '../../src/client/BcaProvider'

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
      {
        id: 'C1:0',
        commodity: 'Agricium',
        rawCommodity: 'Agricium',
        scuTotal: 64,
        pickup: 'tressler',
        rawPickup: 'Port Tressler',
        destination: 'seraphim',
        rawDestination: 'Seraphim Station'
      }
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
  commodity: 'Agricium',
  scu: 64,
  boxes: [16, 16, 16, 16],
  ...over
})

const stop = (locationId: string, over: Partial<PlanStop> = {}): PlanStop => ({
  locationId,
  picks: [],
  drops: [],
  loadAfter: 0,
  loadPct: 0,
  hasElevator: true,
  legGm: 1,
  flags: [],
  ...over
})

export function planView(over: Partial<PlanView> = {}): PlanView {
  const stops = [
    stop('tressler', { picks: [line()], loadAfter: 64, loadPct: 0.09 }),
    stop('seraphim', { drops: [line()], loadAfter: 0 })
  ]
  return {
    stops,
    nextStop: stops[0] ?? null,
    stopCount: 2,
    travelGm: 10,
    capacity: 696,
    unfittable: [],
    unmatched: [],
    method: 'exact',
    hold: { hold: null, boxes: [], current: [], steps: [], warnings: [] },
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

export function bcaApi(over: Partial<BcaApi> = {}, state?: Partial<AppState>): BcaApi {
  const c = contract()
  return {
    connected: true,
    state: { ...emptyState(), contracts: { [c.id]: c }, ...state },
    plan: planView(),
    settings: null,
    ships: [],
    locations: LOCATIONS,
    status: null,
    send: vi.fn().mockResolvedValue({ ok: true }),
    sendBatch: vi.fn().mockResolvedValue({ ok: true }),
    preview: vi.fn().mockResolvedValue({ plan: planView(), diff: diff() }),
    undo: vi.fn().mockResolvedValue(undefined),
    updateSettings: vi.fn().mockResolvedValue(undefined),
    resync: vi.fn().mockResolvedValue(undefined),
    ...over
  }
}
