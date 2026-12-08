import { describe, expect, it, vi } from 'vitest'
import { FocusGate, isClick, isDoubleTap, nearestOnScreen, overlayPlacement } from '../../../src/client/components/map/mapPointer'

describe('nearestOnScreen', () => {
  it('picks the candidate whose screen point is nearest the pointer, whatever the order (depth) it came in', () => {
    const cands = [
      { item: 'near-in-depth', screen: [100, 100] as [number, number] },
      { item: 'under-the-finger', screen: [130, 104] as [number, number] }
    ]
    expect(nearestOnScreen(cands, [128, 100])).toBe('under-the-finger')
    expect(nearestOnScreen(cands, [101, 99])).toBe('near-in-depth')
  })

  it('lets a bonus win a near tie (a planet over the moons drawn on top of it)', () => {
    const cands = [
      { item: 'moon', screen: [100, 100] as [number, number] },
      { item: 'planet', screen: [106, 100] as [number, number], bonusPx: 12 }
    ]
    expect(nearestOnScreen(cands, [100, 100])).toBe('planet')
  })

  it('is null without candidates', () => {
    expect(nearestOnScreen([], [0, 0])).toBeNull()
  })
})

describe('isDoubleTap', () => {
  const tap = { id: 'pyro-v', t: 1000, x: 200, y: 200 }
  it('is a second tap on the same body within 350 ms and 30 px', () => {
    expect(isDoubleTap(tap, { ...tap, t: 1300, x: 220, y: 190 })).toBe(true)
    expect(isDoubleTap(tap, { ...tap, t: 1400 })).toBe(false)
    expect(isDoubleTap(tap, { ...tap, t: 1100, x: 240 })).toBe(false)
    expect(isDoubleTap(tap, { ...tap, id: 'pyro-vi', t: 1100 })).toBe(false)
    expect(isDoubleTap(null, tap)).toBe(false)
  })
})

describe('FocusGate', () => {
  it('focuses on a touch double tap, once, even when the browser then sends dblclick too', () => {
    const focus = vi.fn()
    const gate = new FocusGate(focus)
    gate.tap({ id: 'pyro-v', t: 1000, x: 200, y: 200 })
    expect(focus).not.toHaveBeenCalled()
    gate.tap({ id: 'pyro-v', t: 1200, x: 205, y: 202 })
    gate.doubleClick('pyro-v', 1210)
    expect(focus.mock.calls).toEqual([['pyro-v']])
    // a third tap starts a new pair, it does not pair with the second
    gate.tap({ id: 'pyro-v', t: 1300, x: 205, y: 202 })
    expect(focus).toHaveBeenCalledTimes(1)
  })

  it('focuses on dblclick alone (mouse), and again on a later one', () => {
    const focus = vi.fn()
    const gate = new FocusGate(focus)
    gate.doubleClick('pyro-v', 1000)
    gate.doubleClick('pyro-v', 3000)
    expect(focus.mock.calls).toEqual([['pyro-v'], ['pyro-v']])
  })

  it('calls the latest focus handler', () => {
    const first = vi.fn()
    const later = vi.fn()
    const gate = new FocusGate(first)
    gate.onFocus = later
    gate.doubleClick('pyro-v', 1000)
    expect(first).not.toHaveBeenCalled()
    expect(later).toHaveBeenCalledWith('pyro-v')
  })
})

describe('isClick (the click / drag threshold)', () => {
  it('a press and release up to 6 px apart is a mouse click, farther is the end of a pan; a finger may drift 12 px', () => {
    expect(isClick(0, 'mouse')).toBe(true)
    expect(isClick(6, 'mouse')).toBe(true)
    expect(isClick(7, 'mouse')).toBe(false)
    expect(isClick(12, 'touch')).toBe(true)
    expect(isClick(13, 'touch')).toBe(false)
    expect(isClick(5, 'pen')).toBe(true)
  })

  it('an event without a delta (none measured) is a click', () => {
    expect(isClick(undefined, undefined)).toBe(true)
  })
})

describe('overlayPlacement (a card or tooltip stays inside the canvas)', () => {
  const view = { width: 1000, height: 600 }
  it('goes right of its marker when it fits there', () => {
    expect(overlayPlacement([100, 300], { w: 300, h: 200 }, view, 28)).toEqual({ side: 'right', dy: 0 })
  })
  it('flips to the left at the right edge, and stays right when neither side fits', () => {
    expect(overlayPlacement([900, 300], { w: 300, h: 200 }, view, 28).side).toBe('left')
    expect(overlayPlacement([500, 300], { w: 900, h: 200 }, view, 28).side).toBe('right')
  })
  it('shifts down off the top edge and up off the bottom edge (8 px margin); the top wins when it is too tall', () => {
    expect(overlayPlacement([100, 20], { w: 100, h: 200 }, view, 18).dy).toBe(88)
    expect(overlayPlacement([100, 580], { w: 100, h: 200 }, view, 18).dy).toBe(-88)
    expect(overlayPlacement([100, 300], { w: 100, h: 800 }, view, 18).dy).toBe(108)
  })
  it('route layout: a card that would sit under the message stack (top left) moves down below it, inside the canvas', () => {
    const stack = { left: 0, top: 0, right: 400, bottom: 200 }
    // right of the marker, under the stack: 8 px below the stack's foot
    expect(overlayPlacement([300, 100], { w: 300, h: 100 }, view, 28, 8, stack)).toEqual({ side: 'right', dy: 158 })
    // left of the marker (no room on the right), under a wider stack: the same
    expect(overlayPlacement([900, 100], { w: 300, h: 100 }, view, 28, 8, { left: 0, top: 0, right: 700, bottom: 200 })).toEqual({ side: 'left', dy: 158 })
    // clear of the stack: unchanged
    expect(overlayPlacement([500, 100], { w: 300, h: 100 }, view, 28, 8, stack)).toEqual({ side: 'right', dy: 0 })
    expect(overlayPlacement([300, 400], { w: 300, h: 100 }, view, 28, 8, stack)).toEqual({ side: 'right', dy: 0 })
    // no room under the stack: it stays where it was
    expect(overlayPlacement([300, 100], { w: 300, h: 500 }, view, 28, 8, stack)).toEqual(overlayPlacement([300, 100], { w: 300, h: 500 }, view, 28))
    // an empty stack (null) changes nothing
    expect(overlayPlacement([300, 100], { w: 300, h: 100 }, view, 28, 8, null)).toEqual({ side: 'right', dy: 0 })
  })
  it("route layout: only a real overlap with the stack's whole rectangle moves a card (the stack under the tabs)", () => {
    // below 1280 px the stack starts under the system tabs, 64 px down the canvas
    const stack = { left: 0, top: 64, right: 400, bottom: 200 }
    // wholly above the stack, on its left: it stays by its marker
    expect(overlayPlacement([100, 30], { w: 200, h: 40 }, view, 28, 8, stack)).toEqual({ side: 'right', dy: 0 })
    // overlapping its top edge: below it
    expect(overlayPlacement([100, 70], { w: 200, h: 40 }, view, 28, 8, stack)).toEqual({ side: 'right', dy: 158 })
    // a stack that does not reach the left edge: a card wholly left of it stays put
    expect(overlayPlacement([20, 100], { w: 60, h: 40 }, view, 8, 8, { left: 120, top: 0, right: 400, bottom: 200 })).toEqual({ side: 'right', dy: 0 })
  })
})