// End-to-end over every real (anonymized) log fixture: lines -> commands -> Store -> plan.
import { readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { loadReferenceData } from '@core/data/load'
import { linesToCommands, logContextFor } from '@core/log/toCommands'
import type { Command } from '@core/model/commands'
import { Store } from '@core/model/store'
import { emptyState } from '@core/model/types'
import { DEFAULT_COSTS } from '@core/plan/travel'

const ref = loadReferenceData(resolve(__dirname, '../../data/reference'))
const DIR = resolve(__dirname, '../fixtures/logs')
const FIXTURES = readdirSync(DIR)
  .filter((f) => f.endsWith('.log'))
  .sort()

/**
 * Per fixture: objectives whose destination stays unmatched (all contracts), and the plan's unmatched
 * entries (active contracts with cargo left). The remaining destination misses are whole systems
 * ("Stanton System", "Pyro System"), a place missing from the dataset (Terra Mills) and the
 * ambiguous "Stanton Gateway"; pickups are missing because those titles name no pickup.
 */
const EXPECTED: Record<string, { objectiveDestinations: number; planDestination: number; planPickup: number }> = {
  'run-01.log': { objectiveDestinations: 1, planDestination: 0, planPickup: 3 },
  'run-02.log': { objectiveDestinations: 0, planDestination: 0, planPickup: 4 },
  'run-03.log': { objectiveDestinations: 0, planDestination: 0, planPickup: 0 },
  'run-04.log': { objectiveDestinations: 13, planDestination: 5, planPickup: 5 },
  'run-05.log': { objectiveDestinations: 6, planDestination: 3, planPickup: 3 },
  'run-06.log': { objectiveDestinations: 6, planDestination: 3, planPickup: 0 },
  'run-07.log': { objectiveDestinations: 0, planDestination: 0, planPickup: 0 },
  'run-08.log': { objectiveDestinations: 0, planDestination: 0, planPickup: 0 },
  'run-09.log': { objectiveDestinations: 3, planDestination: 0, planPickup: 0 }
}

let tick = 0
const clock = (): string => new Date(Date.UTC(2026, 10, 26, 12, 0, 0, tick++)).toISOString()

function ingest(store: Store, lines: string[]): void {
  store.dispatchSettled(linesToCommands(lines, logContextFor(store.state)))
}

describe.each(FIXTURES)('golden %s', (fixture) => {
  const lines = readFileSync(join(DIR, fixture), 'utf8').split(/\r?\n/).filter(Boolean)
  const load = (): Store => {
    const store = new Store(emptyState(), ref, DEFAULT_COSTS, clock)
    ingest(store, lines)
    return store
  }

  it('has an expectation', () => {
    expect(EXPECTED[fixture]).toBeDefined()
  })

  it('matches destinations and reports the rest as unmatched', () => {
    const store = load()
    const objectives = Object.values(store.state.contracts).flatMap((c) => c.objectives)
    const unmatched = store.plan.unmatched
    expect({
      objectiveDestinations: objectives.filter((o) => o.destination === null).length,
      planDestination: unmatched.filter((u) => u.field === 'destination').length,
      planPickup: unmatched.filter((u) => u.field === 'pickup').length
    }).toEqual(EXPECTED[fixture])
  })

  it('resyncs idempotently', () => {
    const store = load()
    const once = structuredClone(store.state)
    ingest(store, lines)
    expect(store.state).toEqual(once)
  })

  it('does not resurrect a resolved conflict after a user edit and resyncs', () => {
    const store = load()
    const contract = Object.values(store.state.contracts).find((c) => c.objectives.length > 0)!
    const objective = contract.objectives[0]!
    const path = `objectives.${objective.id}.scuTotal`
    const keep: Command = {
      type: 'field.edit',
      origin: 'user',
      contractId: contract.id,
      objectiveId: objective.id,
      field: 'scuTotal',
      value: objective.scuTotal + 1
    }
    expect(store.dispatch(keep).ok).toBe(true)

    ingest(store, lines)
    expect(store.state.contracts[contract.id]!.conflicts.map((c) => c.path)).toEqual([path])

    expect(store.dispatch(keep).ok).toBe(true) // KEEP MINE
    ingest(store, lines)
    const settled = structuredClone(store.state)
    ingest(store, lines)
    expect(Object.values(store.state.contracts).flatMap((c) => c.conflicts)).toEqual([])
    expect(store.state).toEqual(settled)
    expect(store.state.contracts[contract.id]!.objectives[0]!.scuTotal).toBe(objective.scuTotal + 1)
  })
})
