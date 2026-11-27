// The CALIBRATE HOLOGRAM tool's edits: pure steps on one ship's calibration entry (metres, degrees).
import type { HoloEntry, Vec3 } from '@core/hold/holoCalibration'
import type { ShipHold } from '@core/hold/types'
import { holoLayout, schematicPlacement } from './holoLayout'

export type Axis = 'x' | 'y' | 'z'
const AXIS: Record<Axis, 0 | 1 | 2> = { x: 0, y: 1, z: 2 }
/** the smallest scale the tool goes down to */
const MIN_SCALE = 0.01

/** mm (and hundredths of a scale step): nudges never pile up float noise */
const round = (v: number): number => Math.round(v * 1000) / 1000 + 0

/**
 * The entry with a placement for every main grid, a missing one starting where today's view puts it. A ship
 * without any grid data keeps none (its hull is shown alone; authoring its grids is a later task).
 */
export function withAllGrids(entry: HoloEntry, hold: ShipHold): HoloEntry {
  if (holoLayout(hold, entry).hullOnly) return entry
  const grids = { ...entry.grids }
  for (const bay of hold.bays) if (bay.autoLoad && !grids[bay.id]) grids[bay.id] = schematicPlacement(bay, hold)
  return { ...entry, grids }
}

export function nudgeGrid(entry: HoloEntry, gridId: string, axis: Axis, metres: number): HoloEntry {
  const p = entry.grids[gridId]
  if (!p) return entry
  return { ...entry, grids: { ...entry.grids, [gridId]: { ...p, [axis]: round(p[axis] + metres) } } }
}

/** a quarter turn about the vertical */
export function rotateGrid(entry: HoloEntry, gridId: string): HoloEntry {
  const p = entry.grids[gridId]
  if (!p) return entry
  return { ...entry, grids: { ...entry.grids, [gridId]: { ...p, rotY: (((p.rotY + 90) % 360) + 360) % 360 } } }
}

export function nudgeModelOffset(entry: HoloEntry, axis: Axis, metres: number): HoloEntry {
  const offset = [...entry.model.offset] as Vec3
  offset[AXIS[axis]] = round(offset[AXIS[axis]] + metres)
  return { ...entry, model: { ...entry.model, offset } }
}

export function nudgeModelScale(entry: HoloEntry, delta: number): HoloEntry {
  return { ...entry, model: { ...entry.model, scale: Math.max(MIN_SCALE, round(entry.model.scale + delta)) } }
}

/** EXPORT: the entry as it goes into data/reference/holo-calibration.json, keyed by ship name */
export const exportEntry = (ship: string, entry: HoloEntry): string => JSON.stringify({ [ship]: entry }, null, 2)
