import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Hotkey } from '../../src/main/capture/hotkey'
import { VK } from '../../src/main/capture/keyCombo'
import { createKeyStateHotkey, KEY_POLL_MS } from '../../src/main/capture/keyStateHotkey'

const C = 0x43
const F9 = VK.F1 + 8

/** A keyboard whose held keys the test sets; counts the key-state reads. */
function fakeKeyboard() {
  const held = new Set<number>()
  let reads = 0
  return {
    press: (...vks: number[]) => vks.forEach((vk) => held.add(vk)),
    release: (...vks: number[]) => vks.forEach((vk) => held.delete(vk)),
    get reads() {
      return reads
    },
    isKeyDown: (vk: number) => {
      reads++
      return held.has(vk)
    }
  }
}

/** A stand-in for the globalShortcut hotkey (hotkey.ts). */
function fakeFallback(result: (accelerator: string) => string | null = () => null) {
  const calls: string[] = []
  let error: string | null = null
  let active: string | null = null
  const hotkey: Hotkey = {
    get error() {
      return error
    },
    set(accelerator) {
      calls.push(`set ${accelerator}`)
      error = result(accelerator)
      active = error === null ? accelerator : null
      return error
    },
    dispose() {
      calls.push('dispose')
      active = null
    }
  }
  return { hotkey, calls, get active() { return active } }
}

beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
})

describe('createKeyStateHotkey: the key-state poller', () => {
  it('polls about every 30 ms', () => {
    expect(KEY_POLL_MS).toBeGreaterThanOrEqual(20)
    expect(KEY_POLL_MS).toBeLessThanOrEqual(50)
  })

  it('fires once per press of exactly the combo, whatever window has focus', () => {
    const kb = fakeKeyboard()
    const onPress = vi.fn()
    const fallback = fakeFallback()
    const hotkey = createKeyStateHotkey(onPress, { loadKeyState: () => kb.isKeyDown, fallback: () => fallback.hotkey, log: () => {} })
    expect(hotkey.set('Ctrl+Shift+C')).toBeNull()
    expect(hotkey.error).toBeNull()
    vi.advanceTimersByTime(KEY_POLL_MS * 3)
    expect(onPress).not.toHaveBeenCalled()

    kb.press(VK.CONTROL, VK.SHIFT, C)
    vi.advanceTimersByTime(KEY_POLL_MS * 10)
    expect(onPress).toHaveBeenCalledTimes(1)

    kb.release(C)
    vi.advanceTimersByTime(KEY_POLL_MS * 2)
    kb.press(C)
    vi.advanceTimersByTime(KEY_POLL_MS * 2)
    expect(onPress).toHaveBeenCalledTimes(2)
    // the globalShortcut fallback is never registered next to a working poller (a press would fire twice)
    expect(fallback.calls).toEqual([])
    hotkey.dispose()
  })

  it('a modifier released and pressed again while the key stays held does not fire again', () => {
    const kb = fakeKeyboard()
    const onPress = vi.fn()
    const hotkey = createKeyStateHotkey(onPress, { loadKeyState: () => kb.isKeyDown, fallback: () => fakeFallback().hotkey, log: () => {} })
    hotkey.set('Ctrl+Shift+C')
    vi.advanceTimersByTime(KEY_POLL_MS)
    kb.press(VK.CONTROL, VK.SHIFT, C)
    vi.advanceTimersByTime(KEY_POLL_MS * 2)
    kb.release(VK.SHIFT)
    vi.advanceTimersByTime(KEY_POLL_MS * 2)
    kb.press(VK.SHIFT)
    vi.advanceTimersByTime(KEY_POLL_MS * 2)
    expect(onPress).toHaveBeenCalledTimes(1)
    // the key's own release arms it again
    kb.release(C)
    vi.advanceTimersByTime(KEY_POLL_MS)
    kb.press(C)
    vi.advanceTimersByTime(KEY_POLL_MS)
    expect(onPress).toHaveBeenCalledTimes(2)
    hotkey.dispose()
  })

  it('does not fire with an extra modifier held', () => {
    const kb = fakeKeyboard()
    const onPress = vi.fn()
    const hotkey = createKeyStateHotkey(onPress, { loadKeyState: () => kb.isKeyDown, fallback: () => fakeFallback().hotkey, log: () => {} })
    hotkey.set('Ctrl+Shift+C')
    vi.advanceTimersByTime(KEY_POLL_MS)
    kb.press(VK.CONTROL, VK.SHIFT, VK.MENU, C)
    vi.advanceTimersByTime(KEY_POLL_MS * 5)
    expect(onPress).not.toHaveBeenCalled()
    hotkey.dispose()
  })

  it('a combo already held when set does not fire until pressed again', () => {
    const kb = fakeKeyboard()
    const onPress = vi.fn()
    const hotkey = createKeyStateHotkey(onPress, { loadKeyState: () => kb.isKeyDown, fallback: () => fakeFallback().hotkey, log: () => {} })
    kb.press(F9)
    hotkey.set('F9')
    vi.advanceTimersByTime(KEY_POLL_MS * 5)
    expect(onPress).not.toHaveBeenCalled()
    kb.release(F9)
    vi.advanceTimersByTime(KEY_POLL_MS)
    kb.press(F9)
    vi.advanceTimersByTime(KEY_POLL_MS)
    expect(onPress).toHaveBeenCalledTimes(1)
    hotkey.dispose()
  })

  it('reads only the key on a poll while it is up', () => {
    const kb = fakeKeyboard()
    const hotkey = createKeyStateHotkey(() => {}, { loadKeyState: () => kb.isKeyDown, fallback: () => fakeFallback().hotkey, log: () => {} })
    hotkey.set('Ctrl+Shift+C')
    vi.advanceTimersByTime(KEY_POLL_MS * 10)
    expect(kb.reads).toBe(10)
    hotkey.dispose()
  })

  it('a new accelerator replaces the old one: one timer, the new keys only', () => {
    const kb = fakeKeyboard()
    const onPress = vi.fn()
    const hotkey = createKeyStateHotkey(onPress, { loadKeyState: () => kb.isKeyDown, fallback: () => fakeFallback().hotkey, log: () => {} })
    hotkey.set('Ctrl+Shift+C')
    hotkey.set('F9')
    expect(vi.getTimerCount()).toBe(1)
    vi.advanceTimersByTime(KEY_POLL_MS)
    kb.press(VK.CONTROL, VK.SHIFT, C)
    vi.advanceTimersByTime(KEY_POLL_MS * 2)
    expect(onPress).not.toHaveBeenCalled()
    kb.release(VK.CONTROL, VK.SHIFT, C)
    kb.press(F9)
    vi.advanceTimersByTime(KEY_POLL_MS * 2)
    expect(onPress).toHaveBeenCalledTimes(1)
    hotkey.dispose()
  })

  it('an invalid accelerator is HOTKEY INVALID and leaves nothing watched', () => {
    const kb = fakeKeyboard()
    const onPress = vi.fn()
    const hotkey = createKeyStateHotkey(onPress, { loadKeyState: () => kb.isKeyDown, fallback: () => fakeFallback().hotkey, log: () => {} })
    hotkey.set('F9')
    expect(hotkey.set('C')).toBe('HOTKEY INVALID: C')
    expect(hotkey.error).toBe('HOTKEY INVALID: C')
    expect(vi.getTimerCount()).toBe(0)
    expect(hotkey.set('F9')).toBeNull()
    expect(hotkey.error).toBeNull()
    hotkey.dispose()
  })

  it('dispose clears the timer', () => {
    const kb = fakeKeyboard()
    const onPress = vi.fn()
    const hotkey = createKeyStateHotkey(onPress, { loadKeyState: () => kb.isKeyDown, fallback: () => fakeFallback().hotkey, log: () => {} })
    hotkey.set('F9')
    hotkey.dispose()
    expect(vi.getTimerCount()).toBe(0)
    kb.press(F9)
    vi.advanceTimersByTime(KEY_POLL_MS * 5)
    expect(onPress).not.toHaveBeenCalled()
  })

  it('the timer never keeps the app alive', () => {
    const unref = vi.fn()
    const timers = { setInterval: vi.fn(() => ({ unref })), clearInterval: vi.fn() }
    const hotkey = createKeyStateHotkey(() => {}, {
      loadKeyState: () => () => false,
      fallback: () => fakeFallback().hotkey,
      log: () => {},
      timers: timers as never
    })
    hotkey.set('F9')
    expect(timers.setInterval).toHaveBeenCalledWith(expect.any(Function), KEY_POLL_MS)
    expect(unref).toHaveBeenCalledTimes(1)
    hotkey.dispose()
    expect(timers.clearInterval).toHaveBeenCalledTimes(1)
  })

  it('loads the key-state reader once, on the first set', () => {
    const load = vi.fn(() => () => false)
    const hotkey = createKeyStateHotkey(() => {}, { loadKeyState: load, fallback: () => fakeFallback().hotkey, log: () => {} })
    expect(load).not.toHaveBeenCalled()
    hotkey.set('F9')
    hotkey.set('F10')
    expect(load).toHaveBeenCalledTimes(1)
    hotkey.dispose()
  })
})

describe('createKeyStateHotkey: the globalShortcut fallback', () => {
  it('uses the global shortcut when the key-state reader cannot load (not Windows, koffi missing)', () => {
    const fallback = fakeFallback()
    const log = vi.fn()
    const hotkey = createKeyStateHotkey(() => {}, {
      loadKeyState: () => {
        throw new Error('no key watcher on linux')
      },
      fallback: () => fallback.hotkey,
      log
    })
    expect(hotkey.set('Ctrl+Shift+C')).toBeNull()
    expect(hotkey.error).toBeNull()
    expect(fallback.active).toBe('Ctrl+Shift+C')
    expect(vi.getTimerCount()).toBe(0)
    expect(log).toHaveBeenCalledTimes(1)
    expect(log.mock.calls[0]![0]).toContain('no key watcher on linux')
    hotkey.set('F9')
    expect(fallback.active).toBe('F9')
    hotkey.dispose()
    expect(fallback.calls.at(-1)).toBe('dispose')
  })

  it('names both failures when the poller is unavailable and the shortcut is taken', () => {
    const fallback = fakeFallback((a) => `HOTKEY ${a} NOT REGISTERED (already in use?)`)
    const hotkey = createKeyStateHotkey(() => {}, {
      loadKeyState: () => {
        throw new Error('Cannot find module koffi')
      },
      fallback: () => fallback.hotkey,
      log: () => {}
    })
    expect(hotkey.set('Ctrl+Shift+C')).toBe('HOTKEY Ctrl+Shift+C NOT REGISTERED (key watcher unavailable; already in use?)')
    expect(hotkey.error).toBe('HOTKEY Ctrl+Shift+C NOT REGISTERED (key watcher unavailable; already in use?)')
  })

  it('an invalid accelerator is HOTKEY INVALID in fallback mode too, and releases the shortcut', () => {
    const fallback = fakeFallback()
    const hotkey = createKeyStateHotkey(() => {}, {
      loadKeyState: () => {
        throw new Error('x')
      },
      fallback: () => fallback.hotkey,
      log: () => {}
    })
    hotkey.set('F9')
    expect(hotkey.set('Ctrl+Hyper+C')).toBe('HOTKEY INVALID: Ctrl+Hyper+C')
    expect(fallback.active).toBeNull()
  })

  it('a reader that throws while polling hands the hotkey over to the global shortcut, once', () => {
    const fallback = fakeFallback()
    const log = vi.fn()
    let broken = false
    const hotkey = createKeyStateHotkey(() => {}, {
      loadKeyState: () => () => {
        if (broken) throw new Error('user32 went away')
        return false
      },
      fallback: () => fallback.hotkey,
      log
    })
    hotkey.set('F9')
    vi.advanceTimersByTime(KEY_POLL_MS * 2)
    broken = true
    vi.advanceTimersByTime(KEY_POLL_MS * 5)
    expect(vi.getTimerCount()).toBe(0)
    expect(fallback.active).toBe('F9')
    expect(hotkey.error).toBeNull()
    expect(log).toHaveBeenCalledTimes(1)
    expect(log.mock.calls[0]![0]).toContain('user32 went away')
    hotkey.dispose()
  })
})
