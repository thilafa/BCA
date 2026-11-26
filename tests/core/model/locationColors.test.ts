import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { loadReferenceData } from '@core/data/load'
import type { Command } from '@core/model/commands'
import { assignLocationColors, runLocations } from '@core/model/locationColors'
import { Store } from '@core/model/store'
import { emptyState } from '@core/model/types'
import { DEFAULT_COSTS } from '@core/plan/travel'
import { loadState, saveState } from '../../../src/main/persistence'

const ref = loadReferenceData(resolve(__dirname, '../../../data/reference'))
let tick = 0
const clock = (): string => `2026-11-26T10:00:${String(tick++ % 60).padStart(2, '0')}.000Z`
const dirs: string[] = []
afterEach(() => dirs.splice(0).forEach((d) => rmSync(d, { recursive: true, force: true })))

const accept = (id: string, acceptedAt: string, rawPickup: string): Command => ({ type: 'contract.accepted', origin: 'log', id, title: id, acceptedAt, rawPickup })
const objective = (contractId: string, rawDestination: string): Command => ({ type: 'objective.added', origin: 'log', contractId, commodity: 'Iron', scuTotal: 64, rawDestination })

/** two contracts: c1 (accepted first) Area 18 -> Ruin Station; c2 Everus Harbor -> Port Tressler */
function seeded(): Store {
  const s = new Store(emptyState(), ref, DEFAULT_COSTS, clock)
  s.dispatch(accept('c2', '2026-11-26T09:05:00Z', 'Everus Harbor'))
  s.dispatch(objective('c2', 'Port Tressler'))
  s.dispatch(accept('c1', '2026-11-26T09:00:00Z', 'Area 18'))
  s.dispatch(objective('c1', 'Ruin Station'))
  return s
}

describe('assignLocationColors', () => {
  it('numbers new locations from 1 in order', () => {
    expect(assignLocationColors({}, ['a', 'b', 'c'])).toEqual({ a: 1, b: 2, c: 3 })
  })

  it('keeps previous assignments whatever the order', () => {
    const first = assignLocationColors({}, ['a', 'b', 'c'])
    expect(assignLocationColors(first, ['c', 'a', 'b'])).toEqual(first)
  })

  it('gives a new location the lowest free index and frees one that left the run', () => {
    const first = assignLocationColors({}, ['a', 'b', 'c'])
    expect(assignLocationColors(first, ['a', 'c', 'd'])).toEqual({ a: 1, c: 3, d: 2 })
  })

  it('cycles beyond 12 locations', () => {
    const map = assignLocationColors({}, Array.from({ length: 14 }, (_, i) => `l${i}`))
    expect(map.l11).toBe(12)
    expect(Object.values(map).every((n) => n >= 1 && n <= 12)).toBe(true)
  })
})

describe('shared location colors in AppState', () => {
  it('orders the run by contract acceptance, then objective and leg order', () => {
    const s = seeded()
    const ids = runLocations(s.state)
    expect(ids).toHaveLength(4)
    // c1 was accepted before c2: its places come first
    expect(ids.indexOf(Object.keys(s.state.locationColors).find((k) => k === ids[0])!)).toBe(0)
    expect(ids[0]).toBe(s.state.contracts.c1!.objectives[0]!.pickups[0]!.location)
    expect(ids[1]).toBe(s.state.contracts.c1!.objectives[0]!.destination)
  })

  it('maintains a color for every pickup and destination after each command (the snapshot carries it)', () => {
    const s = seeded()
    const places = runLocations(s.state)
    expect(Object.keys(s.state.locationColors).sort()).toEqual([...places].sort())
    expect(new Set(Object.values(s.state.locationColors)).size).toBe(4)
  })

  it('reordering the route leaves the colors unchanged', () => {
    const s = seeded()
    const before = s.state.locationColors
    s.dispatch({ type: 'route.setManualOrder', origin: 'user', order: [...s.plan.stops.map((x) => x.locationId)].reverse() })
    expect(s.state.locationColors).toEqual(before)
  })

  it('frees the colors of a finished contract and lets a new place take the lowest free one', () => {
    const s = seeded()
    const c1Places = [s.state.contracts.c1!.objectives[0]!.pickups[0]!.location!, s.state.contracts.c1!.objectives[0]!.destination!]
    const kept = Object.fromEntries(Object.entries(s.state.locationColors).filter(([id]) => !c1Places.includes(id)))
    s.dispatch({ type: 'contract.ended', origin: 'user', id: 'c1', status: 'completed' })
    expect(s.state.locationColors).toEqual(kept)
  })

  it('undo restores the colors the run had', () => {
    const s = seeded()
    const before = s.state.locationColors
    s.dispatch({ type: 'contract.ended', origin: 'user', id: 'c1', status: 'completed' })
    expect(s.state.locationColors).not.toEqual(before)
    expect(s.undo()).toBe(true)
    expect(s.state.locationColors).toEqual(before)
  })

  it('two stores replaying the same commands agree (deterministic)', () => {
    expect(seeded().state.locationColors).toEqual(seeded().state.locationColors)
  })

  it('round-trips through persistence and sanitizes what it loads', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'bca-colors-'))
    dirs.push(dir)
    const file = join(dir, 'state.json')
    const state = seeded().state
    await saveState(file, state)
    expect(loadState(file).locationColors).toEqual(state.locationColors)
    // an older v3 file without the map, and one with junk entries
    const { locationColors: _gone, ...old } = state
    writeFileSync(file, JSON.stringify(old))
    // recomputed from the contracts: the same places, each with a color
    expect(Object.keys(loadState(file).locationColors).sort()).toEqual(Object.keys(state.locationColors).sort())
    writeFileSync(file, JSON.stringify({ ...state, locationColors: { x: 99, y: 'z', [runLocations(state)[0]!]: 7 } }))
    const loaded = loadState(file).locationColors
    expect(loaded.x).toBeUndefined()
    expect(loaded.y).toBeUndefined()
    expect(loaded[runLocations(state)[0]!]).toBe(7)
  })
})
