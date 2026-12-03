// Giving focus back on leaving edit mode: only when the overlay still had focus (left by the hotkey or a client), never
// when the owner had already gone to another window (the overlay lost focus).
import { describe, expect, it, vi } from 'vitest'
import { handFocusBack, loadWin32Foreground, type Foreground } from '../../src/main/overlay/foreground'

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

describe('loadWin32Foreground', () => {
  it('throws off Windows', () => {
    expect(() => loadWin32Foreground('linux')).toThrow('no foreground window calls on linux')
  })
})
