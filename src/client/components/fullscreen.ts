import { useEffect, useState } from 'react'

/** Older Chromium/WebKit builds (e.g. Fire OS Silk) only expose the `webkit`-prefixed full-screen API. */
interface FullscreenDocument extends Document {
  webkitFullscreenEnabled?: boolean
  webkitFullscreenElement?: Element | null
  webkitExitFullscreen?: () => unknown
}
interface FullscreenElement extends HTMLElement {
  webkitRequestFullscreen?: () => unknown
}

const doc = (): FullscreenDocument => document as FullscreenDocument
const root = (): FullscreenElement => document.documentElement as FullscreenElement

/** The Electron window is already a native window; the control is for browsers (tablets). */
function inElectron(): boolean {
  return /\bElectron\//.test(navigator.userAgent)
}

export function fullscreenAvailable(): boolean {
  return (doc().fullscreenEnabled === true || doc().webkitFullscreenEnabled === true) && !inElectron()
}

function isFullscreen(): boolean {
  return (doc().fullscreenElement ?? doc().webkitFullscreenElement) != null
}

/** The prefixed calls return nothing; the standard ones return a promise that may reject. */
function swallow(result: unknown): void {
  if (result && typeof (result as Promise<void>).then === 'function') (result as Promise<void>).catch(() => undefined)
}

export interface FullscreenControl {
  available: boolean
  active: boolean
  toggle: () => void
}

/** Full-screen state that follows `fullscreenchange`, so it stays right when the user swipes out. */
export function useFullscreen(): FullscreenControl {
  const [active, setActive] = useState(isFullscreen)
  useEffect(() => {
    const sync = (): void => setActive(isFullscreen())
    document.addEventListener('fullscreenchange', sync)
    document.addEventListener('webkitfullscreenchange', sync)
    return () => {
      document.removeEventListener('fullscreenchange', sync)
      document.removeEventListener('webkitfullscreenchange', sync)
    }
  }, [])
  const toggle = (): void => {
    // the request must run from the press (user gesture); a refusal leaves the state unchanged
    const d = doc()
    const el = root()
    if (isFullscreen()) swallow(d.exitFullscreen ? d.exitFullscreen() : d.webkitExitFullscreen?.())
    else swallow(el.requestFullscreen ? el.requestFullscreen() : el.webkitRequestFullscreen?.())
  }
  return { available: fullscreenAvailable(), active, toggle }
}
