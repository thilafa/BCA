// Ship hologram calibration (data/reference/holo-calibration.json and the user's override in userData): where
// each main cargo grid sits inside a ship's FleetYards holoLite model. Positions only, never model data.

/** what the hold shows (and the PC answers) when a ship's model cannot be had: offline, or FleetYards failing */
export const HOLO_UNAVAILABLE = 'HOLOGRAM UNAVAILABLE'

/** metres per SCU cell */
export const CELL_METRES = 1.25

/**
 * One grid's placement in the model frame, in metres: x and z the centre of its footprint, y its lowest face (the
 * floor of a floor-standing bay), rotY a spin about the vertical in degrees (the tool turns by 90).
 */
export interface GridPlacement {
  x: number
  y: number
  z: number
  rotY: number
}

export type Vec3 = [number, number, number]

/**
 * How the GLB is put into the model frame: scaled, then turned (euler degrees, XYZ), then moved by `offset`
 * (metres). Identity for a FleetYards model, which is already in metres.
 */
export interface HoloModelTransform {
  scale: number
  rotation: Vec3
  offset: Vec3
}

export interface HoloEntry {
  /** FleetYards model slug: api.fleetyards.net/v1/models/<slug> */
  slug: string
  /** false until someone has checked the placements by eye */
  verified: boolean
  model: HoloModelTransform
  /** by grid id; a ship with no grid data has none (its hologram shows the hull only) */
  grids: Record<string, GridPlacement>
}

/** keyed by BCA ship name */
export type HoloCalibration = Record<string, HoloEntry>

export const IDENTITY_MODEL: Readonly<HoloModelTransform> = Object.freeze({ scale: 1, rotation: [0, 0, 0] as Vec3, offset: [0, 0, 0] as Vec3 })

const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/
const MAX_SLUG = 80
const MAX_GRID_ID = 100

/** A FleetYards slug: lower-case words joined by single dashes, so it is always safe in a URL and a file name. */
export const isHoloSlug = (v: unknown): v is string => typeof v === 'string' && v.length <= MAX_SLUG && SLUG.test(v)

/** a key that would set the prototype of the object it is assigned to */
const UNSAFE_KEY = '__proto__'

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)
const vec3 = (v: unknown): Vec3 | null => (Array.isArray(v) && v.length === 3 && v.every(finite) ? [v[0], v[1], v[2]] : null)

function parseModel(raw: unknown): HoloModelTransform | null {
  if (raw === undefined) return { scale: 1, rotation: [0, 0, 0], offset: [0, 0, 0] }
  if (!isRecord(raw)) return null
  const rotation = vec3(raw.rotation ?? [0, 0, 0])
  const offset = vec3(raw.offset ?? [0, 0, 0])
  const scale = raw.scale ?? 1
  if (!finite(scale) || scale <= 0 || !rotation || !offset) return null
  return { scale, rotation, offset }
}

function parsePlacement(raw: unknown): GridPlacement | null {
  if (!isRecord(raw)) return null
  const { x, y, z, rotY } = raw
  return finite(x) && finite(y) && finite(z) && finite(rotY) ? { x, y, z, rotY } : null
}

/** One ship's entry, checked field by field; null when any part is malformed. */
export function parseHoloEntry(raw: unknown): HoloEntry | null {
  if (!isRecord(raw) || !isHoloSlug(raw.slug) || !isRecord(raw.grids)) return null
  const model = parseModel(raw.model)
  if (!model) return null
  const grids: Record<string, GridPlacement> = {}
  for (const [id, g] of Object.entries(raw.grids)) {
    const placement = parsePlacement(g)
    if (id === '' || id === UNSAFE_KEY || id.length > MAX_GRID_ID || !placement) return null
    grids[id] = placement
  }
  return { slug: raw.slug, verified: raw.verified === true, model, grids }
}

/** The calibration file (`{ ships: { <ship name>: entry } }`); an invalid entry is left out, never the whole file. */
export function parseHoloCalibration(raw: unknown): HoloCalibration {
  const out: HoloCalibration = {}
  const ships = isRecord(raw) && isRecord(raw.ships) ? raw.ships : {}
  for (const [name, value] of Object.entries(ships)) {
    if (name === UNSAFE_KEY) continue
    const entry = parseHoloEntry(value)
    if (entry) out[name] = entry
  }
  return out
}

/**
 * The shipped entries with the user's override applied. An override counts only for a ship the shipped file lists,
 * with the same slug: the shipped file alone decides which models can ever be downloaded.
 */
export function mergeHoloCalibration(shipped: HoloCalibration, override: HoloCalibration): HoloCalibration {
  const out: HoloCalibration = { ...shipped }
  for (const [name, entry] of Object.entries(override)) {
    if (Object.hasOwn(shipped, name) && shipped[name]!.slug === entry.slug) out[name] = entry
  }
  return out
}
