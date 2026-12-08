// Which frame a capture reads, as a pure choice over thin Electron/Win32 seams (capture.ts wires them). Owner bug
// 2026-12-08: with the game borderless and in front, desktopCapturer sometimes gives the "Star Citizen" window an
// empty thumbnail, or no source at all, and with no display configured every capture failed with
// STAR CITIZEN WINDOW NOT FOUND while the game was open.
import type { CrashDetail } from '../crashLog'
import { CAPTURE_BLACK_FRAME, CAPTURE_WINDOW_NOT_FOUND } from '../../shared/protocol'
import { isGameWindowTitle, pickGameWindow, type PixelRect } from './cropMath'

/** how long before the window capture is tried again once */
export const WINDOW_RETRY_MS = 250

/** a captured window: its title, image, whether that image is empty, and its area (the biggest game window wins) */
export interface WindowSource<I> {
  name: string
  image: I
  empty: boolean
  area: number
}

export interface FrameDeps<I> {
  windowSources(): Promise<WindowSource<I>[]>
  wait(ms: number): Promise<void>
  /** the visible window titled exactly "Star Citizen", in DIP screen coordinates; null when there is none */
  gameWindowRect(): PixelRect | null
  /** the display under `rect`, cut to the window's part of it; null when it cannot be captured */
  displayAt(rect: PixelRect): Promise<I | null>
  /** the display the owner chose in Settings (its saved id); null when it is gone or cannot be captured */
  configuredDisplay(id: string): Promise<I | null>
  isBlack(img: I): boolean
  /** one line in userData/logs/main.log: the case only, never an image, a title other than the game's, or a path */
  log(event: string, detail: CrashDetail): void
}

export type Frame<I> = { image: I } | { error: string }

/**
 * The game window's own frame; tried once more after WINDOW_RETRY_MS when it has an empty thumbnail, or no "Star Citizen"
 * source while the window lookup sees the game window on screen. Then the display the owner configured, else the display the game window is on (cut to the window, so the
 * configured crops still fit). Only the configured crops of the frame are ever read (captureCrops). Every failure, and
 * a frame from a fallback, writes one line saying which case it was.
 */
export async function chooseFrame<I>(displayId: string | null, deps: FrameDeps<I>): Promise<Frame<I>> {
  const attempt = async (): Promise<{ game: WindowSource<I> | null; seen: boolean }> => {
    const named = (await deps.windowSources()).filter((s) => isGameWindowTitle(s.name))
    return { game: pickGameWindow(named.filter((s) => !s.empty), (s) => s.area), seen: named.length > 0 }
  }
  let found = await attempt()
  // no "Star Citizen" source at all and no such window on screen either (the game is not open): no retry wait (RVF-R5)
  if (!found.game && (found.seen || deps.gameWindowRect() !== null)) {
    await deps.wait(WINDOW_RETRY_MS)
    found = await attempt()
  }
  if (found.game) {
    if (!deps.isBlack(found.game.image)) return { image: found.game.image }
    deps.log('capture', { case: 'black-frame', result: 'window' })
    return { error: CAPTURE_BLACK_FRAME }
  }
  const why = found.seen ? 'empty-thumbnail' : 'no-source'
  let image: I | null
  let result: string
  if (displayId !== null) {
    image = await deps.configuredDisplay(displayId)
    result = 'configured-display'
  } else {
    const rect = deps.gameWindowRect()
    if (rect === null) {
      deps.log('capture', { case: why, result: 'no-window' })
      return { error: CAPTURE_WINDOW_NOT_FOUND }
    }
    image = await deps.displayAt(rect)
    result = 'display-fallback'
  }
  if (image === null) {
    deps.log('capture', { case: why, result: 'display-missing' })
    return { error: CAPTURE_WINDOW_NOT_FOUND }
  }
  if (deps.isBlack(image)) {
    deps.log('capture', { case: 'black-frame', result })
    return { error: CAPTURE_BLACK_FRAME }
  }
  deps.log('capture', { case: why, result })
  return { image }
}

/**
 * The part of a display's frame a window covers: `win` and the display's `bounds` in DIP, the frame `size` in its own
 * pixels (bounds × scale). Clipped to the display; null when the window is not on it.
 */
export function displayRectOf(
  win: PixelRect,
  display: { bounds: PixelRect; scaleFactor: number },
  size: { width: number; height: number }
): PixelRect | null {
  const { bounds } = display
  const sx = size.width / bounds.width
  const sy = size.height / bounds.height
  const x0 = Math.max(win.x, bounds.x)
  const y0 = Math.max(win.y, bounds.y)
  const x1 = Math.min(win.x + win.width, bounds.x + bounds.width)
  const y1 = Math.min(win.y + win.height, bounds.y + bounds.height)
  if (x1 <= x0 || y1 <= y0) return null
  const x = Math.round((x0 - bounds.x) * sx)
  const y = Math.round((y0 - bounds.y) * sy)
  const width = Math.min(Math.round((x1 - x0) * sx), size.width - x)
  const height = Math.min(Math.round((y1 - y0) * sy), size.height - y)
  return width > 0 && height > 0 ? { x, y, width, height } : null
}
