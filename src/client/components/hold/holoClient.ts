// The ship hologram's data on the client: the calibration the PC serves, the CALIBRATE HOLOGRAM tool's SAVE and
// RESET, and the per-client HOLOGRAM · ON/OFF toggle. No three here: the Hold and Settings screens use it.
import { useCallback, useEffect, useState } from 'react'
import { holoEntryFor, parseHoloCalibration, parseHoloModels, type HoloCalibration, type HoloEntry, type HoloModelSlugs } from '@core/hold/holoCalibration'

export interface HoloCalibrationView {
  ships: HoloCalibration
  /** ships whose entry is the user's override (SAVE on this PC) */
  overridden: string[]
  /** every ship with a FleetYards model, by name: one without an entry gets an estimate */
  models: HoloModelSlugs
}

/**
 * The hologram a ship gets from the calibration the PC serves: its entry in force, else the seed of an estimate (made
 * by the hold canvas once the model loads), else null (no model: NO HOLOGRAM FOR THIS SHIP).
 */
export const holoFor = (view: HoloCalibrationView | null, ship: string | null | undefined): HoloEntry | null =>
  view && ship ? holoEntryFor(ship, view.ships, view.models) : null

export async function fetchHoloCalibration(): Promise<HoloCalibrationView> {
  const res = await fetch('/holo/calibration.json', { credentials: 'same-origin', cache: 'no-cache' })
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  const body = (await res.json()) as { overridden?: unknown }
  const overridden = Array.isArray(body.overridden) ? body.overridden.filter((s): s is string => typeof s === 'string') : []
  return { ships: parseHoloCalibration(body), overridden, models: parseHoloModels(body) }
}

/** The calibration, fetched on mount (and on reload); null until it arrives or while the PC cannot be reached. */
export function useHoloCalibration(enabled = true): { calibration: HoloCalibrationView | null; reload: () => void } {
  const [calibration, setCalibration] = useState<HoloCalibrationView | null>(null)
  const [n, setN] = useState(0)
  useEffect(() => {
    if (!enabled) return
    let alive = true
    fetchHoloCalibration().then(
      (c) => alive && setCalibration(c),
      // no hologram: the hold shows today's view
      () => undefined
    )
    return () => {
      alive = false
    }
  }, [enabled, n])
  const reload = useCallback(() => setN((k) => k + 1), [])
  return { calibration, reload }
}

async function change(ship: string, init: RequestInit): Promise<void> {
  const res = await fetch(`/holo/calibration/${encodeURIComponent(ship)}`, { credentials: 'same-origin', ...init })
  if (!res.ok) throw new Error((await res.text().catch(() => '')) || `HTTP ${res.status}`)
}

/** SAVE: the entry becomes this PC's override for the ship */
export const saveHoloEntry = (ship: string, entry: HoloEntry): Promise<void> =>
  change(ship, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ entry }) })

/** RESET: the shipped entry is back */
export const resetHoloEntry = (ship: string): Promise<void> => change(ship, { method: 'DELETE' })

const TOGGLE_KEY = 'bca.hologram'

/**
 * ON on a PC (a fine pointer), OFF on a touch tablet until the owner has tried the hull on the Fire HD 10 (a model of
 * about 2 M triangles); as main.tsx tells them apart.
 */
const defaultOn = (): boolean => typeof matchMedia !== 'function' || matchMedia('(any-pointer: fine)').matches

function readToggle(): boolean {
  try {
    const stored = localStorage.getItem(TOGGLE_KEY)
    if (stored === 'on' || stored === 'off') return stored === 'on'
  } catch {
    // storage refused: the default
  }
  return defaultOn()
}

/** HOLOGRAM · ON/OFF: on by default on a PC, off on a touch tablet; the choice is remembered by this browser */
export function useHologramToggle(): [boolean, (on: boolean) => void] {
  const [on, setOn] = useState(readToggle)
  const set = useCallback((next: boolean) => {
    setOn(next)
    try {
      localStorage.setItem(TOGGLE_KEY, next ? 'on' : 'off')
    } catch {
      // storage refused: the choice lasts for this page only
    }
  }, [])
  return [on, set]
}
