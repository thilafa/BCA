// The ship hologram's data on the client: the calibration the PC serves, the CALIBRATE HOLOGRAM tool's SAVE and
// RESET, and the per-client HOLOGRAM · ON/OFF toggle. No three here: the Hold and Settings screens use it.
import { useCallback, useEffect, useMemo, useState } from 'react'
import { parseFleetyardsView, withFleetyardsFore, type FleetyardsGridsView } from '@core/hold/fleetyardsGrids'
import { holoEntryFor, holoInForce, parseHoloCalibration, parseHoloModels, type HoloCalibration, type HoloEntry, type HoloModelSlugs } from '@core/hold/holoCalibration'
import type { ShipHold } from '@core/hold/types'

export interface HoloCalibrationView {
  ships: HoloCalibration
  /** ships whose entry is the user's override (SAVE on this PC) */
  overridden: string[]
  /** every ship with a FleetYards model, by name: one without an entry gets an estimate */
  models: HoloModelSlugs
}

/**
 * The hologram a ship gets, by precedence (holoInForce): the user's override, a verified hand calibration,
 * FleetYards' grids (when the PC could match them), an unverified hand calibration, else the seed of an estimate (made
 * by the hold canvas once the model loads); null without a model (NO HOLOGRAM FOR THIS SHIP).
 */
export function holoFor(view: HoloCalibrationView | null, ship: string | null | undefined, fleetyards?: FleetyardsGridsView | null): HoloEntry | null {
  if (!view || !ship) return null
  const calibrated = holoEntryFor(ship, view.ships, view.models)
  return holoInForce(calibrated, view.overridden.includes(ship), fleetyards?.status === 'ok' ? fleetyards.entry : null)
}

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

/** FleetYards' grids for a ship, matched by the PC (which alone asks FleetYards); throws when the PC cannot answer */
export async function fetchFleetyardsGrids(ship: string): Promise<FleetyardsGridsView | null> {
  const res = await fetch(`/holo/grids/${encodeURIComponent(ship)}.json`, { credentials: 'same-origin', cache: 'no-cache' })
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  return parseFleetyardsView(await res.json())
}

/** A ship's FleetYards grids, and whether the PC has answered for that ship yet (a failure counts as an answer). */
export interface FleetyardsGridsState {
  /** null until they arrive, for a ship without a model, or when the PC cannot answer */
  view: FleetyardsGridsView | null
  /** the PC has answered (or failed) for this ship; true when there is nothing to ask for */
  settled: boolean
}

/**
 * A ship's FleetYards grids, fetched when the ship has a model (with the hologram off too: the bow they imply marks
 * FRONT), with whether the answer is in: CALIBRATE HOLOGRAM waits for it so a late answer never replaces its draft.
 */
export function useFleetyardsGridsState(ship: string | null | undefined, enabled: boolean): FleetyardsGridsState {
  const [got, setGot] = useState<{ ship: string; view: FleetyardsGridsView | null } | null>(null)
  useEffect(() => {
    if (!enabled || !ship) return
    let alive = true
    fetchFleetyardsGrids(ship).then(
      (view) => alive && setGot({ ship, view }),
      // the PC unreachable: the calibration's hologram as it is
      () => alive && setGot({ ship, view: null })
    )
    return () => {
      alive = false
    }
  }, [ship, enabled])
  if (!enabled || !ship) return NOTHING_TO_ASK
  return got && got.ship === ship ? { view: got.view, settled: true } : WAITING
}
const NOTHING_TO_ASK: FleetyardsGridsState = Object.freeze({ view: null, settled: true })
const WAITING: FleetyardsGridsState = Object.freeze({ view: null, settled: false })

/**
 * A ship's FleetYards grids, fetched when the ship has a model (with the hologram off too: the bow they imply marks
 * FRONT); null until they arrive, for a ship without a model, or while the PC cannot be reached.
 */
export function useFleetyardsGrids(ship: string | null | undefined, enabled: boolean): FleetyardsGridsView | null {
  return useFleetyardsGridsState(ship, enabled).view
}

/** A ship's hologram as a hold view draws it (useShipHologram). */
export interface ShipHologram {
  calibration: HoloCalibrationView | null
  fleetyards: FleetyardsGridsView | null
  /** the entry in force by precedence, or the seed of an estimate; null without a model */
  entry: HoloEntry | null
  /** `entry` while the hologram is on, else null */
  drawn: HoloEntry | null
  /** the hold with the bow FleetYards' grids imply, when they settle it or their hull is drawn; null with no hold */
  shownHold: ShipHold | null
}

/**
 * The hologram of the hold's ship, shared by the Hold screen and the overlay: the calibration the PC serves, FleetYards'
 * grids (fetched for a ship with a model, with the hologram off too: they can settle FRONT), the entry in force (one
 * object per ship: the canvas makes it once) and the hold drawn with it.
 */
export function useShipHologram(hold: ShipHold | null, on: boolean): ShipHologram {
  const { calibration } = useHoloCalibration()
  const ship = hold?.ship ?? null
  const hasModel = useMemo(() => holoFor(calibration, ship) !== null, [calibration, ship])
  const fleetyards = useFleetyardsGrids(ship, hasModel)
  const entry = useMemo(() => holoFor(calibration, ship, fleetyards), [calibration, ship, fleetyards])
  const drawn = on ? entry : null
  const shownHold = useMemo(() => (hold ? withFleetyardsFore(hold, fleetyards, drawn) : null), [hold, fleetyards, drawn])
  return { calibration, fleetyards, entry, drawn, shownHold }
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
