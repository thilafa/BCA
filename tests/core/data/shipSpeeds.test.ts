import { copyFileSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { loadReferenceData } from '@core/data/load'
import { normalizeShipSpeeds, toShipSpeeds } from '@core/data/shipSpeeds'

const REF = resolve(__dirname, '../../../data/reference')

// the Wiki API rows the script reads (research file, 2026-12-05), trimmed to the fields that matter
const c2 = { class_name: 'CRUS_Starlifter_C2', name: 'C2 Hercules Starlifter', speed: { scm: 160, boost_forward: 320, max: 950 }, version: '4.10.3-LIVE.13165946' }
const gladius = { class_name: 'AEGS_Gladius', name: 'Gladius', speed: { scm: 226, boost_forward: 520, max: 1193 }, version: '4.10.3-LIVE.13165946' }
const ballista = { class_name: 'AEGS_Ballista', name: 'Ballista', speed: { scm: null, boost_forward: null, max: null }, version: '4.10.3-LIVE.13165946' }

describe('toShipSpeeds', () => {
  it('keeps spaceships with consistent speeds, sorted by class name', () => {
    expect(toShipSpeeds([gladius, c2])).toEqual([
      { className: 'AEGS_Gladius', name: 'Gladius', scm: 226, boost: 520, max: 1193 },
      { className: 'CRUS_Starlifter_C2', name: 'C2 Hercules Starlifter', scm: 160, boost: 320, max: 950 }
    ])
  })

  it('drops ground vehicles (null speeds), inconsistent speeds and rows without a class name', () => {
    const scmAboveBoost = { class_name: 'X_Odd', name: 'Odd', speed: { scm: 400, boost_forward: 300, max: 900 } }
    const noClass = { name: 'Nameless', speed: { scm: 100, boost_forward: 200, max: 300 } }
    const emptyClass = { class_name: '  ', name: 'Blank', speed: { scm: 100, boost_forward: 200, max: 300 } }
    const zeroScm = { class_name: 'X_Zero', name: 'Zero', speed: { scm: 0, boost_forward: 200, max: 300 } }
    expect(toShipSpeeds([ballista, scmAboveBoost, noClass, emptyClass, zeroScm, 'junk', null, c2])).toEqual([
      { className: 'CRUS_Starlifter_C2', name: 'C2 Hercules Starlifter', scm: 160, boost: 320, max: 950 }
    ])
  })

  it('dedupes by class name case-insensitively, first row wins', () => {
    const dup = { ...c2, class_name: 'crus_starlifter_c2', name: 'C2 again', speed: { scm: 1, boost_forward: 2, max: 3 } }
    expect(toShipSpeeds([c2, dup])).toEqual([{ className: 'CRUS_Starlifter_C2', name: 'C2 Hercules Starlifter', scm: 160, boost: 320, max: 950 }])
  })

  it('names a ship by its class name when the name is missing', () => {
    expect(toShipSpeeds([{ class_name: 'X_Y', speed: { scm: 1, boost_forward: 2, max: 3 } }])).toEqual([{ className: 'X_Y', name: 'X_Y', scm: 1, boost: 2, max: 3 }])
  })
})

describe('normalizeShipSpeeds', () => {
  it('reads the shipped file shape and drops invalid entries', () => {
    const raw = {
      source: 's',
      version: 'v',
      fetchedAt: '2026-12-05',
      ships: [
        { className: 'AEGS_Gladius', name: 'Gladius', scm: 226, boost: 520, max: 1193 },
        { className: 'X_Bad', name: 'Bad', scm: 300, boost: 200, max: 900 },
        { className: '', name: 'Blank', scm: 1, boost: 2, max: 3 },
        { className: 'X_Str', name: 'Str', scm: '1', boost: 2, max: 3 },
        'junk'
      ]
    }
    expect(normalizeShipSpeeds(raw)).toEqual([{ className: 'AEGS_Gladius', name: 'Gladius', scm: 226, boost: 520, max: 1193 }])
  })

  it('reads anything that is not the file shape as no ships', () => {
    expect(normalizeShipSpeeds(null)).toEqual([])
    expect(normalizeShipSpeeds([])).toEqual([])
    expect(normalizeShipSpeeds({ ships: {} })).toEqual([])
  })
})

describe('loadReferenceData: ship speeds', () => {
  const temps: string[] = []
  afterEach(() => {
    vi.restoreAllMocks()
    for (const d of temps.splice(0)) rmSync(d, { recursive: true, force: true })
  })

  function refWithoutSpeeds(): string {
    const dir = mkdtempSync(join(tmpdir(), 'bca-ref-'))
    temps.push(dir)
    for (const f of readdirSync(REF)) if (f !== 'ship-speeds.json') copyFileSync(join(REF, f), join(dir, f))
    return dir
  }

  it('reads the shipped file keyed by lower-cased class name', () => {
    const ref = loadReferenceData(REF)
    expect(ref.shipSpeeds.get('drak_ironclad')).toEqual({ className: 'DRAK_Ironclad', name: 'Ironclad', scm: 110, boost: 290, max: 900 })
    expect(ref.shipSpeeds.get('crus_starlifter_c2')).toMatchObject({ className: 'CRUS_Starlifter_C2', scm: 160, boost: 320, max: 950 })
    expect(ref.shipSpeeds.get('CRUS_Starlifter_C2')).toBeUndefined()
    expect(ref.shipSpeeds.size).toBeGreaterThan(200)
  })

  it('starts with an empty map and one console.error when the file is missing', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const ref = loadReferenceData(refWithoutSpeeds())
    expect(ref.shipSpeeds.size).toBe(0)
    expect(error).toHaveBeenCalledTimes(1)
    expect(String(error.mock.calls[0][0])).toContain('ship-speeds.json')
  })

  it('starts with an empty map and one console.error when the file is not JSON', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const dir = refWithoutSpeeds()
    writeFileSync(join(dir, 'ship-speeds.json'), '{ not json')
    const ref = loadReferenceData(dir)
    expect(ref.shipSpeeds.size).toBe(0)
    expect(error).toHaveBeenCalledTimes(1)
    expect(String(error.mock.calls[0][0])).toContain('ship-speeds.json')
  })

  it('starts with an empty map and one console.error when the file parses but holds no usable ship', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const dir = refWithoutSpeeds()
    // the wrong shape (no `ships` array) and a right shape with every entry invalid both read as no ships
    for (const text of ['{ "vehicles": [] }', '{ "ships": [{ "className": "X", "scm": 400, "boost": 300, "max": 900 }, "junk"] }']) {
      error.mockClear()
      writeFileSync(join(dir, 'ship-speeds.json'), text)
      const ref = loadReferenceData(dir)
      expect(ref.shipSpeeds.size).toBe(0)
      expect(error).toHaveBeenCalledTimes(1)
      expect(String(error.mock.calls[0][0])).toContain('ship-speeds.json')
    }
  })
})

describe('data/reference/ship-speeds.json', () => {
  const file = JSON.parse(readFileSync(resolve(REF, 'ship-speeds.json'), 'utf8')) as {
    source: string
    version: string
    fetchedAt: string
    ships: { className: string }[]
  }

  it('records its provenance', () => {
    expect(file.source).toContain('api.star-citizen.wiki')
    expect(file.version).toMatch(/^\d+\.\d+/)
    expect(file.fetchedAt).toMatch(/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/)
  })

  it('holds the ships of the research file with its values', () => {
    const ships = normalizeShipSpeeds(file)
    expect(ships.length).toBe(file.ships.length)
    const by = new Map(ships.map((s) => [s.className, s]))
    expect(by.get('DRAK_Ironclad')).toMatchObject({ scm: 110, boost: 290, max: 900 })
    expect(by.get('DRAK_Ironclad_Assault')).toMatchObject({ scm: 130, boost: 320, max: 940 })
    expect(by.get('CRUS_Starlifter_C2')).toMatchObject({ scm: 160, boost: 320, max: 950 })
    expect(by.get('MISC_Hull_C')).toMatchObject({ scm: 110, boost: 290, max: 890 })
    expect(by.get('RSI_Zeus_CL')).toMatchObject({ scm: 200, boost: 400, max: 1000 })
    expect(by.get('AEGS_Gladius')).toMatchObject({ scm: 226, boost: 520, max: 1193 })
  })

  it('is sorted by class name with no duplicates', () => {
    const names = file.ships.map((s) => s.className)
    expect(names).toEqual([...names].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)))
    expect(new Set(names.map((n) => n.toLowerCase())).size).toBe(names.length)
  })
})
