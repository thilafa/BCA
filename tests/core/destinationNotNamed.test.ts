import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { loadReferenceData } from '@core/data/load'
import { applyCommand } from '@core/model/commands'
import { emptyState } from '@core/model/types'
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
