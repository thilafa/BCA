import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { loadReferenceData } from '@core/data/load'
import type { Command } from '@core/model/commands'
import { Store } from '@core/model/store'
import { emptyState } from '@core/model/types'
import { DEFAULT_COSTS } from '@core/plan/travel'
import { drawerCommands, initialDrafts } from '../../src/client/components/manifest/contractDetailModel'

// A node test: it needs the real reference data, which the jsdom/web project cannot read.
const ref = loadReferenceData(resolve(__dirname, '../../data/reference'))
const AT = '2026-12-06T12:00:00.000Z'
const OBJ = 'M-1:0'
const none = { collected: {} }

const storeWithOne = (): Store => {
  const store = new Store(emptyState(), ref, DEFAULT_COSTS, () => AT)
  const cmds: Command[] = [
    { type: 'contract.accepted', origin: 'log', id: 'M-1', title: 'Haul', acceptedAt: AT, rawPickup: 'Everus Harbor' },
    { type: 'objective.added', origin: 'log', contractId: 'M-1', commodity: 'Agricium', scuTotal: 24, rawDestination: 'Port Tressler' }
  ]
  for (const c of cmds) expect(store.dispatch(c).ok).toBe(true)
  return store
}

describe('drawerCommands: scuTotal against the legs, applied to a store', () => {
  it('24 -> 30 raises the total before the leg amount, and the batch applies', () => {
    const store = storeWithOne()
    const c = store.state.contracts['M-1']!
    const drafts = initialDrafts(c)
    drafts[OBJ]!.legs[0] = { ...drafts[OBJ]!.legs[0]!, scu: 30, scuEdited: true }
    const cmds = drawerCommands(c, none, drafts, { objectives: { [OBJ]: { scuTotal: 30 } } })
    expect(cmds.map((x) => x.type)).toEqual(['field.edit', 'leg.setScu'])
    expect(store.dispatchAll(cmds).ok).toBe(true)
    const o = store.state.contracts['M-1']!.objectives[0]!
    expect([o.scuTotal, o.pickups[0]!.scu]).toEqual([30, 30])
  })

  it('24 -> 20 lowers the total after the leg amount, and the batch applies', () => {
    const store = storeWithOne()
    const c = store.state.contracts['M-1']!
    const drafts = initialDrafts(c)
    drafts[OBJ]!.legs[0] = { ...drafts[OBJ]!.legs[0]!, scu: 20, scuEdited: true }
    const cmds = drawerCommands(c, none, drafts, { objectives: { [OBJ]: { scuTotal: 20 } } })
    expect(cmds.map((x) => x.type)).toEqual(['leg.setScu', 'field.edit'])
    expect(store.dispatchAll(cmds).ok).toBe(true)
    const o = store.state.contracts['M-1']!.objectives[0]!
    expect([o.scuTotal, o.pickups[0]!.scu]).toEqual([20, 20])
  })
})

