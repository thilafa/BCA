import { useEffect, useState } from 'react'

/** The Electron window is already a native window; the control is for browsers (tablets). */
function inElectron(): boolean {
  return /\bElectron\//.test(navigator.userAgent)
}

export function fullscreenAvailable(): boolean {
  return document.fullscreenEnabled === true && !inElectron()
}

export interface FullscreenControl {
  available: boolean
  active: boolean
  toggle: () => void
}

/** Full-screen state that follows `fullscreenchange`, so it stays right when the user swipes out. */
export function useFullscreen(): FullscreenControl {
  const [active, setActive] = useState(() => document.fullscreenElement != null)
  useEffect(() => {
    const sync = (): void => setActive(document.fullscreenElement != null)
    document.addEventListener('fullscreenchange', sync)
    return () => document.removeEventListener('fullscreenchange', sync)
  }, [])
  const toggle = (): void => {
    // the request must run from the press (user gesture); a refusal leaves the state unchanged
    const done = document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen()
    done.catch(() => undefined)
  }
  return { available: fullscreenAvailable(), active, toggle }
}
