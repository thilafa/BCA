// Where the game window is on screen: user32 FindWindowW (the exact title "Star Citizen"), IsIconic and GetWindowRect
// through koffi, loaded like the key-state reader (keyState.ts). Read-only: it only asks Windows where a window is,
// never sends anything to it. Used when desktopCapturer gives the window no image (frameChoice.ts).
import type { PixelRect } from './cropMath'

/** The visible, not minimized window titled exactly "Star Citizen", in physical screen pixels; null when none. */
export type GameWindowRect = () => PixelRect | null

/** Loads the window lookup; throws when the platform is not Windows or koffi/user32 cannot be loaded. */
export function loadWin32GameWindow(platform: string = process.platform): GameWindowRect {
  if (platform !== 'win32') throw new Error(`no window lookup on ${platform}`)
  // required here, not imported at the top: a koffi that fails to load must leave BCA running without it
  const koffi = require('koffi') as typeof import('koffi')
  const user32 = koffi.load('user32.dll')
  try {
    koffi.struct('BCA_RECT', { left: 'long', top: 'long', right: 'long', bottom: 'long' })
  } catch {
    // declared by an earlier load in this process: the same layout
  }
  const findWindow = user32.func('intptr_t __stdcall FindWindowW(const char16_t *cls, const char16_t *name)') as (cls: null, name: string) => number | bigint
  const isIconic = user32.func('int __stdcall IsIconic(intptr_t hWnd)') as (h: number | bigint) => number
  const isVisible = user32.func('int __stdcall IsWindowVisible(intptr_t hWnd)') as (h: number | bigint) => number
  const getRect = user32.func('int __stdcall GetWindowRect(intptr_t hWnd, _Out_ BCA_RECT *rect)') as (
    h: number | bigint,
    out: { left?: number; top?: number; right?: number; bottom?: number }
  ) => number
  return () => {
    const h = findWindow(null, 'Star Citizen')
    if (h === 0 || h === 0n || isVisible(h) === 0 || isIconic(h) !== 0) return null
    const r: { left?: number; top?: number; right?: number; bottom?: number } = {}
    if (getRect(h, r) === 0) return null
    const width = (r.right ?? 0) - (r.left ?? 0)
    const height = (r.bottom ?? 0) - (r.top ?? 0)
    return width > 0 && height > 0 ? { x: r.left ?? 0, y: r.top ?? 0, width, height } : null
  }
}
