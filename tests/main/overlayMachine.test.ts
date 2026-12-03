// The overlay's runtime state (playing / editing, hidden, step ticks): every decision the window follows.
import { describe, expect, it } from 'vitest'
import { OVERLAY_START, overlayReduce } from '../../src/main/overlay/machine'

const s = OVERLAY_START

describe('overlayReduce', () => {
  it('starts playing, shown, at no ticks', () => {
    expect(OVERLAY_START).toEqual({ mode: 'playing', hidden: false, ticks: 0 })
  })

  it('the edit key toggles the mode, and entering editing shows the pieces', () => {
    expect(overlayReduce(s, { type: 'key', action: 'edit' })).toEqual({ mode: 'editing', hidden: false, ticks: 0 })
    expect(overlayReduce({ ...s, mode: 'editing' }, { type: 'key', action: 'edit' }).mode).toBe('playing')
    expect(overlayReduce({ ...s, hidden: true }, { type: 'key', action: 'edit' })).toMatchObject({ mode: 'editing', hidden: false })
  })

  it('prev / next keys and step move the ticks in either mode', () => {
    expect(overlayReduce(s, { type: 'key', action: 'next' }).ticks).toBe(1)
    expect(overlayReduce(s, { type: 'key', action: 'prev' }).ticks).toBe(-1)
    expect(overlayReduce({ ...s, mode: 'editing', ticks: 3 }, { type: 'key', action: 'next' })).toEqual({ mode: 'editing', hidden: false, ticks: 4 })
    expect(overlayReduce({ ...s, hidden: true }, { type: 'step', delta: -1 })).toEqual({ mode: 'playing', hidden: true, ticks: -1 })
    expect(overlayReduce({ ...s, mode: 'editing' }, { type: 'step', delta: 1 })).toEqual({ mode: 'editing', hidden: false, ticks: 1 })
  })

  it('the hide key toggles hidden and always ends editing', () => {
    expect(overlayReduce({ ...s, mode: 'editing' }, { type: 'key', action: 'hide' })).toEqual({ mode: 'playing', hidden: true, ticks: 0 })
    expect(overlayReduce({ ...s, hidden: true }, { type: 'key', action: 'hide' })).toEqual({ mode: 'playing', hidden: false, ticks: 0 })
  })

  it('mode sets the mode, editing clears hidden', () => {
    expect(overlayReduce({ ...s, hidden: true }, { type: 'mode', mode: 'editing' })).toEqual({ mode: 'editing', hidden: false, ticks: 0 })
    expect(overlayReduce({ ...s, mode: 'editing' }, { type: 'mode', mode: 'playing' })).toEqual({ mode: 'playing', hidden: false, ticks: 0 })
    expect(overlayReduce({ ...s, hidden: true }, { type: 'mode', mode: 'playing' })).toEqual({ mode: 'playing', hidden: true, ticks: 0 })
  })

  it('blur ends editing; disabled ends editing and shows the pieces', () => {
    expect(overlayReduce({ ...s, mode: 'editing' }, { type: 'blur' }).mode).toBe('playing')
    expect(overlayReduce({ mode: 'editing', hidden: true, ticks: 4 }, { type: 'disabled' })).toEqual({ mode: 'playing', hidden: false, ticks: 4 })
    expect(overlayReduce({ mode: 'playing', hidden: true, ticks: 2 }, { type: 'blur' })).toEqual({ mode: 'playing', hidden: true, ticks: 2 })
  })

  it('an event that changes nothing returns the same object', () => {
    expect(overlayReduce(s, { type: 'blur' })).toBe(s)
    expect(overlayReduce(s, { type: 'disabled' })).toBe(s)
    expect(overlayReduce(s, { type: 'mode', mode: 'playing' })).toBe(s)
    const editing = { ...s, mode: 'editing' as const }
    expect(overlayReduce(editing, { type: 'mode', mode: 'editing' })).toBe(editing)
  })
})
