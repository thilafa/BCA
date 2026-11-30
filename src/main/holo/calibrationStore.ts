// The hologram calibration in force: the shipped holo-calibration.json (reference data) with the user's override
// (userData/holo-calibration.json, written by the CALIBRATE HOLOGRAM tool) applied over it. A ship the shipped file
// lists only under `models` has no entry here: its estimate is made where its model is loaded (the client).
import { readFileSync } from 'node:fs'
import {
  holoSlugOf,
  mergeHoloCalibration,
  parseHoloCalibration,
  parseHoloModels,
  type HoloCalibration,
  type HoloEntry,
  type HoloModelSlugs
} from '../../core/hold/holoCalibration'
import { writeFileAtomic } from '../persistence'

export interface HoloCalibrationStore {
  /** the shipped entries with the override applied */
  get(): HoloCalibration
  /** the shipped entries alone */
  shipped(): HoloCalibration
  /** every ship with a model and its slug (the shipped entries' slugs first): the only models that may be fetched */
  models(): HoloModelSlugs
  /** ship names the override changes */
  overridden(): string[]
  /** writes the user's entry (source `user`) for a ship with a shipped model, same slug; throws when it is not one */
  save(ship: string, entry: HoloEntry): Promise<void>
  /** drops the user's entry: the shipped one (or the estimate) is back */
  reset(ship: string): Promise<void>
}

function readJson(file: string): unknown {
  try {
    return JSON.parse(readFileSync(file, 'utf8'))
  } catch {
    // missing or unreadable: nothing
    return null
  }
}

export function createHoloCalibrationStore(files: { shippedFile: string; overrideFile: string }): HoloCalibrationStore {
  const raw = readJson(files.shippedFile)
  const shipped = parseHoloCalibration(raw)
  const models: HoloModelSlugs = { ...parseHoloModels(raw) }
  for (const [name, e] of Object.entries(shipped)) models[name] = e.slug
  // only entries that still apply (a later release may drop a ship or change its slug)
  let override = Object.fromEntries(Object.entries(parseHoloCalibration(readJson(files.overrideFile))).filter(([name, e]) => holoSlugOf(name, shipped, models) === e.slug))
  const write = (): Promise<void> => writeFileAtomic(files.overrideFile, JSON.stringify({ ships: override }, null, 2))
  return {
    get: () => mergeHoloCalibration(shipped, override, models),
    shipped: () => shipped,
    models: () => models,
    overridden: () => Object.keys(override),
    async save(ship, entry) {
      if (holoSlugOf(ship, shipped, models) !== entry.slug) throw new Error('not a ship and model the shipped file lists')
      const { seed: _seed, ...saved } = entry
      override = { ...override, [ship]: { ...saved, source: 'user' } }
      await write()
    },
    async reset(ship) {
      const { [ship]: _dropped, ...rest } = override
      override = rest
      await write()
    }
  }
}
