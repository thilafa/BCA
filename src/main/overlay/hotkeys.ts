// The overlay's four hotkeys (edit, previous, next, hide), watched like the capture hotkey (keyStateHotkey.ts): one
// key-state poll that sees the keys while Star Citizen has focus, with the globalShortcut hotkey (hotkey.ts) as the
// fallback where the key reader cannot load. Only key state is read; the game receives the keystrokes too.
//
// A key without modifiers fires even while modifiers are held (looseComboState): the owner may be sprinting (Shift) or
// crouched (Ctrl) when pressing next. `reserved` names BCA's other hotkeys, whose exact combination must not also fire
// a bare key: Ctrl+Shift+F9 captures and does not also hide. Every binding is evaluated on its own, so two actions on
// one key, or a key that is exactly a reserved one (an old settings file), do not throw.
import { OVERLAY_ACTIONS, type OverlayAction } from '../../shared/protocol'
import type { Hotkey } from '../capture/hotkey'
import { acceleratorToKeyCombo, createEdgeDetector, looseComboState, type ComboState, type IsKeyDown, type KeyCombo } from '../capture/keyCombo'
import { KEY_POLL_MS, type Timers } from '../capture/keyStateHotkey'

export interface OverlayHotkeys {
  /** watches these keys (null: none). `reserved`: other BCA hotkeys whose exact combination must not also fire a bare key */
  set(hotkeys: Record<OverlayAction, string> | null, reserved: readonly string[]): void
  dispose(): void
}

export interface OverlayHotkeysDeps {
  /** the key-state reader (loadWin32KeyState); it throws when the platform has none */
  loadKeyState: () => IsKeyDown
  /** a globalShortcut hotkey, one per action, when the key reader cannot load */
  fallback: (onPress: () => void) => Hotkey
  /** says once why the fallback is in use, and any global shortcut that cannot register */
  log: (message: string) => void
  timers?: Timers
}

interface Watched {
  action: OverlayAction
  combo: KeyCombo
  /** the reserved combos plus the other overlay keys that differ from this one */
  reserved: KeyCombo[]
  pressed: (state: ComboState) => boolean
}

const firstLine = (e: unknown): string => (e instanceof Error ? e.message : String(e)).split('\n')[0]!

const sameCombo = (a: KeyCombo, b: KeyCombo): boolean =>
  a.key === b.key && a.ctrl === b.ctrl && a.shift === b.shift && a.alt === b.alt && a.win === b.win

const combos = (accelerators: readonly string[]): KeyCombo[] =>
  accelerators.map(acceleratorToKeyCombo).filter((c): c is KeyCombo => c !== null)

/** The four overlay hotkeys that call `onPress` with their action, watched by one key-state poll or by global shortcuts. */
export function createOverlayHotkeys(onPress: (action: OverlayAction) => void, deps: OverlayHotkeysDeps): OverlayHotkeys {
  const timers: Timers = deps.timers ?? (globalThis as unknown as Timers)
  let isKeyDown: IsKeyDown | null = null
  let fallbacks: [OverlayAction, Hotkey][] | null = null
  let timer: ReturnType<Timers['setInterval']> | null = null

  /** one action: one that throws is logged and never stops the others or escapes the timer (Electron's error dialog) */
  const press = (action: OverlayAction): void => {
    try {
      onPress(action)
    } catch (e) {
      deps.log(`overlay ${action} hotkey failed: ${firstLine(e)}`)
    }
  }

  // the reader loads on the first non-null set(); if it cannot, every later set() goes to the global shortcuts
  const reader = (): IsKeyDown | null => {
    if (isKeyDown === null && fallbacks === null) {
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
    fallbacks = OVERLAY_ACTIONS.map((action) => [action, deps.fallback(() => press(action))])
    deps.log(`${why}: the overlay hotkeys use global shortcuts, which may not fire while the game has focus`)
  }
  const setFallbacks = (hotkeys: Record<OverlayAction, string>): void => {
    for (const [action, hotkey] of fallbacks!) {
      const failed = hotkey.set(hotkeys[action])
      if (failed !== null) deps.log(`overlay ${action} hotkey: ${failed}`)
    }
  }
  const stopPolling = (): void => {
    if (timer !== null) timers.clearInterval(timer as never)
    timer = null
  }
  const release = (): void => {
    stopPolling()
    for (const [, hotkey] of fallbacks ?? []) hotkey.dispose()
  }

  return {
    set(hotkeys, reserved) {
      release()
      if (hotkeys === null) return
      const read = reader()
      if (read === null) return setFallbacks(hotkeys)
      const reservedCombos = combos(reserved)
      const watched: Watched[] = []
      for (const action of OVERLAY_ACTIONS) {
        const combo = acceleratorToKeyCombo(hotkeys[action])
        if (combo === null) continue
        const others = combos(OVERLAY_ACTIONS.filter((a) => a !== action).map((a) => hotkeys[a])).filter((c) => !sameCombo(c, combo))
        // a fresh detector per set(): a key held when watching starts does not fire until pressed again
        watched.push({ action, combo, reserved: [...reservedCombos, ...others], pressed: createEdgeDetector() })
      }
      timer = timers.setInterval(() => {
        const fired: OverlayAction[] = []
        try {
          for (const w of watched) if (w.pressed(looseComboState(w.combo, read, w.reserved))) fired.push(w.action)
        } catch (e) {
          stopPolling()
          useFallback(`key watcher failed (${firstLine(e)})`)
          setFallbacks(hotkeys)
          return
        }
        for (const action of fired) press(action)
      }, KEY_POLL_MS)
      timer.unref?.()
    },
    dispose: release
  }
}
