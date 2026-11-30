import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { loadReferenceData } from '@core/data/load'
import { holdFor } from '@core/hold/grids'
import { holoEntryFor, holoInForce, holoSeed, holoSlugOf, isHoloSlug, mergeHoloCalibration, parseHoloCalibration, parseHoloEntry, parseHoloModels, type HoloEntry } from '@core/hold/holoCalibration'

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

describe('parseHoloEntry: sources', () => {
  it('keeps a source word, ignores extra keys and never reads a seed', () => {
    expect(parseHoloEntry({ ...entry(), source: 'hand' })).toEqual(entry({ source: 'hand' }))
    // a later release's source is kept as is
    expect(parseHoloEntry({ ...entry(), source: 'loadout' })?.source).toBe('loadout')
    expect(parseHoloEntry({ ...entry(), source: 'Not A Word!' })).toEqual(entry())
    expect(parseHoloEntry({ ...entry(), seed: true, extra: { any: 1 } })).toEqual(entry())
  })
})

describe('models and the entry in force', () => {
  it('reads the models map, leaving out bad slugs and names', () => {
    const raw = JSON.parse('{"models":{"MISC Hull B":"misc-hull-b","Bad":"../x","__proto__":"misc-hull-a","":"x"}}') as unknown
    expect(parseHoloModels(raw)).toEqual({ 'MISC Hull B': 'misc-hull-b' })
    expect(parseHoloModels(null)).toEqual({})
  })

  it("a ship's slug is its entry's, else its model's, else none", () => {
    const shipped = { 'Drake Ironclad': entry() }
    expect(holoSlugOf('Drake Ironclad', shipped, { 'Drake Ironclad': 'other' })).toBe('drak-ironclad')
    expect(holoSlugOf('MISC Hull B', shipped, { 'MISC Hull B': 'misc-hull-b' })).toBe('misc-hull-b')
    expect(holoSlugOf('toString', shipped, {})).toBeNull()
  })

  it('an override counts for a ship listed only under models, with its slug', () => {
    const mine = entry({ slug: 'misc-hull-b', source: 'user' })
    expect(mergeHoloCalibration({}, { 'MISC Hull B': mine }, { 'MISC Hull B': 'misc-hull-b' })).toEqual({ 'MISC Hull B': mine })
    expect(mergeHoloCalibration({}, { 'MISC Hull B': mine }, { 'MISC Hull B': 'misc-hull-c' })).toEqual({})
  })

  it('precedence: the entry in force (override, hand), else the seed of an estimate, else no hologram', () => {
    const models = { 'MISC Hull B': 'misc-hull-b', 'Drake Ironclad': 'drak-ironclad' }
    expect(holoEntryFor('Drake Ironclad', { 'Drake Ironclad': entry() }, models)).toEqual(entry())
    expect(holoEntryFor('MISC Hull B', {}, models)).toEqual(holoSeed('misc-hull-b'))
    expect(holoSeed('misc-hull-b')).toMatchObject({ slug: 'misc-hull-b', verified: false, source: 'estimate', seed: true, grids: {} })
    expect(holoEntryFor('Gatac Hyun', {}, models)).toBeNull()
  })

  it('gives one seed object per slug, so a hologram is estimated once however often it is asked for', () => {
    const models = { 'MISC Hull B': 'misc-hull-b' }
    expect(holoEntryFor('MISC Hull B', {}, models)).toBe(holoEntryFor('MISC Hull B', {}, models))
    expect(holoSeed('misc-hull-b')).toBe(holoSeed('misc-hull-b'))
    expect(holoSeed('misc-hull-c')).not.toBe(holoSeed('misc-hull-b'))
    // shared, so never changed in place
    expect(Object.isFrozen(holoSeed('misc-hull-b'))).toBe(true)
  })
})

describe('holoInForce: the precedence (HF-R12)', () => {
  const fy: HoloEntry = { slug: 'drak-ironclad', verified: false, model: { scale: 1, rotation: [0, 0, 0], offset: [0, 0, 0] }, grids: { 'hold-1': { x: 1, y: 2, z: 3, rotY: 0 } }, source: 'fleetyards' }
  const hand = (verified: boolean): HoloEntry => ({ slug: 'drak-ironclad', verified, model: { scale: 1, rotation: [0, 0, 0], offset: [0, 0, 0] }, grids: {}, source: 'hand' })
  const user: HoloEntry = { ...hand(false), source: 'user' }

  it('user override > verified hand > FleetYards > unverified hand > estimate', () => {
    expect(holoInForce(user, true, fy)).toBe(user)
    // an override written before sources were recorded is still the user's
    expect(holoInForce(hand(false), true, fy)).toEqual(hand(false))
    expect(holoInForce(hand(true), false, fy)).toEqual(hand(true))
    expect(holoInForce(hand(false), false, fy)).toBe(fy)
    expect(holoInForce(holoSeed('drak-ironclad'), false, fy)).toBe(fy)
    expect(holoInForce(hand(false), false, null)).toEqual(hand(false))
    expect(holoInForce(holoSeed('drak-ironclad'), false, null)).toEqual(holoSeed('drak-ironclad'))
  })

  it('needs a model: FleetYards alone, or for another model, gives nothing', () => {
    expect(holoInForce(null, false, fy)).toBeNull()
    expect(holoInForce(holoSeed('misc-hull-b'), false, fy)).toEqual(holoSeed('misc-hull-b'))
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
    for (const e of Object.values(calibration)) expect(e.source).toBe('hand')
  })

  it('lists a model for every cargo ship it can, keyed by BCA ship name, each hand entry with the same slug', () => {
    const models = parseHoloModels(raw)
    expect(Object.keys(models).length).toBeGreaterThanOrEqual(90)
    for (const name of Object.keys(models)) expect(ref.ships.some((s) => s.name === name), name).toBe(true)
    expect(models['MISC Hull B']).toBe('misc-hull-b')
    for (const [name, e] of Object.entries(calibration)) expect(models[name]).toBe(e.slug)
  })
})
