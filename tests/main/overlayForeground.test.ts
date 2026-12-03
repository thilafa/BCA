// Giving focus back on leaving edit mode: only when the overlay still had focus (left by the hotkey or a client), never
// when the owner had already gone to another window (the overlay lost focus).
import { describe, expect, it, vi } from 'vitest'
import { handFocusBack, leaveFocus, loadWin32Foreground, type Foreground } from '../../src/main/overlay/foreground'

const fake = (accepted = true): Foreground & { restore: ReturnType<typeof vi.fn> } => ({ current: vi.fn(() => 42), restore: vi.fn(() => accepted) })

describe('handFocusBack', () => {
  it('restores the remembered window when the overlay still has focus', () => {
    const fg = fake()
    expect(handFocusBack(fg, 42, true)).toBe(true)
    expect(fg.restore).toHaveBeenCalledWith(42)
  })

  it('leaves focus where the owner went when the overlay had lost it', () => {
    const fg = fake()
    expect(handFocusBack(fg, 42, false)).toBe(false)
    expect(fg.restore).not.toHaveBeenCalled()
  })

  it('says when Windows refused, and does nothing without the foreground calls', () => {
    expect(handFocusBack(fake(false), 42, true)).toBe(false)
    expect(handFocusBack(null, 42, true)).toBe(false)
  })
})

describe('leaveFocus', () => {
  it('hands focus back first and does not blur when Windows accepted', () => {
    const fg = fake()
    const blur = vi.fn()
    expect(leaveFocus(fg, 42, true, blur)).toBe(true)
    expect(fg.restore).toHaveBeenCalledWith(42)
    expect(blur).not.toHaveBeenCalled()
  })

  it('blurs after a refused hand-back', () => {
    const fg = fake(false)
    const order: string[] = []
    fg.restore.mockImplementation(() => {
      order.push('restore')
      return false
    })
    expect(leaveFocus(fg, 42, true, () => order.push('blur'))).toBe(false)
    expect(order).toEqual(['restore', 'blur'])
  })

  it('blurs without trying when the overlay had lost focus or there are no foreground calls', () => {
    const fg = fake()
    const blur = vi.fn()
    expect(leaveFocus(fg, 42, false, blur)).toBe(false)
    expect(fg.restore).not.toHaveBeenCalled()
    expect(blur).toHaveBeenCalledTimes(1)
    expect(leaveFocus(null, 42, true, blur)).toBe(false)
    expect(blur).toHaveBeenCalledTimes(2)
  })

  it('still blurs when the hand-back throws, and lets the error through', () => {
    const fg = fake()
    fg.restore.mockImplementation(() => {
      throw new Error('user32 went away')
    })
    const blur = vi.fn()
    expect(() => leaveFocus(fg, 42, true, blur)).toThrow('user32 went away')
    expect(blur).toHaveBeenCalledTimes(1)
  })
})

describe('loadWin32Foreground', () => {
  it('throws off Windows', () => {
    expect(() => loadWin32Foreground('linux')).toThrow('no foreground window calls on linux')
  })
})
