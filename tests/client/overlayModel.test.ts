import { describe, expect, it } from 'vitest'
import type { HeldStop, StopWork, UnloadBox, WorkBox } from '@core/hold/stopWork'
import { stopWork } from '@core/hold/stopWork'
import type { Bay, BoxPlacement, HoldView, ShipHold } from '@core/hold/types'
import { OFFGRID_BAY } from '@core/hold/types'
import type { PlanStop, PlanView } from '@core/plan/buildPlan'
import type { ViewState } from '@shared/protocol'
import { dropLetters } from '../../src/client/components/hold/dropGroups'
import {
  barPlaces,
  barText,
  cardSlot,
  CARD_MAX,
  CARD_MIN,
  CARD_SIZES,
  clampPiece,
  overlayScene,
  overlaySteps,
  stepCanvas,
  stepIndex,
  type OverlayScene
} from '../../src/client/overlay/overlayModel'
import { planView } from './bcaFixtures'

const spot = (boxId: string, x: number, bayId = 'b1'): BoxPlacement => ({ boxId, bayId, x, y: 0, z: 0, w: 1, l: 1, h: 1, rotated: false })

const bay: Bay = {
  id: 'b1', name: 'Bay', x: 0, y: 0, z: 0, w: 8, l: 8, h: 4, scu: 256, maxSize: null, group: 0, autoLoad: true,
  moduleId: null, exit: { axis: 'z', dir: 1 }, floor: 'y-', rot: [0, 0, 0]
}
const ship: ShipHold = { ship: 'Test', totalScu: 256, loadableScu: 256, layout: 'sccargo', anchored: false, bays: [bay] }

const emptyStep = { placements: [], offGrid: [], moveBack: [], unplaced: [], concessions: [] }

/** The default fixture plan (Port Tressler picks C1:0#0..#3, Seraphim drops them) with a ship and spots. */
function shipPlan(over: { initial?: BoxPlacement[]; step0?: BoxPlacement[]; stops?: PlanStop[] } = {}): Pick<PlanView, 'stops' | 'hold'> {
  const base = planView(over.stops ? { stops: over.stops } : {})
  const hold: HoldView = {
    ...base.hold,
    hold: ship,
    initial: { ...emptyStep, placements: over.initial ?? [] },
    steps: base.hold.steps.map((s, i) => (i === 0 ? { ...s, placements: over.step0 ?? s.load.map((id, k) => spot(id, k)) } : s))
  }
  return { stops: base.stops, hold }
}

const work = (id: string, over: Partial<WorkBox> = {}): WorkBox => ({
  id, size: 8, objectiveId: 'C1:0', contractId: 'C1', destId: 'ruin', commodity: 'Agricium', placement: null, offGrid: false, ...over
})
const unload = (id: string, order: number, over: Partial<WorkBox> = {}): UnloadBox => ({ ...work(id, over), order })
const held = (locationId: string, w: Partial<StopWork>): HeldStop => ({ locationId, at: '2026-12-03T10:00:00.000Z', work: { locationId, unload: [], load: [], ...w } })

describe('overlayScene', () => {
  it('nothing held: the next stop, its work, the hold on arrival and after its loads', () => {
    const plan = shipPlan({ initial: [spot('X#0', 7)] })
    const scene = overlayScene(null, plan)
    expect(scene.locationId).toBe('tressler')
    expect(scene.held).toBe(false)
    expect(scene.work).toEqual(stopWork(plan))
    expect(scene.before).toEqual({ placements: [spot('X#0', 7)], offGrid: [] })
    expect(scene.after.placements.map((p) => p.boxId)).toEqual(['C1:0#0', 'C1:0#1', 'C1:0#2', 'C1:0#3'])
    expect(scene.boxes).toEqual(plan.hold.boxes)
  })

  it('no stop: no location, no work, both phases the hold as it is', () => {
    const plan = shipPlan({ stops: [], initial: [spot('X#0', 7)] })
    const scene = overlayScene(null, plan)
    expect(scene).toMatchObject({ locationId: null, held: false, work: null })
    expect(scene.before).toEqual({ placements: [spot('X#0', 7)], offGrid: [] })
    expect(scene.after).toEqual(scene.before)
  })

  it('held after the stop left the plan: held loads lit over the hold as it is now, the live box on their spot removed', () => {
    const seraphimOnly = [planView().stops[1]!]
    const plan = shipPlan({ stops: seraphimOnly, initial: [spot('C1:0#0', 0), spot('C1:0#1', 1)] })
    const h = held('tressler', { load: [work('C1:0#0', { placement: spot('C1:0#0', 0) })] })
    const scene = overlayScene(h, plan)
    expect(scene.locationId).toBe('tressler')
    expect(scene.held).toBe(true)
    expect(scene.before.placements.map((p) => p.boxId)).toEqual(['C1:0#0', 'C1:0#1'])
    expect(scene.after.placements.map((p) => [p.boxId, p.x])).toEqual([['C1:0#1', 1], ['held:C1:0#0', 0]])
    expect(scene.work).toEqual({ locationId: 'tressler', unload: [], load: [work('held:C1:0#0', { placement: spot('held:C1:0#0', 0) })] })
    expect(scene.boxes.map((b) => b.id)).toEqual([...plan.hold.boxes.map((b) => b.id), 'held:C1:0#0'])
    expect(scene.boxes.at(-1)).toEqual({ id: 'held:C1:0#0', size: 8, objectiveId: 'C1:0', contractId: 'C1', destId: 'ruin', commodity: 'Agricium' })
  })

  it('held while the stop is still next: held and live work both present, no two boxes on one spot', () => {
    const plan = shipPlan({ initial: [spot('D1:0#0', 6)], step0: [spot('C1:0#0', 0), spot('C1:0#1', 1), spot('C1:0#2', 2), spot('C1:0#3', 5)] })
    const h = held('tressler', {
      unload: [unload('D1:0#0', 1, { placement: spot('D1:0#0', 6) })],
      load: [work('C1:0#0', { placement: spot('C1:0#0', 5) })]
    })
    const scene = overlayScene(h, plan)
    expect(scene.locationId).toBe('tressler')
    expect(scene.work!.unload.map((b) => b.id)).toEqual(['held:D1:0#0'])
    expect(scene.work!.load.map((b) => b.id)).toEqual(['held:C1:0#0', 'C1:0#0', 'C1:0#1', 'C1:0#2', 'C1:0#3'])
    expect(scene.before.placements.map((p) => [p.boxId, p.x])).toEqual([['held:D1:0#0', 6]])
    expect(scene.after.placements.map((p) => [p.boxId, p.x])).toEqual([['C1:0#0', 0], ['C1:0#1', 1], ['C1:0#2', 2], ['held:C1:0#0', 5]])
    const spots = scene.after.placements.map((p) => `${p.bayId}:${p.x}:${p.y}:${p.z}`)
    expect(new Set(spots).size).toBe(spots.length)
  })

  it('held and live unloads at one place number their pull order on from each other: every badge is unique', () => {
    const plan = shipPlan({ stops: [planView().stops[1]!] })
    const live = stopWork(plan)!
    expect(live.locationId).toBe('seraphim')
    expect(live.unload.length).toBeGreaterThan(0)
    const h = held('seraphim', {
      unload: [unload('X#0', 1, { placement: spot('X#0', 6) }), unload('X#1', 2, { placement: spot('X#1', 7) })]
    })
    const scene = overlayScene(h, plan)
    const orders = scene.work!.unload.map((b) => b.order)
    expect(orders).toEqual([1, 2, ...live.unload.map((b) => b.order + 2)])
    expect(new Set(orders).size).toBe(orders.length)
    // the UNLOAD step's badges are those orders
    const steps = overlaySteps(scene.work, new Map(), nameOf)
    const badges = Object.values(stepCanvas(scene, steps, 0).highlight)
    expect(badges).toEqual(orders.map(String))
  })

  it('a held box whose bay no longer exists is dropped from the phases, the work and the boxes; an off-grid one stays', () => {
    const plan = shipPlan({ stops: [planView().stops[1]!] })
    const h = held('tressler', {
      load: [
        work('C1:0#0', { placement: spot('C1:0#0', 0, 'gone') }),
        work('C1:0#1', { placement: spot('C1:0#1', 0, OFFGRID_BAY), offGrid: true })
      ]
    })
    const scene = overlayScene(h, plan)
    expect(scene.work!.load.map((b) => b.id)).toEqual(['held:C1:0#1'])
    expect(scene.after.placements).toEqual([])
    expect(scene.after.offGrid.map((p) => p.boxId)).toEqual(['held:C1:0#1'])
    expect(scene.boxes.map((b) => b.id)).not.toContain('held:C1:0#0')
  })

  it('no ship: held boxes are dropped, nothing throws', () => {
    const plan = planView()
    const h = held('tressler', { load: [work('C1:0#0', { placement: spot('C1:0#0', 0) })], unload: [unload('D1:0#0', 1)] })
    const scene = overlayScene(h, plan)
    expect(scene.work).toEqual(stopWork(plan))
    expect(scene.boxes).toEqual(plan.hold.boxes)
    expect([...scene.before.placements, ...scene.after.placements].some((p) => p.boxId.startsWith('held:'))).toBe(false)
  })

  it('a box id held twice gets unique scene ids, counted across unloads and loads', () => {
    const plan = shipPlan({ stops: [planView().stops[1]!] })
    const h = held('tressler', {
      unload: [unload('C1:0#0', 1, { placement: spot('C1:0#0', 3) })],
      load: [work('C1:0#0', { placement: spot('C1:0#0', 4) }), work('C1:0#0', { placement: spot('C1:0#0', 5) })]
    })
    const scene = overlayScene(h, plan)
    expect(scene.work!.unload.map((b) => b.id)).toEqual(['held:C1:0#0'])
    expect(scene.work!.load.map((b) => b.id)).toEqual(['held:C1:0#0~2', 'held:C1:0#0~3'])
    expect(scene.before.placements.map((p) => p.boxId)).toEqual(['held:C1:0#0'])
    expect(scene.after.placements.map((p) => p.boxId)).toEqual(['held:C1:0#0~2', 'held:C1:0#0~3'])
    const ids = scene.boxes.map((b) => b.id)
    expect(ids.filter((id) => id.startsWith('held:'))).toEqual(['held:C1:0#0', 'held:C1:0#0~2', 'held:C1:0#0~3'])
    expect(new Set(ids).size).toBe(ids.length)
  })
})

const drops = (locationId: string) => ({ locationId, drops: [{}] as never[] })
const letters = dropLetters([drops('ruin'), drops('gaslight')])
const NAMES: Record<string, string> = { ruin: 'Ruin Station', gaslight: 'Gaslight' }
const nameOf = (id: string): string => NAMES[id] ?? id

const stationWork: StopWork = {
  locationId: 'everus',
  unload: [unload('u1', 1, { size: 32 }), unload('u2', 2, { size: 32 }), unload('u3', 3), unload('u4', 4), unload('u5', 5)],
  load: [
    work('a1', { contractId: 'C1' }), work('a2', { contractId: 'C1' }), work('g1', { destId: 'gaslight', commodity: 'Titanium', size: 32, contractId: 'C4' }),
    work('a3', { contractId: 'C2' }), work('n1', { destId: null, commodity: 'Gold', contractId: 'C5' }), work('a4', { contractId: 'C2' }),
    work('t1', { commodity: 'Titanium', size: 32, contractId: 'C3' }), work('t2', { commodity: 'Titanium', size: 32, contractId: 'C3' }),
    work('g2', { destId: 'gaslight', commodity: 'Titanium', size: 8, contractId: 'C4' }), work('g3', { destId: 'gaslight', commodity: 'Titanium', size: 32, contractId: 'C4' })
  ]
}

describe('overlaySteps', () => {
  it('no work, no steps', () => {
    expect(overlaySteps(null, letters, nameOf)).toEqual([])
  })

  it('UNLOAD first, then one step per destination by descending letter rank, unknown destination last', () => {
    expect(overlaySteps(stationWork, letters, nameOf).map((s) => s.key)).toEqual(['unload', 'load:gaslight', 'load:ruin', 'load:'])
  })

  it('no UNLOAD step when nothing comes off', () => {
    expect(overlaySteps({ ...stationWork, unload: [] }, letters, nameOf).map((s) => s.key)).toEqual(['load:gaslight', 'load:ruin', 'load:'])
  })

  it('titles, lines and footers', () => {
    const [u, g, r, n] = overlaySteps(stationWork, letters, nameOf)
    expect(u).toEqual({ key: 'unload', kind: 'unload', title: 'UNLOAD · 5 BOXES', lines: [], commodities: [], footer: '88 SCU', destId: null, boxIds: ['u1', 'u2', 'u3', 'u4', 'u5'] })
    expect(g).toEqual({
      key: 'load:gaslight', kind: 'load', title: 'B · GASLIGHT', lines: ['Titanium · 2 × 32 · 1 × 8 SCU'], commodities: ['Titanium'], footer: '1 CONTRACT · 72 SCU', destId: 'gaslight',
      boxIds: ['g1', 'g2', 'g3']
    })
    expect(r).toEqual({
      key: 'load:ruin', kind: 'load', title: 'A · RUIN STATION', lines: ['Agricium · 4 × 8 SCU', 'Titanium · 2 × 32 SCU'], commodities: ['Agricium', 'Titanium'], footer: '3 CONTRACTS · 96 SCU',
      destId: 'ruin', boxIds: ['a1', 'a2', 'a3', 'a4', 't1', 't2']
    })
    expect(n).toMatchObject({ key: 'load:', title: '? · UNKNOWN DESTINATION', lines: ['Gold · 1 × 8 SCU'], commodities: ['Gold'], footer: '1 CONTRACT · 8 SCU', destId: null, boxIds: ['n1'] })
  })

  it('each line names its commodity beside it, for its cargo mark', () => {
    for (const s of overlaySteps(stationWork, letters, nameOf)) {
      expect(s.commodities).toHaveLength(s.lines.length)
      s.lines.forEach((l, i) => expect(l.startsWith(`${s.commodities[i]} · `)).toBe(true))
    }
  })

  it('one box to pull reads 1 BOX', () => {
    expect(overlaySteps({ ...stationWork, unload: [unload('u1', 1)], load: [] }, letters, nameOf)[0]!.title).toBe('UNLOAD · 1 BOX')
  })
})

describe('stepCanvas', () => {
  const before = { placements: [spot('u1', 0), spot('u2', 1), spot('stay', 2)], offGrid: [] }
  const after = { placements: [spot('stay', 2), spot('a1', 3), spot('g1', 4)], offGrid: [spot('n1', 0, OFFGRID_BAY)] }
  const scene: OverlayScene = {
    locationId: 'everus', held: false, before, after, boxes: [],
    work: { locationId: 'everus', unload: [unload('u1', 1), unload('u2', 2)], load: [work('a1'), work('g1', { destId: 'gaslight' }), work('n1', { destId: null })] }
  }
  const steps = overlaySteps(scene.work, letters, nameOf)

  it('UNLOAD: the hold on arrival, its boxes lit with their pull order', () => {
    expect(stepCanvas(scene, steps, 0)).toEqual({ ...before, highlight: { u1: '1', u2: '2' }, bright: ['u1', 'u2'] })
  })

  it('a destination: the hold after the loads, every load box marked, the step’s boxes bright', () => {
    expect(steps[1]!.key).toBe('load:gaslight')
    expect(stepCanvas(scene, steps, 1)).toEqual({ ...after, highlight: { a1: '', g1: '', n1: '' }, bright: ['g1'] })
  })

  it('no steps: the hold after, nothing marked', () => {
    expect(stepCanvas(scene, [], 0)).toEqual({ ...after, highlight: {}, bright: [] })
  })
})

describe('stepIndex', () => {
  it('wraps both ways; no steps is 0', () => {
    expect(stepIndex(-1, 0, 3)).toBe(2)
    expect(stepIndex(7, 4, 3)).toBe(0)
    expect(stepIndex(5, 0, 0)).toBe(0)
    expect(stepIndex(5, 4, 3)).toBe(1)
  })
})

describe('cardSlot: F7 / F8 never wrap; one press past the last step is the FINISH check', () => {
  it('stays at the first step going back, and drops the extra presses', () => {
    expect(cardSlot(-2, 0, 3, true)).toEqual({ index: 0, finish: false, base: -2, confirm: false })
  })
  it('one press past the last step is the check; a press past it is DONE AS PLANNED, and the slot stays', () => {
    expect(cardSlot(2, 0, 3, true)).toEqual({ index: 2, finish: false, base: 0, confirm: false })
    expect(cardSlot(3, 0, 3, true)).toEqual({ index: 2, finish: true, base: 0, confirm: false })
    expect(cardSlot(4, 0, 3, true)).toEqual({ index: 2, finish: true, base: 1, confirm: true })
  })
  it('a held stop (recorded already) has no check: the last step stays', () => {
    expect(cardSlot(5, 0, 3, false)).toEqual({ index: 2, finish: false, base: 3, confirm: false })
  })
  it('with no steps, the check is one press away', () => {
    expect(cardSlot(0, 0, 0, true)).toMatchObject({ finish: false })
    expect(cardSlot(1, 0, 0, true)).toMatchObject({ finish: true, confirm: false })
  })
})

describe('the next-stop bar', () => {
  const base = planView().stops[0]!
  const stops = (...ids: string[]): Pick<PlanView, 'stops'> => ({ stops: ids.map((locationId) => ({ ...base, locationId })) })
  const view = (over: Partial<ViewState> = {}): ViewState => ({ camera: null, held: null, arrivedSince: false, ...over })
  const state = { currentLocation: 'everus' }

  it('NEXT is the route’s next stop, as Route names it (spec stop-advance §2.6); AT is left out when it is that stop', () => {
    expect(barPlaces(state, stops('tressler', 'ruin'), view({ held: held('tressler', {}) }))).toEqual({ at: null, next: 'tressler' })
    expect(barPlaces(state, stops('ruin'), view({ held: held('tressler', {}) }))).toEqual({ at: 'tressler', next: 'ruin' })
  })

  it('after a quantum arrival there is no AT', () => {
    expect(barPlaces(state, stops('ruin'), view({ arrivedSince: true }))).toEqual({ at: null, next: 'ruin' })
  })

  it('at the first stop: NEXT is that stop, never the one after (the old NEXT skipped the stop the ship was at)', () => {
    expect(barPlaces(state, stops('everus', 'ruin'), null)).toEqual({ at: null, next: 'everus' })
    expect(barPlaces(state, stops('tressler', 'ruin'), view())).toEqual({ at: 'everus', next: 'tressler' })
  })

  it('no stops: no NEXT', () => {
    expect(barPlaces(state, stops(), view())).toEqual({ at: 'everus', next: null })
  })

  it('reads AT · NEXT, NEXT alone, or NO ROUTE', () => {
    expect(barText('Everus Harbor', 'Ruin Station')).toBe('AT EVERUS HARBOR · NEXT ▸ RUIN STATION')
    expect(barText(null, 'Ruin Station')).toBe('NEXT ▸ RUIN STATION')
    expect(barText('Everus Harbor', null)).toBe('NO ROUTE')
    expect(barText(null, null)).toBe('NO ROUTE')
  })
})

describe('clampPiece', () => {
  it('keeps a piece inside the display', () => {
    const p = clampPiece({ x: 1.4, y: -0.2, width: 0.22, height: 0.3 })
    expect(p.x).toBeCloseTo(0.89, 10)
    expect(p).toMatchObject({ y: 0, width: 0.22, height: 0.3 })
    expect(clampPiece({ x: 0.5, y: 0.9, width: 0.2, height: 0.3 }).y).toBeCloseTo(0.7, 10)
  })

  it('a non-finite height counts as 0: the top stays a number', () => {
    for (const height of [Number.NaN, Number.POSITIVE_INFINITY]) {
      const p = clampPiece({ x: 0.5, y: 0.4, width: 0.22, height })
      expect(p.y).toBe(0.4)
      expect(p.height).toBe(0)
    }
    expect(clampPiece({ x: 0.5, y: 1.4, width: 0.22, height: Number.NaN }).y).toBe(1)
  })

  it('a non-finite position falls back to the centre top', () => {
    expect(clampPiece({ x: Number.NaN, y: Number.POSITIVE_INFINITY, width: 0.22, height: 0.3 })).toMatchObject({ x: 0.5, y: 0 })
  })

  it('the card width stays between its minimum and maximum', () => {
    expect(clampPiece({ x: 0.5, y: 0, width: 0.9, height: 0.3 }, CARD_MIN, CARD_MAX).width).toBe(0.45)
    expect(clampPiece({ x: 0.5, y: 0, width: 0.05, height: 0.3 }, CARD_MIN, CARD_MAX).width).toBe(0.12)
    expect(CARD_SIZES).toEqual({ S: 0.16, M: 0.22, L: 0.3 })
  })
})
