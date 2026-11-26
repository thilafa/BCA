import css from '../../src/client/theme.css?raw'
import { beforeEach, describe, expect, it } from 'vitest'
import {
  LOCATION_PALETTE,
  assignLocationColors,
  locationColor,
  locationColorVar,
  resetLocationColors,
  syncLocationColors
} from '../../src/client/components/locationColors'
import { boxFill } from '../../src/client/components/hold/holdGeometry'
import { emptyState } from '@core/model/types'
import { contract, planView } from './bcaFixtures'
import { objective } from '../builders'

const PANEL = '#151a1d'
const RESERVED = ['#4fd1d9', '#f2a53a', '#e5484d', '#d946ef']
const rgb = (hex: string): number[] => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16))
const luminance = (hex: string): number => {
  const [r, g, b] = rgb(hex).map((v) => {
    const c = v / 255
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  }) as [number, number, number]
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}
const contrast = (a: string, b: string): number => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number]
  return (hi + 0.05) / (lo + 0.05)
}
const distance = (a: string, b: string): number => Math.hypot(...rgb(a).map((v, i) => v - rgb(b)[i]!))

beforeEach(() => {
  localStorage.clear()
  resetLocationColors()
})

describe('assignLocationColors', () => {
  it('numbers new locations from 1 in route order', () => {
    expect(assignLocationColors({}, ['a', 'b', 'c'])).toEqual({ a: 1, b: 2, c: 3 })
  })

  it('keeps previous assignments when the route is reordered', () => {
    const first = assignLocationColors({}, ['a', 'b', 'c'])
    expect(assignLocationColors(first, ['c', 'a', 'b'])).toEqual(first)
  })

  it('gives a new location the lowest free index and releases a location that left the run', () => {
    const first = assignLocationColors({}, ['a', 'b', 'c'])
    const after = assignLocationColors(first, ['a', 'c', 'd'])
    expect(after).toEqual({ a: 1, c: 3, d: 2 })
  })

  it('cycles beyond 12 locations', () => {
    const ids = Array.from({ length: 14 }, (_, i) => `l${i}`)
    const map = assignLocationColors({}, ids)
    expect(map.l11).toBe(12)
    expect(map.l12).toBeGreaterThanOrEqual(1)
    expect(map.l12).toBeLessThanOrEqual(12)
    expect(Object.values(map).every((n) => n >= 1 && n <= 12)).toBe(true)
  })
})

describe('palette', () => {
  it('has 12 colors that avoid the reserved accents and read on the panel', () => {
    expect(LOCATION_PALETTE).toHaveLength(12)
    for (const hex of LOCATION_PALETTE) {
      expect(contrast(hex, PANEL)).toBeGreaterThanOrEqual(3)
      for (const accent of RESERVED) expect(distance(hex, accent)).toBeGreaterThanOrEqual(40)
    }
  })

  it('has no near-duplicates', () => {
    for (let i = 0; i < 12; i++) for (let j = i + 1; j < 12; j++) expect(distance(LOCATION_PALETTE[i]!, LOCATION_PALETTE[j]!)).toBeGreaterThanOrEqual(30)
  })

  it('is mirrored by the --loc-1..--loc-12 tokens of the theme and by the box fills', () => {
    LOCATION_PALETTE.forEach((hex, i) => {
      expect(css).toContain(`--loc-${i + 1}: ${hex};`)
      expect(boxFill(i + 1)).toBe(hex)
    })
  })
})

describe('run-scoped colors', () => {
  const objectiveAt = (id: string, pickup: string, destination: string) =>
    objective({ id, scuTotal: 10, pickup, rawPickup: pickup, destination, rawDestination: destination })

  it('gives a pickup-only stop its own color, distinct from the destination (screenshot bug)', () => {
    const c = contract({ objectives: [objectiveAt('C1:0', 'ruin-station', 'patch-city')] })
    syncLocationColors({ ...emptyState(), contracts: { C1: c } }, null)
    expect(locationColor('ruin-station')).not.toBe(locationColor('patch-city'))
    expect(locationColorVar('ruin-station')).toBe(`var(--loc-${locationColor('ruin-station')})`)
  })

  it('follows route order for new locations and persists per client', () => {
    const c = contract({ objectives: [objectiveAt('C1:0', 'a', 'b')] })
    const plan = planView({ stops: [{ ...planView().stops[0]!, locationId: 'b' }, { ...planView().stops[1]!, locationId: 'a' }] })
    syncLocationColors({ ...emptyState(), contracts: { C1: c } }, plan)
    expect([locationColor('b'), locationColor('a')]).toEqual([1, 2])
    expect(JSON.parse(localStorage.getItem('bca.locationColors')!)).toEqual({ b: 1, a: 2 })
    resetLocationColors() // a new session reads what the last one stored
    expect(locationColor('a')).toBe(2)
  })

  it('does not reshuffle when the route is reordered', () => {
    const c = contract({ objectives: [objectiveAt('C1:0', 'a', 'b')] })
    const state = { ...emptyState(), contracts: { C1: c } }
    syncLocationColors(state, planView({ stops: [{ ...planView().stops[0]!, locationId: 'a' }, { ...planView().stops[1]!, locationId: 'b' }] }))
    syncLocationColors(state, planView({ stops: [{ ...planView().stops[0]!, locationId: 'b' }, { ...planView().stops[1]!, locationId: 'a' }] }))
    expect([locationColor('a'), locationColor('b')]).toEqual([1, 2])
  })
})
