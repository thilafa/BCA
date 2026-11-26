import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { loadReferenceData } from '@core/data/load'
import { BOX_DIMS } from '@core/hold/boxGeometry'
import { holdFor } from '@core/hold/grids'
import { planHold } from '@core/hold/planner'
import type { Bay, BoxPlacement, HoldEvent, PlanBox, PlanHoldResult } from '@core/hold/types'

const ref = loadReferenceData(resolve(__dirname, '../../../data/reference'))
const C2 = holdFor('Crusader C2 Hercules Starlifter', ref.holdData, 0).bays
const NONE = { fixed: [], pins: [] }

function boxes(prefix: string, size: number, count: number, dropIndex: number): PlanBox[] {
  return Array.from({ length: count }, (_, i) => ({ id: `${prefix}-${size}-${i}`, size, dropIndex, group: prefix }))
}

/** the drop event index of every box */
function dropSteps(events: HoldEvent[]): Map<string, number> {
  const at = new Map<string, number>()
  events.forEach((ev, i) => ev.drop.forEach((id) => at.set(id, i)))
  return at
}

const overlaps = (a0: number, a1: number, b0: number, b1: number): boolean => a0 < b1 && b0 < a1

function expectSound(bays: Bay[], events: HoldEvent[], result: PlanHoldResult): void {
  const byId = new Map(bays.map((b) => [b.id, b]))
  const sizeOf = new Map(events.flatMap((ev) => ev.load).map((b) => [b.id, b.size]))
  result.steps.forEach((step) => {
    for (const p of step.placements) {
      const bay = byId.get(p.bayId)!
      expect(bay, p.boxId).toBeDefined()
      expect(p.x >= 0 && p.y >= 0 && p.z >= 0, `${p.boxId} inside`).toBe(true)
      expect(p.x + p.w <= bay.w && p.y + p.h <= bay.h && p.z + p.l <= bay.l, `${p.boxId} inside`).toBe(true)
      const dims = BOX_DIMS[sizeOf.get(p.boxId)!]!
      expect({ w: p.w, l: p.l, h: p.h }).toEqual(p.rotated ? { w: dims.l, l: dims.w, h: dims.h } : dims)
    }
    for (let i = 0; i < step.placements.length; i++)
      for (let j = i + 1; j < step.placements.length; j++) {
        const a = step.placements[i]!
        const b = step.placements[j]!
        const clash =
          a.bayId === b.bayId &&
          overlaps(a.x, a.x + a.w, b.x, b.x + b.w) &&
          overlaps(a.y, a.y + a.h, b.y, b.y + b.h) &&
          overlaps(a.z, a.z + a.l, b.z, b.z + b.l)
        expect(clash, `${a.boxId} overlaps ${b.boxId}`).toBe(false)
      }
  })
}

/** every pair in one lane (same across and height span) where the box nearer the exit leaves later */
function laneViolations(bays: Bay[], events: HoldEvent[], result: PlanHoldResult): string[] {
  const byId = new Map(bays.map((b) => [b.id, b]))
  const drop = dropSteps(events)
  const bad: string[] = []
  result.steps.forEach((step, i) => {
    const conceded = new Set(step.concessions.map((c) => c.boxId))
    for (const a of step.placements)
      for (const b of step.placements) {
        if (a === b || a.bayId !== b.bayId) continue
        const bay = byId.get(a.bayId)!
        const alongZ = bay.exit.axis === 'z'
        const len = alongZ ? bay.l : bay.w
        // [start, end) measured inward from the exit
        const depth = (p: BoxPlacement): [number, number] => {
          const at = alongZ ? p.z : p.x
          const size = alongZ ? p.l : p.w
          return bay.exit.dir === -1 ? [at, at + size] : [len - at - size, len - at]
        }
        const across = (p: BoxPlacement): [number, number] => (alongZ ? [p.x, p.x + p.w] : [p.z, p.z + p.l])
        const sameLane =
          overlaps(...across(a), ...across(b)) && overlaps(a.y, a.y + a.h, b.y, b.y + b.h)
        const bInFront = depth(b)[1] <= depth(a)[0]
        if (sameLane && bInFront && drop.get(b.boxId)! > drop.get(a.boxId)! && !conceded.has(a.boxId) && !conceded.has(b.boxId))
          bad.push(`step ${i}: ${b.boxId} blocks ${a.boxId}`)
      }
  })
  return bad
}

/** load every box at stop 0, then drop each destination in turn */
function deliveryRun(loads: PlanBox[][]): HoldEvent[] {
  return [{ load: loads.flat(), drop: [] }, ...loads.map((group) => ({ load: [], drop: group.map((b) => b.id) }))]
}

const THREE_DROPS = deliveryRun([
  [...boxes('a', 32, 3, 0), ...boxes('a', 16, 2, 0), ...boxes('a', 2, 4, 0)],
  [...boxes('b', 32, 3, 1), ...boxes('b', 8, 3, 1), ...boxes('b', 1, 4, 1)],
  [...boxes('c', 32, 4, 2), ...boxes('c', 24, 2, 2), ...boxes('c', 4, 2, 2)]
])

describe('planHold', () => {
  it('places every box inside its bay, without overlaps, at its box dimensions', () => {
    const result = planHold(C2, THREE_DROPS, NONE)
    expect(result.steps).toHaveLength(THREE_DROPS.length)
    expect(result.steps[0]!.unplaced).toEqual([])
    expect(result.steps[0]!.placements).toHaveLength(THREE_DROPS[0]!.load.length)
    expectSound(C2, THREE_DROPS, result)
  })

  it('C2 with 3 drops: no later delivery stands between a box and the exit unless conceded', () => {
    const result = planHold(C2, THREE_DROPS, NONE)
    expect(laneViolations(C2, THREE_DROPS, result)).toEqual([])
    // the C2 has room to keep delivery order without any concession
    expect(result.steps.flatMap((s) => s.concessions)).toEqual([])
  })

  it('reports a box seated out of delivery order as a peel concession', () => {
    // one lane, two cells deep; the later delivery is pinned at the door
    const lane: Bay = { ...C2[1]!, id: 'lane', w: 1, l: 2, h: 1, scu: 2 }
    const events = deliveryRun([boxes('a', 1, 1, 0), boxes('b', 1, 1, 1)])
    const pin: BoxPlacement = { boxId: 'b-1-0', bayId: 'lane', x: 0, y: 0, z: 0, w: 1, l: 1, h: 1, rotated: false }
    const result = planHold([lane], events, { fixed: [], pins: [pin] })
    expect(result.steps[0]!.unplaced).toEqual([])
    expect(result.steps[0]!.concessions).toContainEqual({ boxId: 'a-1-0', kind: 'peel' })
    expect(laneViolations([lane], events, result)).toEqual([])
  })

  it('a box is aboard from its load step until its drop step', () => {
    const result = planHold(C2, THREE_DROPS, NONE)
    const ids = (i: number) => result.steps[i]!.placements.map((p) => p.boxId).sort()
    const all = THREE_DROPS[0]!.load.map((b) => b.id)
    expect(ids(0)).toEqual([...all].sort())
    expect(ids(1)).toEqual(all.filter((id) => !id.startsWith('a-')).sort())
    expect(ids(3)).toEqual([])
  })

  it('fixed boxes keep their exact coordinates across re-plans', () => {
    const big = boxes('f', 32, 1, 1)[0]!
    const at: BoxPlacement = { boxId: big.id, bayId: 'large-c2', x: 0, y: 0, z: 3, w: 8, l: 2, h: 2, rotated: true }
    const first: HoldEvent[] = [
      { load: [big, ...boxes('g', 16, 4, 0)], drop: [] },
      { load: boxes('h', 8, 6, 2), drop: boxes('g', 16, 4, 0).map((b) => b.id) },
      { load: [], drop: [big.id] },
      { load: [], drop: boxes('h', 8, 6, 2).map((b) => b.id) }
    ]
    const second: HoldEvent[] = [{ ...first[0]!, load: [...first[0]!.load, ...boxes('k', 24, 3, 0)] }, ...first.slice(1)]
    for (const events of [first, second]) {
      const result = planHold(C2, events, { fixed: [at], pins: [] })
      for (const i of [0, 1]) expect(result.steps[i]!.placements.find((p) => p.boxId === big.id)).toEqual(at)
      expect(result.steps[2]!.placements.find((p) => p.boxId === big.id)).toBeUndefined()
      expectSound(C2, events, result)
    }
  })

  it('a fixed box may sit in a reference-only bay; planned boxes never go there', () => {
    const pad: Bay = { ...C2[1]!, id: 'pad', name: 'Pad', autoLoad: false }
    const bays = [...C2, pad]
    const kept = boxes('p', 8, 1, 0)[0]!
    const at: BoxPlacement = { boxId: kept.id, bayId: 'pad', x: 0, y: 0, z: 0, w: 2, l: 2, h: 2, rotated: false }
    const events = deliveryRun([[kept, ...boxes('q', 32, 6, 0)]])
    const result = planHold(bays, events, { fixed: [at], pins: [] })
    expect(result.steps[0]!.placements.find((p) => p.boxId === kept.id)).toEqual(at)
    expect(result.steps[0]!.placements.filter((p) => p.bayId === 'pad')).toHaveLength(1)
  })

  it('respects a bay maxSize', () => {
    const small: Bay = { ...C2[1]!, maxSize: 8 }
    const events = deliveryRun([[...boxes('m', 32, 1, 0), ...boxes('m', 8, 2, 0)]])
    const result = planHold([small], events, NONE)
    expect(result.steps[0]!.unplaced).toEqual(['m-32-0'])
    expect(result.steps[0]!.placements.map((p) => p.boxId).sort()).toEqual(['m-8-0', 'm-8-1'])
  })

  it('honors a legal pin', () => {
    const events = deliveryRun([boxes('a', 16, 2, 0), boxes('b', 16, 2, 1)])
    const pin: BoxPlacement = { boxId: 'a-16-1', bayId: 'small-c2', x: 4, y: 0, z: 1, w: 2, l: 4, h: 2, rotated: false }
    const result = planHold(C2, events, { fixed: [], pins: [pin] })
    expect(result.steps[0]!.placements.find((p) => p.boxId === pin.boxId)).toEqual(pin)
    expectSound(C2, events, result)
  })

  it('ignores an illegal pin (outside the bay, or overlapping) and places the box normally', () => {
    const events = deliveryRun([boxes('a', 16, 2, 0), boxes('b', 16, 2, 1)])
    const fixed: BoxPlacement = { boxId: 'b-16-0', bayId: 'small-c2', x: 0, y: 0, z: 0, w: 2, l: 4, h: 2, rotated: false }
    const outside: BoxPlacement = { boxId: 'a-16-0', bayId: 'small-c2', x: 5, y: 0, z: 0, w: 2, l: 4, h: 2, rotated: false }
    const overlapping: BoxPlacement = { boxId: 'a-16-1', bayId: 'small-c2', x: 1, y: 0, z: 2, w: 2, l: 4, h: 2, rotated: false }
    const result = planHold(C2, events, { fixed: [fixed], pins: [outside, overlapping] })
    const step = result.steps[0]!
    expect(step.unplaced).toEqual([])
    for (const pin of [outside, overlapping]) {
      const got = step.placements.find((p) => p.boxId === pin.boxId)
      expect(got).toBeDefined()
      expect(got).not.toEqual(pin)
    }
    expectSound(C2, events, result)
  })

  it('fills the whole 696 SCU C2: every 32-SCU box that physically fits, topped up with 2-SCU boxes', () => {
    // 32-SCU boxes (2x8x2) fit 14 in Large C2 (8x15x4) and 6 in Small C2 (6x9x4); the 1-cell
    // strips left over take 2-SCU boxes turned across: 20*32 + 28*2 = 696
    const events = deliveryRun([[...boxes('z', 32, 20, 0), ...boxes('z', 2, 28, 0)]])
    const result = planHold(C2, events, NONE)
    expect(result.steps[0]!.unplaced).toEqual([])
    expect(result.steps[0]!.placements.reduce((n, p) => n + p.w * p.l * p.h, 0)).toBe(696)
    expectSound(C2, events, result)
  })

  it('lists boxes that cannot fit as unplaced at every step they should be aboard', () => {
    const many = boxes('u', 32, 24, 0)
    const events: HoldEvent[] = [
      { load: many, drop: [] },
      { load: [], drop: [] },
      { load: [], drop: many.map((b) => b.id) }
    ]
    const result = planHold(C2, events, NONE)
    const [s0, s1, s2] = result.steps
    expect(s0!.placements.length + s0!.unplaced.length).toBe(24)
    expect(s0!.unplaced.length).toBeGreaterThan(0)
    expect(s1!.unplaced).toEqual(s0!.unplaced)
    expect(s2!.unplaced).toEqual([])
    expect(s2!.placements).toEqual([])
  })

  it('is deterministic', () => {
    expect(planHold(C2, THREE_DROPS, NONE)).toEqual(planHold(C2, THREE_DROPS, NONE))
  })
})
