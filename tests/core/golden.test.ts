// End-to-end over every real (anonymized) log fixture: lines -> commands -> Store -> plan.
import { readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { loadReferenceData } from '@core/data/load'
import { linesToCommands, logContextFor } from '@core/log/toCommands'
import type { Command } from '@core/model/commands'
import { objectivePickup } from '@core/model/legs'
import { Store } from '@core/model/store'
import { emptyState } from '@core/model/types'
import { DEFAULT_COSTS } from '@core/plan/travel'

const ref = loadReferenceData(resolve(__dirname, '../../data/reference'))
const DIR = resolve(__dirname, '../fixtures/logs')
const FIXTURES = readdirSync(DIR)
  .filter((f) => f.endsWith('.log'))
  .sort()

/**
 * Per fixture, objectives whose destination / pickup stays null, without marker positions (text
 * matching only, Plan 1) and with them; then the plan's unmatched entries (active contracts with
 * cargo left). Text misses: whole systems ("Stanton System", "Pyro System"), a place missing from the
 * dataset (Terra Mills), the ambiguous "Stanton Gateway", and pickups because most titles name none.
 * Markers fill the only pickup / dropoff of a contract whose marker Z matches exactly one catalogued
 * location (destinations 29 -> 10 of 55, pickups 42 -> 15). Still null: city landing zones (Z off by
 * ~1.6 km), the co-located Orison / August Dunlow and the two Pyro gateways (same Z; "Stanton Gateway" takes the
 * system of the contract's pickups, run-09), "Pyro System"
 * objectives of one-to-many contracts, pickups of many-to-one contracts and of shapeless intros.
 */
interface Counts {
  destination: number
  pickup: number
}
const EXPECTED: Record<string, { textOnly: Counts; withMarkers: Counts; planDestination: number; planPickup: number }> = {
  'run-01.log': { textOnly: { destination: 1, pickup: 8 }, withMarkers: { destination: 1, pickup: 4 }, planDestination: 0, planPickup: 3 },
  'run-02.log': { textOnly: { destination: 0, pickup: 4 }, withMarkers: { destination: 0, pickup: 1 }, planDestination: 0, planPickup: 1 },
  'run-03.log': { textOnly: { destination: 0, pickup: 1 }, withMarkers: { destination: 0, pickup: 0 }, planDestination: 0, planPickup: 0 },
  'run-04.log': { textOnly: { destination: 13, pickup: 16 }, withMarkers: { destination: 0, pickup: 0 }, planDestination: 0, planPickup: 0 },
  // RVF-R11: run-05's one-to-many contract has six drop-offs (indices 0-5) the log names alike, "Pyro System"; they
  // were merged into three (half its SCU lost); run-06's later "Pyro System" repeats of drop-offs 0-2 were three
  // phantom objectives and now land on the drop-offs of their index
  'run-05.log': { textOnly: { destination: 9, pickup: 10 }, withMarkers: { destination: 6, pickup: 7 }, planDestination: 0, planPickup: 0 },
  'run-06.log': { textOnly: { destination: 3, pickup: 0 }, withMarkers: { destination: 0, pickup: 0 }, planDestination: 0, planPickup: 0 },
  'run-07.log': { textOnly: { destination: 0, pickup: 3 }, withMarkers: { destination: 0, pickup: 3 }, planDestination: 0, planPickup: 0 },
  'run-08.log': { textOnly: { destination: 0, pickup: 0 }, withMarkers: { destination: 0, pickup: 0 }, planDestination: 0, planPickup: 0 },
  'run-09.log': { textOnly: { destination: 3, pickup: 3 }, withMarkers: { destination: 0, pickup: 3 }, planDestination: 0, planPickup: 0 }
}

let tick = 0
const clock = (): string => new Date(Date.UTC(2026, 10, 26, 12, 0, 0, tick++)).toISOString()

function ingest(store: Store, lines: string[], markers = true): void {
  const commands = linesToCommands(lines, logContextFor(store.state))
  store.dispatchSettled(markers ? commands : commands.map(withoutPositions))
}

function withoutPositions(c: Command): Command {
  if (c.type !== 'objective.added') return c
  const { destPos: _d, pickupLegs: _p, ...rest } = c
  return rest
}

function nullCounts(store: Store): Counts {
  const objectives = Object.values(store.state.contracts).flatMap((c) => c.objectives)
  return {
    destination: objectives.filter((o) => o.destination === null).length,
    pickup: objectives.filter((o) => objectivePickup(o) === null).length
  }
}

describe.each(FIXTURES)('golden %s', (fixture) => {
  const lines = readFileSync(join(DIR, fixture), 'utf8').split(/\r?\n/).filter(Boolean)
  const load = (markers = true): Store => {
    const store = new Store(emptyState(), ref, DEFAULT_COSTS, clock)
    ingest(store, lines, markers)
    return store
  }

  it('has an expectation', () => {
    expect(EXPECTED[fixture]).toBeDefined()
  })

  it('matches locations by text, then by marker position, and reports the rest as unmatched', () => {
    const store = load()
    const unmatched = store.plan.unmatched
    expect({
      textOnly: nullCounts(load(false)),
      withMarkers: nullCounts(store),
      planDestination: unmatched.filter((u) => u.field === 'destination').length,
      planPickup: unmatched.filter((u) => u.field === 'pickup').length
    }).toEqual(EXPECTED[fixture])
  })

  it('marker resolution agrees with every text match', () => {
    const textOnly = load(false).state.contracts
    for (const c of Object.values(load().state.contracts)) {
      for (const o of c.objectives) {
        const before = textOnly[c.id]!.objectives.find((x) => x.id === o.id)!
        if (before.destination !== null) expect(o.destination).toBe(before.destination)
        if (objectivePickup(before) !== null) expect(objectivePickup(o)).toBe(objectivePickup(before))
      }
    }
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
