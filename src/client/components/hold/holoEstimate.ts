// The estimated hologram of a ship with a FleetYards model and no calibration: from the model's bounds alone, a model
// turn that points its nose at the grid data's bow and a placement for every main grid, the grid block centred along
// the hull, on its centreline and low in it. A seed for CALIBRATE HOLOGRAM, shown ESTIMATED; pure (no three).
import { CELL_METRES, HOLO_SOURCE_ESTIMATE, type GridPlacement, type HoloEntry, type Vec3 } from '@core/hold/holoCalibration'
import type { HorizontalFace, ShipHold } from '@core/hold/types'
import { bayTransform, holdBounds, rotateXYZ } from './holdGeometry'
import { placementOf } from './holoLayout'

/**
 * The grids' floor stands this share of the hull's height above its lowest point: the cargo deck of the hand
 * calibrations (Ironclad 17 %, C2 18.5 %).
 */
export const FLOOR_SHARE = 0.18

const DEG = Math.PI / 180
/**
 * FleetYards holoLite models are y-up, in metres, with the nose at -z (checked on the 96 cached models: every
 * cockpit-shaped window mesh sits at the -z end). The turn about y (degrees) that points it at each bow.
 */
const NOSE_TURN: Record<HorizontalFace, number> = { 'z-': 0, 'z+': 180, 'x+': -90, 'x-': 90 }

/** mm: estimate values never carry float noise */
const mm = (v: number): number => Math.round(v * 1000) / 1000 + 0

/**
 * The estimate for a ship's model whose own bounding box (metres, its own frame) is `box`. The model is turned
 * about its origin, never moved; the grids are moved together, keeping where they stand to each other.
 */
export function estimateHoloEntry(slug: string, box: { min: Vec3; max: Vec3 }, hold: ShipHold): HoloEntry {
  const fore = hold.fore?.face ?? 'z-'
  const turn = NOSE_TURN[fore]
  const model = { scale: 1, rotation: [0, turn, 0] as Vec3, offset: [0, 0, 0] as Vec3 }
  const entry: HoloEntry = { slug, verified: false, model, grids: {}, source: HOLO_SOURCE_ESTIMATE }
  const main = hold.bays.filter((b) => b.autoLoad)
  if (main.length === 0) return entry

  // the hull's box once turned, in metres
  const lo: Vec3 = [Infinity, Infinity, Infinity]
  const hi: Vec3 = [-Infinity, -Infinity, -Infinity]
  for (const x of [box.min[0], box.max[0]])
    for (const y of [box.min[1], box.max[1]])
      for (const z of [box.min[2], box.max[2]]) {
        const p = rotateXYZ([x, y, z], [0, turn * DEG, 0])
        for (let a = 0; a < 3; a++) {
          lo[a] = Math.min(lo[a]!, p[a]!)
          hi[a] = Math.max(hi[a]!, p[a]!)
        }
      }

  // the grid block as today's view lays it out (cells), then in metres
  const block = holdBounds(main, hold.anchored)
  const bLo = [0, 1, 2].map((a) => Math.min(...block.corners.map((c) => c[a]!)) * CELL_METRES) as Vec3
  const bHi = [0, 1, 2].map((a) => Math.max(...block.corners.map((c) => c[a]!)) * CELL_METRES) as Vec3
  const size = [0, 1, 2].map((a) => bHi[a]! - bLo[a]!) as Vec3

  const along = fore[0] === 'x' ? 0 : 2
  const across = along === 0 ? 2 : 0
  // where the block's min corner goes: along the hull's middle, across its centreline (the model's origin) kept
  // inside the hull, its floor low in the hull and its top under the roof
  const at: Vec3 = [0, 0, 0]
  at[along] = (lo[along]! + hi[along]!) / 2 - size[along]! / 2
  const half = size[across]! / 2
  const clamp = (v: number, min: number, max: number): number => Math.min(Math.max(v, min), max)
  // a block wider than the hull (the Hull A to C in their folded flight pose) stays on the centreline
  const fits = 2 * half <= hi[across]! - lo[across]!
  at[across] = (fits ? clamp(0, lo[across]! + half, hi[across]! - half) : clamp(0, lo[across]!, hi[across]!)) - half
  at[1] = Math.max(lo[1], Math.min(lo[1] + FLOOR_SHARE * (hi[1] - lo[1]), hi[1] - size[1]))
  const shift = [0, 1, 2].map((a) => at[a]! - bLo[a]!) as Vec3

  const grids: Record<string, GridPlacement> = {}
  for (const bay of main) {
    const p = placementOf(bay, bayTransform(bay, hold.anchored, main))
    grids[bay.id] = { x: mm(p.x + shift[0]), y: mm(p.y + shift[1]), z: mm(p.z + shift[2]), rotY: p.rotY }
  }
  return { ...entry, grids }
}
