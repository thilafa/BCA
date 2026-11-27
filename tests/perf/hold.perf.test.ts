// Timing test for the hold planner. Runs in the sequential `perf` vitest project.
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { loadReferenceData } from '@core/data/load'
import { holdFor } from '@core/hold/grids'
import { planHold } from '@core/hold/planner'
import type { HoldEvent, PlanBox } from '@core/hold/types'
import { splitIntoBoxes } from '@core/plan/boxes'

const BUDGET_MS = 60
const data = loadReferenceData(resolve(__dirname, '../../data/reference'))
const C2 = holdFor('Crusader C2 Hercules Starlifter', data.holdData, 0).bays

/** median of `runs` timed calls after one untimed warm-up call */
function medianMs(fn: () => unknown, runs = 5): number {
  fn()
  const times: number[] = []
  for (let i = 0; i < runs; i++) {
    const t0 = performance.now()
    fn()
    times.push(performance.now() - t0)
  }
  times.sort((a, b) => a - b)
  return times[Math.floor(runs / 2)]!
}

// 10 contracts over 6 stops: [scu, pickup stop, drop stop, max box size]
const CONTRACTS: Array<[number, number, number, number]> = [
  [48, 0, 2, 32], [64, 0, 4, 16], [32, 0, 1, 8], [40, 1, 3, 4], [56, 1, 5, 32],
  [24, 0, 3, 16], [36, 2, 4, 8], [60, 2, 5, 32], [20, 1, 2, 4], [44, 3, 5, 16]
]

function tenContracts(): HoldEvent[] {
  const events: HoldEvent[] = Array.from({ length: 6 }, () => ({ load: [], drop: [] }))
  CONTRACTS.forEach(([scu, pickup, drop, maxBox], c) => {
    const boxes: PlanBox[] = splitIntoBoxes(scu, maxBox, [1, 2, 4, 8, 16, 24, 32]).map((size, i) => ({
      id: `c${c}-${i}`,
      size,
      dropIndex: drop,
      group: `o${c}`
    }))
    events[pickup]!.load.push(...boxes)
    events[drop]!.drop.push(...boxes.map((b) => b.id))
  })
  return events
}

describe('hold planner performance', () => {
  it('plans 10 contracts on a C2 in < 60 ms (median of 5)', () => {
    const events = tenContracts()
    const opts = { fixed: [], pins: [] }
    expect(events.flatMap((ev) => ev.load)).toHaveLength(41)
    const result = planHold(C2, events, opts)
    for (const step of result.steps) expect(step.unplaced).toEqual([])
    expect(medianMs(() => planHold(C2, events, opts))).toBeLessThan(BUDGET_MS)
  })
})
