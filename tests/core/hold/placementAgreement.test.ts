import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { loadReferenceData } from '@core/data/load'
import { holdFor } from '@core/hold/grids'
import { planHold } from '@core/hold/planner'
import type { Bay, PlanBox } from '@core/hold/types'
import { applyCommand, placementProblem, type Command } from '@core/model/commands'
import { emptyState, type AppState } from '@core/model/types'
import { snapToSlot, type Occupied } from '../../../src/client/components/hold/holdGeometry'

const ref = loadReferenceData(resolve(__dirname, '../../../data/reference'))
const NOW = '2026-11-26T10:00:00.000Z'

function run(state: AppState, cmd: Command): AppState {
  const r = applyCommand(state, cmd, ref, NOW)
  if (!r.ok) throw new Error(r.error)
  return r.state
}

/** every box size, twice over: one objective per box, all aboard (ids `c1:k#0`) */
const SIZES = [32, 32, 16, 16, 8, 8, 4, 4, 2, 2, 1, 1]

function stateFor(ship: string): AppState {
  let s = run(emptyState(), {
    type: 'contract.accepted', origin: 'log', id: 'c1', title: 'Haul', acceptedAt: '2026-11-26T09:00:00Z', rawPickup: 'Area 18'
  })
  for (const scu of SIZES) {
    s = run(s, { type: 'objective.added', origin: 'log', contractId: 'c1', commodity: `Iron${SIZES.indexOf(scu)}-${s.contracts.c1!.objectives.length}`, scuTotal: scu, rawDestination: 'Ruin Station' })
  }
  s = run(s, { type: 'ship.select', origin: 'user', name: ship })
  SIZES.forEach((scu, k) => {
    s = run(s, { type: 'cargo.pickedUp', origin: 'user', objectiveId: `c1:${k}`, scu })
  })
  return s
}

const planBoxes = (): PlanBox[] => SIZES.map((size, k) => ({ id: `c1:${k}#0`, size, dropIndex: 0, group: `c1:${k}` }))
const sizeOf = (boxId: string): number => SIZES[Number(boxId.slice(3, boxId.indexOf('#')))]!
const bayList = (ship: string): Bay[] => holdFor(ship, ref.holdData, ref.ships.find((x) => x.name === ship)!.scu).bays

describe('planner, reducer and drag agree on box extents in a bay frame', () => {
  for (const ship of ['MISC Hull B', 'MISC Hull C', 'Gatac Railen']) {
    it(`${ship}: every planned placement is accepted as aboard`, () => {
      const state = stateFor(ship)
      let placed = 0
      for (const bay of bayList(ship).filter((b) => b.autoLoad)) {
        const result = planHold([bay], [{ load: planBoxes(), drop: [] }], { fixed: [], pins: [] })
        const spots = result.steps[0]!.placements
        placed += spots.length
        spots.forEach((p, i) => {
          const others = spots.filter((_, j) => j !== i)
          expect(placementProblem(state, p, ref, others, { aboard: true }), `${bay.id} ${p.boxId}`).toBeNull()
        })
      }
      expect(placed).toBeGreaterThan(0)
    })
  }

  it('a drag onto an x-floored bay is accepted by the reducer', () => {
    const ship = 'MISC Hull B'
    const state = stateFor(ship)
    const wall = bayList(ship).find((b) => b.autoLoad && b.floor[0] === 'x')
    expect(wall, 'Hull B has an x-floored bay').toBeDefined()
    const r = snapToSlot(wall!, { id: 'c1:6#0', size: 4 }, { x: 0, y: wall!.h / 2, z: wall!.l / 2 }, [])
    expect(r.legal).toBe(true)
    expect(placementProblem(state, r.placement, ref, [], { aboard: true })).toBeNull()
  })

  // a small seeded generator: no flaky runs
  const rng = (seed: number) => () => {
    seed = (seed * 1664525 + 1013904223) >>> 0
    return seed / 2 ** 32
  }

  for (const ship of ['Crusader C2 Hercules Starlifter', 'Gatac Railen']) {
    it(`${ship}: every legal random drop passes placementProblem`, () => {
      const state = stateFor(ship)
      const bays = bayList(ship).filter((b) => b.autoLoad)
      const next = rng(42)
      const standing: Occupied[] = []
      let legal = 0
      for (let n = 0; n < 400; n++) {
        const k = Math.floor(next() * SIZES.length)
        const boxId = `c1:${k}#0`
        const bay = bays[Math.floor(next() * bays.length)]!
        const point = { x: next() * bay.w, y: next() * bay.h, z: next() * bay.l }
        const others = standing.filter((o) => o.boxId !== boxId)
        const r = snapToSlot(bay, { id: boxId, size: sizeOf(boxId) }, point, others, next() < 0.5)
        if (!r.legal) continue
        legal++
        expect(placementProblem(state, r.placement, ref, others, { aboard: true }), `${bay.id} ${boxId}`).toBeNull()
        const at = standing.findIndex((o) => o.boxId === boxId)
        if (at >= 0) standing.splice(at, 1)
        standing.push({ ...r.placement, size: sizeOf(boxId) })
      }
      expect(legal).toBeGreaterThan(20)
    })
  }
})
