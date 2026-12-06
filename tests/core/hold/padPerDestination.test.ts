import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { loadReferenceData } from '@core/data/load'
import { boxFrameExtents } from '@core/hold/frame'
import { holdFor } from '@core/hold/grids'
import { planHold } from '@core/hold/planner'
import type { Bay, BoxPlacement, HoldEvent, PlanBox, PlanHoldResult } from '@core/hold/types'

const ref = loadReferenceData(resolve(__dirname, '../../../data/reference'))
const bays = (ship: string): Bay[] => holdFor(ship, ref.holdData, 0).bays
const HULL_B = bays('MISC Hull B')
const NONE = { fixed: [], pins: [] }

/** one unit: boxes of the given sizes, dropped at event `dropIndex` */
function unit(prefix: string, sizes: number[], dropIndex: number): PlanBox[] {
  return sizes.map((size, i) => ({ id: `${prefix}-${size}-${i}`, size, dropIndex, group: prefix }))
}

/**
 * A route as planner events: event 0 is the cargo aboard before the route (none here), stop i is
 * event i + 1. `picks[i]` lists the units loaded at stop i as [label, dropStop, sizes].
 */
function route(stops: number, picks: Array<Array<[string, number, number[]]>>): HoldEvent[] {
  const events: HoldEvent[] = Array.from({ length: stops + 1 }, () => ({ load: [], drop: [] }))
  picks.forEach((list, i) => {
    for (const [label, dropStop, sizes] of list) {
      const boxes = unit(label, sizes, dropStop + 1)
      events[i + 1]!.load.push(...boxes)
      events[dropStop + 1]!.drop.push(...boxes.map((b) => b.id))
    }
  })
  return events
}

/** drop stop (event index) of every box id */
function dropOf(events: HoldEvent[]): Map<string, number> {
  const at = new Map<string, number>()
  for (const ev of events) for (const b of ev.load) at.set(b.id, b.dropIndex)
  return at
}

/** bayId → the drop stops it holds at one step */
function stopsByBay(events: HoldEvent[], result: PlanHoldResult, step: number): Map<string, Set<number>> {
  const drop = dropOf(events)
  const by = new Map<string, Set<number>>()
  for (const p of result.steps[step]!.placements) (by.get(p.bayId) ?? by.set(p.bayId, new Set()).get(p.bayId)!).add(drop.get(p.boxId)!)
  return by
}

const mixed = (by: Map<string, Set<number>>): string[] => [...by].filter(([, s]) => s.size > 1).map(([id]) => id)
const homeless = (r: PlanHoldResult): number => new Set(r.steps.flatMap((s) => s.unplaced)).size
const concessions = (r: PlanHoldResult): number => new Set(r.steps.flatMap((s) => s.concessions.map((c) => c.boxId))).size

describe('one pad per destination (MISC Hull B)', () => {
  // each destination's 20 SCU comes in two pickups (4 then 16): before this rule a later destination's 4 SCU took
  // the free end of an earlier destination's pad
  it('three destinations of 20 SCU each use three pads', () => {
    const events = route(5, [
      [['X', 2, [4]], ['Y', 3, [4]], ['Z', 4, [4]]],
      [['X2', 2, [16]], ['Y2', 3, [16]], ['Z2', 4, [16]]],
      [],
      [],
      []
    ])
    const result = planHold(HULL_B, events, NONE)
    expect(homeless(result)).toBe(0)
    for (const step of [1, 2]) expect(mixed(stopsByBay(events, result, step)), `step ${step}`).toEqual([])
    expect(stopsByBay(events, result, 2).size).toBe(3)
  })

  // Y drops first and takes a pad; X is too big for any one pad, so it spills: before this rule into Y's pad first
  it('a destination larger than one pad spans pads without mixing', () => {
    const events = route(3, [[['X', 2, [16, 16, 16, 2]], ['Y', 1, [16, 4]]], [], []])
    const result = planHold(HULL_B, events, NONE)
    expect(homeless(result)).toBe(0)
    const by = stopsByBay(events, result, 1)
    expect(mixed(by)).toEqual([])
    const xPads = [...by].filter(([, s]) => s.has(3)).map(([id]) => id)
    expect(xPads).toHaveLength(2)
  })

  it('more cargo than empty pads falls back to mixing and leaves nothing homeless', () => {
    // the planner before the one-pad rule (6775fcd) left this many boxes homeless on this route
    const BASELINE_HOMELESS = 0
    const picks: Array<[string, number, number[]]> = Array.from({ length: 16 }, (_, i) => [`D${i}`, i + 1, [16, 4]])
    const events = route(17, [picks, ...Array.from({ length: 16 }, () => [])])
    const result = planHold(HULL_B, events, NONE)
    expect(homeless(result)).toBeLessThanOrEqual(BASELINE_HOMELESS)
    expect(result.steps[1]!.placements).toHaveLength(32)
    // 16 destinations, 16 pads: each still gets its own
    expect(mixed(stopsByBay(events, result, 1))).toEqual([])
  })

  it('mixes once every pad is taken, with nothing homeless', () => {
    const picks: Array<[string, number, number[]]> = Array.from({ length: 20 }, (_, i) => [`D${i}`, i + 1, [8, 4]])
    const events = route(21, [picks, ...Array.from({ length: 20 }, () => [])])
    const result = planHold(HULL_B, events, NONE)
    expect(homeless(result)).toBe(0)
    expect(stopsByBay(events, result, 1).size).toBe(16)
  })

  it('a pinned box claims its pad', () => {
    // X (the last drop) has its 16 SCU box pinned at the deep end of hold-5; nine destinations of 8 SCU drop before it.
    // Before this rule hold-5 counted as an unopened pad, so another destination landed in its free cells
    const others: Array<[string, number, number[]]> = Array.from({ length: 9 }, (_, i) => [`D${i}`, i + 1, [4, 4]])
    const events = route(11, [[...others, ['X', 10, [16, 4]]], ...Array.from({ length: 10 }, () => [])])
    const pad = HULL_B.find((b) => b.id === 'hold-5')!
    const pinned = 'X-16-0'
    const pin: BoxPlacement = { boxId: pinned, bayId: 'hold-5', x: 0, y: 0, z: 4, ...boxFrameExtents(pad, 16, false)!, rotated: false }
    const result = planHold(HULL_B, events, { fixed: [], pins: [pin] })
    expect(homeless(result)).toBe(0)
    const at = result.steps[1]!.placements
    expect(at.find((p) => p.boxId === pinned)?.bayId).toBe('hold-5')
    const drop = dropOf(events)
    expect(new Set(at.filter((p) => p.bayId === 'hold-5').map((p) => drop.get(p.boxId)))).toEqual(new Set([11]))
    // X's other box joins its pinned box
    expect(at.find((p) => p.boxId === 'X-4-1')?.bayId).toBe('hold-5')
    expect(mixed(stopsByBay(events, result, 1))).toEqual([])
  })
})

describe('regression routes: no FILO concessions (hold-filo-diagnosis §2)', () => {
  // stops are 0-based; [label, drop stop, box sizes]
  const ROUTES: Record<string, { stops: number; picks: Array<Array<[string, number, number[]]>> }> = {
    small: { stops: 3, picks: [[['B', 1, [32, 16, 2]], ['C', 2, [32, 8, 2]]], [], []] },
    A: {
      stops: 4,
      picks: [
        [['B', 1, [32, 32, 32, 24, 8]], ['C', 2, [32, 32, 32, 32, 16, 8, 8]], ['D', 3, [32, 32, 32, 32, 32, 24]]],
        [['D2', 3, [32, 24, 16, 8, 4, 2, 1]]],
        [],
        []
      ]
    },
    B: {
      stops: 6,
      picks: [
        [
          ['C', 2, [32, 32, 32, 32, 32, 32, 32, 32, 24, 16]],
          ['D', 3, [32, 32, 32, 32, 32, 32, 32, 24, 8, 4]],
          ['F', 5, [32, 32, 32, 32, 32, 32, 16, 2]]
        ],
        [['E', 4, [32, 32, 32, 32, 32, 32, 32, 32, 32, 24, 8, 4, 2]], ['F2', 5, [32, 32, 32, 32, 32, 32, 32, 32, 32, 32, 24]]],
        [],
        [],
        [],
        []
      ]
    },
    C: {
      stops: 5,
      picks: [
        [['D', 3, [32, 32, 32, 16]], ['E', 4, [32, 32, 32, 32, 24, 8]]],
        [['C', 2, [32, 32, 24, 4, 2]], ['D2', 3, [32, 32, 32, 24, 2]]],
        [],
        [],
        []
      ]
    }
  }
  const SCU = { small: 92, A: 559, B: 1436, C: 488 }

  for (const ship of ['Drake Ironclad', 'Crusader C2 Hercules Starlifter'])
    for (const [name, r] of Object.entries(ROUTES)) {
      it(`${ship}, route ${name}`, () => {
        const events = route(r.stops, r.picks)
        expect(events.flatMap((e) => e.load).reduce((a, b) => a + b.size, 0)).toBe(SCU[name as keyof typeof SCU])
        const result = planHold(bays(ship), events, NONE)
        expect(concessions(result)).toBe(0)
      })
    }
})
