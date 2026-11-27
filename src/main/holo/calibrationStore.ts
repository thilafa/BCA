// The hologram calibration in force: the shipped holo-calibration.json (reference data) with the user's override
// (userData/holo-calibration.json, written by the CALIBRATE HOLOGRAM tool) applied over it.
import { readFileSync } from 'node:fs'
import { mergeHoloCalibration, parseHoloCalibration, type HoloCalibration, type HoloEntry } from '../../core/hold/holoCalibration'
import { writeFileAtomic } from '../persistence'

export interface HoloCalibrationStore {
  /** the shipped entries with the override applied */
  get(): HoloCalibration
  /** the shipped entries alone: the only ships, and slugs, a model may be fetched for */
  shipped(): HoloCalibration
  /** ship names the override changes */
  overridden(): string[]
  /** writes the user's entry for a shipped ship (same slug); throws when it is not one */
  save(ship: string, entry: HoloEntry): Promise<void>
  /** drops the user's entry: the shipped one is back */
  reset(ship: string): Promise<void>
}

function readCalibration(file: string): HoloCalibration {
  try {
    return parseHoloCalibration(JSON.parse(readFileSync(file, 'utf8')))
  } catch {
    // missing or unreadable: no entries
    return {}
  }
}

export function createHoloCalibrationStore(files: { shippedFile: string; overrideFile: string }): HoloCalibrationStore {
  const shipped = readCalibration(files.shippedFile)
  // only entries that still apply (a later release may drop a ship or change its slug)
  let override = Object.fromEntries(Object.entries(readCalibration(files.overrideFile)).filter(([name, e]) => Object.hasOwn(shipped, name) && shipped[name]!.slug === e.slug))
  const write = (): Promise<void> => writeFileAtomic(files.overrideFile, JSON.stringify({ ships: override }, null, 2))
  return {
    get: () => mergeHoloCalibration(shipped, override),
    shipped: () => shipped,
    overridden: () => Object.keys(override),
    async save(ship, entry) {
      if (!Object.hasOwn(shipped, ship) || shipped[ship]!.slug !== entry.slug) throw new Error('not a calibrated ship and model')
      override = { ...override, [ship]: entry }
      await write()
    },
    async reset(ship) {
      const { [ship]: _dropped, ...rest } = override
      override = rest
      await write()
    }
  }
}
