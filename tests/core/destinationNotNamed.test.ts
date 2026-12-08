import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { loadReferenceData } from '@core/data/load'
import { applyCommand } from '@core/model/commands'
import { emptyState } from '@core/model/types'
import { Store } from '@core/model/store'
import { nextObjectiveId } from '@core/model/objectiveId'
import { DEFAULT_COSTS } from '@core/plan/travel'
import { normalizeRead, readNotes } from '@core/reader/normalize'
import type { RawRead, ReadResult } from '@core/reader/types'
import { planAutoApply } from '../../src/client/components/autoApply'
import { addedRowProblems, applyFixEdits, buildFixCommands } from '../../src/client/components/manifest/manifestModel'
import { initialSkips } from '../../src/client/components/readLegs'
import { draftFromRead, fixFrame, newContractIdOf, readTargets } from '../../src/client/components/readModel'
import { unroutedObjectives } from '../../src/client/components/route/routeModel'
import type { PlanView } from '@core/plan/buildPlan'

// Bug 2 (2026-12-08): a bugged game contract whose destination the game left as its template words. The read must
// apply everything else; the destination stays a pending question (amber), never a blocker.

const ref = loadReferenceData(resolve(__dirname, '../../data/reference'))
const idOf = (name: string): string => ref.locations.find((l) => l.name === name)!.id
const locations = new Map(ref.locations.map((l) => [l.id, l]))
const AT = '2026-12-08T12:00:00.000Z'

const C = 0.95
const RAW: RawRead = {
  title: 'Gaslight, Orbituary > Destinationname',
  issuer: null,
  reward: '187,500 aUEC',
  maxBoxSize: '16 SCU',
  objectives: [
    {
      commodity: 'Potassium',
      scu: '0/444',
      pickup: null,
      destination: 'DestinationAddress.',
      pickups: [
        { location: 'Gaslight', scu: null },
        { location: 'Orbituary', scu: null }
      ]
    }
  ],
  confidence: {
    title: C,
    reward: C,
    maxBoxSize: C,
    'objectives.0.commodity': C,
    'objectives.0.scu': C,
    'objectives.0.destination': C,
    'objectives.0.pickups.0.location': C,
    'objectives.0.pickups.1.location': C
  }
}

const ship = ref.ships[0]!
const fields = normalizeRead(RAW, ref, { ...ship, containerSizes: [1, 2, 4, 8, 16, 24, 32] })
const read: ReadResult = { id: 'R-DN', at: AT, engine: 'claude', model: 'm', ms: 1, fields, matchedContractId: null, error: readNotes(fields).join('; ') }

describe('a read whose destination the game did not name', () => {
  it('is read as it is: destination unknown (amber) with the note, everything else read', () => {
    expect(fields.objectives[0]).toMatchObject({ commodity: 'Potassium', scuTotal: 444, destinationId: null, rawDestination: 'DestinationAddress.' })
    expect(fields.objectives[0]!.pickups!.map((p) => p.locationId)).toEqual([idOf('Gaslight'), idOf('Orbituary')])
    expect(fields.uncertain).toEqual(['objectives.0.destination'])
    expect(read.error).toBe('GAME DID NOT NAME THE DESTINATION')
  })

  it('Quick Fix applies it as a new contract with the destination pending, never blocked', () => {
    const newId = newContractIdOf(read)
    const { base, objectiveIds } = fixFrame(null, true, newId, fields.objectives.length)
    const draft = draftFromRead(read, readTargets(read, null, objectiveIds))
    const now = applyFixEdits(base, draft.edits, objectiveIds)
    expect(addedRowProblems({ contract: null, now, rows: objectiveIds, locations, raw: draft.raw })).toEqual({})
    const commands = buildFixCommands({
      contract: null,
      newId,
      acceptedAt: AT,
      now,
      edits: draft.edits,
      locations,
      title: draft.title,
      legs: draft.legs,
      skipped: initialSkips(draft.legs),
      raw: draft.raw
    })
    expect(commands).toHaveLength(1)
    const cmd = commands[0]!
    expect(cmd).toMatchObject({
      type: 'contract.manual',
      contract: {
        title: 'Gaslight, Orbituary > Destinationname',
        reward: 187500,
        maxBoxSize: 16,
        objectives: [{ commodity: 'Potassium', scuTotal: 444, destination: null, rawDestination: 'DestinationAddress.' }]
      }
    })
    expect(cmd.type === 'contract.manual' && cmd.contract.objectives[0]!.pickups!.map((l) => l.location)).toEqual([idOf('Gaslight'), idOf('Orbituary')])
    // the store takes it: the objective waits for its destination
    const applied = applyCommand(emptyState(), cmd, ref, AT)
    expect(applied.ok).toBe(true)
    const o = applied.ok ? Object.values(applied.state.contracts)[0]!.objectives[0]! : null
    expect(o).toMatchObject({ destination: null, rawDestination: 'DestinationAddress.' })
  })

  it('a contract the log gave no objectives takes the read too, its destination pending', () => {
    const bare = { ...emptyState(), contracts: {} } as ReturnType<typeof emptyState>
    const logged = applyCommand(bare, { type: 'contract.accepted', origin: 'log', id: 'L-1', title: 'Gaslight, Orbituary > Destinationname', acceptedAt: AT, rawPickup: null }, ref, AT)
    expect(logged.ok).toBe(true)
    const state = logged.ok ? logged.state : bare
    const contract = state.contracts['L-1']!
    const { base, objectiveIds } = fixFrame(contract, false, 'x', fields.objectives.length)
    const draft = draftFromRead(read, readTargets(read, contract, objectiveIds))
    const now = applyFixEdits(base, draft.edits, objectiveIds)
    expect(addedRowProblems({ contract, now, rows: objectiveIds, locations, raw: draft.raw })).toEqual({})
    const commands = buildFixCommands({ contract, newId: 'x', acceptedAt: AT, now, edits: draft.edits, locations, title: draft.title, legs: draft.legs, skipped: initialSkips(draft.legs), raw: draft.raw })
    expect(commands[0]).toMatchObject({ type: 'objective.added', contractId: 'L-1', commodity: 'Potassium', scuTotal: 444, rawDestination: 'DestinationAddress.' })
    let s = state
    for (const c of commands) {
      const r = applyCommand(s, c, ref, AT)
      expect(r).toMatchObject({ ok: true })
      if (r.ok) s = r.state
    }
    const o = s.contracts['L-1']!.objectives[0]!
    expect(o).toMatchObject({ commodity: 'Potassium', scuTotal: 444, destination: null })
    expect(o.pickups.map((l) => l.location)).toEqual([idOf('Gaslight'), idOf('Orbituary')])
  })

  it('it is never auto-applied: the review asks for the destination', () => {
    expect(planAutoApply(read, { ...emptyState(), contracts: {} }, locations, AT)).toMatchObject({ ok: false })
  })

  it("the Route's NOT ROUTED line says the game named no destination, not its template words", () => {
    const plan = { unmatched: [{ contractId: 'L-1', objectiveId: 'L-1:0', field: 'destination', raw: 'DestinationAddress.' }], unfittable: [] } as unknown as PlanView
    const state = { ...emptyState(), contracts: {} }
    expect(unroutedObjectives(plan, state)).toEqual([{ objectiveId: 'L-1:0', commodity: 'L-1:0', reasons: ['GAME DID NOT NAME THE DESTINATION — SET IT'] }])
  })
})

// Review fix RVF-R1: the store merged an `objective.added` into any objective with the same commodity and raw
// destination text, and pending rows all share the game's placeholder text: a second Potassium row was merged into the
// first (its SCU lost) and its leg commands named an objective never added (the whole batch refused).
describe('several rows whose destination the game did not name', () => {
  const RAW2: RawRead = {
    ...RAW,
    objectives: [
      { commodity: 'Potassium', scu: '0/222', pickup: null, destination: 'DestinationAddress.', pickups: [{ location: 'Gaslight', scu: null }, { location: 'Orbituary', scu: null }] },
      { commodity: 'Potassium', scu: '0/300', pickup: null, destination: 'DestinationAddress.', pickups: [{ location: 'Gaslight', scu: null }, { location: 'Orbituary', scu: null }] }
    ],
    confidence: {
      ...RAW.confidence,
      'objectives.1.commodity': C,
      'objectives.1.scu': C,
      'objectives.1.destination': C,
      'objectives.1.pickups.0.location': C,
      'objectives.1.pickups.1.location': C
    }
  }
  const fields2 = normalizeRead(RAW2, ref, { ...ship, containerSizes: [1, 2, 4, 8, 16, 24, 32] })
  const read2: ReadResult = { ...read, id: 'R-DN2', fields: fields2, error: readNotes(fields2).join('; ') }

  const logged = (): Store => {
    const store = new Store(emptyState(), ref, DEFAULT_COSTS, () => AT)
    expect(store.dispatch({ type: 'contract.accepted', origin: 'log', id: 'L-2', title: 'Gaslight, Orbituary > Destinationname', acceptedAt: AT, rawPickup: null }).ok).toBe(true)
    return store
  }
  const apply = (store: Store, r: ReadResult): void => {
    const contract = store.state.contracts['L-2']!
    const { base, objectiveIds } = fixFrame(contract, false, 'x', r.fields.objectives.length)
    const draft = draftFromRead(r, readTargets(r, contract, objectiveIds))
    const now = applyFixEdits(base, draft.edits, objectiveIds)
    const rows = contract.objectives.length === 0 ? objectiveIds : [...contract.objectives.map((o) => o.id), ...objectiveIds.filter((id) => !contract.objectives.some((o) => o.id === id))]
    expect(addedRowProblems({ contract, now, rows, locations, raw: draft.raw })).toEqual({})
    const added = contract.objectives.length === 0 ? undefined : rows.filter((id) => !contract.objectives.some((o) => o.id === id))
    const commands = buildFixCommands({ contract, newId: 'x', acceptedAt: AT, now, edits: draft.edits, locations, title: draft.title, legs: draft.legs, skipped: initialSkips(draft.legs), raw: draft.raw, ...(added && { added }) })
    expect(store.dispatchAll(commands)).toMatchObject({ ok: true })
  }

  it('two same-commodity rows on a bare contract each become their own objective, no SCU lost', () => {
    const store = logged()
    apply(store, read2)
    const o = store.state.contracts['L-2']!.objectives
    expect(o.map((x) => [x.commodity, x.scuTotal, x.destination, x.rawDestination])).toEqual([
      ['Potassium', 222, null, 'DestinationAddress.'],
      ['Potassium', 300, null, 'DestinationAddress.']
    ])
    expect(o.map((x) => x.pickups.map((l) => l.location))).toEqual([
      [idOf('Gaslight'), idOf('Orbituary')],
      [idOf('Gaslight'), idOf('Orbituary')]
    ])
  })

  it('a pending row added next to a live objective left pending by an earlier apply keeps both', () => {
    const store = logged()
    apply(store, read)
    expect(store.state.contracts['L-2']!.objectives.map((x) => x.scuTotal)).toEqual([444])
    const contract = store.state.contracts['L-2']!
    const newRow = nextObjectiveId('L-2', contract.objectives.map((o) => o.id))
    const now = {
      maxBoxSize: null,
      reward: '',
      objectives: {
        'L-2:0': { commodity: 'Potassium', scuTotal: 444, pickup: null, destination: null },
        [newRow]: { commodity: 'Potassium', scuTotal: 100, pickup: idOf('Gaslight'), destination: null }
      }
    }
    const raw = { [newRow]: { pickup: null, destination: 'DestinationAddress.' } }
    const rows = ['L-2:0', newRow]
    expect(addedRowProblems({ contract, now, rows, locations, raw })).toEqual({})
    const commands = buildFixCommands({ contract, newId: 'x', acceptedAt: AT, now, edits: { objectives: {} }, locations, raw, added: [newRow] })
    expect(store.dispatchAll(commands)).toMatchObject({ ok: true })
    expect(store.state.contracts['L-2']!.objectives.map((x) => [x.scuTotal, x.destination])).toEqual([
      [444, null],
      [100, null]
    ])
  })

  it('the log replaying its own objective with the placeholder text still merges (idempotent)', () => {
    const store = logged()
    const cmd = { type: 'objective.added', origin: 'log', contractId: 'L-2', commodity: 'Potassium', scuTotal: 222, rawDestination: 'DestinationAddress.' } as const
    expect(store.dispatch(cmd).ok).toBe(true)
    expect(store.dispatch(cmd).ok).toBe(true)
    expect(store.state.contracts['L-2']!.objectives).toHaveLength(1)
  })
})

// RVF-R11: the log names each drop-off by its index (`dropoff_<mission>_N`); two of them with the same commodity and
// the same text (e.g. the game's placeholder) are two objectives, never one merged into the other
describe('log objectives with the same texts and different indices', () => {
  const objective = (scuTotal: number, logIndex: number) =>
    ({ type: 'objective.added', origin: 'log', contractId: 'L-3', commodity: 'Potassium', scuTotal, rawDestination: 'DestinationAddress.', logIndex }) as const
  const logged = (): Store => {
    const store = new Store(emptyState(), ref, DEFAULT_COSTS, () => AT)
    expect(store.dispatch({ type: 'contract.accepted', origin: 'log', id: 'L-3', title: 'Haul', acceptedAt: AT, rawPickup: null }).ok).toBe(true)
    return store
  }

  it('each index is its own objective, and a replay adds nothing', () => {
    const store = logged()
    for (const cmd of [objective(222, 0), objective(300, 1), objective(222, 0), objective(300, 1)]) expect(store.dispatch(cmd).ok).toBe(true)
    expect(store.state.contracts['L-3']!.objectives.map((o) => [o.scuTotal, o.logIndex])).toEqual([
      [222, 0],
      [300, 1]
    ])
  })

  it('an objective added without an index takes the first index the log gives it, by its texts', () => {
    const store = logged()
    expect(store.dispatch({ ...objective(222, 0), logIndex: undefined }).ok).toBe(true)
    expect(store.dispatch(objective(222, 0)).ok).toBe(true)
    expect(store.dispatch(objective(300, 1)).ok).toBe(true)
    expect(store.state.contracts['L-3']!.objectives.map((o) => [o.scuTotal, o.logIndex])).toEqual([
      [222, 0],
      [300, 1]
    ])
  })
})
