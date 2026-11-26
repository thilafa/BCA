import { resolve } from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { loadReferenceData } from '@core/data/load'
import type { Command } from '@core/model/commands'
import { Store } from '@core/model/store'
import { emptyState } from '@core/model/types'
import { DEFAULT_COSTS } from '@core/plan/travel'

const boom = vi.hoisted(() => ({ on: false }))
vi.mock('@core/plan/buildPlan', async (importOriginal) => {
  const real = await importOriginal<typeof import('@core/plan/buildPlan')>()
  return {
    ...real,
    buildPlan: (...args: Parameters<typeof real.buildPlan>) => {
      if (boom.on) throw new Error('boom')
      return real.buildPlan(...args)
    }
  }
})

const ref = loadReferenceData(resolve(__dirname, '../../../data/reference'))
const accept: Command = {
  type: 'contract.accepted', origin: 'log', id: 'c1', title: 'Haul', acceptedAt: '2026-11-26T09:00:00Z', rawPickup: null
}
const rename = (title: string): Command => ({ type: 'field.edit', origin: 'user', contractId: 'c1', objectiveId: null, field: 'title', value: title })

beforeEach(() => {
  boom.on = false
})

describe('Store commits only states it can plan', () => {
  it('a batch whose plan cannot be built changes nothing and leaves no history entry', () => {
    const store = new Store(emptyState(), ref, DEFAULT_COSTS)
    store.dispatch(accept)
    const before = store.state
    const notified = vi.fn()
    store.subscribe(notified)
    boom.on = true
    expect(() => store.dispatch(rename('Other'))).toThrow('boom')
    expect(() => store.dispatchSettled([rename('Other')])).toThrow('boom')
    boom.on = false
    expect(store.state).toBe(before)
    expect(notified).not.toHaveBeenCalled()
    expect(store.undo()).toBe(false)
  })

  it('an undo whose plan cannot be built keeps state and history', () => {
    const store = new Store(emptyState(), ref, DEFAULT_COSTS)
    store.dispatch(accept)
    store.dispatch(rename('Mine'))
    boom.on = true
    expect(() => store.undo()).toThrow('boom')
    boom.on = false
    expect(store.state.contracts.c1!.title).toBe('Mine')
    expect(store.undo()).toBe(true)
    expect(store.state.contracts.c1!.title).toBe('Haul')
  })

  it('new costs that cannot be planned are not kept', () => {
    const store = new Store(emptyState(), ref, DEFAULT_COSTS)
    const plan = store.plan
    boom.on = true
    expect(() => store.setCosts({ ...DEFAULT_COSTS, stopCostGm: 99 })).toThrow('boom')
    boom.on = false
    expect(store.plan).toBe(plan)
    store.setCosts(DEFAULT_COSTS)
    expect(store.plan).not.toBe(plan)
  })
})
