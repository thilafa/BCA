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

/**
 * Where an entry comes from. In force, by precedence (HF-R12): the user's override (`user`, the CALIBRATE HOLOGRAM
 * tool's SAVE) > a hand calibration shipped in the repo and checked by eye (`hand`, `verified`) > FleetYards' cargo
 * grids (`fleetyards`, fetched at runtime by the PC) > an unverified hand calibration > the estimate from the model's
 * bounds (`estimate`, computed where the model is loaded). Any other short word is kept as is (a later release's
 * source).
 */
export type HoloSource = 'user' | 'hand' | 'fleetyards' | 'estimate'
export const HOLO_SOURCE_ESTIMATE: HoloSource = 'estimate'

export interface HoloEntry {
  /** FleetYards model slug: api.fleetyards.net/v1/models/<slug> */
  slug: string
  /** false until someone has checked the placements by eye */
  verified: boolean
  model: HoloModelTransform
  /** by grid id; a ship with no grid data has none (its hologram shows the hull only) */
  grids: Record<string, GridPlacement>
  /** absent in entries written before sources were recorded (the shipped ones are hand calibrations) */
  source?: HoloSource | (string & {})
  /**
   * an estimate still to be made: the ship has a model but no calibration (every grid), or FleetYards placed only
   * some of its grids (the others), and the hold canvas computes them from the model's bounds once it is loaded
   * (holoEstimate). Never stored, never parsed.
   */
  seed?: true
  /** the game data version FleetYards' placements come from (`source: fleetyards`). Never stored, never parsed. */
  gameVersion?: string
}

/** keyed by BCA ship name */
export type HoloCalibration = Record<string, HoloEntry>

export const IDENTITY_MODEL: Readonly<HoloModelTransform> = Object.freeze({ scale: 1, rotation: [0, 0, 0] as Vec3, offset: [0, 0, 0] as Vec3 })

const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/
const SOURCE = /^[a-z]{1,24}$/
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
  const out: HoloEntry = { slug: raw.slug, verified: raw.verified === true, model, grids }
  // extra keys are ignored; a source is kept only as a short word
  if (typeof raw.source === 'string' && SOURCE.test(raw.source)) out.source = raw.source
  return out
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

/** Ship name -> FleetYards slug: the models the shipped file lists (`models`), each ship's own entry's slug first. */
export type HoloModelSlugs = Record<string, string>

/** The shipped file's `models` map; a bad name or slug is left out. */
export function parseHoloModels(raw: unknown): HoloModelSlugs {
  const out: HoloModelSlugs = {}
  const models = isRecord(raw) && isRecord(raw.models) ? raw.models : {}
  for (const [name, slug] of Object.entries(models)) if (name !== UNSAFE_KEY && name !== '' && isHoloSlug(slug)) out[name] = slug
  return out
}

/** The slug of a ship's model: its shipped entry's, else the models map's; null when it has no model. */
export function holoSlugOf(ship: string, shipped: HoloCalibration, models: HoloModelSlugs = {}): string | null {
  if (Object.hasOwn(shipped, ship)) return shipped[ship]!.slug
  return Object.hasOwn(models, ship) ? models[ship]! : null
}

/**
 * The shipped entries with the user's override applied. An override counts only for a ship the shipped file lists
 * (an entry, or a model in `models`), with the same slug: the shipped file alone decides which models can ever be
 * downloaded.
 */
export function mergeHoloCalibration(shipped: HoloCalibration, override: HoloCalibration, models: HoloModelSlugs = {}): HoloCalibration {
  const out: HoloCalibration = { ...shipped }
  for (const [name, entry] of Object.entries(override)) {
    if (holoSlugOf(name, shipped, models) === entry.slug) out[name] = entry
  }
  return out
}

const seeds = new Map<string, HoloEntry>()

/**
 * The estimate still to be made for a ship that has a model but no entry (see HoloEntry.seed): one frozen object per
 * slug, so a screen that asks again (FleetYards' answer arriving, a re-render) hands the canvas the same seed and the
 * estimate is made once.
 */
export function holoSeed(slug: string): HoloEntry {
  let seed = seeds.get(slug)
  if (!seed) {
    const model = Object.freeze({ scale: 1, rotation: Object.freeze([0, 0, 0]), offset: Object.freeze([0, 0, 0]) })
    seed = Object.freeze({ slug, verified: false, model, grids: Object.freeze({}), source: HOLO_SOURCE_ESTIMATE, seed: true }) as unknown as HoloEntry
    seeds.set(slug, seed)
  }
  return seed
}

/**
 * The hologram a ship gets: its entry in force (override, hand calibration), else the seed of an estimate when the
 * shipped file lists a model for it; null when it has no model.
 */
export function holoEntryFor(ship: string, ships: HoloCalibration, models: HoloModelSlugs): HoloEntry | null {
  if (Object.hasOwn(ships, ship)) return ships[ship]!
  return Object.hasOwn(models, ship) ? holoSeed(models[ship]!) : null
}

/**
 * The hologram in force for a ship, by precedence (HF-R12): the user's override > a hand calibration checked by eye
 * (`verified`) > FleetYards' grids > an unverified hand calibration > the estimate. `calibrated` is what the
 * calibration gives the ship (holoEntryFor: an entry, or an estimate seed; null without a model), `overridden` whether
 * that entry is the user's, `fleetyards` the entry FleetYards' grids make (null when they cannot be had or used).
 */
export function holoInForce(calibrated: HoloEntry | null, overridden: boolean, fleetyards: HoloEntry | null): HoloEntry | null {
  if (!calibrated) return null
  if (overridden || calibrated.source === 'user') return calibrated
  if (calibrated.verified && !calibrated.seed) return calibrated
  return fleetyards && fleetyards.slug === calibrated.slug ? fleetyards : calibrated
}
