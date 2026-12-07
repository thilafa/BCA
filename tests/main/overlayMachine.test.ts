// The overlay's runtime state (playing / editing, hidden, step ticks): every decision the window follows.
import { describe, expect, it } from 'vitest'
import { OVERLAY_ACTIONS, type OverlayRuntime } from '@shared/protocol'
import { OVERLAY_START, overlayAccepts, overlayReduce, type OverlayEvent } from '../../src/main/overlay/machine'

/** playing with the pieces shown: what the overlay is in once the owner pressed the hide key at start */
const s: OverlayRuntime = { mode: 'playing', hidden: false, ticks: 0 }

describe('overlayReduce', () => {
  it('starts playing, hidden, at no ticks: the hide key shows the pieces (owner ruling 2026-12-07)', () => {
    expect(OVERLAY_START).toEqual({ mode: 'playing', hidden: true, ticks: 0 })
    expect(overlayReduce(OVERLAY_START, { type: 'key', action: 'hide' })).toEqual(s)
  })

  it('from the start, edit mode shows the pieces and turning the overlay off then on shows them', () => {
    expect(overlayReduce(OVERLAY_START, { type: 'key', action: 'edit' })).toEqual({ mode: 'editing', hidden: false, ticks: 0 })
    expect(overlayReduce(OVERLAY_START, { type: 'mode', mode: 'editing' })).toEqual({ mode: 'editing', hidden: false, ticks: 0 })
    // the 'disabled' event (the overlay turned off, or off when BCA starts) resets hidden: an explicit enable shows them
    expect(overlayReduce(OVERLAY_START, { type: 'disabled' })).toEqual(s)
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

  it('while disabled only blur and disabled are accepted: no editing without a window', () => {
    const rest: OverlayEvent[] = [{ type: 'blur' }, { type: 'disabled' }]
    const driving: OverlayEvent[] = [{ type: 'mode', mode: 'editing' }, { type: 'mode', mode: 'playing' }, { type: 'step', delta: 1 }, { type: 'step', delta: -1 }, ...OVERLAY_ACTIONS.map((action) => ({ type: 'key' as const, action }))]
    for (const e of rest) expect(overlayAccepts(false, e)).toBe(true)
    for (const e of driving) expect(overlayAccepts(false, e)).toBe(false)
    for (const e of [...rest, ...driving]) expect(overlayAccepts(true, e)).toBe(true)
  })

  it('an event that changes nothing returns the same object', () => {
    expect(overlayReduce(s, { type: 'blur' })).toBe(s)
    expect(overlayReduce(s, { type: 'disabled' })).toBe(s)
    expect(overlayReduce(s, { type: 'mode', mode: 'playing' })).toBe(s)
    const editing = { ...s, mode: 'editing' as const }
    expect(overlayReduce(editing, { type: 'mode', mode: 'editing' })).toBe(editing)
  })
})
