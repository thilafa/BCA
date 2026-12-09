// Golden full cycle over pickup legs and the off-grid hold (Review Focus 2 and 4), in the Plan 2
// golden style: the real reducer, plan, hold and STOP COMPLETE batch, with the owner's SCU HERE?
// CONFIRM on multi-pickup objectives (cargo.pickedUp {legId} first, then leg.setScu).
import { describe, expect, it } from 'vitest'
import type { Command } from '@core/model/commands'
import { Store } from '@core/model/store'
import { emptyState, type AppState, type PickupLeg } from '@core/model/types'
import type { PlanView } from '@core/plan/buildPlan'
import { DEFAULT_COSTS } from '@core/plan/travel'
import { withoutPlans } from '../../builders'
import { allChecked, confirmLegCommands, stopCompleteCommands } from '../../../src/client/components/hold/holdModel'
import { Cycle, NOW, accept, aboardIds, locId, ref, spotKey } from '../hold/cycleHarness'

const SHIP = 'Crusader C2 Hercules Starlifter'
const GRID = 696
const A = locId('Port Tressler')
const B = locId('Everus Harbor')
const C = locId('Seraphim Station')
const D = locId('Baijini Point')

const leg = (id: string, location: string): PickupLeg => ({ id, location, rawLocation: null, scu: null, source: 'user' })
const manual = (id: string, scuTotal: number, maxBoxSize: number, destination: string, legs: PickupLeg[]): Command => ({
  type: 'contract.manual',
  origin: 'user',
  contract: {
    id, title: id, status: 'active', origin: 'user', acceptedAt: `2026-11-26T09:0${id === 'M' ? 1 : 2}:00.000Z`, reward: null, maxBoxSize,
    objectives: [{ id: `${id}:0`, commodity: 'Gold', rawCommodity: 'Gold', scuTotal, destination, rawDestination: null, pickups: legs }],
    provenance: {}, conflicts: []
  }
})

/** the multi-pickup leg picked at the next stop, with its planned SCU */
function legAtNextStop(p: PlanView, objectiveId: string): { legId: string; scu: number; estimated: boolean } | null {
  const line = p.stops[0]?.picks.find((l) => l.objectiveId === objectiveId && l.legId !== null)
  return line ? { legId: line.legId!, scu: line.scu, estimated: line.estimated } : null
}

const multiLeg = (state: AppState, objectiveId: string): boolean =>
  Object.values(state.contracts).some((c) => c.objectives.some((o) => o.id === objectiveId && o.pickups.length > 1))

/**
 * STOP COMPLETE on the next stop (the client's batch): on a multi-pickup objective each pickup credits
 * its leg (`legId`), and a leg whose amount was unknown is recorded after every pickup (leg.setScu),
 * so the boxes are re-keyed before any re-split. `entered` is the owner's typed SCU HERE? amount for a
 * leg, which STOP COMPLETE records as CONFIRM would (MP-R26; default the plan's). Ticks edited by `edit`
 * (default: everything as planned).
 */
function stopBatch(c: Cycle, entered: Record<string, number> = {}, edit?: (checks: ReturnType<typeof allChecked>) => ReturnType<typeof allChecked>): { batch: Command[]; plan: PlanView; checks: ReturnType<typeof allChecked> } {
  const p = c.plan()
  const step = p.hold.steps[0]!
  const stop = p.stops[0]!
  const checks = edit ? edit(allChecked(step)) : allChecked(step)
  const batch = stopCompleteCommands(step, stop, checks, stop.locationId, { state: c.state, hold: p.hold, entered })
  // never a pickup without its leg on an objective with several
  for (const cmd of batch) if (cmd.type === 'cargo.pickedUp' && multiLeg(c.state, cmd.objectiveId)) expect(cmd.legId, c.log.join('\n')).toBeDefined()
  const types = batch.map((cmd) => cmd.type)
  if (types.includes('leg.setScu')) expect(types.lastIndexOf('cargo.pickedUp')).toBeLessThan(types.indexOf('leg.setScu'))
  return { batch, plan: p, checks }
}

/** applies a stop batch as the harness's completeStop does: accepted, spots kept, new spots only this stop's planned ones */
function complete(c: Cycle, label: string, entered: Record<string, number> = {}, edit?: Parameters<typeof stopBatch>[2]): void {
  const { batch, plan, checks } = stopBatch(c, entered, edit)
  const before = c.state
  c.apply(label, batch)
  const planned = new Set([...plan.hold.initial.placements, ...plan.hold.steps[0]!.placements].map(spotKey))
  c.checkSpots(label, before, new Set(checks.unload), planned)
  c.check(label)
}

/** automatic off-grid SCU (the owner's toggles aside) == PlanView.offGridScu, rounded up to whole boxes, none spare */
function expectAutoOffGrid(p: PlanView, state: AppState, trail: string): number {
  const toggled = new Set(state.boxOffGrid)
  const sizes = p.hold.initial.offGrid.filter((q) => !toggled.has(q.boxId)).map((q) => q.w * q.l * q.h)
  const auto = sizes.reduce((a, n) => a + n, 0)
  expect(auto, trail).toBeGreaterThanOrEqual(p.offGridScu)
  if (sizes.length > 0) expect(auto - Math.min(...sizes), trail).toBeLessThan(p.offGridScu)
  return auto
}

/** the invariants of every step (the harness checks the box identity ones after each operation) */
function invariants(c: Cycle, label: string, finishing = true): void {
  const p = c.plan()
  const trail = `${label}\n${c.log.join('\n')}`
  const aboard = Object.values(c.state.aboard).reduce((a, n) => a + n, 0)
  // hold boxes aboard, on the grid, off it and unplaced (layout misses), are exactly the SCU aboard
  const sizeOf = new Map(p.hold.boxes.map((b) => [b.id, b.size]))
  const held = [...aboardIds(p)].reduce((a, id) => a + sizeOf.get(id)!, 0)
  expect(held, trail).toBe(aboard)
  // the automatic off-grid boxes are what the route counts over the grid, in whole boxes, none spare
  expectAutoOffGrid(p, c.state, trail)
  // no stop raises the load while over the grid, unless the plan says it is forced
  let load = aboard
  for (const s of p.stops) {
    if (load > GRID && !p.overflowForced) expect(s.loadAfter, `${trail}\nstop at ${s.locationId}`).toBeLessThanOrEqual(load)
    load = s.loadAfter
  }
  expect(p.unfittable, trail).toEqual([])
  // the route always finishes from here
  if (finishing) {
    const rest = new Cycle(c.state)
    rest.log.push(...c.log, `${label}: finishing`)
    for (let i = 0; i < 40 && rest.plan().stops.length > 0; i++) complete(rest, `${label}: finish ${i}`)
    rest.finish(`${label}: finished`)
  }
}

/** completes stops as planned (CONFIRM at the plan's amounts) until `when` holds for the next stop */
function advanceTo(c: Cycle, label: string, when: (p: PlanView) => boolean): void {
  for (let i = 0; i < 20; i++) {
    const p = c.plan()
    if (p.stops.length === 0) break
    if (when(p)) return
    complete(c, `${label}: on the way ${i}`)
    invariants(c, `${label}: on the way ${i}`, false)
  }
  throw new Error(`${label}: never reached\n${c.log.join('\n')}`)
}

describe('golden multi-pickup cycle on the C2', () => {
  it('150 over the grid at the first pickup, then 120, the deduced 30, a delivery, NONE HERE, a restart, UNDO and redo', async () => {
    const c = new Cycle(emptyState())
    // X: 580 aboard (420 = 13 x 32 + 4 for D, 160 = 5 x 32 for C); M: 300 over A, B and C to D in
    // boxes up to 24; Y: 64 over B and C to D in boxes up to 16
    const setup: Command[] = [
      { type: 'ship.select', origin: 'user', name: SHIP },
      { type: 'location.setCurrent', origin: 'user', id: A }
    ]
    accept(setup, 'X', '2026-11-26T09:00:00.000Z', 'Port Tressler', [['Iron', 420, 'Baijini Point'], ['Tin', 160, 'Seraphim Station']], 32)
    setup.push(
      { type: 'cargo.setAboard', origin: 'user', objectiveId: 'X:0', scu: 420 },
      { type: 'cargo.setAboard', origin: 'user', objectiveId: 'X:1', scu: 160 },
      manual('M', 300, 24, D, [leg('M:0~p0', A), leg('M:0~p1', B), leg('M:0~p2', C)]),
      manual('Y', 64, 16, D, [leg('Y:0~p0', B), leg('Y:0~p1', C)])
    )
    c.op('setup', setup)
    invariants(c, 'setup')

    // 1. SCU HERE? 150 at the first pickup (planned 100 EST): over the grid
    const first = legAtNextStop(c.plan(), 'M:0')
    expect(first, c.log.join('\n')).toEqual({ legId: 'M:0~p0', scu: 100, estimated: true })
    // the leg is stop A's only work: the Hold screen's CONFIRM itself completes the stop (MP-R17)
    const beforeFirst = c.state
    const atA = c.plan()
    const confirm150 = confirmLegCommands(atA.hold.steps[0], { objectiveId: 'M:0', legId: 'M:0~p0' }, 150, { state: c.state, hold: atA.hold, stop: atA.stops[0]! })
    // no START move in the batch any more (SA-R1): START is already A here
    expect(confirm150.map((cmd) => cmd.type)).toEqual(['box.placeConfirmed', 'cargo.pickedUp', 'leg.setScu'])
    c.apply('confirm 150 at the first pickup', confirm150)
    c.checkSpots('confirm 150 at the first pickup', beforeFirst, new Set(), new Set([...atA.hold.initial.placements, ...atA.hold.steps[0]!.placements].map(spotKey)))
    c.check('confirm 150 at the first pickup')
    // after the stop every box aboard on arrival is confirmed where it sat, and the leg's boxes kept planned spots
    for (const q of atA.hold.initial.placements) expect(c.state.boxPlacements[q.boxId], q.boxId).toEqual(q)
    const plannedM = new Map(atA.hold.steps[0]!.placements.filter((q) => q.boxId.startsWith('M:0~p0#')).map((q) => [spotKey(q), q]))
    const confirmedM = Object.values(c.state.boxPlacements).filter((q) => q.boxId.startsWith('M:0#'))
    expect(confirmedM.length).toBeGreaterThan(0)
    for (const q of confirmedM) expect(plannedM.has(spotKey(q)), q.boxId).toBe(true)
    expect(c.state.currentLocation).toBe(A)
    expect(c.state.aboard['M:0']).toBe(150)

    // UNDO of the CONFIRM is one step back: estimates, waiting ids and placements as before
    {
      const store = new Store(beforeFirst, ref, DEFAULT_COSTS, () => NOW)
      const planBefore = store.plan
      expect(store.dispatchAll(confirm150).ok).toBe(true)
      expect(withoutPlans(store.state)).toEqual(c.state)
      expect(store.undo()).toBe(true)
      expect(withoutPlans(store.state)).toEqual(beforeFirst)
      expect(store.state.contracts.M!.objectives[0]!.pickups.map((l) => l.scu)).toEqual([null, null, null])
      expect(store.plan.hold).toEqual(planBefore.hold)
      expect(legAtNextStop(store.plan, 'M:0')).toEqual({ legId: 'M:0~p0', scu: 100, estimated: true })
    }
    const over = c.plan()
    expect(over.offGridScu).toBe(580 + 150 - GRID)
    // a drop-first route exists: the "no raise while over" check below is not vacuous
    expect(over.overflowForced).toBe(false)
    // 34 SCU off the grid, in whole boxes
    expect(expectAutoOffGrid(over, c.state, 'over the grid')).toBeGreaterThanOrEqual(34)
    // the boxes off the grid are unconfirmed ones; every confirmed spot is fixed on the grid
    const confirmed = new Set(Object.keys(c.state.boxPlacements))
    expect(over.hold.initial.offGrid.filter((q) => confirmed.has(q.boxId))).toEqual([])
    expect(over.hold.current.map((q) => q.boxId).sort()).toEqual([...confirmed].sort())
    invariants(c, 'over the grid')

    // 3. NONE HERE on Y's second pickup, before the route gets there (the owner learns it early)
    if (c.plan().stops.some((s) => s.picks.some((l) => l.legId === 'Y:0~p1'))) {
      c.op('NONE HERE on Y:0~p1', [{ type: 'leg.setScu', origin: 'user', objectiveId: 'Y:0', legId: 'Y:0~p1', scu: 0 }])
      const p = c.plan()
      expect(p.stops.some((s) => s.picks.some((l) => l.legId === 'Y:0~p1'))).toBe(false)
      const y = p.stops.flatMap((s) => s.picks).find((l) => l.legId === 'Y:0~p0')
      if (y) expect([y.scu, y.estimated]).toEqual([64 - (c.state.collected['Y:0~p0'] ?? 0), false])
      invariants(c, 'NONE HERE')
    } else throw new Error(`Y:0~p1 was already passed\n${c.log.join('\n')}`)

    // then 120 at the next pickup the route visits (planned 75 EST), and the last one is deduced 30
    advanceTo(c, 'second pickup', (p) => legAtNextStop(p, 'M:0') !== null)
    const next = legAtNextStop(c.plan(), 'M:0')!
    expect([next.scu, next.estimated]).toEqual([75, true])
    const last = next.legId === 'M:0~p1' ? 'M:0~p2' : 'M:0~p1'
    const beforeSecond = c.state
    const second = stopBatch(c, { [next.legId]: 120 }).batch
    complete(c, 'confirm 120 at the second pickup', { [next.legId]: 120 })
    invariants(c, 'after 120')

    // 5. UNDO and redo of that confirm
    {
      const store = new Store(beforeSecond, ref, DEFAULT_COSTS, () => NOW)
      expect(store.dispatchAll(second).ok).toBe(true)
      expect(withoutPlans(store.state)).toEqual(c.state)
      expect(store.undo()).toBe(true)
      expect(withoutPlans(store.state)).toEqual(beforeSecond)
      expect(store.state.contracts.M!.objectives[0]!.pickups.map((l) => l.scu)).toEqual([150, null, null])
      expect(store.state.collected[next.legId]).toBeUndefined()
      expect(store.dispatchAll(second).ok).toBe(true)
      expect(withoutPlans(store.state)).toEqual(c.state)
      expect(store.plan.hold).toEqual(c.plan().hold)
    }

    advanceTo(c, 'third pickup', (p) => legAtNextStop(p, 'M:0') !== null)
    expect(legAtNextStop(c.plan(), 'M:0')).toEqual({ legId: last, scu: 30, estimated: false })
    complete(c, 'confirm the deduced 30')
    const legs = Object.fromEntries(c.state.contracts.M!.objectives[0]!.pickups.map((l) => [l.id, l.scu]))
    expect(legs).toEqual({ 'M:0~p0': 150, [next.legId]: 120, [last]: 30 })
    expect(c.state.aboard['M:0']! + (c.state.delivered['M:0'] ?? 0)).toBe(300)
    invariants(c, 'after 30')

    // 2. a delivery in pull order: only the first box to pull at a stop dropping several of one objective
    advanceTo(c, 'two boxes of one objective to pull', (p) => {
      const step = p.hold.steps[0]!
      const objectiveOf = (id: string): string => id.slice(0, id.lastIndexOf('#'))
      return step.unload.some((u, i) => step.unload.some((v, j) => i !== j && objectiveOf(u.boxId) === objectiveOf(v.boxId)))
    })
    complete(c, 'deliver only the first box in pull order', {}, (checks) => ({ ...checks, unload: checks.unload.slice(0, 1) }))
    invariants(c, 'partial delivery')

    // 4. a restart
    await c.restart('restart')
    invariants(c, 'restart')

    for (let i = 0; i < 40 && c.plan().stops.length > 0; i++) {
      complete(c, `to the end ${i}`)
      invariants(c, `to the end ${i}`, false)
    }
    c.finish('finish')
    // ~1-3 s alone; finishing the route on a clone at every checkpoint can pass 5 s under a full parallel run
  }, 30_000)
})
