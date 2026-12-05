// Adapted from SuperCargo (MIT) — src/shared/uexMap.ts, src/renderer/src/state/route.ts (data shapes, city list)
import type { HoldData } from '../hold/types'
import type { Body } from './bodies'

export type SystemId = 'stanton' | 'pyro' | 'nyx'

export interface Location {
  id: string
  name: string
  system: SystemId | null
  /** metres, as in the UEX dataset */
  pos: { x: number; y: number; z: number } | null
  body: string | null
  maxContainerSize: number
  hasElevator: boolean
  isCity: boolean
  isGateway: boolean
  aliases: string[]
}

export interface Ship {
  name: string
  scu: number
  containerSizes: number[]
}

export interface Commodity {
  name: string
  code: string
}

/** one ship's speeds in m/s (data/reference/ship-speeds.json): SCM, boosted forward in SCM mode, NAV maximum */
export interface ShipSpeeds {
  /** the game's class name as the API spells it, e.g. `DRAK_Ironclad` */
  className: string
  name: string
  scm: number
  boost: number
  max: number
}

export interface ReferenceData {
  locations: Location[]
  ships: Ship[]
  commodities: Commodity[]
  /** star, planets, moons and jump points in the system frame (data/reference/bodies.json) */
  bodies: Body[]
  locationById: Map<string, Location>
  /** raw cargo-grid reference JSON; parsed per ship by holdFor */
  holdData: HoldData
  /**
   * Game.log inventory location codes (`RequestLocationInventory … Location[<code>]`) -> location id, from
   * data/reference/location-codes.json; a code not listed is not a known place
   */
  locationCodes?: Readonly<Record<string, string>>
  /** the quantum travel time default every ship uses until its own jumps are learned (data/reference/qt-defaults.json) */
  qtDefaults?: { overheadS: number; sPerGm: number; gatewayS: number }
  /** lower-cased class name -> speeds (data/reference/ship-speeds.json); empty when the file is missing or malformed */
  shipSpeeds: ReadonlyMap<string, ShipSpeeds>
}

/** qt-defaults.json's numbers; anything missing, negative or not a number is refused (0 is allowed) */
export function normalizeQtDefaults(raw: unknown): { overheadS: number; sPerGm: number; gatewayS: number } {
  const r = (raw ?? {}) as Record<string, unknown>
  const num = (key: string): number => {
    const v = r[key]
    if (typeof v !== 'number' || !Number.isFinite(v) || v < 0) throw new Error(`qt-defaults.json: "${key}" must be a number of seconds`)
    return v
  }
  return { overheadS: num('overheadS'), sPerGm: num('sPerGm'), gatewayS: num('gatewayS') }
}

// isCity: the dataset cannot tell planet-surface cities from stations, so this is
// SuperCargo's explicit list of city / landing-zone names (its CITY_LEO table).
export const CITY_NAMES = new Set([
  'area18',
  'riker memorial spaceport',
  'lorville',
  'teasa spaceport',
  'new babbage',
  'nb int. spaceport',
  'orison',
  'august dunlow spaceport'
])

const SYSTEMS: readonly string[] = ['stanton', 'pyro', 'nyx']

interface RawLocation {
  name?: unknown
  code?: unknown
  maxContainerSize?: unknown
  uexId?: unknown
  hasElevator?: unknown
  system?: unknown
  x?: unknown
  y?: unknown
  z?: unknown
  body?: unknown
  aliases?: unknown
}

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)

function slug(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
}

export function normalizeLocations(raw: unknown): Location[] {
  if (!Array.isArray(raw)) return []
  const used = new Set<string>()
  return (raw as RawLocation[]).map((r) => {
    const name = String(r.name ?? '').trim()
    // id = code; 69 upstream entries have an empty code, so those fall back to a name slug.
    // On any collision the uexId is appended (then a counter), which is deterministic for a given file.
    const base = (typeof r.code === 'string' && r.code.trim()) || slug(name)
    let id = base
    if (used.has(id)) id = `${base}-${isNum(r.uexId) ? r.uexId : 0}`
    for (let n = 2; used.has(id); n++) id = `${base}-${n}`
    used.add(id)
    const system = typeof r.system === 'string' && SYSTEMS.includes(r.system) ? (r.system as SystemId) : null
    return {
      id,
      name,
      system,
      pos: isNum(r.x) && isNum(r.y) && isNum(r.z) ? { x: r.x, y: r.y, z: r.z } : null,
      body: typeof r.body === 'string' && r.body ? r.body : null,
      maxContainerSize: isNum(r.maxContainerSize) ? r.maxContainerSize : 0,
      hasElevator: r.hasElevator === true,
      isCity: CITY_NAMES.has(name.toLowerCase()),
      isGateway: name.includes('Gateway'),
      aliases: Array.isArray(r.aliases) ? r.aliases.filter((a): a is string => typeof a === 'string') : []
    }
  })
}

/**
 * The `codes` of location-codes.json as code -> location id, keeping only entries `{ id, why }` whose id is a
 * known location; anything malformed reads as no codes.
 */
export function normalizeLocationCodes(raw: unknown, ids: { has(id: string): boolean }): Record<string, string> {
  const codes = typeof raw === 'object' && raw !== null ? (raw as { codes?: unknown }).codes : undefined
  if (typeof codes !== 'object' || codes === null || Array.isArray(codes)) return {}
  const out: Record<string, string> = {}
  for (const [code, entry] of Object.entries(codes as Record<string, unknown>)) {
    const id = typeof entry === 'object' && entry !== null ? (entry as { id?: unknown }).id : undefined
    if (typeof id === 'string' && ids.has(id)) out[code] = id
  }
  return out
}
