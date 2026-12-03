// The in-game overlay's window (design §5.1, §5.3): transparent, frameless, always on top of the borderless game,
// covering one display, out of the taskbar. It only applies what the runtime (machine.ts) decides:
//   playing — every click passes through to the game and the window cannot take focus; while the pointer is over a
//             clickable part (the corner symbol, setHover) the window takes the mouse, still without focus;
//   editing — the window takes the mouse and focus; leaving gives focus back to the window that was in front
//             (Foreground.restore), which Windows may refuse (then one click on the game does it).
// Losing focus while editing is reported (onBlur), so edit mode never keeps the mouse once the owner looks elsewhere.
// Not unit-tested (Electron): the owner checks it in game (Task 11's checklist).
import { BrowserWindow, screen } from 'electron'
import type { OverlayRuntime } from '../../shared/protocol'
import { resolveDisplay } from '../capture/capture'
import { handFocusBack, type Foreground } from './foreground'

export interface OverlayWindow {
  /** creates, updates or destroys the window to match */
  apply(enabled: boolean, runtime: OverlayRuntime): void
  /** the pointer is over a clickable part while playing (the corner symbol) */
  setHover(over: boolean): void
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

  const alive = (): BrowserWindow | null => (win && !win.isDestroyed() ? win : null)
  const passThrough = (w: BrowserWindow): void => w.setIgnoreMouseEvents(true, { forward: true })

  function load(w: BrowserWindow, url: string): void {
    loaded = url
    // a hover from the page before the reload must not leave the display-sized window taking every click
    if (mode === 'playing') passThrough(w)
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
    w.setAlwaysOnTop(true, 'screen-saver')
    passThrough(w)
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
    win = null
    loaded = null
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
    setHover(over) {
      const w = alive()
      if (!w || mode !== 'playing') return
      if (over) w.setIgnoreMouseEvents(false)
      else passThrough(w)
    },
    dispose: destroy
  }
}
