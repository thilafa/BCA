// Adapted from SuperCargo (MIT) — src/shared/uexMap.ts (data shapes)
// Node-only loader (main process and tests). Not importable from the client bundle.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { normalizeLocationCodes, normalizeLocations, normalizeQtDefaults } from './reference'
import { normalizeShipSpeeds, shipSpeedsByClass } from './shipSpeeds'
import type { Body } from './bodies'
import type { Commodity, ReferenceData, Ship, ShipSpeeds } from './reference'

/**
 * ship-speeds.json is optional at startup: missing, unreadable or holding no usable ship (the wrong shape, or every
 * entry invalid), BCA still starts and the speed dial draws no scale (as for an unknown ship); the problem is
 * logged once here.
 */
function readShipSpeeds(dir: string): ReadonlyMap<string, ShipSpeeds> {
  try {
    const ships = normalizeShipSpeeds(JSON.parse(readFileSync(join(dir, 'ship-speeds.json'), 'utf8')))
    if (ships.length === 0) throw new Error('no usable ship (expected { ships: [{ className, scm, boost, max }] })')
    return shipSpeedsByClass(ships)
  } catch (e) {
    console.error(`ship-speeds.json could not be read; no ship speed scales: ${e instanceof Error ? e.message : String(e)}`)
    return new Map()
  }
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
  const bodies = readList(dir, 'bodies.json', 'bodies') as Body[]
  const readJson = (file: string): unknown => JSON.parse(readFileSync(join(dir, file), 'utf8'))
  const holdData = { grids: readJson('cargo-grids.json'), faces: readJson('grid-faces.json') }
  const locationById = new Map(locations.map((l) => [l.id, l]))
  const locationCodes = normalizeLocationCodes(readJson('location-codes.json'), locationById)
  const qtDefaults = normalizeQtDefaults(readJson('qt-defaults.json'))
  const shipSpeeds = readShipSpeeds(dir)
  return { locations, ships, commodities, bodies, locationById, holdData, locationCodes, qtDefaults, shipSpeeds }
}
