// Hold clusters (spec 2026-12-08): one region per destination, grown from the boxes aboard. Made-up contracts of the
// same shape as the owner's 2026-12-08 Ironclad run: one destination with four pickups (179, 280, 179, 280 + 179)
// over several stops, a second one picked three times, a third one picked twice and delivered mid-route.
import { describe, expect, it } from 'vitest'
import { holdFor } from '@core/hold/grids'
import { planHold, planHoldByDelivery } from '@core/hold/planner'
import type { Bay, BoxPlacement, HoldEvent, PlanBox, PlanHoldResult } from '@core/hold/types'
import type { Command, ManualContract } from '@core/model/commands'
import { emptyState, type PickupLeg } from '@core/model/types'
import { splitIntoBoxes } from '@core/plan/boxes'
import { Cycle, locId, ref } from './cycleHarness'

const SHIP = 'Drake Ironclad'
const IRONCLAD = holdFor(SHIP, ref.holdData, 0).bays
const loadable = IRONCLAD.filter((b) => b.autoLoad)
const capacityOf = (b: Bay): number => b.w * b.l * b.h

const A = locId('Everus Harbor')
const B = locId('Port Tressler')
const C = locId('Baijini Point')
const D = locId('Seraphim Station')
const E = locId('ARC-L1 Wide Forest Station')
const F = locId('CRU-L4 Shallow Fields Station')
const R = locId('HUR-L2 Faithful Dream Station')
const M = locId('MIC-L1 Shallow Frontier Station')
const N = locId('CRU-L1 Ambitious Dream Station')

const legs = (objectiveId: string, list: Array<[string, number]>): PickupLeg[] =>
  list.map(([location, scu], i) => ({ id: `${objectiveId}~p${i}`, location, rawLocation: null, scu, source: 'user' }))

function contract(id: string, minute: number, objectives: Array<[string, string, Array<[string, number]>]>): Command {
  const c: ManualContract = {
    id, title: id, status: 'active', origin: 'user', acceptedAt: `2026-12-08T09:${String(minute).padStart(2, '0')}:00.000Z`, reward: null, maxBoxSize: 32,
    objectives: objectives.map(([oid, dest, list]) => ({
      id: oid, commodity: 'Iron', rawCommodity: 'Iron', scuTotal: list.reduce((n, [, s]) => n + s, 0), destination: dest, rawDestination: null, pickups: legs(oid, list)
    })),
    provenance: {}, conflicts: []
  }
  return { type: 'contract.manual', origin: 'user', contract: c }
}

/** the owner-shaped run: stops A B C N D E F M R */
function ownerRun(): Cycle {
  const c = new Cycle(emptyState())
  c.op('setup', [
    { type: 'ship.select', origin: 'user', name: SHIP },
    { type: 'location.setCurrent', origin: 'user', id: A },
    contract('M', 1, [['M:0', M, [[A, 172], [B, 173], [F, 172]]]]),
    contract('N', 2, [['N:0', N, [[A, 222], [C, 222]]]]),
    contract('R', 3, [['R:0', R, [[B, 179], [C, 280], [D, 179], [E, 280]]], ['R:1', R, [[E, 179]]]]),
    { type: 'route.setManualOrder', origin: 'user', order: [A, B, C, N, D, E, F, M, R] }
  ])
  return c
}

const destOf = (boxId: string): string => boxId.slice(0, 1)
const spans = (a0: number, a1: number, b0: number, b1: number): boolean => a0 < b1 && b0 < a1
function touching(a: BoxPlacement, b: BoxPlacement): boolean {
  const ox = spans(a.x, a.x + a.w, b.x, b.x + b.w)
  const oy = spans(a.y, a.y + a.h, b.y, b.y + b.h)
  const oz = spans(a.z, a.z + a.l, b.z, b.z + b.l)
  const tx = a.x + a.w === b.x || b.x + b.w === a.x
  const ty = a.y + a.h === b.y || b.y + b.h === a.y
  const tz = a.z + a.l === b.z || b.z + b.l === a.z
  return (tx && oy && oz) || (ty && ox && oz) || (tz && ox && oy)
}

/** per destination key: bays used, clusters (face-contact components, per bay), SCU */
function groups(placements: BoxPlacement[], key: (boxId: string) => string): Map<string, { bays: Set<string>; clusters: number; scu: number }> {
  const out = new Map<string, { bays: Set<string>; clusters: number; scu: number }>()
  const by = new Map<string, BoxPlacement[]>()
  for (const p of placements) if (p.bayId !== 'offgrid') (by.get(key(p.boxId)) ?? by.set(key(p.boxId), []).get(key(p.boxId))!).push(p)
  for (const [k, ps] of by) {
    const parent = ps.map((_, i) => i)
    const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i]!)))
    for (let i = 0; i < ps.length; i++)
      for (let j = i + 1; j < ps.length; j++) if (ps[i]!.bayId === ps[j]!.bayId && touching(ps[i]!, ps[j]!)) parent[find(i)] = find(j)
    out.set(k, { bays: new Set(ps.map((p) => p.bayId)), clusters: new Set(ps.map((_, i) => find(i))).size, scu: ps.reduce((n, p) => n + p.w * p.l * p.h, 0) })
  }
  return out
}

/** the fewest bays whose cells could hold `scu` */
function minimalBays(scu: number): number {
  const caps = loadable.map(capacityOf).sort((a, b) => b - a)
  let k = 0
  let room = 0
  while (room < scu && k < caps.length) room += caps[k++]!
  return k
}

function expectClustered(placements: BoxPlacement[], key: (boxId: string) => string, label: string): void {
  for (const [k, g] of groups(placements, key)) {
    expect(g.bays.size, `${label}: ${k} uses ${[...g.bays].join(', ')}`).toBeLessThanOrEqual(minimalBays(g.scu) + 1)
    expect(g.clusters, `${label}: ${k} in ${g.clusters} clusters over ${g.bays.size} bays`).toBe(g.bays.size)
  }
}

describe('hold clusters on the Ironclad: the owner-shaped run through STOP COMPLETE', () => {
  it('boxes aboard never move or change size, and every destination stays in one cluster per bay, in few bays', () => {
    const c = ownerRun()
    // the plan from the start already keeps every destination together, at every stop
    const first = c.plan()
    first.hold.steps.forEach((step, i) => expectClustered(step.placements, destOf, `planned stop ${i}`))

    const seen = new Map<string, { size: number; spot: string }>()
    const spot = (p: BoxPlacement): string => `${p.bayId}:${p.x},${p.y},${p.z}:${p.w}x${p.l}x${p.h}`
    for (let i = 0; i < 12 && c.plan().stops.length > 0; i++) {
      const p = c.plan()
      const unloading = new Set(p.hold.steps[0]!.unload.map((u) => u.boxId))
      const bays = new Map([...groups(Object.values(c.state.boxPlacements), destOf)].map(([k, g]) => [k, g.bays.size]))
      c.completeStop(`stop ${i}`)
      const now = Object.values(c.state.boxPlacements)
      // F0: every box that stayed aboard keeps its id, size and spot
      for (const [id, was] of seen) {
        if (unloading.has(id)) continue
        const q = c.state.boxPlacements[id]
        expect(q, `stop ${i}: ${id} lost its spot`).toBeDefined()
        expect({ size: q!.w * q!.l * q!.h, spot: spot(q!) }, `stop ${i}: ${id}`).toEqual(was)
      }
      seen.clear()
      for (const q of now) seen.set(q.boxId, { size: q.w * q.l * q.h, spot: spot(q) })
      expectClustered(now, destOf, `after stop ${i}`)
      expect(c.plan().hold.warnings.filter((w) => w.includes('SEPARATE')), `after stop ${i}`).toEqual([])
      // no new bay for a destination while the bays it had still held enough free cells for what it loaded
      for (const [k, g] of groups(now, destOf)) {
        const had = bays.get(k) ?? 0
        if (had === 0 || g.bays.size <= had) continue
        expect(g.bays.size, `after stop ${i}: ${k} opened a bay`).toBeLessThanOrEqual(minimalBays(g.scu) + 1)
      }
    }
    expect(c.plan().stops).toEqual([])
  })
})

describe('a smaller destination aboard keeps the rows beside its boxes', () => {
  // the smoke run (HC-R7): M aboard in one bay; R, larger, comes later; M's next pickup still joins M's bay
  it('its next pickup grows from its boxes aboard, not into a second bay', () => {
    const c = new Cycle(emptyState())
    c.op('setup', [
      { type: 'ship.select', origin: 'user', name: SHIP },
      { type: 'location.setCurrent', origin: 'user', id: A },
      contract('M', 1, [['M:0', M, [[A, 172], [B, 173], [D, 172]]]]),
      contract('N', 2, [['N:0', N, [[A, 222], [C, 222]]]]),
      contract('R', 3, [['R:0', R, [[B, 179], [C, 280], [D, 179]]]]),
      { type: 'route.setManualOrder', origin: 'user', order: [A, B, C, N, D, M, R] }
    ])
    c.completeStop('A')
    c.completeStop('B')
    const m = groups(Object.values(c.state.boxPlacements), destOf).get('M')!
    expect(m.scu).toBe(345)
    expect([...m.bays]).toHaveLength(1)
    expect(m.clusters).toBe(1)
  })
})

// planner-level cases: events built by hand (event 0 = aboard before the route, stop i = event i + 1)
function box(prefix: string, size: number, i: number, dropIndex: number, dest: string): PlanBox {
  return { id: `${prefix}#${i}`, size, dropIndex, group: prefix.split('~')[0]!, dest }
}
function route(stops: number, picks: Array<Array<[string, string, number, number]>>): HoldEvent[] {
  const events: HoldEvent[] = Array.from({ length: stops + 1 }, () => ({ load: [], drop: [] }))
  picks.forEach((list, i) => {
    for (const [owner, dest, dropStop, scu] of list) {
      const boxes = splitIntoBoxes(scu, 32, [1, 2, 4, 8, 16, 24, 32]).map((size, k) => box(owner, size, k, dropStop + 1, dest))
      events[i + 1]!.load.push(...boxes)
      events[dropStop + 1]!.drop.push(...boxes.map((b) => b.id))
    }
  })
  return events
}
const NONE = { fixed: [], pins: [] }
const homeless = (r: PlanHoldResult): number => new Set(r.steps.flatMap((s) => s.unplaced)).size
const destKey = (events: HoldEvent[]) => {
  const at = new Map(events.flatMap((e) => e.load.map((b) => [b.id, b.dest!] as const)))
  return (id: string): string => at.get(id)!
}
const fullest = (r: PlanHoldResult): BoxPlacement[] => r.steps.reduce((a, s) => (s.placements.length > a.length ? s.placements : a), [] as BoxPlacement[])

describe('region planner (Ironclad)', () => {
  // the owner-shaped run as one plan from an empty hold
  const owner = (order: 'as-run' | 'reordered'): HoldEvent[] =>
    order === 'as-run'
      ? route(9, [
          [['M~p0', 'M', 7, 172], ['N~p0', 'N', 3, 222]],
          [['M~p1', 'M', 7, 173], ['R~p0', 'R', 8, 179]],
          [['R~p1', 'R', 8, 280], ['N~p1', 'N', 3, 222]],
          [],
          [['R~p2', 'R', 8, 179]],
          [['R~p3', 'R', 8, 280], ['S~p0', 'R', 8, 179]],
          [['M~p2', 'M', 7, 172]],
          [],
          []
        ])
      : // the same pickups, R delivered before M
        route(9, [
          [['M~p0', 'M', 8, 172], ['N~p0', 'N', 3, 222]],
          [['M~p1', 'M', 8, 173], ['R~p0', 'R', 7, 179]],
          [['R~p1', 'R', 7, 280], ['N~p1', 'N', 3, 222]],
          [],
          [['R~p2', 'R', 7, 179]],
          [['R~p3', 'R', 7, 280], ['S~p0', 'R', 7, 179]],
          [['M~p2', 'M', 8, 172]],
          [],
          []
        ])

  it('plans every destination in one cluster per bay, in at most its minimal bays + 1, with nothing homeless', () => {
    const events = owner('as-run')
    const r = planHold(IRONCLAD, events, NONE)
    expect(homeless(r)).toBe(0)
    r.steps.forEach((s, i) => expectClustered(s.placements, destKey(events), `step ${i}`))
    expect(r.steps.flatMap((s) => s.separate ?? [])).toEqual([])
  })

  it('a reordered route keeps each destination in the same bays (M7)', () => {
    const bays = (events: HoldEvent[]): Record<string, string[]> => {
      const out: Record<string, Set<string>> = {}
      const key = destKey(events)
      for (const s of planHold(IRONCLAD, events, NONE).steps) for (const p of s.placements) (out[key(p.boxId)] ??= new Set()).add(p.bayId)
      return Object.fromEntries(Object.entries(out).map(([k, v]) => [k, [...v].sort()]))
    }
    expect(bays(owner('reordered'))).toEqual(bays(owner('as-run')))
  })

  it('a pickup joins the boxes of its destination already aboard instead of opening a fresh bay', () => {
    // 179 of R aboard at the far end of hold-1 (as confirmed), then 280 more for R: it grows from them
    const events = route(2, [[['R~p1', 'R', 1, 280]], []])
    const aboard = splitIntoBoxes(179, 32, [1, 2, 4, 8, 16, 24, 32]).map((size, k) => box('R~p0', size, k, 2, 'R'))
    const first = planHold(IRONCLAD, [{ load: aboard, drop: [] }, ...events.slice(1)], NONE)
    const fixed = first.steps[0]!.placements.map((placement) => ({ box: aboard.find((b) => b.id === placement.boxId)!, placement }))
    const r = planHold(IRONCLAD, [{ load: [], drop: [] }, ...events.slice(1)], { fixed, pins: [] })
    const after = r.steps[1]!.placements
    expect(new Set(after.map((p) => p.bayId)).size).toBe(1)
    expectClustered(after, () => 'R', 'after the pickup')
  })

  it('near or over capacity never leaves more boxes homeless than the delivery-order planner', () => {
    // 12 destinations of 150–260 SCU, all aboard at once at the last pickup: about 98% of the grid
    const picks: Array<Array<[string, string, number, number]>> = Array.from({ length: 13 }, () => [])
    const sizes = [260, 150, 220, 180, 170, 240, 160, 200, 150, 190, 130, 70]
    sizes.forEach((scu, i) => picks[i % 3]!.push([`D${i}~p0`, `D${i}`, 3 + i, scu]))
    const events = route(15, [...picks, [], []])
    const both = planHold(IRONCLAD, events, NONE)
    const legacy = planHoldByDelivery(IRONCLAD, events, NONE)
    expect(homeless(both)).toBeLessThanOrEqual(homeless(legacy))
    expect(fullest(both).length).toBeGreaterThan(0)
  })
})

describe('a separate group is the last resort, and the hold says so (HC-R5)', () => {
  // bay a (2×3×1) holds P's row and three Q boxes, bay b (2×2×1) is full of Q: a new P box has only a cell in Q's rows,
  // away from P's boxes
  const base = IRONCLAD.find((b) => b.id === 'hold-1')!
  const bayA: Bay = { ...base, id: 'a', x: 0, y: 0, z: 0, w: 2, l: 3, h: 1, scu: 6 }
  const bayB: Bay = { ...base, id: 'b', x: 4, y: 0, z: 0, w: 2, l: 2, h: 1, scu: 4 }
  const one = (id: string, dest: string, dropIndex: number): PlanBox => ({ id, size: 1, dropIndex, group: dest, dest })
  const at = (b: PlanBox, bayId: string, x: number, z: number) => ({ box: b, placement: { boxId: b.id, bayId, x, y: 0, z, w: 1, l: 1, h: 1, rotated: false } })
  const P = [one('P#0', 'P', 2), one('P#1', 'P', 2)]
  const Q = Array.from({ length: 7 }, (_, i) => one(`Q#${i}`, 'Q', 3))
  const fixed = [
    at(P[0]!, 'a', 0, 0), at(P[1]!, 'a', 1, 0), at(Q[0]!, 'a', 0, 1), at(Q[1]!, 'a', 1, 1), at(Q[2]!, 'a', 0, 2),
    at(Q[3]!, 'b', 0, 0), at(Q[4]!, 'b', 1, 0), at(Q[5]!, 'b', 0, 1), at(Q[6]!, 'b', 1, 1)
  ]
  const late = one('P~p1#0', 'P', 2)
  const events: HoldEvent[] = [
    { load: [], drop: [] },
    { load: [late], drop: [] },
    { load: [], drop: ['P#0', 'P#1', late.id] },
    { load: [], drop: Q.map((b) => b.id) }
  ]

  it("a box that can only go away from its group, into another destination's rows, is placed and marked separate", () => {
    const r = planHold([bayA, bayB], events, { fixed, pins: [] })
    expect(homeless(r)).toBe(0)
    expect(r.steps[1]!.separate).toEqual([late.id])
    expect(r.steps[0]!.separate).toBeUndefined()
  })

  it('one hold line per destination, at the first stop it is aboard', async () => {
    const { separateLines } = await import('@core/hold/routeHold')
    const r = planHold([bayA, bayB], events, { fixed, pins: [] })
    const stops = [{ locationId: A }, { locationId: R }, { locationId: M }] as never
    const boxes = [late, ...P, ...Q].map((b) => ({ id: b.id, size: 1, objectiveId: b.group, contractId: b.group, destId: b.dest === 'P' ? R : M, commodity: 'Iron' }))
    expect(separateLines({ stops }, r.steps, boxes, ref)).toEqual(['1 BOX FOR HUR-L2 FAITHFUL DREAM STATION SEPARATE FROM THEIR GROUP AT EVERUS HARBOR — NO ROOM BESIDE IT'])
  })
})

describe('clumps the owner (or an earlier plan) left are not separate groups (HC-R10)', () => {
  // centre bay 1: a full slice of nine 32s at the deep end and one 32 alone at the exit end, all for R; a new 32 for R
  // can only go beside the lone one (the four rows between them are too short)
  it('a pickup growing beside the smaller of two clumps aboard is not flagged', () => {
    const bay = 'hold-center-1'
    const big = (i: number, x: number, y: number) => {
      const b: PlanBox = { id: `R~p0#${i}`, size: 32, dropIndex: 2, group: 'R', dest: 'R' }
      return { box: b, placement: { boxId: b.id, bayId: bay, x, y, z: 12, w: 2, l: 8, h: 2, rotated: false } }
    }
    const fixed = [0, 2, 4].flatMap((x, i) => [0, 2, 4].map((y, j) => big(i * 3 + j, x, y)))
    const lone: PlanBox = { id: 'R~p1#0', size: 32, dropIndex: 2, group: 'R', dest: 'R' }
    fixed.push({ box: lone, placement: { boxId: lone.id, bayId: bay, x: 0, y: 0, z: 0, w: 2, l: 8, h: 2, rotated: false } })
    const fresh: PlanBox = { id: 'R~p2#0', size: 32, dropIndex: 2, group: 'R', dest: 'R' }
    const events: HoldEvent[] = [
      { load: [], drop: [] },
      { load: [fresh], drop: [] },
      { load: [], drop: [...fixed.map((f) => f.box.id), fresh.id] }
    ]
    const r = planHold(IRONCLAD, events, { fixed, pins: [] })
    const at = r.steps[1]!.placements.find((p) => p.boxId === fresh.id)!
    expect(at.bayId).toBe(bay)
    expect(at.z).toBe(0)
    expect(r.steps.flatMap((s) => s.separate ?? [])).toEqual([])
  })
})

describe('one destination delivered at two stops: its later boxes stay out of the way of its earlier ones', () => {
  // a one-lane bay (2 wide, 6 deep, exit at z 0) beside another bay of the same room; an 8 SCU box for R delivered at the
  // first R stop sits mid-lane; a new 8 SCU box for R delivered at the second R stop goes behind it, not in front
  it('the box delivered later goes deeper', () => {
    const base = IRONCLAD.find((b) => b.id === 'hold-1')!
    const lane: Bay = { ...base, id: 'lane', x: 0, y: 0, z: 0, w: 2, l: 6, h: 2, scu: 24 }
    const other: Bay = { ...base, id: 'other', x: 10, y: 0, z: 0, w: 2, l: 6, h: 2, scu: 24 }
    const early: PlanBox = { id: 'R:0#0', size: 8, dropIndex: 2, group: 'R:0', dest: 'R' }
    const later: PlanBox = { id: 'R:1~p0#0', size: 8, dropIndex: 3, group: 'R:1', dest: 'R' }
    const fixed = [{ box: early, placement: { boxId: early.id, bayId: 'lane', x: 0, y: 0, z: 2, w: 2, l: 2, h: 2, rotated: false } }]
    const events: HoldEvent[] = [{ load: [], drop: [] }, { load: [later], drop: [] }, { load: [], drop: [early.id] }, { load: [], drop: [later.id] }]
    const r = planHold([lane, other], events, { fixed, pins: [] })
    expect(r.steps[1]!.placements.find((p) => p.boxId === later.id)).toMatchObject({ bayId: 'lane', z: 4 })
  })
})

describe('a bay alone in its room has no row rule (HC-R11)', () => {
  // one bay, 4 wide and 1 deep, with a side aisle: P aboard in the only row; Q's box shares it without any concession
  it('another destination shares the row, strictly, without being a separate group', () => {
    const base = IRONCLAD.find((b) => b.id === 'hold-1')!
    const solo: Bay = { ...base, id: 'solo', x: 0, y: 0, z: 0, w: 4, l: 1, h: 1, scu: 4, aisles: ['x+'] }
    const p: PlanBox = { id: 'P#0', size: 1, dropIndex: 2, group: 'P', dest: 'P' }
    const q: PlanBox = { id: 'Q#0', size: 1, dropIndex: 2, group: 'Q', dest: 'Q' }
    const fixed = [{ box: p, placement: { boxId: p.id, bayId: 'solo', x: 0, y: 0, z: 0, w: 1, l: 1, h: 1, rotated: false } }]
    const r = planHold([solo], [{ load: [], drop: [] }, { load: [q], drop: [] }, { load: [], drop: [p.id, q.id] }], { fixed, pins: [] })
    expect(r.steps[1]!.unplaced).toEqual([])
    expect(r.steps[1]!.concessions).toEqual([])
    expect(r.steps[1]!.separate).toBeUndefined()
  })
})

describe('separate-group lines are capped like the blocked lines (HC-R15)', () => {
  it('three destinations, then one +N MORE line', async () => {
    const { separateLines } = await import('@core/hold/routeHold')
    const dests = [R, M, N, B, C]
    const boxes = dests.map((d, i) => ({ id: `x${i}#0`, size: 1, objectiveId: `x${i}`, contractId: `x${i}`, destId: d, commodity: 'Iron' }))
    const step = { placements: [], offGrid: [], moveBack: [], unplaced: [], concessions: [], separate: boxes.map((b) => b.id) }
    const lines = separateLines({ stops: [{ locationId: A }] as never }, [{ ...step, separate: [] }, step], boxes, ref)
    expect(lines).toHaveLength(4)
    expect(lines[3]).toBe('+2 MORE DESTINATIONS WITH BOXES SEPARATE FROM THEIR GROUP')
  })
})
