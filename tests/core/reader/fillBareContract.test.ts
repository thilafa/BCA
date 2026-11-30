import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { loadReferenceData } from '@core/data/load'
import { Store } from '@core/model/store'
import { emptyState, type AppState } from '@core/model/types'
import { normalizeRead } from '@core/reader/normalize'
import type { RawRead, ReadResult } from '@core/reader/types'
import { DEFAULT_COSTS } from '@core/plan/travel'
import { planAutoApply } from '../../../src/client/components/autoApply'
import { buildFixCommands, applyFixEdits } from '../../../src/client/components/manifest/manifestModel'
import { draftFromRead, fixFrame, readTargets } from '../../../src/client/components/readModel'
import { initialSkips } from '../../../src/client/components/readLegs'

/**
 * The game logged "Contract Accepted" but no "New Objective" (cannot resolve contract template): BCA has the contract
 * with no objectives. The screen read of it (a real one, shaped as stored) has to fill it.
 */
const ref = loadReferenceData(resolve(__dirname, '../../../data/reference'))
const locations = new Map(ref.locations.map((l) => [l.id, l]))
const AT = '2026-11-30T12:00:00.000Z'
const LOG_TITLE = 'MIC-L2 Long Forest Station > Baijini Point, Port Tressler | Member - S [BP?]'
const READ_TITLE = `${LOG_TITLE} [50-8,000 Rep]`
const PICKUP = 'MIC-L2 Long Forest Station'

const leg = (commodity: string, scu: number, destination: string): RawRead['objectives'][number] => ({
  commodity,
  scu: String(scu),
  pickup: PICKUP,
  pickups: [{ location: PICKUP, scu: null }],
  destination
})
const RAW: RawRead = {
  title: READ_TITLE,
  issuer: null,
  reward: '85,750',
  maxBoxSize: '4',
  objectives: [leg('Corundum', 8, 'Baijini Point'), leg('Corundum', 4, 'Port Tressler'), leg('Corundum', 7, 'Seraphim Station above Crusader')],
  confidence: {}
}
const confident = (raw: RawRead): RawRead => {
  const confidence: Record<string, number> = { title: 1, reward: 1, maxBoxSize: 1 }
  raw.objectives.forEach((o, i) => {
    for (const f of ['commodity', 'scu', 'pickup', 'destination']) confidence[`objectives.${i}.${f}`] = 1
    ;(o.pickups ?? []).forEach((_, j) => {
      confidence[`objectives.${i}.pickups.${j}.location`] = 1
      confidence[`objectives.${i}.pickups.${j}.scu`] = 1
    })
  })
  return { ...raw, confidence }
}
const readOf = (raw: RawRead): ReadResult => ({
  id: 'R-MIC',
  at: AT,
  engine: 'claude',
  model: 'claude-opus-5-5',
  ms: 2100,
  fields: normalizeRead(raw, ref, null),
  matchedContractId: null
})

/** the log's contract: accepted, no objectives */
const storeWithBare = (): Store => {
  const store = new Store(emptyState(), ref, DEFAULT_COSTS, () => AT)
  const r = store.dispatch({ type: 'contract.accepted', origin: 'log', id: 'M-1', title: LOG_TITLE, acceptedAt: '2026-11-30T11:50:00.000Z', rawPickup: PICKUP })
  expect(r.ok).toBe(true)
  return store
}
const idOf = (name: string): string => ref.locations.find((l) => l.name === name)!.id

const expectFilled = (state: AppState): void => {
  const c = state.contracts['M-1']!
  expect(c.status).toBe('active')
  expect(c.reward).toBe(85750)
  expect(c.maxBoxSize).toBe(4)
  expect(c.objectives.map((o) => [o.commodity, o.scuTotal, o.destination, o.pickups.map((l) => l.location)])).toEqual([
    ['Corundum', 8, idOf('Baijini Point'), [idOf(PICKUP)]],
    ['Corundum', 4, idOf('Port Tressler'), [idOf(PICKUP)]],
    ['Corundum', 7, idOf('Seraphim Station'), [idOf(PICKUP)]]
  ])
}

describe('a read fills a contract the log gave no objectives', () => {
  it('the clean read is clean and matches the bare contract', () => {
    const read = readOf(confident(RAW))
    expect(read.fields.uncertain).toEqual([])
    expect(read.fields.objectives.map((o) => o.destinationId)).toEqual([idOf('Baijini Point'), idOf('Port Tressler'), idOf('Seraphim Station')])
  })

  it('a clean read auto-applies as an update that adds every objective with reward and max box size, and its UNDO reverts it', () => {
    const store = storeWithBare()
    const read = readOf(confident(RAW))
    const plan = planAutoApply(read, store.state, locations, AT)
    expect(plan).toMatchObject({ ok: true, kind: 'updated', contractId: 'M-1' })
    if (!plan.ok) return
    expect(plan.commands.filter((c) => c.type === 'objective.added')).toHaveLength(3)
    expect(store.dispatchAll(plan.commands, read.id).ok).toBe(true)
    expectFilled(store.state)
    // nothing left for the NO OBJECTIVES PARSED banner
    expect(Object.values(store.state.contracts).filter((c) => c.status === 'active' && c.objectives.length === 0)).toEqual([])
    // the per-read UNDO
    expect(store.undoRead(read.id)).toBe(true)
    expect(store.state.contracts['M-1']!.objectives).toEqual([])
    expect(store.state.contracts['M-1']!.reward).toBeNull()
  })

  it('several pickups per objective are added as pickups of the new objectives', () => {
    const store = storeWithBare()
    const raw = confident({
      ...RAW,
      objectives: [{ ...leg('Corundum', 8, 'Baijini Point'), pickups: [{ location: PICKUP, scu: null }, { location: 'Port Tressler', scu: null }] }]
    })
    const plan = planAutoApply(readOf(raw), store.state, locations, AT)
    expect(plan).toMatchObject({ ok: true, kind: 'updated' })
    if (!plan.ok) return
    expect(store.dispatchAll(plan.commands, 'R-MIC').ok).toBe(true)
    const o = store.state.contracts['M-1']!.objectives
    expect(o).toHaveLength(1)
    expect(o[0]!.pickups.map((l) => l.location).sort()).toEqual([idOf(PICKUP), idOf('Port Tressler')].sort())
  })

  it('a read whose objective names no known destination is not auto-applied to the bare contract', () => {
    const store = storeWithBare()
    const read = readOf(confident(RAW))
    const lost = { ...read, fields: { ...read.fields, objectives: read.fields.objectives.map((o, i) => (i === 2 ? { ...o, destinationId: null } : o)) } }
    expect(planAutoApply(lost, store.state, locations, AT)).toEqual({ ok: false, reason: 'incomplete' })
  })

  it("the review of a read with an uncertain field adds every objective at APPLY (Quick Fix's commands)", () => {
    const store = storeWithBare()
    const raw = confident(RAW)
    const unsure = readOf({ ...raw, confidence: { ...raw.confidence, reward: 0.4 } })
    expect(planAutoApply(unsure, store.state, locations, AT)).toEqual({ ok: false, reason: 'uncertain' })
    // what QuickFix builds for the read untouched (tests/client/QuickFix.bare.test.tsx shows it sends exactly this)
    const contract = store.state.contracts['M-1']!
    const { base, objectiveIds } = fixFrame(contract, false, 'unused', unsure.fields.objectives.length)
    expect(objectiveIds).toEqual(['M-1:0', 'M-1:1', 'M-1:2'])
    const draft = draftFromRead(unsure, readTargets(unsure, contract, objectiveIds))
    const commands = buildFixCommands({
      contract,
      newId: 'unused',
      acceptedAt: AT,
      now: applyFixEdits(base, draft.edits, objectiveIds),
      edits: draft.edits,
      locations,
      title: draft.title,
      legs: draft.legs,
      skipped: initialSkips(draft.legs),
      collected: store.state.collected,
      raw: draft.raw
    })
    expect(store.dispatchAll(commands, unsure.id).ok).toBe(true)
    expectFilled(store.state)
  })
})
