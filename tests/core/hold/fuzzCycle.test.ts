import { describe, it } from 'vitest'
import type { Command } from '@core/model/commands'
import { emptyState, type Objective } from '@core/model/types'
import { SHIPS, Cycle, accept, locId, rng } from './cycleHarness'

// Seeded fuzzer over the whole cycle: random contracts with mixed box sizes, STOP COMPLETE with random
// unticked rows, log deliveries and pickups without box hints, ADJUST ABOARD, total and box limit
// edits, new contracts, ship switches and restarts; every operation checks the identity invariants
// (cycleHarness) and the route must finish.
const STATIONS = ['Everus Harbor', 'Seraphim Station', 'Port Tressler', 'Baijini Point']
const SEEDS = 30
const OPS = 20

const objectivesOf = (c: Cycle): Objective[] =>
  Object.values(c.state.contracts)
    .filter((x) => x.status === 'active')
    .flatMap((x) => x.objectives)

describe('seeded cycle fuzzer', () => {
  it.each(Array.from({ length: SEEDS }, (_, i) => i + 1))('seed %i', async (seed) => {
    const r = rng(seed)
    const int = (lo: number, hi: number): number => lo + Math.floor(r() * (hi - lo + 1))
    const any = <T,>(xs: readonly T[]): T => xs[Math.floor(r() * xs.length)]!
    let contracts = 0
    const contract = (cmds: Command[]): void => {
      contracts++
      const pickup = any(STATIONS)
      const objectives = Array.from({ length: int(1, 2) }, (_, k): [string, number, string] => [
        `Cargo${contracts}-${k}`,
        int(1, 90),
        any(STATIONS.filter((s) => s !== pickup))
      ])
      accept(cmds, `K${contracts}`, `2026-11-26T08:${String(contracts).padStart(2, '0')}:00.000Z`, pickup, objectives, any([null, 32, 16, 8, 24]))
    }

    const c = new Cycle(emptyState())
    const setup: Command[] = [
      { type: 'ship.select', origin: 'user', name: any(SHIPS) },
      { type: 'location.setCurrent', origin: 'user', id: locId(any(STATIONS)) }
    ]
    for (let i = int(1, 3); i > 0; i--) contract(setup)
    c.op(`seed ${seed} setup`, setup)

    for (let op = 0; op < OPS; op++) {
      const roll = r()
      const label = `seed ${seed} op ${op}`
      const objs = objectivesOf(c)
      const o = objs.length > 0 ? any(objs) : null
      const aboard = o ? (c.state.aboard[o.id] ?? 0) : 0
      const delivered = o ? (c.state.delivered[o.id] ?? 0) : 0
      if (roll < 0.55) {
        if (c.plan().stops.length === 0) continue
        const keep = roll < 0.15 ? 1 : 0.75
        c.completeStop(`${label} stop complete`, (checks) => ({
          unload: checks.unload.filter(() => r() < keep),
          load: checks.load.filter(() => r() < keep)
        }))
      } else if (roll < 0.63 && o) {
        c.op(`${label} adjust aboard ${o.id}`, [{ type: 'cargo.setAboard', origin: 'user', objectiveId: o.id, scu: int(0, o.scuTotal - delivered) }], { guessed: true })
      } else if (roll < 0.69 && o) {
        const contractId = o.id.slice(0, o.id.lastIndexOf(':'))
        c.op(`${label} scuTotal ${o.id}`, [{ type: 'field.edit', origin: 'user', contractId, objectiveId: o.id, field: 'scuTotal', value: o.scuTotal + int(1, 20) }])
      } else if (roll < 0.74) {
        const cmds: Command[] = []
        contract(cmds)
        c.op(`${label} new contract`, cmds)
      } else if (roll < 0.82 && o && aboard > 0) {
        c.op(`${label} log delivery ${o.id}`, [{ type: 'cargo.delivered', origin: 'log', objectiveId: o.id, scu: int(1, aboard) }], { guessed: true })
      } else if (roll < 0.87 && o && o.scuTotal - aboard - delivered > 0) {
        c.op(`${label} log pickup ${o.id}`, [{ type: 'cargo.pickedUp', origin: 'log', objectiveId: o.id, scu: int(1, o.scuTotal - aboard - delivered) }])
      } else if (roll < 0.92 && o) {
        const contractId = o.id.slice(0, o.id.lastIndexOf(':'))
        c.op(`${label} box limit`, [{ type: 'field.edit', origin: 'user', contractId, objectiveId: null, field: 'maxBoxSize', value: any([32, 24, 16, 8, 4]) }])
      } else if (roll < 0.94) {
        await c.restart(`${label} restart`)
      } else if (roll < 0.97) {
        // release a confirmed box (a carrier too): the boxes resting on it are unconfirmed with it
        const confirmed = Object.keys(c.state.boxPlacements)
        if (confirmed.length > 0) c.op(`${label} release`, [{ type: 'box.release', origin: 'user', boxIds: [any(confirmed)] }], { guessed: true })
      } else if (roll < 0.98 && o) {
        const contractId = o.id.slice(0, o.id.lastIndexOf(':'))
        c.op(`${label} end ${contractId}`, [{ type: 'contract.ended', origin: 'user', id: contractId, status: any(['completed', 'abandoned', 'failed'] as const) }], { guessed: true })
      } else {
        const ship = any(SHIPS)
        c.apply(`${label} ship ${ship}`, [{ type: 'ship.select', origin: 'user', name: ship }])
        c.check(`${label} ship ${ship}`)
      }
    }
    c.finish(`seed ${seed} finish`)
  })
})
