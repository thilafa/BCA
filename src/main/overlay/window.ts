// The in-game overlay's window (design §5.1, §5.3): transparent, frameless, always on top of the borderless game,
// covering one display, out of the taskbar. It only applies what the runtime (machine.ts) decides:
//   playing — every click outside the corner symbol passes through to the game and the window cannot take focus. The
//             pointer is polled (POINTER_POLL_MS) against the symbol's square (symbolHit): over it the window takes
//             the mouse, still without focus. No mouse hook: `forward` on setIgnoreMouseEvents would install a
//             system-wide low-level mouse hook on this process's UI thread, so every mouse event the game gets would
//             wait on BCA's main thread;
//   editing — the window takes the mouse and focus; leaving gives focus back to the window that was in front
//             (Foreground.restore), which Windows may refuse (then one click on the game does it).
// Losing focus while editing is reported (onBlur), so edit mode never keeps the mouse once the owner looks elsewhere.
// Not unit-tested (Electron): the owner checks it in game (Task 11's checklist); symbolHit is (tests/shared).
import { BrowserWindow, screen, type Rectangle } from 'electron'
import { symbolHit } from '../../shared/overlaySymbol'
import type { OverlayRuntime } from '../../shared/protocol'
import { resolveDisplay } from '../capture/capture'
import { handFocusBack, type Foreground } from './foreground'

/** how often the pointer is checked against the corner symbol while playing */
const POINTER_POLL_MS = 100

export interface OverlayWindow {
  /** creates, updates or destroys the window to match */
  apply(enabled: boolean, runtime: OverlayRuntime): void
  dispose(): void
}

export interface OverlayWindowDeps {
  /** the overlay page's address (this PC's server, path /overlay) */
  url: () => string
  /** the saved display id (capture.displayId); null or unknown = the primary display */
  displayId: () => string | null
  /** null where the foreground calls could not load: leaving edit mode then only blurs */
  foreground: Foreground | null
  /** the window lost focus while editing */
  onBlur: () => void
  onError: (what: string, e: unknown) => void
}

export function createOverlayWindow(deps: OverlayWindowDeps): OverlayWindow {
  let win: BrowserWindow | null = null
  /** the address the window was last told to load */
  let loaded: string | null = null
  let mode: OverlayRuntime['mode'] = 'playing'
  /** the window in front when edit mode began, given focus back on leaving */
  let previous: unknown = null
  /** the display the window covers (its bounds when created) */
  let bounds: Rectangle | null = null
  /** the pointer poll while playing, and whether the pointer was over the symbol at its last check */
  let pointer: ReturnType<typeof setInterval> | null = null
  let overSymbol = false

  const alive = (): BrowserWindow | null => (win && !win.isDestroyed() ? win : null)
  const passThrough = (w: BrowserWindow): void => w.setIgnoreMouseEvents(true)

  function stopPointer(): void {
    if (pointer !== null) clearInterval(pointer)
    pointer = null
    overSymbol = false
  }

  /** playing: the window takes the mouse only while the pointer is over the corner symbol */
  function watchPointer(w: BrowserWindow): void {
    stopPointer()
    pointer = setInterval(() => {
      if (w.isDestroyed() || mode !== 'playing' || bounds === null) return stopPointer()
      try {
        const over = symbolHit(screen.getCursorScreenPoint(), bounds)
        if (over === overSymbol) return
        overSymbol = over
        w.setIgnoreMouseEvents(!over)
      } catch (e) {
        // every click goes to the game from now on; the symbol works again after the next edit mode or re-creation
        stopPointer()
        if (!w.isDestroyed()) passThrough(w)
        deps.onError('watching the pointer over the overlay symbol failed', e)
      }
    }, POINTER_POLL_MS)
  }

  function load(w: BrowserWindow, url: string): void {
    loaded = url
    w.loadURL(url).then(
      () => {
        if (!w.isDestroyed() && !w.isVisible()) w.showInactive()
      },
      (e: unknown) => deps.onError('loading the overlay failed', e)
    )
  }

  function create(): BrowserWindow {
    const id = deps.displayId()
    const display = (id === null ? null : resolveDisplay(id)) ?? screen.getPrimaryDisplay()
    const w = new BrowserWindow({
      ...display.bounds,
      transparent: true,
      frame: false,
      resizable: false,
      movable: false,
      skipTaskbar: true,
      hasShadow: false,
      focusable: false,
      show: false,
      title: 'BCA OVERLAY',
      webPreferences: { nodeIntegration: false, contextIsolation: true, sandbox: true, backgroundThrottling: false }
    })
    // Windows clamps a frameless window created larger than the work area to the work area (above the taskbar); set
    // once more after creation it keeps the whole display, which a borderless game covers too
    w.setBounds(display.bounds)
    bounds = display.bounds
    w.setAlwaysOnTop(true, 'screen-saver')
    passThrough(w)
    watchPointer(w)
    // never another page: no pop-ups, no navigation away from the overlay's own origin
    w.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
    w.webContents.on('will-navigate', (e, target) => {
      if (new URL(target).origin !== new URL(deps.url()).origin) e.preventDefault()
    })
    w.on('page-title-updated', (e) => e.preventDefault())
    w.on('blur', () => {
      if (mode === 'editing') deps.onBlur()
    })
    // closed from outside (Alt+F4 while editing): the next apply creates it again
    w.on('closed', () => {
      if (win !== w) return
      stopPointer()
      win = null
      loaded = null
      if (mode === 'editing') {
        mode = 'playing'
        previous = null
        deps.onBlur()
      }
    })
    load(w, deps.url())
    return w
  }

  function enterEditing(w: BrowserWindow): void {
    try {
      previous = deps.foreground?.current() ?? null
    } catch (e) {
      previous = null
      deps.onError('reading the foreground window failed', e)
    }
    mode = 'editing'
    stopPointer()
    w.setIgnoreMouseEvents(false)
    w.setFocusable(true)
    w.focus()
  }

  function leaveEditing(w: BrowserWindow): void {
    // the mode changes first: the blur below is not the owner looking away
    mode = 'playing'
    // left because the owner went elsewhere (the window lost focus): focus stays where they went
    const ours = w.isFocused()
    passThrough(w)
    watchPointer(w)
    w.blur()
    w.setFocusable(false)
    const handle = previous
    previous = null
    try {
      handFocusBack(deps.foreground, handle, ours)
    } catch (e) {
      deps.onError('giving focus back to the game failed', e)
    }
  }

  function destroy(): void {
    const w = alive()
    if (w && mode === 'editing') leaveEditing(w)
    stopPointer()
    win = null
    loaded = null
    bounds = null
    mode = 'playing'
    previous = null
    w?.destroy()
  }

  return {
    apply(enabled, runtime) {
      if (!enabled) return destroy()
      let w = alive()
      if (!w) w = win = create()
      else if (deps.url() !== loaded) load(w, deps.url())
      if (runtime.mode === mode) return
      if (runtime.mode === 'editing') enterEditing(w)
      else leaveEditing(w)
    },
    dispose: destroy
  }
}
