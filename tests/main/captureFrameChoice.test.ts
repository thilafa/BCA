import { describe, expect, it, vi } from 'vitest'
import { chooseFrame, displayRectOf, WINDOW_RETRY_MS, type FrameDeps } from '../../src/main/capture/frameChoice'
import { CAPTURE_BLACK_FRAME, CAPTURE_WINDOW_NOT_FOUND } from '../../src/shared/protocol'

// Bug 3 (2026-12-08): with the game borderless and in front, desktopCapturer sometimes gives the "Star Citizen"
// window an empty thumbnail (or no source at all): "STAR CITIZEN WINDOW NOT FOUND" with the game open. The window
// is tried again once, then the display the game window is on; every failure (and the fallback) is logged.

type Img = { name: string; black?: boolean }
type Source = { name: string; image: Img; empty: boolean; area: number }

const game = (over: Partial<Source> = {}): Source => ({ name: 'Star Citizen', image: { name: 'window' }, empty: false, area: 100, ...over })

function deps(sources: Source[][], over: Partial<FrameDeps<Img>> = {}): FrameDeps<Img> & { log: ReturnType<typeof vi.fn> } {
  let call = 0
  const log = vi.fn()
  return {
    windowSources: async () => sources[Math.min(call++, sources.length - 1)]!,
    wait: async () => {},
    gameWindowRect: () => ({ x: 0, y: 0, width: 1920, height: 1080 }),
    displayAt: async () => ({ name: 'display' }),
    configuredDisplay: async () => ({ name: 'configured' }),
    isBlack: (img) => img.black === true,
    ...over,
    log
  }
}

describe('chooseFrame', () => {
  it('takes the game window when it has a thumbnail, and logs nothing', async () => {
    const d = deps([[game(), { name: 'Chrome', image: { name: 'x' }, empty: false, area: 900 }]])
    expect(await chooseFrame(null, d)).toEqual({ image: { name: 'window' } })
    expect(d.log).not.toHaveBeenCalled()
  })

  it('an empty thumbnail is tried again once after a short wait, and the second try is taken', async () => {
    const wait = vi.fn(async () => {})
    const d = deps([[game({ empty: true })], [game()]], { wait })
    expect(await chooseFrame(null, d)).toEqual({ image: { name: 'window' } })
    expect(wait).toHaveBeenCalledWith(WINDOW_RETRY_MS)
    expect(d.log).not.toHaveBeenCalled()
  })

  it('still empty: the display the game window is on, logged as the fallback with why', async () => {
    const displayAt = vi.fn(async () => ({ name: 'display' }))
    const d = deps([[game({ empty: true })]], { displayAt })
    expect(await chooseFrame(null, d)).toEqual({ image: { name: 'display' } })
    expect(displayAt).toHaveBeenCalledWith({ x: 0, y: 0, width: 1920, height: 1080 })
    expect(d.log).toHaveBeenCalledWith('capture', { case: 'empty-thumbnail', result: 'display-fallback' })
  })

  it('no "Star Citizen" source at all: the display fallback too, logged as no-source', async () => {
    const d = deps([[{ name: 'Star Citizen - Wiki', image: { name: 'tab' }, empty: false, area: 50 }]])
    expect(await chooseFrame(null, d)).toEqual({ image: { name: 'display' } })
    expect(d.log).toHaveBeenCalledWith('capture', { case: 'no-source', result: 'display-fallback' })
  })

  it('no "Star Citizen" source and no game window on screen: no retry wait, the error at once (RVF-R5)', async () => {
    const wait = vi.fn(async () => {})
    const windowSources = vi.fn(async () => [])
    const d = deps([[]], { wait, windowSources, gameWindowRect: () => null })
    expect(await chooseFrame(null, d)).toEqual({ error: CAPTURE_WINDOW_NOT_FOUND })
    expect(wait).not.toHaveBeenCalled()
    expect(windowSources).toHaveBeenCalledTimes(1)
  })

  it('no "Star Citizen" source while the game window is on screen: tried again once (RVF-R5)', async () => {
    const wait = vi.fn(async () => {})
    const d = deps([[], [game()]], { wait })
    expect(await chooseFrame(null, d)).toEqual({ image: { name: 'window' } })
    expect(wait).toHaveBeenCalledWith(WINDOW_RETRY_MS)
  })

  it('no game window on screen: the error stays, logged', async () => {
    const d = deps([[]], { gameWindowRect: () => null })
    expect(await chooseFrame(null, d)).toEqual({ error: CAPTURE_WINDOW_NOT_FOUND })
    expect(d.log).toHaveBeenCalledWith('capture', { case: 'no-source', result: 'no-window' })
  })

  it('a display that cannot be captured is the error, logged', async () => {
    const d = deps([[]], { displayAt: async () => null })
    expect(await chooseFrame(null, d)).toEqual({ error: CAPTURE_WINDOW_NOT_FOUND })
    expect(d.log).toHaveBeenCalledWith('capture', { case: 'no-source', result: 'display-missing' })
  })

  it('a black window frame or a black display frame is CAPTURE_BLACK_FRAME, logged', async () => {
    const win = deps([[game({ image: { name: 'window', black: true } })]])
    expect(await chooseFrame(null, win)).toEqual({ error: CAPTURE_BLACK_FRAME })
    expect(win.log).toHaveBeenCalledWith('capture', { case: 'black-frame', result: 'window' })
    const disp = deps([[]], { displayAt: async () => ({ name: 'display', black: true }) })
    expect(await chooseFrame(null, disp)).toEqual({ error: CAPTURE_BLACK_FRAME })
    expect(disp.log).toHaveBeenCalledWith('capture', { case: 'black-frame', result: 'display-fallback' })
  })

  it('a configured display is used as before (the window lookup only decides the retry), logged as the fallback', async () => {
    const gameWindowRect = vi.fn(() => null)
    const displayAt = vi.fn(async () => ({ name: 'display' }))
    const d = deps([[]], { gameWindowRect, displayAt })
    expect(await chooseFrame('0_0_1920x1080', d)).toEqual({ image: { name: 'configured' } })
    expect(displayAt).not.toHaveBeenCalled()
    expect(d.log).toHaveBeenCalledWith('capture', { case: 'no-source', result: 'configured-display' })
    const gone = deps([[]], { configuredDisplay: async () => null })
    expect(await chooseFrame('0_0_1920x1080', gone)).toEqual({ error: CAPTURE_WINDOW_NOT_FOUND })
    expect(gone.log).toHaveBeenCalledWith('capture', { case: 'no-source', result: 'display-missing' })
  })
})

describe('displayRectOf', () => {
  it("is the game window's part of its display, in the display frame's pixels, clipped to it", () => {
    // a 2560x1440 display at 1.5 scale, 1707x960 in DIP at (1920, 0); the window fills it
    const display = { bounds: { x: 1920, y: 0, width: 1707, height: 960 }, scaleFactor: 1.5 }
    expect(displayRectOf({ x: 1920, y: 0, width: 1707, height: 960 }, display, { width: 2560, height: 1440 })).toEqual({ x: 0, y: 0, width: 2560, height: 1440 })
    // a window partly off the display is clipped
    expect(displayRectOf({ x: 1820, y: 100, width: 400, height: 300 }, display, { width: 2560, height: 1440 })).toEqual({ x: 0, y: 150, width: 450, height: 450 })
    // nothing of it on the display
    expect(displayRectOf({ x: 0, y: 0, width: 100, height: 100 }, display, { width: 2560, height: 1440 })).toBeNull()
  })
})

describe('loadWin32GameWindow', () => {
  it('needs Windows', async () => {
    const { loadWin32GameWindow } = await import('../../src/main/capture/gameWindow')
    expect(() => loadWin32GameWindow('linux')).toThrow(/no window lookup on linux/)
  })

  it.runIf(process.platform === 'win32')('on Windows it loads user32 and answers a rect or null, read-only', async () => {
    const { loadWin32GameWindow } = await import('../../src/main/capture/gameWindow')
    const rect = loadWin32GameWindow()()
    if (rect !== null) {
      expect(rect.width).toBeGreaterThan(0)
      expect(rect.height).toBeGreaterThan(0)
    }
  })
})

describe('pickGameWindowRect (RVF-R6)', () => {
  const rect = (width: number, height: number, x = 0) => ({ x, y: 0, width, height })
  it('takes the visible, not minimized, largest window with the title: a hidden one never shadows it', async () => {
    const { pickGameWindowRect } = await import('../../src/main/capture/gameWindow')
    expect(
      pickGameWindowRect([
        { visible: false, minimized: false, rect: rect(3840, 2160) },
        { visible: true, minimized: false, rect: rect(200, 100) },
        { visible: true, minimized: false, rect: rect(2560, 1440, 1920) },
        { visible: true, minimized: true, rect: rect(4000, 3000) }
      ])
    ).toEqual(rect(2560, 1440, 1920))
  })
  it('none usable: null', async () => {
    const { pickGameWindowRect } = await import('../../src/main/capture/gameWindow')
    expect(pickGameWindowRect([])).toBeNull()
    expect(pickGameWindowRect([{ visible: true, minimized: false, rect: null }, { visible: false, minimized: false, rect: rect(10, 10) }])).toBeNull()
  })
})

describe('isGameWindow (RVF-R10)', () => {
  it("never reads the title of BCA's own windows; otherwise compares the title read whole", async () => {
    const { isGameWindow, GAME_WINDOW_TITLE } = await import('../../src/main/capture/gameWindow')
    const text = vi.fn((max: number) => GAME_WINDOW_TITLE.slice(0, max - 1))
    expect(isGameWindow({ pid: 7, text }, 7)).toBe(false)
    expect(text).not.toHaveBeenCalled()
    expect(isGameWindow({ pid: 8, text }, 7)).toBe(true)
    // a longer title, read through the same short buffer, is cut and never equals the game's
    expect(isGameWindow({ pid: 8, text: (max) => 'Star Citizen Wiki'.slice(0, max - 1) }, 7)).toBe(false)
    expect(isGameWindow({ pid: 8, text: () => 'Star' }, 7)).toBe(false)
  })
})
