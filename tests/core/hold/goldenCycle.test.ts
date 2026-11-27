import { describe, expect, it } from 'vitest'
import type { Command } from '@core/model/commands'
import { emptyState } from '@core/model/types'
import type { PlanView } from '@core/plan/buildPlan'
import { SHIPS, Cycle, accept, aboardIds, locId } from './cycleHarness'

const T = (min: number): string => `2026-11-26T09:${String(min).padStart(2, '0')}:00.000Z`

const sizeIn = (p: PlanView) => (id: string): number => p.hold.boxes.find((b) => b.id === id)!.size
const objectiveIn = (p: PlanView) => (id: string): string => p.hold.boxes.find((b) => b.id === id)!.objectiveId

/** completes stops as planned until `when` holds for the next stop */
function advanceTo(c: Cycle, label: string, when: (p: PlanView) => boolean): void {
  for (let i = 0; i < 12; i++) {
    const p = c.plan()
    if (p.stops.length === 0) break
    if (when(p)) return
    c.completeStop(`${label}: on the way ${i}`)
  }
  throw new Error(`${label}: never reached\n${c.log.join('\n')}`)
}

/** an objective with at least two boxes of different sizes to pull at the next stop */
function mixedUnload(p: PlanView): string | null {
  const step = p.hold.steps[0]
  if (!step) return null
  const byObjective = new Map<string, number[]>()
  for (const u of step.unload) {
    const o = objectiveIn(p)(u.boxId)
    byObjective.set(o, [...(byObjective.get(o) ?? []), sizeIn(p)(u.boxId)])
  }
  for (const [o, sizes] of byObjective) if (new Set(sizes).size > 1) return o
  return null
}

describe.each(SHIPS)('golden full cycle on %s', (ship) => {
  it('mixed box sizes: partial pickups and deliveries, corrections, a new contract, a ship switch and a restart', async () => {
    const other = ship === SHIPS[0] ? SHIPS[1] : SHIPS[0]
    const c = new Cycle(emptyState())
    const setup: Command[] = [
      { type: 'ship.select', origin: 'user', name: ship },
      { type: 'location.setCurrent', origin: 'user', id: locId('Everus Harbor') }
    ]
    // Iron 40 = 32 + 8, Gold 56 = 32 + 16 + 8
    accept(setup, 'A', T(0), 'Everus Harbor', [['Iron', 40, 'Seraphim Station'], ['Gold', 56, 'Port Tressler']], 32)
    c.op('accept A', setup)
    expect(c.plan().stops[0]!.locationId).toBe(locId('Everus Harbor'))

    // partial pickup with the largest Iron box unticked (it is not handed out)
    c.completeStop('pickup without the 32 of Iron', (checks, p) => {
      const iron = checks.load.filter((id) => objectiveIn(p)(id) === 'A:0')
      const largest = iron.reduce((a, b) => (sizeIn(p)(b) > sizeIn(p)(a) ? b : a))
      return { ...checks, load: checks.load.filter((id) => id !== largest) }
    })
    expect(c.state.aboard['A:0']).toBe(8)

    // partial delivery in pull order: only the first box to pull
    advanceTo(c, 'two boxes of one objective to pull', (p) => {
      const step = p.hold.steps[0]!
      return step.unload.some((u, i) => step.unload.some((v, j) => i !== j && objectiveIn(p)(u.boxId) === objectiveIn(p)(v.boxId)))
    })
    c.completeStop('deliver only the first box in pull order', (checks) => ({ ...checks, unload: checks.unload.slice(0, 1) }))

    // ADJUST ABOARD off any former boundary
    const corrected = Object.entries(c.state.aboard).find(([, scu]) => scu >= 8)
    expect(corrected, c.log.join('\n')).toBeDefined()
    c.op('adjust aboard off a boundary', [{ type: 'cargo.setAboard', origin: 'user', objectiveId: corrected![0], scu: corrected![1] - 3 }], { guessed: true })

    // scuTotal increase after pickup
    const grown = Object.entries(c.state.aboard).find(([, scu]) => scu > 0)![0]
    const total = Object.values(c.state.contracts).flatMap((x) => x.objectives).find((o) => o.id === grown)!.scuTotal
    c.op('scuTotal increase after pickup', [
      { type: 'field.edit', origin: 'user', contractId: grown.split(':')[0]!, objectiveId: grown, field: 'scuTotal', value: total + 12 }
    ])

    // a new contract mid-run
    const added: Command[] = []
    accept(added, 'B', T(5), 'Baijini Point', [['Tin', 24, 'Seraphim Station'], ['Tin', 40, 'Everus Harbor']], 16)
    c.op('accept B mid-run', added)

    // out-of-order delivery: only the smallest box of an objective with mixed sizes
    advanceTo(c, 'mixed sizes to pull', (p) => mixedUnload(p) !== null)
    c.completeStop('deliver only the smallest box', (checks, p) => {
      const o = mixedUnload(p)!
      const mine = checks.unload.filter((id) => objectiveIn(p)(id) === o)
      const smallest = mine.reduce((a, b) => (sizeIn(p)(b) < sizeIn(p)(a) ? b : a))
      return { ...checks, unload: checks.unload.filter((id) => objectiveIn(p)(id) !== o || id === smallest) }
    })

    // a log delivery without box hints: one aboard box's worth
    {
      const p = c.plan()
      const id = [...aboardIds(p)][0]
      expect(id, c.log.join('\n')).toBeDefined()
      c.op('log delivery without hints', [{ type: 'cargo.delivered', origin: 'log', objectiveId: objectiveIn(p)(id!), scu: sizeIn(p)(id!) }], { guessed: true })
    }

    // a ship switch and back: the boxes come back unconfirmed and the next stop confirms them
    c.apply(`switch to ${other}`, [{ type: 'ship.select', origin: 'user', name: other }])
    c.check(`switch to ${other}`)
    if (c.plan().stops.length > 0) c.completeStop(`a stop on ${other}`)
    c.apply(`switch back to ${ship}`, [{ type: 'ship.select', origin: 'user', name: ship }])
    c.check(`switch back to ${ship}`)
    if (c.plan().stops.length > 0) {
      c.completeStop('first stop after switching back')
      // the stop confirmed every box still aboard (where the hold view showed it) and every box loaded
      const p = c.plan()
      expect(p.hold.current.length, c.log.join(' | ')).toBe(aboardIds(p).size - p.hold.initial.unplaced.length)
    }

    await c.restart('restart')

    // a box size limit edit re-keys the placements it can keep
    c.op('maxBoxSize 16 on A', [{ type: 'field.edit', origin: 'user', contractId: 'A', objectiveId: null, field: 'maxBoxSize', value: 16 }])

    c.finish('finish')
  })
})
