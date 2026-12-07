import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { loadReferenceData } from '@core/data/load'
import type { Location, ReferenceData, Ship } from '@core/data/reference'
import type { BoxPlacement } from '@core/hold/types'
import { applyCommand, type Command } from '@core/model/commands'
import { Store } from '@core/model/store'
import { emptyState, type AppState, type Contract, type Objective, type PickupLeg } from '@core/model/types'
import { buildPlan, type PlanView } from '@core/plan/buildPlan'
import { DEFAULT_COSTS } from '@core/plan/travel'
import { allChecked, stopCompleteCommands } from '../../../src/client/components/hold/holdModel'
import { stopSides } from '../../../src/client/components/route/routeModel'
import { objective } from '../../builders'

const NOW = '2026-11-26T10:00:00.000Z'
const leg = (id: string, location: string | null, rawLocation: string | null = location): PickupLeg => ({ id, location, rawLocation, scu: null, source: 'log' })
const contract = (id: string, objectives: Objective[], acceptedAt = '2026-11-26T10:00:00Z'): Contract => ({
  id, title: id, status: 'active', origin: 'user', acceptedAt, reward: null, maxBoxSize: null, objectives, provenance: {}, conflicts: []
})

/** picks of `objectiveId` along the plan: [leg id, SCU, estimated] in stop order */
const picksOf = (plan: PlanView, objectiveId: string): [string | null, number, boolean][] =>
  plan.stops.flatMap((s) => s.picks.filter((l) => l.objectiveId === objectiveId).map((l): [string | null, number, boolean] => [l.legId, l.scu, l.estimated]))

// ---- the owner's example, on a line of synthetic locations ----
const GM = 1e9
const loc = (id: string, x: number): Location => ({
  id, name: id, system: 'stanton', pos: { x: x * GM, y: 0, z: 0 }, body: null, maxContainerSize: 32,
  hasElevator: true, isCity: false, isGateway: false, aliases: []
})
const lineLocations = [loc('A', 0), loc('B', 1), loc('E', 1.5), loc('C', 2), loc('D', 3)]
const lineShips: Ship[] = [{ name: 'C2', scu: 696, containerSizes: [1, 2, 4, 8, 16, 24, 32] }]
const line: ReferenceData = {
  locations: lineLocations, ships: lineShips, commodities: [], bodies: [], locationById: new Map(lineLocations.map((l) => [l.id, l])),
  holdData: { grids: { ships: {} }, faces: { gridFaces: [] } }, shipSpeeds: new Map()
}

function runOn(r: ReferenceData, state: AppState, cmds: Command[]): AppState {
  return cmds.reduce((s, c) => {
    const res = applyCommand(s, c, r, NOW)
    if (!res.ok) throw new Error(`${c.type}: ${res.error}`)
    return res.state
  }, state)
}

/** C2 (696 SCU) at A with 400 SCU aboard for E; 300 SCU to D over pickups A, B and C of unknown size */
function ownerExample(): AppState {
  const three = objective({ id: 'm:0', scuTotal: 300, destination: 'D', rawDestination: 'D', pickups: [leg('m:0~p0', 'A'), leg('m:0~p1', 'B'), leg('m:0~p2', 'C')] })
  const other = objective({ id: 'x:0', scuTotal: 400, destination: 'E', rawDestination: 'E' })
  return {
    ...emptyState(),
    contracts: { x: contract('x', [other], '2026-11-26T09:00:00Z'), m: contract('m', [three]) },
    aboard: { 'x:0': 400 },
    collected: { 'x:0~p0': 400 },
    shipName: 'C2',
    currentLocation: 'A'
  }
}
/** SCU HERE? at a leg: its amount and the pickup in one batch */
const confirmAt = (legId: string, scu: number): Command[] => [
  { type: 'leg.setScu', origin: 'user', objectiveId: 'm:0', legId, scu },
  { type: 'cargo.pickedUp', origin: 'user', objectiveId: 'm:0', scu, legId }
]

describe('route over pickup legs (the owner example)', () => {
  it('plans 100/100/100 estimated and visits A, B and C before the drop at D', () => {
    const plan = buildPlan(ownerExample(), line, DEFAULT_COSTS)
    expect(picksOf(plan, 'm:0')).toEqual([['m:0~p0', 100, true], ['m:0~p1', 100, true], ['m:0~p2', 100, true]])
    const at = (id: string): number => plan.stops.findIndex((s) => s.locationId === id)
    const drop = plan.stops.findIndex((s) => s.drops.some((l) => l.objectiveId === 'm:0'))
    expect(plan.stops[drop]!.locationId).toBe('D')
    for (const id of ['A', 'B', 'C']) expect(at(id)).toBeLessThan(drop)
    expect(plan.stops[drop]!.drops.find((l) => l.objectiveId === 'm:0')).toMatchObject({ scu: 300, legId: null })
  })

  it('the drop of the whole 300 is not an estimate: the known total fixes it, however the pickups split it', () => {
    const plan = buildPlan(ownerExample(), line, DEFAULT_COSTS)
    const d = plan.stops.find((s) => s.locationId === 'D')!
    expect(d.drops.find((l) => l.objectiveId === 'm:0')).toMatchObject({ scu: 300, estimated: false })
  })

  it('the load range at A runs to the whole remainder there: 400 + 300 may not fit a 696 SCU hold', () => {
    const plan = buildPlan(ownerExample(), line, DEFAULT_COSTS)
    const a = plan.stops[0]!
    expect(a.locationId).toBe('A')
    expect(a.loadRange).toEqual({ min: 500, max: 700 })
    expect(a.mayNotFit).toBe(true)
    // after the last pickup nothing is unknown any more: the range closes
    const d = plan.stops.find((s) => s.locationId === 'D')!
    expect(d.loadRange).toEqual({ min: d.loadAfter, max: d.loadAfter })
    expect(d.mayNotFit).toBe(false)
  })

  it('150 at A leaves 75/75 estimated; 120 at B leaves C deduced 30', () => {
    let s = runOn(line, ownerExample(), confirmAt('m:0~p0', 150))
    expect(picksOf(buildPlan(s, line, DEFAULT_COSTS), 'm:0')).toEqual([['m:0~p1', 75, true], ['m:0~p2', 75, true]])
    s = runOn(line, s, [...confirmAt('m:0~p1', 120), { type: 'location.setCurrent', origin: 'user', id: 'B' }])
    const plan = buildPlan(s, line, DEFAULT_COSTS)
    expect(picksOf(plan, 'm:0')).toEqual([['m:0~p2', 30, false]])
    // one unknown leg left: nothing to vary, the range is the plan's load
    for (const stop of plan.stops) expect(stop.loadRange).toEqual({ min: stop.loadAfter, max: stop.loadAfter })
  })

  it('a pickup whose location is not known is unmatched and not planned; the others are', () => {
    const three = objective({ id: 'm:0', scuTotal: 300, destination: 'D', rawDestination: 'D', pickups: [leg('m:0~p0', 'A'), leg('m:0~p1', null, 'Nowhere Gate'), leg('m:0~p2', 'C')] })
    const state: AppState = { ...emptyState(), contracts: { m: contract('m', [three]) }, shipName: 'C2', currentLocation: 'A' }
    const plan = buildPlan(state, line, DEFAULT_COSTS)
    expect(plan.unmatched).toEqual([{ contractId: 'm', objectiveId: 'm:0', field: 'pickup', raw: 'Nowhere Gate' }])
    expect(picksOf(plan, 'm:0')).toEqual([['m:0~p0', 100, true], ['m:0~p2', 100, true]])
    expect(plan.hold.boxes.some((b) => b.id.startsWith('m:0~p1#'))).toBe(true)
    // the unplanned leg's estimate is not delivered: what reaches D depends on the estimates
    expect(plan.stops.find((s) => s.locationId === 'D')!.drops.find((l) => l.objectiveId === 'm:0')).toMatchObject({ scu: 200, estimated: true })
  })

  it('a hold too small for the whole 300 drops it in parts: each part depends on the estimates, so each is EST', () => {
    const small: ReferenceData = { ...line, ships: [{ name: 'S', scu: 120, containerSizes: [1, 2, 4, 8, 16, 32] }] }
    const plan = buildPlan({ ...ownerExample(), contracts: { m: ownerExample().contracts.m! }, aboard: {}, collected: {}, shipName: 'S' }, small, DEFAULT_COSTS)
    const drops = plan.stops.flatMap((s) => s.drops.filter((l) => l.objectiveId === 'm:0').map((l) => [s.locationId, l.scu, l.estimated]))
    expect(drops).toEqual([['D', 100, true], ['D', 100, true], ['D', 100, true]])
  })

  it("ADJUST ABOARD down on several legs leaves collected alone: the parts no longer add up to the total, so the drop is EST", () => {
    // 100 collected at A, then aboard lowered to 60: B and C still share 200, D gets 260, not the known 300
    const s = runOn(line, ownerExample(), [...confirmAt('m:0~p0', 100), { type: 'cargo.setAboard', origin: 'user', objectiveId: 'm:0', scu: 60 }])
    expect(s.collected['m:0~p0']).toBe(100)
    const plan = buildPlan(s, line, DEFAULT_COSTS)
    expect(plan.stops.find((x) => x.locationId === 'D')!.drops.find((l) => l.objectiveId === 'm:0')).toMatchObject({ scu: 260, estimated: true })
  })
})

describe('MP-R2: aboard and delivered edits vs collected', () => {
  it('on a single leg, ADJUST ABOARD and DELIVERED keep collected = aboard + delivered', () => {
    const single = objective({ id: 's:0', scuTotal: 64, pickup: 'A', rawPickup: 'A', destination: 'D', rawDestination: 'D' })
    let s: AppState = { ...emptyState(), contracts: { s: contract('s', [single]) }, shipName: 'C2', currentLocation: 'A' }
    s = runOn(line, s, [{ type: 'cargo.setAboard', origin: 'user', objectiveId: 's:0', scu: 40 }])
    expect(s.collected).toEqual({ 's:0~p0': 40 })
    s = runOn(line, s, [{ type: 'cargo.setDelivered', origin: 'user', objectiveId: 's:0', scu: 10 }])
    expect(s.collected).toEqual({ 's:0~p0': 50 })
    s = runOn(line, s, [{ type: 'cargo.setAboard', origin: 'user', objectiveId: 's:0', scu: 0 }, { type: 'cargo.setDelivered', origin: 'user', objectiveId: 's:0', scu: 0 }])
    expect(s.collected).toEqual({})
    expect(picksOf(buildPlan(s, line, DEFAULT_COSTS), 's:0')).toEqual([['s:0~p0', 64, false]])
  })

  it('on several legs they leave collected alone, and the plan never picks more than the contract has left', () => {
    let s = ownerExample()
    s = runOn(line, s, [{ type: 'cargo.setAboard', origin: 'user', objectiveId: 'm:0', scu: 150 }])
    expect(s.collected).toEqual({ 'x:0~p0': 400 })
    // 300 − 150 left to pick: trimmed from the last legs
    expect(picksOf(buildPlan(s, line, DEFAULT_COSTS), 'm:0')).toEqual([['m:0~p0', 100, true], ['m:0~p1', 50, true]])
    s = runOn(line, s, [{ type: 'cargo.setDelivered', origin: 'user', objectiveId: 'm:0', scu: 100 }])
    expect(s.collected).toEqual({ 'x:0~p0': 400 })
    // 150 aboard + 100 delivered: 50 left
    expect(picksOf(buildPlan(s, line, DEFAULT_COSTS), 'm:0')).toEqual([['m:0~p0', 50, true]])
  })
})

// ---- box identity over legs, on the real C2 hold ----
const ref = loadReferenceData(resolve(__dirname, '../../../data/reference'))
const SHIP = 'Crusader C2 Hercules Starlifter'
const locId = (name: string): string => ref.locations.find((l) => l.name === name)!.id
const tressler = locId('Port Tressler')
const everus = locId('Everus Harbor')
const seraphim = locId('Seraphim Station')
const baijini = locId('Baijini Point')

function run(state: AppState, cmds: Command[]): AppState {
  return runOn(ref, state, cmds)
}
const spot = (p: BoxPlacement): string => `${p.bayId}:${p.x},${p.y},${p.z}:${p.w}x${p.l}x${p.h}`
const volume = (p: BoxPlacement): number => p.w * p.l * p.h

/** 300 SCU to Baijini over Tressler, Everus and Seraphim; another objective's 32 SCU aboard with a confirmed spot */
function legsRun(): AppState {
  const three = objective({
    id: 'm:0', scuTotal: 300, destination: baijini, rawDestination: 'Baijini Point',
    pickups: [leg('m:0~p0', tressler), leg('m:0~p1', everus), leg('m:0~p2', seraphim)]
  })
  const other = objective({ id: 'x:0', scuTotal: 32, pickup: tressler, rawPickup: 'Port Tressler', destination: baijini, rawDestination: 'Baijini Point' })
  const s: AppState = {
    ...emptyState(),
    contracts: { x: contract('x', [other], '2026-11-26T09:00:00Z'), m: contract('m', [three]) },
    aboard: { 'x:0': 32 },
    collected: { 'x:0~p0': 32 },
    shipName: SHIP,
    currentLocation: tressler
  }
  const at = buildPlan(s, ref, DEFAULT_COSTS).hold.initial.placements.find((p) => p.boxId === 'x:0#0')!
  return run(s, [{ type: 'box.placeConfirmed', origin: 'user', placements: [at] }])
}

/** STOP COMPLETE at the first stop with SCU HERE? confirmed at the leg loaded there (its estimate) */
function confirmBatch(state: AppState): { batch: Command[]; plan: PlanView } {
  const plan = buildPlan(state, ref, DEFAULT_COSTS)
  const step = plan.hold.steps[0]!
  const stop = plan.stops[0]!
  const legId = stop.picks[0]!.legId!
  const scu = stop.picks[0]!.scu
  const complete = stopCompleteCommands(step, stop, allChecked(step), stop.locationId, { state, hold: plan.hold })
  const batch: Command[] = [
    { type: 'leg.setScu', origin: 'user', objectiveId: 'm:0', legId, scu },
    ...complete.map((c): Command => (c.type === 'cargo.pickedUp' && c.objectiveId === 'm:0' ? { ...c, legId } : c))
  ]
  return { batch, plan }
}

describe('boxes over pickup legs', () => {
  it('waiting boxes are per leg: `${legId}#k`, each leg split on its own', () => {
    const plan = buildPlan(legsRun(), ref, DEFAULT_COSTS)
    const ids = plan.hold.boxes.filter((b) => b.objectiveId === 'm:0').map((b) => [b.id, b.size])
    const legBoxes = (legId: string) => [[`${legId}#0`, 32], [`${legId}#1`, 32], [`${legId}#2`, 32], [`${legId}#3`, 4]]
    expect(ids).toEqual([...legBoxes('m:0~p0'), ...legBoxes('m:0~p1'), ...legBoxes('m:0~p2')])
    expect(plan.hold.steps[0]!.load.filter((id) => id.startsWith('m:0')).sort()).toEqual(['m:0~p0#0', 'm:0~p0#1', 'm:0~p0#2', 'm:0~p0#3'])
  })

  it('a pickup re-keys the leg boxes into `${objectiveId}#k` by size at their planned spots; confirmed spots stay', () => {
    const before = legsRun()
    const { batch, plan } = confirmBatch(before)
    const after = run(before, batch)
    expect(after.aboard['m:0']).toBe(100)
    expect(after.collected['m:0~p0']).toBe(100)
    // the other objective's confirmed spot did not move
    expect(after.boxPlacements['x:0#0']).toEqual(before.boxPlacements['x:0#0'])
    // the leg's boxes sit where the plan put them, now under the objective's aboard ids
    const planned = plan.hold.steps[0]!.placements.filter((p) => p.boxId.startsWith('m:0~p0#'))
    const mine = Object.values(after.boxPlacements).filter((p) => p.boxId.startsWith('m:0#'))
    expect(mine.map((p) => p.boxId).sort()).toEqual(['m:0#0', 'm:0#1', 'm:0#2', 'm:0#3'])
    const bySize = (ps: BoxPlacement[]) => ps.map((p) => `${volume(p)}@${spot(p)}`).sort()
    expect(bySize(mine)).toEqual(bySize(planned))
    expect(volume(after.boxPlacements['m:0#3']!)).toBe(4)
    // the next plan agrees: those boxes are aboard and fixed, the other legs still wait
    const next = buildPlan(after, ref, DEFAULT_COSTS)
    expect(next.hold.current.map((p) => p.boxId).sort()).toEqual(['m:0#0', 'm:0#1', 'm:0#2', 'm:0#3', 'x:0#0'])
    expect(next.hold.boxes.filter((b) => b.id.startsWith('m:0~')).map((b) => b.id)).toEqual(
      ['m:0~p1#0', 'm:0~p1#1', 'm:0~p1#2', 'm:0~p1#3', 'm:0~p2#0', 'm:0~p2#1', 'm:0~p2#2', 'm:0~p2#3']
    )
  })

  it('UNDO of the confirm batch restores the unknown leg, the 100/100/100 estimates and the waiting ids', () => {
    const initial = legsRun()
    const store = new Store(initial, ref, DEFAULT_COSTS, () => NOW)
    const waitingIds = (p: PlanView): string[] => p.hold.boxes.filter((b) => b.id.startsWith('m:0~')).map((b) => b.id)
    const idsBefore = waitingIds(store.plan)
    const { batch } = confirmBatch(store.state)
    expect(store.dispatchAll(batch).ok).toBe(true)
    expect(store.state.contracts.m!.objectives[0]!.pickups[0]!.scu).toBe(100)
    expect(store.undo()).toBe(true)
    expect(store.state.contracts.m!.objectives[0]!.pickups.map((l) => l.scu)).toEqual([null, null, null])
    expect(store.state.collected).toEqual({ 'x:0~p0': 32 })
    expect(picksOf(store.plan, 'm:0').map(([, scu, estimated]) => [scu, estimated])).toEqual([[100, true], [100, true], [100, true]])
    expect(waitingIds(store.plan)).toEqual(idsBefore)
    expect(store.state.boxPlacements).toEqual(initial.boxPlacements)
  })
})

describe("buildPlan → stopSides: the stop card's PICK | DROP from a real plan (Polish 1 §7)", () => {
  const sidesAt = (plan: PlanView, locationId: string) => stopSides(plan.stops.find((s) => s.locationId === locationId)!)
  const holdBoxes = (plan: PlanView, ...objectiveIds: string[]): number => plan.hold.boxes.filter((b) => objectiveIds.includes(b.objectiveId)).length

  it('an estimated leg: its pickup is EST, the drop of the known total is not; boxes match the hold', () => {
    const plan = buildPlan(legsRun(), ref, DEFAULT_COSTS)
    expect(sidesAt(plan, tressler).pick).toEqual({ scu: 100, boxes: 4, estimated: true })
    // 300 of m:0 (12 boxes) and the 32 aboard of x:0, delivered whole
    expect(sidesAt(plan, baijini).drop).toEqual({ scu: 332, boxes: holdBoxes(plan, 'm:0', 'x:0'), estimated: false })
    expect(holdBoxes(plan, 'm:0')).toBe(12)
  })

  it('a partial pickup: what is left at the other legs, and the drop counts aboard and waiting boxes alike', () => {
    const before = legsRun()
    const after = run(before, confirmBatch(before).batch)
    const plan = buildPlan(after, ref, DEFAULT_COSTS)
    expect(sidesAt(plan, everus).pick).toEqual({ scu: 100, boxes: 4, estimated: true })
    expect(sidesAt(plan, seraphim).pick).toEqual({ scu: 100, boxes: 4, estimated: true })
    // m:0 100 aboard (m:0#k) + 2 × 100 waiting, x:0 32 aboard
    expect(sidesAt(plan, baijini).drop).toEqual({ scu: 332, boxes: holdBoxes(plan, 'm:0', 'x:0'), estimated: false })
  })

  it('one contract that drops one objective and picks another at the same stop: each side counts its own boxes', () => {
    const first = objective({ id: 'k:0', scuTotal: 64, pickup: 'A', rawPickup: 'A', destination: 'B', rawDestination: 'B' })
    const second = objective({ id: 'k:1', scuTotal: 32, pickup: 'B', rawPickup: 'B', destination: 'D', rawDestination: 'D' })
    const state: AppState = { ...emptyState(), contracts: { k: contract('k', [first, second]) }, shipName: 'C2', currentLocation: 'A' }
    const plan = buildPlan(state, line, DEFAULT_COSTS)
    const b = sidesAt(plan, 'B')
    expect(b.drop).toEqual({ scu: 64, boxes: holdBoxes(plan, 'k:0'), estimated: false })
    expect(b.pick).toEqual({ scu: 32, boxes: holdBoxes(plan, 'k:1'), estimated: false })
    expect(b.drop!.boxes).toBeGreaterThan(0)
    expect(b.pick!.boxes).toBeGreaterThan(0)
  })
})
