import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Hotkey } from '../../src/main/capture/hotkey'
import { VK } from '../../src/main/capture/keyCombo'
import { KEY_POLL_MS } from '../../src/main/capture/keyStateHotkey'
import { createOverlayHotkeys } from '../../src/main/overlay/hotkeys'
import type { OverlayAction } from '../../src/shared/protocol'

const F6 = VK.F1 + 5
const F7 = VK.F1 + 6
const F8 = VK.F1 + 7
const F9 = VK.F1 + 8
const DEFAULTS: Record<OverlayAction, string> = { edit: 'F6', prev: 'F7', next: 'F8', hide: 'F9' }
const CAPTURE = 'Ctrl+Shift+F9'

/** A keyboard whose held keys the test sets. */
function fakeKeyboard() {
  const held = new Set<number>()
  return {
    press: (...vks: number[]) => vks.forEach((vk) => held.add(vk)),
    release: (...vks: number[]) => vks.forEach((vk) => held.delete(vk)),
    isKeyDown: (vk: number) => held.has(vk)
  }
}

/** Stand-ins for the globalShortcut hotkeys (hotkey.ts), one per deps.fallback call. */
function fakeFallbacks() {
  const made: { onPress: () => void; active: string | null; calls: string[] }[] = []
  const fallback = (onPress: () => void): Hotkey => {
    const entry = { onPress, active: null as string | null, calls: [] as string[] }
    made.push(entry)
    return {
      get error() {
        return null
      },
      set(accelerator) {
        entry.calls.push(`set ${accelerator}`)
        entry.active = accelerator
        return null
      },
      dispose() {
        entry.calls.push('dispose')
        entry.active = null
      }
    }
  }
  return { made, fallback }
}

function setup(loadKeyState?: () => (vk: number) => boolean) {
  const kb = fakeKeyboard()
  const onPress = vi.fn<(action: OverlayAction) => void>()
  const fallbacks = fakeFallbacks()
  const log = vi.fn()
  const hotkeys = createOverlayHotkeys(onPress, {
    loadKeyState: loadKeyState ?? (() => kb.isKeyDown),
    fallback: fallbacks.fallback,
    log
  })
  return { kb, onPress, fallbacks, log, hotkeys }
}

beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
})

describe('createOverlayHotkeys: key-state polling', () => {
  it('fires each action once per press', () => {
    const { kb, onPress, fallbacks, hotkeys } = setup()
    hotkeys.set(DEFAULTS, [CAPTURE])
    vi.advanceTimersByTime(KEY_POLL_MS * 2)
    kb.press(F7)
    vi.advanceTimersByTime(KEY_POLL_MS * 10)
    expect(onPress.mock.calls).toEqual([['prev']])
    kb.release(F7)
    vi.advanceTimersByTime(KEY_POLL_MS * 2)
    kb.press(F7)
    vi.advanceTimersByTime(KEY_POLL_MS * 2)
    expect(onPress.mock.calls).toEqual([['prev'], ['prev']])
    kb.release(F7)
    // every action has its own key
    for (const [vk, action] of [[F6, 'edit'], [F8, 'next'], [F9, 'hide']] as const) {
      kb.press(vk)
      vi.advanceTimersByTime(KEY_POLL_MS * 2)
      kb.release(vk)
      vi.advanceTimersByTime(KEY_POLL_MS * 2)
      expect(onPress).toHaveBeenLastCalledWith(action)
    }
    expect(onPress).toHaveBeenCalledTimes(5)
    // one timer for all four, and no global shortcut next to a working poller
    expect(vi.getTimerCount()).toBe(1)
    expect(fallbacks.made).toEqual([])
    hotkeys.dispose()
  })

  it('an action that throws is logged and the others pressed in the same poll still fire', () => {
    const { kb, onPress, log, hotkeys } = setup()
    onPress.mockImplementation((action) => {
      if (action === 'prev') throw new Error('prev broke\nstack')
    })
    hotkeys.set(DEFAULTS, [CAPTURE])
    vi.advanceTimersByTime(KEY_POLL_MS)
    // F7 and F8 seen down in the same poll
    kb.press(F7, F8)
    expect(() => vi.advanceTimersByTime(KEY_POLL_MS)).not.toThrow()
    expect(onPress.mock.calls).toEqual([['prev'], ['next']])
    expect(log).toHaveBeenCalledWith('overlay prev hotkey failed: prev broke')
    // the poll goes on
    kb.release(F7, F8)
    vi.advanceTimersByTime(KEY_POLL_MS)
    kb.press(F8)
    vi.advanceTimersByTime(KEY_POLL_MS)
    expect(onPress.mock.calls).toEqual([['prev'], ['next'], ['next']])
    expect(vi.getTimerCount()).toBe(1)
    hotkeys.dispose()
  })

  it('does not fire a key already held when watching starts', () => {
    const { kb, onPress, hotkeys } = setup()
    kb.press(F8)
    hotkeys.set(DEFAULTS, [CAPTURE])
    vi.advanceTimersByTime(KEY_POLL_MS * 5)
    expect(onPress).not.toHaveBeenCalled()
    kb.release(F8)
    vi.advanceTimersByTime(KEY_POLL_MS)
    kb.press(F8)
    vi.advanceTimersByTime(KEY_POLL_MS)
    expect(onPress.mock.calls).toEqual([['next']])
    // a new set() starts over: the key still held does not fire again
    hotkeys.set(DEFAULTS, [CAPTURE])
    vi.advanceTimersByTime(KEY_POLL_MS * 5)
    expect(onPress).toHaveBeenCalledTimes(1)
    hotkeys.dispose()
  })

  it('fires with a modifier held, but not on a reserved combination', () => {
    const { kb, onPress, hotkeys } = setup()
    hotkeys.set(DEFAULTS, [CAPTURE])
    vi.advanceTimersByTime(KEY_POLL_MS)
    // sprinting
    kb.press(VK.SHIFT)
    vi.advanceTimersByTime(KEY_POLL_MS)
    kb.press(F8)
    vi.advanceTimersByTime(KEY_POLL_MS * 2)
    expect(onPress.mock.calls).toEqual([['next']])
    kb.release(F8)
    // crouched
    kb.release(VK.SHIFT)
    kb.press(VK.CONTROL)
    vi.advanceTimersByTime(KEY_POLL_MS)
    kb.press(F9)
    vi.advanceTimersByTime(KEY_POLL_MS * 2)
    expect(onPress.mock.calls).toEqual([['next'], ['hide']])
    kb.release(F9)
    vi.advanceTimersByTime(KEY_POLL_MS)
    // Ctrl+Shift+F9 is the capture hotkey: it does not also hide
    kb.press(VK.SHIFT)
    vi.advanceTimersByTime(KEY_POLL_MS)
    kb.press(F9)
    vi.advanceTimersByTime(KEY_POLL_MS * 5)
    expect(onPress).toHaveBeenCalledTimes(2)
    hotkeys.dispose()
  })

  it('an overlay key with modifiers matches exactly', () => {
    const { kb, onPress, hotkeys } = setup()
    hotkeys.set({ ...DEFAULTS, edit: 'Ctrl+F6' }, [])
    vi.advanceTimersByTime(KEY_POLL_MS)
    kb.press(F6)
    vi.advanceTimersByTime(KEY_POLL_MS * 2)
    kb.press(VK.CONTROL, VK.SHIFT)
    vi.advanceTimersByTime(KEY_POLL_MS * 2)
    kb.release(F6, VK.SHIFT)
    vi.advanceTimersByTime(KEY_POLL_MS)
    expect(onPress).not.toHaveBeenCalled()
    kb.press(F6)
    vi.advanceTimersByTime(KEY_POLL_MS * 2)
    expect(onPress.mock.calls).toEqual([['edit']])
    hotkeys.dispose()
  })

  it('another overlay key with modifiers is reserved for a bare one on the same key', () => {
    const { kb, onPress, hotkeys } = setup()
    hotkeys.set({ ...DEFAULTS, next: 'Shift+F7' }, [])
    vi.advanceTimersByTime(KEY_POLL_MS)
    kb.press(VK.SHIFT, F7)
    vi.advanceTimersByTime(KEY_POLL_MS * 2)
    expect(onPress.mock.calls).toEqual([['next']])
    hotkeys.dispose()
  })

  it('does not throw on two actions with the same key or a key equal to a reserved one', () => {
    const { kb, onPress, hotkeys } = setup()
    expect(() => hotkeys.set({ edit: 'F6', prev: 'F8', next: 'F8', hide: 'Ctrl+Shift+F9' }, [CAPTURE, 'F6'])).not.toThrow()
    vi.advanceTimersByTime(KEY_POLL_MS)
    // each binding on its own: both actions on F8 fire
    kb.press(F8)
    vi.advanceTimersByTime(KEY_POLL_MS * 2)
    kb.release(F8)
    expect(onPress.mock.calls).toEqual([['prev'], ['next']])
    // a bare key that is exactly a reserved combination never fires
    kb.press(F6)
    vi.advanceTimersByTime(KEY_POLL_MS * 2)
    kb.release(F6)
    expect(onPress).toHaveBeenCalledTimes(2)
    // a combination with modifiers equal to a reserved one stays exact, as it is
    kb.press(VK.CONTROL, VK.SHIFT, F9)
    vi.advanceTimersByTime(KEY_POLL_MS * 2)
    expect(onPress).toHaveBeenLastCalledWith('hide')
    hotkeys.dispose()
  })

  it('an invalid accelerator leaves that action unwatched and the others working', () => {
    const { kb, onPress, hotkeys } = setup()
    hotkeys.set({ ...DEFAULTS, edit: 'C' }, ['nonsense'])
    vi.advanceTimersByTime(KEY_POLL_MS)
    kb.press(0x43)
    vi.advanceTimersByTime(KEY_POLL_MS * 2)
    kb.press(F7)
    vi.advanceTimersByTime(KEY_POLL_MS * 2)
    expect(onPress.mock.calls).toEqual([['prev']])
    hotkeys.dispose()
  })

  it('set(null) stops polling', () => {
    const kb = fakeKeyboard()
    const onPress = vi.fn()
    const handle = { unref: vi.fn() }
    let poll: (() => void) | null = null
    const timers = {
      setInterval: vi.fn((fn: () => void) => {
        poll = fn
        return handle
      }),
      clearInterval: vi.fn()
    }
    const hotkeys = createOverlayHotkeys(onPress, { loadKeyState: () => kb.isKeyDown, fallback: () => fakeFallbacks().fallback(() => {}), log: () => {}, timers: timers as never })
    hotkeys.set(DEFAULTS, [CAPTURE])
    // one interval for all four actions, which never keeps the app alive
    expect(timers.setInterval).toHaveBeenCalledTimes(1)
    expect(timers.setInterval).toHaveBeenCalledWith(expect.any(Function), KEY_POLL_MS)
    expect(handle.unref).toHaveBeenCalledTimes(1)
    poll!()
    kb.press(F8)
    poll!()
    expect(onPress.mock.calls).toEqual([['next']])
    hotkeys.set(null, [CAPTURE])
    expect(timers.clearInterval).toHaveBeenCalledTimes(1)
    expect(timers.clearInterval).toHaveBeenCalledWith(handle)
    expect(timers.setInterval).toHaveBeenCalledTimes(1)
    hotkeys.dispose()
  })

  it('set(null) with fake timers leaves no timer and no presses', () => {
    const { kb, onPress, hotkeys } = setup()
    hotkeys.set(DEFAULTS, [CAPTURE])
    hotkeys.set(null, [CAPTURE])
    expect(vi.getTimerCount()).toBe(0)
    kb.press(F8)
    vi.advanceTimersByTime(KEY_POLL_MS * 5)
    expect(onPress).not.toHaveBeenCalled()
  })

  it('loads the key reader once, on the first non-null set', () => {
    const kb = fakeKeyboard()
    const load = vi.fn(() => kb.isKeyDown)
    const { hotkeys } = setup(load)
    hotkeys.set(null, [])
    expect(load).not.toHaveBeenCalled()
    hotkeys.set(DEFAULTS, [])
    hotkeys.set(DEFAULTS, [CAPTURE])
    expect(load).toHaveBeenCalledTimes(1)
    hotkeys.dispose()
  })

  it('dispose clears the timer', () => {
    const { kb, onPress, hotkeys } = setup()
    hotkeys.set(DEFAULTS, [])
    hotkeys.dispose()
    expect(vi.getTimerCount()).toBe(0)
    kb.press(F6)
    vi.advanceTimersByTime(KEY_POLL_MS * 5)
    expect(onPress).not.toHaveBeenCalled()
  })
})

describe('createOverlayHotkeys: the globalShortcut fallback', () => {
  it('falls back to global shortcuts when the key reader cannot load', () => {
    const { onPress, fallbacks, log, hotkeys } = setup(() => {
      throw new Error('no key watcher on linux')
    })
    hotkeys.set(DEFAULTS, [CAPTURE])
    expect(fallbacks.made).toHaveLength(4)
    expect(fallbacks.made.map((f) => f.active)).toEqual(['F6', 'F7', 'F8', 'F9'])
    expect(vi.getTimerCount()).toBe(0)
    expect(log).toHaveBeenCalledTimes(1)
    expect(log.mock.calls[0]![0]).toContain('no key watcher on linux')
    // each shortcut fires its own action
    fallbacks.made.forEach((f) => f.onPress())
    expect(onPress.mock.calls).toEqual([['edit'], ['prev'], ['next'], ['hide']])
    // a later set reuses the same shortcuts, and logs nothing more
    hotkeys.set({ ...DEFAULTS, next: 'F10' }, [CAPTURE])
    expect(fallbacks.made).toHaveLength(4)
    expect(fallbacks.made[2]!.active).toBe('F10')
    expect(log).toHaveBeenCalledTimes(1)
    // set(null) releases them all
    hotkeys.set(null, [CAPTURE])
    expect(fallbacks.made.map((f) => f.active)).toEqual([null, null, null, null])
    expect(fallbacks.made.every((f) => f.calls.at(-1) === 'dispose')).toBe(true)
  })

  it('a reader that throws while polling hands every action over to the global shortcuts, once', () => {
    let broken = false
    const { fallbacks, log, hotkeys } = setup(() => () => {
      if (broken) throw new Error('user32 went away')
      return false
    })
    hotkeys.set(DEFAULTS, [CAPTURE])
    vi.advanceTimersByTime(KEY_POLL_MS * 2)
    broken = true
    vi.advanceTimersByTime(KEY_POLL_MS * 5)
    expect(vi.getTimerCount()).toBe(0)
    expect(fallbacks.made.map((f) => f.active)).toEqual(['F6', 'F7', 'F8', 'F9'])
    expect(log).toHaveBeenCalledTimes(1)
    expect(log.mock.calls[0]![0]).toContain('user32 went away')
    hotkeys.dispose()
    expect(fallbacks.made.map((f) => f.active)).toEqual([null, null, null, null])
  })

  it('a global shortcut whose action throws is logged, never thrown', () => {
    const { onPress, fallbacks, log, hotkeys } = setup(() => {
      throw new Error('no key watcher on linux')
    })
    onPress.mockImplementation(() => {
      throw new Error('edit broke')
    })
    hotkeys.set(DEFAULTS, [CAPTURE])
    expect(() => fallbacks.made[0]!.onPress()).not.toThrow()
    expect(log).toHaveBeenLastCalledWith('overlay edit hotkey failed: edit broke')
    hotkeys.dispose()
  })

  it('logs a global shortcut that cannot register', () => {
    const log = vi.fn()
    const hotkeys = createOverlayHotkeys(() => {}, {
      loadKeyState: () => {
        throw new Error('x')
      },
      fallback: () => ({ error: 'HOTKEY F6 NOT REGISTERED (already in use?)', set: (a) => `HOTKEY ${a} NOT REGISTERED (already in use?)`, dispose: () => {} }),
      log
    })
    hotkeys.set(DEFAULTS, [])
    expect(log).toHaveBeenCalledTimes(5)
    expect(log.mock.calls[1]![0]).toContain('HOTKEY F6 NOT REGISTERED')
    hotkeys.dispose()
  })
})
