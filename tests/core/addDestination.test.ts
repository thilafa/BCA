import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { loadReferenceData } from '@core/data/load'
import type { Command } from '@core/model/commands'
import { Store } from '@core/model/store'
import { emptyState } from '@core/model/types'
import { DEFAULT_COSTS } from '@core/plan/travel'
import { addedRowProblems, buildFixCommands, nextDraftId, type FixValues } from '../../src/client/components/manifest/manifestModel'
import { fixFrame } from '../../src/client/components/readModel'

/**
 * + DESTINATION in Quick Fix: an objective added by hand to a contract that has some (or none). The commands Quick
 * Fix builds have to apply as one batch on the real store, pins on the ids the store gives the new objectives.
 */
const ref = loadReferenceData(resolve(__dirname, '../../data/reference'))
const locations = new Map(ref.locations.map((l) => [l.id, l]))
const AT = '2026-11-30T12:00:00.000Z'
const idOf = (name: string): string => ref.locations.find((l) => l.name === name)!.id
const TRESSLER = idOf('Port Tressler')
const SERAPHIM = idOf('Seraphim Station')
const EVERUS = idOf('Everus Harbor')

/** a log contract with one objective (Agricium → Port Tressler) */
const storeWithOne = (): Store => {
  const store = new Store(emptyState(), ref, DEFAULT_COSTS, () => AT)
  const cmds: Command[] = [
    { type: 'contract.accepted', origin: 'log', id: 'M-1', title: 'Haul', acceptedAt: AT, rawPickup: 'Everus Harbor' },
    { type: 'objective.added', origin: 'log', contractId: 'M-1', commodity: 'Agricium', scuTotal: 16, rawDestination: 'Port Tressler' }
  ]
  for (const c of cmds) expect(store.dispatch(c).ok).toBe(true)
  return store
}

const values = (objectives: FixValues['objectives']): FixValues => ({ maxBoxSize: null, reward: '', objectives })

describe('buildFixCommands with added destinations', () => {
  it('adds a new row to a contract with objectives: one batch, pins on the id the store gives it, undoable at once', () => {
    const store = storeWithOne()
    const contract = store.state.contracts['M-1']!
    const now = values({
      'M-1:0': { commodity: 'Agricium', scuTotal: 16, pickup: EVERUS, destination: TRESSLER },
      'M-1:7': { commodity: 'Waste', scuTotal: 8, pickup: EVERUS, destination: SERAPHIM }
    })
    const commands = buildFixCommands({ contract, newId: 'x', acceptedAt: AT, now, edits: { objectives: {} }, locations, added: ['M-1:7'] })
    expect(commands).toEqual([
      { type: 'objective.added', origin: 'user', contractId: 'M-1', commodity: 'Waste', scuTotal: 8, rawDestination: 'Seraphim Station' },
      { type: 'field.edit', origin: 'user', contractId: 'M-1', objectiveId: 'M-1:1', field: 'destination', value: SERAPHIM },
      { type: 'field.edit', origin: 'user', contractId: 'M-1', objectiveId: 'M-1:1', field: 'pickup', value: EVERUS }
    ])
    expect(store.dispatchAll(commands).ok).toBe(true)
    const o = store.state.contracts['M-1']!.objectives
    expect(o.map((x) => [x.id, x.commodity, x.scuTotal, x.destination, x.pickups.map((l) => l.location)])).toEqual([
      ['M-1:0', 'Agricium', 16, TRESSLER, [EVERUS]],
      ['M-1:1', 'Waste', 8, SERAPHIM, [EVERUS]]
    ])
    expect(store.undo()).toBe(true)
    expect(store.state.contracts['M-1']!.objectives.map((x) => x.id)).toEqual(['M-1:0'])
  })

  it('numbers several added rows in list order, whatever their draft ids', () => {
    const store = storeWithOne()
    const contract = store.state.contracts['M-1']!
    const now = values({
      'M-1:0': { commodity: 'Agricium', scuTotal: 16, pickup: EVERUS, destination: TRESSLER },
      'M-1:4': { commodity: 'Waste', scuTotal: 8, pickup: null, destination: SERAPHIM },
      'M-1:2': { commodity: 'Scrap', scuTotal: 4, pickup: TRESSLER, destination: EVERUS }
    })
    const commands = buildFixCommands({ contract, newId: 'x', acceptedAt: AT, now, edits: { objectives: {} }, locations, added: ['M-1:4', 'M-1:2'] })
    expect(store.dispatchAll(commands).ok).toBe(true)
    const o = store.state.contracts['M-1']!.objectives
    expect(o.map((x) => [x.id, x.commodity, x.destination])).toEqual([
      ['M-1:0', 'Agricium', TRESSLER],
      ['M-1:1', 'Waste', SERAPHIM],
      ['M-1:2', 'Scrap', EVERUS]
    ])
    expect(o[2]!.pickups.map((l) => l.location)).toEqual([TRESSLER])
  })

  it("a new contract's objectives are numbered in order even when a draft row was removed", () => {
    const now = values({
      'N:0': { commodity: 'Scrap', scuTotal: 8, pickup: null, destination: SERAPHIM },
      'N:2': { commodity: 'Waste', scuTotal: 4, pickup: null, destination: EVERUS }
    })
    const [cmd] = buildFixCommands({ contract: null, newId: 'N', acceptedAt: AT, now, edits: { objectives: {} }, locations })
    expect(cmd?.type === 'contract.manual' && cmd.contract.objectives.map((o) => [o.id, (o.pickups ?? []).map((l) => l.id)])).toEqual([
      ['N:0', ['N:0~p0']],
      ['N:1', ['N:1~p0']]
    ])
  })
})

describe('addedRowProblems', () => {
  const store = storeWithOne()
  const contract = store.state.contracts['M-1']!
  const saved = { commodity: 'Agricium', scuTotal: 16, pickup: EVERUS, destination: TRESSLER }

  it('an incomplete new row names what it needs; a complete one has no problem', () => {
    const now = values({
      'M-1:0': saved,
      'M-1:1': { commodity: ' ', scuTotal: null, pickup: EVERUS, destination: null },
      'M-1:2': { commodity: 'Waste', scuTotal: 8, pickup: null, destination: SERAPHIM }
    })
    expect(addedRowProblems({ contract, now, rows: ['M-1:0', 'M-1:1', 'M-1:2'], locations })).toEqual({
      'M-1:1': 'NEEDS COMMODITY, SCU, DESTINATION — FILL IT IN OR REMOVE IT'
    })
  })

  it('a new row with the commodity and destination of a saved objective or of an earlier row is refused, naming that row', () => {
    const now = values({
      'M-1:0': saved,
      'M-1:1': { commodity: 'agricium', scuTotal: 8, pickup: null, destination: TRESSLER },
      'M-1:2': { commodity: 'Waste', scuTotal: 8, pickup: null, destination: SERAPHIM },
      'M-1:3': { commodity: 'Waste', scuTotal: 2, pickup: null, destination: SERAPHIM }
    })
    expect(addedRowProblems({ contract, now, rows: ['M-1:0', 'M-1:1', 'M-1:2', 'M-1:3'], locations })).toEqual({
      'M-1:1': 'SAME COMMODITY AND DESTINATION AS DESTINATION 1 — CHANGE ITS SCU INSTEAD',
      'M-1:3': 'SAME COMMODITY AND DESTINATION AS DESTINATION 3 — CHANGE ITS SCU INSTEAD'
    })
  })

  it('a duplicate the store would merge by its texts is refused too, though the saved objective was edited in the drawer', () => {
    // the drawer moves the saved objective elsewhere; the store still merges by its raw texts
    const now = values({ 'M-1:0': { ...saved, destination: SERAPHIM }, 'M-1:1': { commodity: 'Agricium', scuTotal: 8, pickup: null, destination: TRESSLER } })
    expect(addedRowProblems({ contract, now, rows: ['M-1:0', 'M-1:1'], locations })).toEqual({
      'M-1:1': 'SAME COMMODITY AND DESTINATION AS DESTINATION 1 — CHANGE ITS SCU INSTEAD'
    })
  })

  it("a new contract's untouched blank row is not part of the draft; a started one has to be complete", () => {
    const now = values({
      'N:0': { commodity: '', scuTotal: null, pickup: null, destination: null },
      'N:1': { commodity: 'Waste', scuTotal: null, pickup: null, destination: null }
    })
    expect(addedRowProblems({ contract: null, now, rows: ['N:0', 'N:1'], locations })).toEqual({
      'N:1': 'NEEDS SCU, DESTINATION — FILL IT IN OR REMOVE IT'
    })
  })
})

describe('nextDraftId', () => {
  it('the next free <prefix>:<n>', () => {
    expect(nextDraftId('M-1', ['M-1:0'])).toBe('M-1:1')
    expect(nextDraftId('M-1', ['M-1:0', 'M-1:2'])).toBe('M-1:3')
    expect(nextDraftId('M-1', [])).toBe('M-1:0')
  })
})

describe('fixFrame of a contract the log gave no objectives', () => {
  it('drafts no row without a read (the drawer shows NO DESTINATIONS YET) and one per objective read', () => {
    const bare = { ...storeWithOne().state.contracts['M-1']!, objectives: [] }
    expect(fixFrame(bare, false, 'x', 0).objectiveIds).toEqual([])
    expect(fixFrame(bare, false, 'x', 2).objectiveIds).toEqual(['M-1:0', 'M-1:1'])
  })
})
