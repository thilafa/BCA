// The capture hotkey on Windows: BCA polls the physical key state (user32 GetAsyncKeyState, keyState.ts) instead of
// registering a global shortcut. Star Citizen reads the keyboard in a way that swallows RegisterHotKey hotkeys while
// it has focus, so a globalShortcut never fired in game; a key-state poll sees the keys whatever window is focused.
// It only reads key state: nothing is injected and the key is not taken, so the game receives the keystroke too.
//
// When the key-state reader cannot load (not Windows, koffi or user32 missing) the hotkey falls back to the Electron
// globalShortcut implementation (hotkey.ts), which works while the game is in the background. Only one of the two is
// ever active, so a press outside the game never fires twice.
import { isValidAccelerator } from '../../shared/accelerator'
import type { Hotkey } from './hotkey'
import { acceleratorToKeyCombo, comboState, createEdgeDetector, type ComboState, type IsKeyDown } from './keyCombo'

/** How often the keys are polled: well under a key press's length, a few reads per poll. */
export const KEY_POLL_MS = 30

export interface Timers {
  setInterval(fn: () => void, ms: number): { unref?: () => unknown }
  clearInterval(timer: never): void
}

export interface KeyStateHotkeyDeps {
  /** the key-state reader (loadWin32KeyState); it throws when the platform has none */
  loadKeyState: () => IsKeyDown
  /** the globalShortcut hotkey, used only when the key-state reader is unavailable or fails */
  fallback: () => Hotkey
  /** says once why the fallback is in use */
  log: (message: string) => void
  timers?: Timers
}

const firstLine = (e: unknown): string => (e instanceof Error ? e.message : String(e)).split('\n')[0]!

/** One capture hotkey that calls `onPress`, watched by key-state polling, or by a global shortcut when it cannot be. */
export function createKeyStateHotkey(onPress: () => void, deps: KeyStateHotkeyDeps): Hotkey {
  const timers: Timers = deps.timers ?? (globalThis as unknown as Timers)
  let isKeyDown: IsKeyDown | null = null
  let fallback: Hotkey | null = null
  let timer: ReturnType<Timers['setInterval']> | null = null
  let error: string | null = null

  // the reader loads on the first set(); if it cannot, every later set() goes to the global shortcut
  const reader = (): IsKeyDown | null => {
    if (isKeyDown === null && fallback === null) {
      try {
        isKeyDown = deps.loadKeyState()
      } catch (e) {
        useFallback(`key watcher unavailable (${firstLine(e)})`)
      }
    }
    return isKeyDown
  }
  const useFallback = (why: string): void => {
    isKeyDown = null
    fallback = deps.fallback()
    deps.log(`${why}: the capture hotkey uses a global shortcut, which may not fire while the game has focus`)
  }
  const stopPolling = (): void => {
    if (timer !== null) timers.clearInterval(timer as never)
    timer = null
  }
  const release = (): void => {
    stopPolling()
    fallback?.dispose()
  }
  const setFallback = (accelerator: string): string | null => {
    const failed = fallback!.set(accelerator)
    if (failed === null) return (error = null)
    return (error = failed.replace(/\(already in use\?\)$/, '(key watcher unavailable; already in use?)'))
  }

  return {
    get error() {
      return error
    },
    set(accelerator) {
      release()
      if (!isValidAccelerator(accelerator)) return (error = `HOTKEY INVALID: ${accelerator}`)
      const read = reader()
      const combo = acceleratorToKeyCombo(accelerator)
      // every valid accelerator maps (tests/main/keyCombo.test.ts); the global shortcut covers one that ever does not
      if (read === null || combo === null) return setFallback(accelerator)
      const pressed = createEdgeDetector()
      timer = timers.setInterval(() => {
        let state: ComboState
        try {
          state = comboState(combo, read)
        } catch (e) {
          stopPolling()
          useFallback(`key watcher failed (${firstLine(e)})`)
          setFallback(accelerator)
          return
        }
        if (pressed(state)) onPress()
      }, KEY_POLL_MS)
      timer.unref?.()
      return (error = null)
    },
    dispose: release
  }
}
