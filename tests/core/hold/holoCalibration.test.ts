import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { loadReferenceData } from '@core/data/load'
import { holdFor } from '@core/hold/grids'
import { isHoloSlug, mergeHoloCalibration, parseHoloCalibration, parseHoloEntry, type HoloEntry } from '@core/hold/holoCalibration'

const entry = (over: Partial<HoloEntry> = {}): HoloEntry => ({
  slug: 'drak-ironclad',
  verified: false,
  model: { scale: 1, rotation: [0, 0, 0], offset: [0, 0, 0] },
  grids: { 'hold-1': { x: -6.25, y: -6.75, z: -7, rotY: 0 } },
  ...over
})

describe('isHoloSlug', () => {
  it('takes lower-case FleetYards slugs only', () => {
    expect(isHoloSlug('drak-ironclad')).toBe(true)
    expect(isHoloSlug('rsi-aurora-mk-i-cl')).toBe(true)
    for (const bad of ['', 'Drak-Ironclad', '../etc', 'a/b', 'a b', '-x', 'x-', 'x--y', 'x'.repeat(81), 5, null]) expect(isHoloSlug(bad)).toBe(false)
  })
})

describe('parseHoloEntry', () => {
  it('reads a full entry', () => {
    expect(parseHoloEntry(entry())).toEqual(entry())
  })

  it('defaults verified to false and the model transform to identity', () => {
    expect(parseHoloEntry({ slug: 'rsi-galaxy', grids: {} })).toEqual({ slug: 'rsi-galaxy', verified: false, model: { scale: 1, rotation: [0, 0, 0], offset: [0, 0, 0] }, grids: {} })
  })

  it('refuses a bad slug, a non-positive scale, a non-finite number or a malformed grid', () => {
    expect(parseHoloEntry(entry({ slug: '../x' }))).toBeNull()
    expect(parseHoloEntry({ ...entry(), model: { scale: 0, rotation: [0, 0, 0], offset: [0, 0, 0] } })).toBeNull()
    expect(parseHoloEntry({ ...entry(), model: { scale: 1, rotation: [0, 0], offset: [0, 0, 0] } })).toBeNull()
    expect(parseHoloEntry({ ...entry(), grids: { g: { x: Infinity, y: 0, z: 0, rotY: 0 } } })).toBeNull()
    expect(parseHoloEntry({ ...entry(), grids: { g: { x: 0, y: 0, z: 0 } } })).toBeNull()
    expect(parseHoloEntry({ ...entry(), grids: [] })).toBeNull()
    expect(parseHoloEntry('x')).toBeNull()
  })
})

describe('parseHoloCalibration', () => {
  it('keeps the valid ship entries and drops the others', () => {
    const raw = { ships: { 'Drake Ironclad': entry(), Broken: { slug: 'Nope' } } }
    expect(parseHoloCalibration(raw)).toEqual({ 'Drake Ironclad': entry() })
    expect(parseHoloCalibration(null)).toEqual({})
  })

  it('a __proto__ key is dropped, never set as a prototype', () => {
    const raw = JSON.parse(`{"ships":{"__proto__":${JSON.stringify(entry())},"Drake Ironclad":${JSON.stringify(entry())}}}`) as unknown
    const parsed = parseHoloCalibration(raw)
    expect(Object.keys(parsed)).toEqual(['Drake Ironclad'])
    expect(Object.getPrototypeOf(parsed)).toBe(Object.prototype)
    const grid = JSON.parse(`{"slug":"drak-ironclad","grids":{"__proto__":{"x":0,"y":0,"z":0,"rotY":0}}}`) as unknown
    expect(parseHoloEntry(grid)).toBeNull()
  })
})

describe('mergeHoloCalibration', () => {
  it('a user override wins over the shipped entry of the same ship and slug', () => {
    const moved = entry({ grids: { 'hold-1': { x: 0, y: 0, z: 0, rotY: 90 } } })
    expect(mergeHoloCalibration({ 'Drake Ironclad': entry() }, { 'Drake Ironclad': moved })).toEqual({ 'Drake Ironclad': moved })
  })

  it('never takes a ship or a slug the shipped file does not list: no override can name a new download', () => {
    const shipped = { 'Drake Ironclad': entry() }
    expect(mergeHoloCalibration(shipped, { 'Drake Ironclad': entry({ slug: 'aegs-idris-p' }), Other: entry({ slug: 'orig-890-jump' }) })).toEqual(shipped)
  })
})

describe('data/reference/holo-calibration.json', () => {
  const file = resolve(__dirname, '../../../data/reference/holo-calibration.json')
  const raw = JSON.parse(readFileSync(file, 'utf8')) as { ships: Record<string, unknown> }
  const calibration = parseHoloCalibration(raw)
  const ref = loadReferenceData(resolve(__dirname, '../../../data/reference'))

  it('every entry parses and is keyed by a BCA ship name', () => {
    expect(Object.keys(calibration).sort()).toEqual(Object.keys(raw.ships).sort())
    for (const name of Object.keys(calibration)) expect(ref.ships.some((s) => s.name === name)).toBe(true)
  })

  it("pre-fills the owner's ships, unverified, and lists the Galaxy without grids", () => {
    for (const name of ['Drake Ironclad', 'Drake Ironclad Assault', 'Crusader C2 Hercules Starlifter']) {
      const e = calibration[name]!
      expect(e.verified).toBe(false)
      // a placement for every main grid of the ship, and for nothing else
      const main = holdFor(name, ref.holdData, 0).bays.filter((b) => b.autoLoad).map((b) => b.id)
      expect(Object.keys(e.grids).sort()).toEqual(main.sort())
    }
    expect(calibration['RSI Galaxy']).toMatchObject({ slug: 'rsi-galaxy', grids: {} })
  })
})
