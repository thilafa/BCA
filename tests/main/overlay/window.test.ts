import { describe, expect, it, vi } from 'vitest'

// RVF-R4: the overlay window is kept out of every screen capture, so a capture of the game's display (the fallback
// when the game window gives no frame) never reads BCA's own overlay card

const created: { setContentProtection: ReturnType<typeof vi.fn> }[] = []

vi.mock('electron', () => {
  class BrowserWindow {
    webContents = { setWindowOpenHandler: vi.fn(), on: vi.fn() }
    setContentProtection = vi.fn()
    setBounds = vi.fn()
    setAlwaysOnTop = vi.fn()
    setIgnoreMouseEvents = vi.fn()
    on = vi.fn()
    loadURL = vi.fn(() => new Promise(() => undefined))
    isDestroyed = (): boolean => false
    isVisible = (): boolean => false
    destroy = vi.fn()
    constructor() {
      created.push(this)
    }
  }
  const display = { id: 1, bounds: { x: 0, y: 0, width: 1920, height: 1080 } }
  return {
    BrowserWindow,
    screen: { getPrimaryDisplay: () => display, getAllDisplays: () => [display], getCursorScreenPoint: () => ({ x: 0, y: 0 }), on: vi.fn(), removeListener: vi.fn() },
    app: { getPath: () => '' },
    desktopCapturer: {},
    nativeImage: {}
  }
})

describe('the overlay window', () => {
  it('is protected from screen capture when created', async () => {
    const { createOverlayWindow } = await import('../../../src/main/overlay/window')
    const overlay = createOverlayWindow({ url: () => 'http://127.0.0.1:1/overlay', displayId: () => null, foreground: null, onBlur: () => undefined, onError: () => undefined })
    overlay.apply(true, { mode: 'playing' } as Parameters<typeof overlay.apply>[1])
    expect(created).toHaveLength(1)
    expect(created[0]!.setContentProtection).toHaveBeenCalledWith(true)
    overlay.dispose()
  })
})
