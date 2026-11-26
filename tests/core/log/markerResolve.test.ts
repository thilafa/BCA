import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { loadReferenceData } from '@core/data/load'
import { matchLocation } from '@core/data/match'
import type { Location } from '@core/data/reference'
import { locationAt, soleMarker } from '@core/log/markerResolve'
import type { MarkerEntry, MarkerPoint } from '@core/log/parser'
import { createLogContext, linesToCommands } from '@core/log/toCommands'

const ref = loadReferenceData(resolve(__dirname, '../../../data/reference'))
const DIR = resolve(__dirname, '../../fixtures/logs')
const FIXTURES = ['run-01.log', 'run-02.log', 'run-03.log', 'run-04.log', 'run-05.log', 'run-06.log', 'run-07.log', 'run-08.log', 'run-09.log']

function markersOf(fixture: string): Map<string, MarkerEntry> {
  const ctx = createLogContext()
  linesToCommands(readFileSync(join(DIR, fixture), 'utf8').split(/\r?\n/).filter(Boolean), ctx)
  return ctx.markers
}

const nameAt = (p: MarkerPoint): string | null => {
  const hit = locationAt(p, ref.locations)
  return hit ? ref.locationById.get(hit.id)!.name : null
}
const byIndex = (points: MarkerPoint[]): MarkerPoint[] => [...points].sort((a, b) => a.index - b.index)

describe('locationAt', () => {
  it('resolves the marker positions of the Pyro runs to their stations', () => {
    const resolved: Record<string, { dropoffs: (string | null)[]; pickups: (string | null)[] }> = {}
    for (const fixture of ['run-07.log', 'run-08.log', 'run-09.log']) {
      for (const [id, m] of markersOf(fixture)) {
        if (m.dropoffs.length + m.pickups.length === 0) continue
        resolved[id.slice(0, 8)] = { dropoffs: byIndex(m.dropoffs).map(nameAt), pickups: byIndex(m.pickups).map(nameAt) }
      }
    }
    expect(resolved).toEqual({
      '42dedb58': { dropoffs: ['Gaslight'], pickups: ['The Golden Riviera', 'Ashland', 'Fallow Field'] },
      '132db80b': { dropoffs: ["Chawla's Beach"], pickups: ["Sacren's Plot", 'Canard View', "Shepherd's Rest"] },
      fe779fee: { dropoffs: ['Ruin Station'], pickups: ['Checkmate Station', 'Dudley & Daughters', 'Starlight Service Station'] },
      '90994f91': { dropoffs: ['Dudley & Daughters', 'Checkmate Station', "Rod's Fuel 'N Supplies"], pickups: ['Ruin Station'] },
      cf7af3ab: { dropoffs: ['Ruin Station'], pickups: ['Endgame', 'Checkmate Station', "Rat's Nest"] },
      ad41986f: { dropoffs: ['Ruin Station'], pickups: ['Gaslight'] },
      // Nyx Gateway and Stanton Gateway in Pyro share a Z: ambiguous, never guessed
      '6283199e': { dropoffs: [null], pickups: ["Rod's Fuel 'N Supplies", 'Endgame'] },
      '18ef8c29': { dropoffs: [null], pickups: ['Dudley & Daughters', 'Starlight Service Station', 'Megumi Refueling'] },
      '31aa32c9': { dropoffs: [null], pickups: ['Starlight Service Station', 'Megumi Refueling', 'Orbituary'] }
    })
  })

  it('agrees with every text-matched destination and pickup of a single-slot contract in the fixtures', () => {
    let compared = 0
    for (const fixture of FIXTURES) {
      const ctx = createLogContext()
      const commands = linesToCommands(readFileSync(join(DIR, fixture), 'utf8').split(/\r?\n/).filter(Boolean), ctx)
      const rawPickup = new Map<string, string | null>()
      for (const c of commands) {
        if (c.type === 'contract.accepted') rawPickup.set(c.id, c.rawPickup)
        if (c.type !== 'objective.added') continue
        const pairs: [string | null | undefined, { x: number; y: number; z: number } | undefined][] = [
          [c.rawDestination, c.destPos],
          [rawPickup.get(c.contractId), c.pickupLegs?.length === 1 ? c.pickupLegs[0]!.pos ?? undefined : undefined]
        ]
        for (const [raw, pos] of pairs) {
          const byText = raw ? matchLocation(raw, ref.locations)?.id : undefined
          const byMarker = pos ? locationAt(pos, ref.locations)?.id : undefined
          if (byText && byMarker) {
            expect([raw, byMarker]).toEqual([raw, byText])
            compared++
          }
        }
      }
    }
    expect(compared).toBeGreaterThan(5)
  })

  const loc = (id: string, z: number | null): Location => ({
    id, name: id, system: 'pyro', pos: z === null ? null : { x: 0, y: 0, z }, body: null, maxContainerSize: 32,
    hasElevator: false, isCity: false, isGateway: false, aliases: []
  })
  const at = (z: number) => ({ x: 5e5, y: -3e5, z })

  it('returns the one location whose Z is within the threshold, with its distance', () => {
    expect(locationAt(at(1000.4), [loc('a', 1000), loc('b', 5000)])).toEqual({ id: 'a', distM: expect.closeTo(0.4, 6) })
  })

  it('compares Z only: the marker x/y are in a different frame', () => {
    expect(locationAt({ x: 9e9, y: -9e9, z: 1000 }, [loc('a', 1000), loc('b', 5000)])?.id).toBe('a')
  })

  it('returns null beyond the threshold', () => {
    expect(locationAt(at(1002), [loc('a', 1000), loc('b', 5000)])).toBeNull()
    expect(locationAt(at(1002), [loc('a', 1000), loc('b', 5000)], 5)?.id).toBe('a')
  })

  it('returns null for a position equidistant between two stations', () => {
    expect(locationAt(at(0), [loc('a', 0.5), loc('b', -0.5)])).toBeNull()
    expect(locationAt(at(0), [loc('a', 400), loc('b', -400)], 1000)).toBeNull()
  })

  it('returns null for two locations at the same point (a city and its spaceport)', () => {
    expect(locationAt(at(1000), [loc('city', 1000), loc('port', 1000)])).toBeNull()
  })

  it('returns null when another location is also within the threshold', () => {
    expect(locationAt(at(0), [loc('a', 100), loc('b', 900)], 1000)).toBeNull()
  })

  it('returns null unless the runner-up is at least 3x farther', () => {
    expect(locationAt(at(0), [loc('a', 0.9), loc('b', 2.5)])).toBeNull()
    expect(locationAt(at(0), [loc('a', 0.9), loc('b', 2.8)])?.id).toBe('a')
  })

  it('ignores locations without coordinates', () => {
    expect(locationAt(at(1000), [loc('nowhere', null), loc('a', 1000)])?.id).toBe('a')
    expect(locationAt(at(1000), [loc('nowhere', null)])).toBeNull()
  })
})

describe('soleMarker', () => {
  const point = (index: number, z: number): MarkerPoint => ({ index, x: 0, y: 0, z })
  const entry = (contractName: string, dropoffs: MarkerPoint[], pickups: MarkerPoint[]): MarkerEntry => ({
    generator: 'RedWind_Hauling', contractName, dropoffs, pickups
  })

  it('an A-to-B contract has one pickup and one dropoff', () => {
    const e = entry('HaulCargo_AToB_Interstellar_Bulk_Plas_Scr_Cob', [point(0, 1)], [point(0, 2)])
    expect(soleMarker(e, 'dropoff')).toEqual(point(0, 1))
    expect(soleMarker(e, 'pickup')).toEqual(point(0, 2))
    expect(soleMarker(entry('RedWind_Pyro_BulkGrade_RegionC_HH_StationToRuin_Potassium_CargoHauling_AtoB', [point(0, 1)], []), 'dropoff')).toEqual(point(0, 1))
  })

  it('a many-to-one contract has one dropoff but no single pickup', () => {
    const e = entry('RedWind_Pyro_SmallGrade_Solar_HH_TradepostToStation_Hydrogen_CargoHauling_Multi3ToSingle', [point(0, 1)], [point(0, 2)])
    expect(soleMarker(e, 'dropoff')).toEqual(point(0, 1))
    expect(soleMarker(e, 'pickup')).toBeNull()
  })

  it('a one-to-many contract has one pickup but no single dropoff', () => {
    const e = entry('HaulCargo_SingleToMulti2_Processed_AgriculturalSupplies_Stanton2_SmallGrade', [point(0, 1)], [point(0, 2)])
    expect(soleMarker(e, 'pickup')).toEqual(point(0, 2))
    expect(soleMarker(e, 'dropoff')).toBeNull()
  })

  it('abstains for an unknown contract shape or more than one marker', () => {
    expect(soleMarker(entry('Redwind_Intro', [point(0, 1)], [point(0, 2)]), 'dropoff')).toBeNull()
    expect(soleMarker(entry('HaulCargo_AToB_X', [point(0, 1), point(1, 3)], []), 'dropoff')).toBeNull()
    expect(soleMarker(entry('HaulCargo_AToB_X', [], []), 'pickup')).toBeNull()
  })

  it('reads the shape from whole `_`-delimited tokens only', () => {
    const one = [point(0, 1)]
    // "DataToBase" contains "aToB", "Multi2ToSingleX" / "XSingleToMulti" are not shape tokens
    for (const name of ['HaulCargo_DataToBase_X', 'HaulCargo_Multi2ToSingleX_Y', 'HaulCargo_XSingleToMulti2_Y', 'HaulCargoAToB_X']) {
      expect(soleMarker(entry(name, one, one), 'dropoff'), name).toBeNull()
      expect(soleMarker(entry(name, one, one), 'pickup'), name).toBeNull()
    }
    expect(soleMarker(entry('Hauling_atob', one, one), 'pickup')).toEqual(point(0, 1))
  })
})
