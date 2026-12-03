// Which window is in front, and asking Windows to bring it forward again: user32 GetForegroundWindow and
// SetForegroundWindow through koffi, loaded like the key-state reader (src/main/capture/keyState.ts). The overlay
// remembers the game's window on entering edit mode and asks for it back on leaving (design §5.3). This is a
// window-manager request, never input sent to the game; Windows may refuse it, and then one click on the game does it.

export interface Foreground {
  /** the window in front now (an opaque handle) */
  current(): unknown
  /** asks Windows to bring `handle` forward; false when it refused or there is no window to restore */
  restore(handle: unknown): boolean
}

/**
 * On leaving edit mode: brings `handle` forward again only when the overlay still had focus (left by the hotkey or a
 * client). When the overlay had lost focus the owner went somewhere else (BCA's own window, another app): that is
 * left alone. True when Windows accepted the request.
 */
export function handFocusBack(foreground: Foreground | null, handle: unknown, overlayHadFocus: boolean): boolean {
  return overlayHadFocus && foreground !== null && foreground.restore(handle)
}

/**
 * Leaving edit mode: hands focus back first (handFocusBack), and blurs the overlay only when that was not attempted or
 * Windows refused it: deactivating the overlay first lets Chromium bring another topmost window forward instead of the
 * game. A hand-back that throws still blurs, then throws. True when Windows accepted the hand-back.
 */
export function leaveFocus(foreground: Foreground | null, handle: unknown, overlayHadFocus: boolean, blur: () => void): boolean {
  let handed = false
  try {
    handed = handFocusBack(foreground, handle, overlayHadFocus)
  } finally {
    if (!handed) blur()
  }
  return handed
}

/** Loads the foreground calls; throws when the platform is not Windows or koffi/user32 cannot be loaded. */
export function loadWin32Foreground(platform: string = process.platform): Foreground {
  if (platform !== 'win32') throw new Error(`no foreground window calls on ${platform}`)
  // required here, not imported at the top: a koffi that fails to load must leave BCA running without it
  const koffi = require('koffi') as typeof import('koffi')
  const user32 = koffi.load('user32.dll')
  const getForegroundWindow = user32.func('intptr_t __stdcall GetForegroundWindow()') as () => number | bigint
  const setForegroundWindow = user32.func('int __stdcall SetForegroundWindow(intptr_t hWnd)') as (hWnd: number | bigint) => number
  return {
    current: () => getForegroundWindow(),
    restore: (handle) => {
      // a null window (none in front) or anything that is not a handle from current() is never sent
      if ((typeof handle !== 'number' && typeof handle !== 'bigint') || handle === 0 || handle === 0n) return false
      return setForegroundWindow(handle) !== 0
    }
  }
}
