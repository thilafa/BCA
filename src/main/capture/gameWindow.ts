// Where the game window is on screen: user32 EnumWindows (top-level windows titled exactly "Star Citizen"),
// IsWindowVisible, IsIconic, and the window's visible frame (dwmapi DwmGetWindowAttribute DWMWA_EXTENDED_FRAME_BOUNDS,
// else GetWindowRect) through koffi, loaded like the key-state reader (keyState.ts). Read-only: it only asks Windows
// where a window is, never sends anything to it. Used when desktopCapturer gives the window no image (frameChoice.ts).
import type { PixelRect } from './cropMath'

/** The visible, not minimized window titled exactly "Star Citizen", in physical screen pixels; null when none. */
export type GameWindowRect = () => PixelRect | null

/** the game's top-level window title, matched exactly */
export const GAME_WINDOW_TITLE = 'Star Citizen'

/** one top-level window titled exactly "Star Citizen", as Windows describes it */
export interface GameWindowCandidate {
  visible: boolean
  minimized: boolean
  /** its visible frame in physical pixels; null when Windows gave none */
  rect: PixelRect | null
}

/**
 * The game window among the top-level windows with its title (RVF-R6): visible, not minimized, with a frame, the
 * largest when several are (a hidden or tiny helper window with the same title never shadows the real one).
 */
export function pickGameWindowRect(candidates: readonly GameWindowCandidate[]): PixelRect | null {
  let best: PixelRect | null = null
  for (const c of candidates) {
    if (!c.visible || c.minimized || c.rect === null || c.rect.width <= 0 || c.rect.height <= 0) continue
    if (best === null || c.rect.width * c.rect.height > best.width * best.height) best = c.rect
  }
  return best
}

/**
 * Whether a top-level window is the game's by its title (RVF-R10): never one of BCA's own windows (its title is not
 * read: GetWindowText sends a message to a window of the calling process, and this runs on BCA's main thread); else
 * the title read through a buffer two characters longer than the game's (`text(max)` reads at most max - 1 characters)
 * equals it exactly, so a longer title is cut and never matches.
 */
export function isGameWindow(win: { pid: number; text: (max: number) => string }, ownPid: number): boolean {
  if (win.pid === ownPid) return false
  return win.text(GAME_WINDOW_TITLE.length + 2) === GAME_WINDOW_TITLE
}

type Handle = number | bigint
type RectOut = { left?: number; top?: number; right?: number; bottom?: number }

const rectOf = (r: RectOut): PixelRect | null => {
  const width = (r.right ?? 0) - (r.left ?? 0)
  const height = (r.bottom ?? 0) - (r.top ?? 0)
  return width > 0 && height > 0 ? { x: r.left ?? 0, y: r.top ?? 0, width, height } : null
}

/** DwmGetWindowAttribute's attribute for the window's frame without its invisible resize borders */
const DWMWA_EXTENDED_FRAME_BOUNDS = 9
/** sizeof(RECT) */
const RECT_BYTES = 16

/** Loads the window lookup; throws when the platform is not Windows or koffi/user32 cannot be loaded. */
export function loadWin32GameWindow(platform: string = process.platform): GameWindowRect {
  if (platform !== 'win32') throw new Error(`no window lookup on ${platform}`)
  // required here, not imported at the top: a koffi that fails to load must leave BCA running without it
  const koffi = require('koffi') as typeof import('koffi')
  const user32 = koffi.load('user32.dll')
  // declared by an earlier load in this process: the same layouts
  try {
    koffi.struct('BCA_RECT', { left: 'long', top: 'long', right: 'long', bottom: 'long' })
  } catch {
    /* already declared */
  }
  try {
    koffi.proto('int __stdcall BCA_EnumWindowsProc(intptr_t hWnd, intptr_t lParam)')
  } catch {
    /* already declared */
  }
  const enumWindows = user32.func('int __stdcall EnumWindows(BCA_EnumWindowsProc *cb, intptr_t lParam)') as (cb: (h: Handle, l: Handle) => number, l: number) => number
  const threadProcess = user32.func('uint32_t __stdcall GetWindowThreadProcessId(intptr_t hWnd, _Out_ uint32_t *pid)') as (h: Handle, out: number[]) => number
  const getText = user32.func('int __stdcall GetWindowTextW(intptr_t hWnd, void *buf, int max)') as (h: Handle, buf: Buffer, max: number) => number
  const isIconic = user32.func('int __stdcall IsIconic(intptr_t hWnd)') as (h: Handle) => number
  const isVisible = user32.func('int __stdcall IsWindowVisible(intptr_t hWnd)') as (h: Handle) => number
  const getRect = user32.func('int __stdcall GetWindowRect(intptr_t hWnd, _Out_ BCA_RECT *rect)') as (h: Handle, out: RectOut) => number
  // the visible frame; without dwmapi, GetWindowRect (which counts ~7 px of invisible borders on a framed window)
  type FrameBounds = (h: Handle, attr: number, out: RectOut, size: number) => number
  let frameBounds: FrameBounds | null = null
  try {
    frameBounds = koffi
      .load('dwmapi.dll')
      .func('long __stdcall DwmGetWindowAttribute(intptr_t hWnd, uint32_t attr, _Out_ BCA_RECT *value, uint32_t size)') as FrameBounds
  } catch {
    frameBounds = null
  }
  const title = GAME_WINDOW_TITLE
  const buf = Buffer.alloc((title.length + 2) * 2)

  const visibleRect = (h: Handle): PixelRect | null => {
    if (frameBounds) {
      const r: RectOut = {}
      try {
        if (frameBounds(h, DWMWA_EXTENDED_FRAME_BOUNDS, r, RECT_BYTES) === 0) {
          const rect = rectOf(r)
          if (rect) return rect
        }
      } catch {
        // falls back to the window rect
      }
    }
    const r: RectOut = {}
    return getRect(h, r) === 0 ? null : rectOf(r)
  }

  return () => {
    const handles: Handle[] = []
    enumWindows((h) => {
      const pid = [0]
      threadProcess(h, pid)
      const text = (max: number): string => {
        const n = getText(h, buf, max)
        return n > 0 ? buf.toString('utf16le', 0, Math.min(n, max - 1) * 2) : ''
      }
      if (isGameWindow({ pid: pid[0] ?? 0, text }, process.pid)) handles.push(h)
      return 1
    }, 0)
    return pickGameWindowRect(
      handles.map((h) => {
        const visible = isVisible(h) !== 0
        const minimized = isIconic(h) !== 0
        return { visible, minimized, rect: visible && !minimized ? visibleRect(h) : null }
      })
    )
  }
}
