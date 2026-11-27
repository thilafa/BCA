// The hold laid out inside the ship hologram: the main grids at their calibrated placements (metres, model frame)
// as scene transforms (cells), which feed bayTransform so boxes, ghosts and picking follow the grids.
import { CELL_METRES, type GridPlacement, type HoloEntry, type HoloModelTransform } from '@core/hold/holoCalibration'
import type { Bay, ShipHold } from '@core/hold/types'
import { bayTransform, holdBounds, rotateXYZ, type BayTransform, type PlacedBays, type Vec3 } from './holdGeometry'

const DEG = Math.PI / 180
/** cells between the grids and the OFF-GRID pad (as offGridPad leaves beside the schematic bays) */
const PAD_GAP = 2

export interface HoloLayout {
  /** the main grids (the ones the planner loads); reference-only bays are not shown with the hologram */
  bays: Bay[]
  /** every shown grid's scene transform */
  placed: Record<string, BayTransform>
  /** no main grid has a placement (no grid data yet): the hull is shown alone */
  hullOnly: boolean
}

/** mm: calibration values never carry float noise */
const mm = (v: number): number => Math.round(v * 1000) / 1000 + 0

/**
 * A grid at a placement: its centre (cells) a half height above the placement's floor, its own spin plus rotY.
 * Assumes an upright grid (no spin about x or z): `h` is then its vertical extent and rotY adds to its y spin. Every
 * calibrated main grid is upright; a tilted one would need rotY composed as a world-Y turn.
 */
export function placementTransform(bay: Bay, p: GridPlacement): BayTransform {
  return {
    position: [p.x / CELL_METRES, p.y / CELL_METRES + bay.h / 2, p.z / CELL_METRES],
    rotation: [bay.rot[0] * DEG, (bay.rot[1] + p.rotY) * DEG, bay.rot[2] * DEG]
  }
}

/** The placement a transform stands for (placementTransform read back). */
export function placementOf(bay: Bay, t: BayTransform): GridPlacement {
  return {
    x: mm(t.position[0] * CELL_METRES),
    y: mm((t.position[1] - bay.h / 2) * CELL_METRES),
    z: mm(t.position[2] * CELL_METRES),
    rotY: mm(t.rotation[1] / DEG - bay.rot[1])
  }
}

const mainBays = (hold: ShipHold): Bay[] => hold.bays.filter((b) => b.autoLoad)

/** Where a main grid without a placement starts: where today's view puts it among the main grids. */
export function schematicPlacement(bay: Bay, hold: ShipHold): GridPlacement {
  return placementOf(bay, bayTransform(bay, hold.anchored, mainBays(hold)))
}

export function holoLayout(hold: ShipHold, entry: HoloEntry): HoloLayout {
  const main = mainBays(hold)
  if (!main.some((b) => entry.grids[b.id])) return { bays: [], placed: {}, hullOnly: true }
  const placed: Record<string, BayTransform> = {}
  for (const bay of main) {
    const p = entry.grids[bay.id]
    placed[bay.id] = p ? placementTransform(bay, p) : bayTransform(bay, hold.anchored, main)
  }
  return { bays: main, placed, hullOnly: false }
}

/** The OFF-GRID pad beside placed grids: past their largest x, standing on their lowest floor, level with their front. */
export function padTransform(pad: Bay, bays: Bay[], anchored: boolean, placed: PlacedBays): BayTransform {
  const { corners } = holdBounds(bays, anchored, placed)
  const lo = (a: number): number => Math.min(...corners.map((c) => c[a]!))
  const hiX = Math.max(...corners.map((c) => c[0]))
  return { position: [hiX + PAD_GAP + pad.w / 2, lo(1) + pad.h / 2, lo(2) + pad.l / 2], rotation: [0, 0, 0] }
}

/** The 8 scene-space corners (cells) of the model's own bounding box (metres), through the model transform. */
export function hullCorners(box: { min: Vec3; max: Vec3 }, model: HoloModelTransform): Vec3[] {
  const rotation = model.rotation.map((d) => d * DEG) as Vec3
  const out: Vec3[] = []
  for (const x of [box.min[0], box.max[0]])
    for (const y of [box.min[1], box.max[1]])
      for (const z of [box.min[2], box.max[2]]) {
        const r = rotateXYZ([x * model.scale, y * model.scale, z * model.scale], rotation)
        out.push([(r[0] + model.offset[0]) / CELL_METRES, (r[1] + model.offset[1]) / CELL_METRES, (r[2] + model.offset[2]) / CELL_METRES])
      }
  return out
}
