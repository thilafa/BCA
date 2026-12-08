// Timing tests for the region planner (hold clusters, HC review): it runs on every commit and preview on Electron's main
// process. Runs in the sequential `perf` vitest project.
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { loadReferenceData } from '@core/data/load'
import { holdFor } from '@core/hold/grids'
import { planHold } from '@core/hold/planner'
import type { HoldEvent, PlanBox } from '@core/hold/types'
import { splitIntoBoxes } from '@core/plan/boxes'

const data = loadReferenceData(resolve(__dirname, '../../data/reference'))
const bays = (ship: string) => holdFor(ship, data.holdData, 0).bays
const SIZES = [1, 2, 4, 8, 16, 24, 32]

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

/** contracts as [scu, pickup stop, drop stop, max box, destination]; event 0 = aboard before the route */
function route(stops: number, contracts: Array<[number, number, number, number, string]>): HoldEvent[] {
  const events: HoldEvent[] = Array.from({ length: stops + 1 }, () => ({ load: [], drop: [] }))
  contracts.forEach(([scu, pickup, drop, max, dest], c) => {
    const boxes: PlanBox[] = splitIntoBoxes(scu, max, SIZES).map((size, i) => ({ id: `c${c}#${i}`, size, dropIndex: drop + 1, group: `c${c}`, dest }))
    events[pickup + 1]!.load.push(...boxes)
    events[drop + 1]!.drop.push(...boxes.map((b) => b.id))
  })
  return events
}
const NONE = { fixed: [], pins: [] }
const homeless = (r: ReturnType<typeof planHold>): number => new Set(r.steps.flatMap((s) => s.unplaced)).size

describe('region planner performance', () => {
  // the region plan itself takes about 5 ms here; the rest (about 130 ms on an idle dev PC, 2-3x that under load) is the
  // delivery-order fallback (HC-R3), the same planner that ran on every commit before hold clusters
  it('a nearly full Ironclad (12 destinations, about 98% of the grid) in < 500 ms', () => {
    const sizes = [260, 150, 220, 180, 170, 240, 160, 200, 150, 190, 130, 70]
    const events = route(15, sizes.map((scu, i): [number, number, number, number, string] => [scu, i % 3, 3 + i, 32, `D${i}`]))
    const ironclad = bays('Drake Ironclad')
    // nearly full: the region plan leaves boxes homeless, so the delivery-order planner runs too (the worst case)
    expect(homeless(planHold(ironclad, events, NONE))).toBeGreaterThan(0)
    const ms = medianMs(() => planHold(ironclad, events, NONE))
    console.log(`nearly full Ironclad: ${ms.toFixed(1)} ms`)
    expect(ms).toBeLessThan(500)
  })

  it('a Hull C about 80% full (16 contracts, 8 destinations, 8 stops) in < 150 ms', () => {
    const contracts: Array<[number, number, number, number, string]> = Array.from({ length: 16 }, (_, i) => [180 + ((i * 37) % 100), i % 2, 4 + (i % 4), 32, `D${i % 8}`])
    const events = route(8, contracts)
    const hullC = bays('MISC Hull C')
    expect(homeless(planHold(hullC, events, NONE))).toBe(0)
    const ms = medianMs(() => planHold(hullC, events, NONE))
    console.log(`Hull C: ${ms.toFixed(1)} ms`)
    expect(ms).toBeLessThan(150)
  })

  it('contracts with a 1–2 SCU box limit (about 330 boxes on a C2) in < 150 ms', () => {
    const contracts: Array<[number, number, number, number, string]> = [
      [60, 0, 2, 1, 'A'], [60, 0, 3, 2, 'B'], [50, 1, 3, 1, 'C'], [80, 1, 4, 2, 'D'], [70, 2, 4, 1, 'E'], [90, 0, 4, 2, 'F']
    ]
    const events = route(5, contracts)
    const c2 = bays('Crusader C2 Hercules Starlifter')
    expect(homeless(planHold(c2, events, NONE))).toBe(0)
    const ms = medianMs(() => planHold(c2, events, NONE), 3)
    console.log(`1-2 SCU boxes on a C2: ${ms.toFixed(1)} ms`)
    expect(ms).toBeLessThan(150)
  })

  it('contracts with a 1–2 SCU box limit on an Ironclad (about 600 boxes) in < 400 ms', () => {
    const contracts: Array<[number, number, number, number, string]> = [
      [120, 0, 2, 1, 'A'], [100, 0, 3, 2, 'B'], [150, 1, 3, 1, 'C'], [160, 1, 4, 2, 'D'], [140, 2, 4, 1, 'E'], [180, 0, 4, 2, 'F']
    ]
    const events = route(5, contracts)
    const ironclad = bays('Drake Ironclad')
    expect(homeless(planHold(ironclad, events, NONE))).toBe(0)
    const ms = medianMs(() => planHold(ironclad, events, NONE), 3)
    console.log(`1-2 SCU boxes on an Ironclad: ${ms.toFixed(1)} ms`)
    expect(ms).toBeLessThan(400)
  })
})
