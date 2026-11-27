import { resolve } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { loadReferenceData } from '@core/data/load'
import type { Command } from '@core/model/commands'
import { Store } from '@core/model/store'
import { emptyState } from '@core/model/types'
import { DEFAULT_COSTS } from '@core/plan/travel'

const ref = loadReferenceData(resolve(__dirname, '../../../data/reference'))

let tick = 0
const clock = () => `2026-11-26T10:${String(Math.floor(tick / 60)).padStart(2, '0')}:${String(tick++ % 60).padStart(2, '0')}.000Z`
const newStore = () => new Store(emptyState(), ref, DEFAULT_COSTS, clock)

const accept: Command = {
  type: 'contract.accepted', origin: 'log', id: 'c1', title: 'Haul', acceptedAt: '2026-11-26T09:00:00Z', rawPickup: 'Area 18'
}
const addObj: Command = {
  type: 'objective.added', origin: 'log', contractId: 'c1', commodity: 'Iron', scuTotal: 64, rawDestination: 'Ruin Station'
}
const rename = (title: string): Command => ({
  type: 'field.edit', origin: 'user', contractId: 'c1', objectiveId: null, field: 'title', value: title
})
const badCmd: Command = { type: 'contract.ended', origin: 'user', id: 'nope', status: 'failed' }

function seeded(): Store {
  const s = newStore()
  s.dispatch(accept)
  s.dispatch(addObj)
  return s
}

describe('Store: undoing an applied read', () => {
  it('a read batch is undoable by its read id only while it is the latest user entry; log entries after it stay', () => {
    const s = seeded()
    const seen: (string | null)[] = []
    s.subscribe(() => seen.push(s.undoableRead))
    expect(s.dispatchAll([rename('Read title')], 'R1').ok).toBe(true)
    expect(s.undoableRead).toBe('R1')
    expect(seen).toEqual(['R1']) // listeners already see it
    s.dispatch({ ...addObj, commodity: 'Gold' }) // the log goes on
    expect(s.undoableRead).toBe('R1')
    expect(s.undoRead('R2')).toBe(false)
    expect(s.undoRead('R1')).toBe(true)
    expect(s.state.contracts.c1!.title).toBe('Haul')
    expect(s.state.contracts.c1!.objectives.map((o) => o.commodity)).toEqual(['Iron', 'Gold'])
    expect(s.undoableRead).toBeNull()
    expect(seen.at(-1)).toBeNull()
  })

  it('another user action after the read makes it too late: nothing is undone', () => {
    const s = seeded()
    s.dispatchAll([rename('Read title')], 'R1')
    s.dispatch(rename('Mine'))
    expect(s.undoableRead).toBeNull()
    expect(s.undoRead('R1')).toBe(false)
    expect(s.state.contracts.c1!.title).toBe('Mine')
  })
})

describe('Store', () => {
  it('a user contract end is undoable', () => {
    const s = seeded()
    expect(s.dispatch({ type: 'contract.ended', origin: 'user', id: 'c1', status: 'completed' }).ok).toBe(true)
    expect(s.state.contracts.c1.status).toBe('completed')
    expect(s.undo()).toBe(true)
    expect(s.state.contracts.c1.status).toBe('active')
  })

  it('REMOVE CONTRACT (a user abandon) takes the contract off the route; UNDO brings it back with its stops', () => {
    const s = seeded()
    const before = { contract: s.state.contracts.c1, stops: s.plan.stops.map((st) => st.locationId) }
    expect(before.stops.length).toBeGreaterThan(0)
    expect(s.dispatch({ type: 'contract.ended', origin: 'user', id: 'c1', status: 'abandoned' }).ok).toBe(true)
    expect(s.state.contracts.c1.status).toBe('abandoned')
    expect(s.plan.stops).toEqual([])
    expect(s.undo()).toBe(true)
    expect(s.state.contracts.c1).toEqual(before.contract)
    expect(s.plan.stops.map((st) => st.locationId)).toEqual(before.stops)
  })

  it('dispatch notifies subscribers once with the new plan', () => {
    const s = newStore()
    const fn = vi.fn()
    s.subscribe(fn)
    const r = s.dispatch(accept)
    expect(r.ok).toBe(true)
    expect(fn).toHaveBeenCalledTimes(1)
    expect(fn).toHaveBeenCalledWith(s.state, s.plan)
    expect(s.state.contracts.c1).toBeDefined()
  })

  it('unsubscribe stops notifications and a throwing subscriber does not break others', () => {
    const s = newStore()
    s.subscribe(() => {
      throw new Error('boom')
    })
    const good = vi.fn()
    const off = s.subscribe(good)
    expect(s.dispatch(accept).ok).toBe(true)
    expect(good).toHaveBeenCalledTimes(1)
    off()
    s.dispatch(addObj)
    expect(good).toHaveBeenCalledTimes(1)
  })

  it('preview returns a diff and leaves state untouched', () => {
    const s = seeded()
    const before = s.state
    const fn = vi.fn()
    s.subscribe(fn)
    const p = s.preview([rename('X')])
    expect('error' in p).toBe(false)
    if ('error' in p) return
    expect(p.diff).toBeDefined()
    expect(p.plan).toBeDefined()
    expect(s.state).toBe(before)
    expect(fn).not.toHaveBeenCalled()
    expect(s.undo()).toBe(false)
  })

  it('preview reports an error for a failing command', () => {
    const s = seeded()
    const p = s.preview([rename('X'), badCmd])
    expect(p).toEqual({ error: expect.stringContaining('unknown contract') })
  })

  it('undo reverts the last user edit and keeps later log commands', () => {
    const s = seeded()
    s.dispatch(rename('Mine'))
    s.dispatch({ type: 'contract.reward', origin: 'log', id: 'c1', amount: 5000 })
    expect(s.state.contracts.c1.title).toBe('Mine')
    expect(s.undo()).toBe(true)
    expect(s.state.contracts.c1.title).toBe('Haul')
    expect(s.state.contracts.c1.reward).toBe(5000)
    expect(s.state.contracts.c1.provenance.title.origin).toBe('log')
  })

  it('undo keeps provenance timestamps of replayed commands stable', () => {
    const s = seeded()
    const at = s.state.contracts.c1.provenance.title.at
    s.dispatch(rename('Mine'))
    s.undo()
    expect(s.state.contracts.c1.provenance.title.at).toBe(at)
  })

  it('failed dispatch does not notify and does not push history', () => {
    const s = newStore()
    const fn = vi.fn()
    s.subscribe(fn)
    const r = s.dispatch(badCmd)
    expect(r.ok).toBe(false)
    expect(fn).not.toHaveBeenCalled()
    expect(s.undo()).toBe(false)
  })

  it('undo with no user history returns false', () => {
    const s = seeded()
    expect(s.undo()).toBe(false)
  })

  it('undo notifies subscribers and updates the plan', () => {
    const s = seeded()
    s.dispatch(rename('Mine'))
    const fn = vi.fn()
    s.subscribe(fn)
    s.undo()
    expect(fn).toHaveBeenCalledTimes(1)
    expect(fn).toHaveBeenCalledWith(s.state, s.plan)
  })

  it('dispatchAll applies a batch atomically as one history entry', () => {
    const s = newStore()
    const fn = vi.fn()
    s.subscribe(fn)
    const r = s.dispatchAll([accept, addObj, rename('Mine')])
    expect(r.ok).toBe(true)
    expect(fn).toHaveBeenCalledTimes(1)
    expect(s.state.contracts.c1.title).toBe('Mine')
    expect(s.undo()).toBe(true)
    expect(s.state.contracts.c1).toBeUndefined()
    expect(s.undo()).toBe(false)
  })

  it('dispatchAll changes nothing when a command fails and prefixes the index', () => {
    const s = newStore()
    const fn = vi.fn()
    s.subscribe(fn)
    const before = s.state
    const r = s.dispatchAll([accept, badCmd])
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.error).toMatch(/^1: .*unknown contract/)
    expect(s.state).toBe(before)
    expect(fn).not.toHaveBeenCalled()
    expect(s.undo()).toBe(false)
  })

  it('a batch with any user command counts as a user batch', () => {
    const s = seeded()
    s.dispatchAll([{ type: 'contract.reward', origin: 'log', id: 'c1', amount: 9 }, rename('Mine')])
    expect(s.undo()).toBe(true)
    expect(s.state.contracts.c1.reward).toBeNull()
    expect(s.state.contracts.c1.title).toBe('Haul')
  })

  it('setCosts recomputes the plan and notifies', () => {
    const s = seeded()
    const fn = vi.fn()
    s.subscribe(fn)
    const before = s.plan
    s.setCosts({ ...DEFAULT_COSTS })
    expect(fn).toHaveBeenCalledTimes(1)
    expect(s.plan).not.toBe(before)
  })

  it('exposes replay warnings for entries skipped during undo', () => {
    const s = seeded()
    s.dispatch(rename('Mine'))
    // the user raises the total, then log pickups exceed the original total of 64
    s.dispatch({ type: 'field.edit', origin: 'user', contractId: 'c1', objectiveId: 'c1:0', field: 'scuTotal', value: 100 })
    s.dispatch({ type: 'cargo.pickedUp', origin: 'log', objectiveId: 'c1:0', scu: 80 })
    // undo the scuTotal edit: the pickup of 80 no longer fits and is skipped
    expect(s.undo()).toBe(true)
    expect(s.replayWarnings).toHaveLength(1)
    expect(s.state.aboard['c1:0']).toBeUndefined()
    expect(s.state.contracts.c1.title).toBe('Mine')
  })

  it('caps history at 500 entries by folding the oldest into the base', () => {
    const s = newStore()
    s.dispatch(accept)
    for (let i = 0; i < 600; i++) s.dispatch(rename(`t${i}`))
    let undone = 0
    while (s.undo()) undone++
    expect(undone).toBe(500)
    expect(s.state.contracts.c1.title).toBe('t99')
  })

  describe('dispatchSettled', () => {
    const endUnknown: Command = { type: 'contract.ended', origin: 'log', id: 'nope', status: 'failed' }

    it('applies the commands that succeed, skips the rest, and notifies once', () => {
      const s = newStore()
      const fn = vi.fn()
      s.subscribe(fn)
      expect(s.dispatchSettled([accept, endUnknown, addObj])).toEqual({ applied: 2, skipped: 1 })
      expect(s.state.contracts.c1.objectives).toHaveLength(1)
      expect(fn).toHaveBeenCalledTimes(1)
      expect(fn).toHaveBeenCalledWith(s.state, s.plan)
    })

    it('records one non-user entry that undo does not remove', () => {
      const s = newStore()
      s.dispatchSettled([accept, endUnknown, addObj])
      expect(s.undo()).toBe(false)
      expect(s.state.contracts.c1.objectives).toHaveLength(1)
    })

    it('replays a settled entry when undoing a later user edit', () => {
      const s = newStore()
      s.dispatchSettled([accept, endUnknown, addObj])
      s.dispatch(rename('Mine'))
      expect(s.undo()).toBe(true)
      expect(s.state.contracts.c1.title).toBe('Haul')
      expect(s.state.contracts.c1.objectives).toHaveLength(1)
      expect(s.replayWarnings).toEqual([])
    })

    it('changes nothing and does not notify when every command fails', () => {
      const s = newStore()
      const before = s.state
      const fn = vi.fn()
      s.subscribe(fn)
      expect(s.dispatchSettled([endUnknown])).toEqual({ applied: 0, skipped: 1 })
      expect(s.dispatchSettled([])).toEqual({ applied: 0, skipped: 0 })
      expect(s.state).toBe(before)
      expect(fn).not.toHaveBeenCalled()
    })
  })
})
