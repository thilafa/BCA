// Adapted from SuperCargo (MIT) — src/shared/uexMap.ts, src/renderer/src/state/route.ts (data shapes, city list)
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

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

export interface ReferenceData {
  locations: Location[]
  ships: Ship[]
  commodities: Commodity[]
  locationById: Map<string, Location>
}

// isCity: the dataset cannot tell planet-surface cities from stations, so this is
// SuperCargo's explicit list of city / landing-zone names (its CITY_LEO table).
const CITY_NAMES = new Set([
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

function readList(dir: string, file: string, key: string): unknown[] {
  const parsed = JSON.parse(readFileSync(join(dir, file), 'utf8')) as Record<string, unknown>
  const list = parsed[key]
  if (!Array.isArray(list)) throw new Error(`${file}: missing "${key}" array`)
  return list
}

export function loadReferenceData(dir: string): ReferenceData {
  const locations = normalizeLocations(readList(dir, 'locations.json', 'locations'))
  const ships = (readList(dir, 'ships.json', 'ships') as Ship[]).map((s) => ({
    name: s.name,
    scu: s.scu,
    containerSizes: s.containerSizes ?? []
  }))
  const commodities = (readList(dir, 'commodities.json', 'commodities') as Commodity[]).map((c) => ({
    name: c.name,
    code: c.code
  }))
  return { locations, ships, commodities, locationById: new Map(locations.map((l) => [l.id, l])) }
}
