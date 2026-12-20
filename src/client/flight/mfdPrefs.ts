import { useEffect, useState } from 'react'
import { isMfdRole, type MfdRole, type PhoneView, type TabletView } from '@core/flight/mfdModel'

/**
 * This device's choices for the FLIGHT tab's layout, kept in the browser like LOCAL SOUND (spec 2026-12-20 §3): the
 * PC may stay on PANELS while the tablet runs the MFD. PANELS is the default and the layout shipped before the MFD.
 */
export type FlightLayout = 'panels' | 'mfd'

export const LAYOUT_KEY = 'bca.flightLayout'
export const TABLET_VIEW_KEY = 'bca.mfdTabletView'
export const PHONE_VIEW_KEY = 'bca.mfdPhoneView'
export const ROLE_KEY = 'bca.mfdRole'
export const SHIP_ROLE_KEY = 'bca.mfdShipRole'
/** dispatched on window when a value changes here, so the FLIGHT tab and Settings of one window agree */
const CHANGED = 'bca-mfd-prefs'

function read(key: string): string | null {
  try {
    return localStorage.getItem(key)
  } catch {
    // storage refused (a private window): the defaults
    return null
  }
}

function write(key: string, value: string): void {
  try {
    localStorage.setItem(key, value)
  } catch {
    // not kept, but this session still follows it
  }
  window.dispatchEvent(new CustomEvent(CHANGED, { detail: { key, value } }))
}

export const readLayout = (): FlightLayout => (read(LAYOUT_KEY) === 'mfd' ? 'mfd' : 'panels')
export const writeLayout = (v: FlightLayout): void => write(LAYOUT_KEY, v)
export const readTabletView = (): TabletView => (read(TABLET_VIEW_KEY) === 'mfd' ? 'mfd' : 'mfd+console')
export const writeTabletView = (v: TabletView): void => write(TABLET_VIEW_KEY, v)
export const readPhoneView = (): PhoneView => (read(PHONE_VIEW_KEY) === 'console' ? 'console' : 'mfd')
export const writePhoneView = (v: PhoneView): void => write(PHONE_VIEW_KEY, v)
export function readRole(): MfdRole {
  const r = read(ROLE_KEY)
  return isMfdRole(r) ? r : 'pilot'
}
export const writeRole = (v: MfdRole): void => write(ROLE_KEY, v)
export function readShipRole(): MfdRole | null {
  const r = read(SHIP_ROLE_KEY)
  return isMfdRole(r) && r !== 'foot' ? r : null
}
export const writeShipRole = (v: MfdRole): void => write(SHIP_ROLE_KEY, v)

/** A stored choice as state: follows changes made elsewhere in this window (Settings) and in other tabs. */
export function usePref<T>(key: string, readIt: () => T): T {
  const [value, setValue] = useState(readIt)
  useEffect(() => {
    const sync = (): void => setValue(readIt())
    const onChanged = (e: Event): void => {
      if ((e as CustomEvent<{ key: string }>).detail?.key === key) sync()
    }
    const onStorage = (e: StorageEvent): void => {
      if (e.key === key) sync()
    }
    window.addEventListener(CHANGED, onChanged)
    window.addEventListener('storage', onStorage)
    return () => {
      window.removeEventListener(CHANGED, onChanged)
      window.removeEventListener('storage', onStorage)
    }
    // readIt is one of the module's readers, stable for a key
  }, [key])
  return value
}

export const useLayout = (): FlightLayout => usePref(LAYOUT_KEY, readLayout)
