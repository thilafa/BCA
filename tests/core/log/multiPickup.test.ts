import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { loadReferenceData } from '@core/data/load'
import { createLogContext, linesToCommands, type LogContext } from '@core/log/toCommands'
import { pickupMarkers } from '@core/log/markerResolve'
import type { MarkerEntry } from '@core/log/parser'
import { applyCommand, type Command } from '@core/model/commands'
import { legAmounts } from '@core/model/legs'
import { Store } from '@core/model/store'
import { emptyState, type AppState } from '@core/model/types'
import { DEFAULT_COSTS } from '@core/plan/travel'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { loadState, saveState } from '../../../src/main/persistence'

const ref = loadReferenceData(resolve(__dirname, '../../../data/reference'))
const NOW = '2026-11-26T10:00:00.000Z'
const MID = '0d4c6b1e-5a77-4a52-9c1d-3f1e8b2a7c90'
const OID = `${MID}:0`
const locId = (name: string): string => ref.locations.find((l) => l.name === name)!.id
const zOf = (name: string): number => ref.locations.find((l) => l.name === name)!.pos!.z
const PICKUPS = ['The Golden Riviera', 'Ashland', 'Fallow Field']
const MULTI = 'RedWind_Pyro_Iron_CargoHauling_Multi3ToSingle'

const TS = '<2026-11-26T05:42:09.676Z> [Notice] '
const marker = (kind: 'pickup' | 'dropoff', n: number, z: number, contract = MULTI): string =>
  `${TS}<CLocalMissionPhaseMarker::CreateMarker> Creating objective marker: missionId [${MID}], generator name [RedWind_Hauling], contract [${contract}], contractDefinitionId[f1cd853d-e7ba-4b92-a90e-ab54693d9d56], objectiveId [${kind}_80e0563c-21d0-4a64-917f-1a6546226b55_${n}], markerEntityId [${9000 + n}], zoneHostId [201328369363], position [x: 1.000000, y: 2.000000, z: ${z.toFixed(6)}] [Team_MissionFeatures][Missions]`
const accepted = `${TS}<SHUDEvent_OnNotification> Added notification "Contract Accepted:  Pyro Run > Ruin Station | Senior - L <EM4>[200–4,000 Rep]</EM4>: " [0] to queue. New queue size: 1, MissionId: [${MID}], ObjectiveId: [] [Team_CoreGameplayFeatures][Missions][Comms]`
const objective = `${TS}<SHUDEvent_OnNotification> Added notification "New Objective: Deliver 0/300 SCU of Iron to Ruin Station: " [1] to queue. New queue size: 2, MissionId: [${MID}], ObjectiveId: [dropoff_80e0563c-21d0-4a64-917f-1a6546226b55_0] [Team_CoreGameplayFeatures][Missions][Comms]`
const pickupLines = (names: string[]): string[] => names.map((n, i) => marker('pickup', i, zOf(n)))
const dropoff = marker('dropoff', 0, zOf('Ruin Station'))

function apply(state: AppState, cmd: Command): AppState {
  const r = applyCommand(state, cmd, ref, NOW)
  if (!r.ok) throw new Error(r.error)
  return r.state
}

/** replays lines through one log context (markers accumulate) and the reducer, as the store does */
const ingest = (state: AppState, lines: string[], ctx: LogContext = createLogContext()): AppState =>
  linesToCommands(lines, ctx).reduce(apply, state)
const objectiveOf = (s: AppState) => s.contracts[MID]!.objectives[0]!

describe('log markers become pickup legs', () => {
  const full = [...pickupLines(PICKUPS), dropoff, accepted, objective]

  it('gives a three-pickup contract three located legs with unknown amounts', () => {
    const o = objectiveOf(ingest(emptyState(), full))
    expect(o.pickups).toEqual(
      PICKUPS.map((name, i) => ({ id: `${OID}~p${i}`, location: locId(name), rawLocation: null, scu: null, source: 'log' }))
    )
    expect(legAmounts(o).map((a) => [a.scu, a.kind])).toEqual([[100, 'estimated'], [100, 'estimated'], [100, 'estimated']])
  })

  it('stamps log provenance on each located leg', () => {
    const s = ingest(emptyState(), full)
    for (let i = 0; i < 3; i++) {
      expect(s.contracts[MID]!.provenance[`objectives.${OID}.pickups.${OID}~p${i}.location`]).toEqual({ origin: 'log', at: NOW })
    }
  })

  it('markers that arrive after the objective line give the same legs', () => {
    const ctx = createLogContext()
    let s = ingest(emptyState(), [dropoff, accepted, objective], ctx)
    expect(objectiveOf(s).pickups).toHaveLength(1)
    s = ingest(s, [...pickupLines(PICKUPS), dropoff, objective], ctx)
    // the first leg was made from the title text before the markers, so it keeps that raw text
    const direct = objectiveOf(ingest(emptyState(), full)).pickups
    expect(objectiveOf(s).pickups).toEqual([{ ...direct[0]!, rawLocation: 'Pyro Run' }, ...direct.slice(1)])
  })

  it('a single leg that gets more markers becomes multi: its amount turns unknown', () => {
    const ctx = createLogContext()
    const s = ingest(emptyState(), [dropoff, accepted, objective], ctx)
    expect(objectiveOf(s).pickups[0]).toMatchObject({ id: `${OID}~p0`, source: 'single', scu: 300 })
    const after = ingest(s, [...pickupLines(PICKUPS), dropoff, objective], ctx)
    expect(objectiveOf(after).pickups.map((l) => [l.id, l.scu, l.source])).toEqual([
      [`${OID}~p0`, null, 'log'],
      [`${OID}~p1`, null, 'log'],
      [`${OID}~p2`, null, 'log']
    ])
  })

  it('keeps the amount of a first leg the owner entered or cargo came from', () => {
    const owned: Command = { type: 'leg.setScu', origin: 'user', objectiveId: OID, legId: `${OID}~p0`, scu: 120 }
    const collected: Command = { type: 'cargo.pickedUp', origin: 'user', objectiveId: OID, scu: 120 }
    for (const [cmd, kept] of [[owned, 120], [collected, 300]] as const) {
      const ctx = createLogContext()
      const s = ingest(apply(ingest(emptyState(), [dropoff, accepted, objective], ctx), cmd), [...pickupLines(PICKUPS), dropoff, objective], ctx)
      expect(objectiveOf(s).pickups.map((l) => l.scu)).toEqual([kept, null, null])
    }
  })

  it('a resync adds nothing: still three legs, state unchanged', () => {
    const ctx = createLogContext()
    const once = ingest(emptyState(), full, ctx)
    const twice = ingest(once, full, ctx)
    expect(ingest(twice, full)).toEqual(once)
    expect(objectiveOf(twice).pickups).toHaveLength(3)
  })

  it('keeps a location the owner set and raises a conflict when a resync disagrees', () => {
    const once = ingest(emptyState(), full)
    const legId = `${OID}~p1`
    const set = apply(once, { type: 'leg.setLocation', origin: 'user', objectiveId: OID, legId, location: locId('Gaslight') })
    const again = ingest(set, full)
    expect(objectiveOf(again).pickups[1]!.location).toBe(locId('Gaslight'))
    expect(again.contracts[MID]!.conflicts).toMatchObject([
      { path: `objectives.${OID}.pickups.${legId}.location`, current: locId('Gaslight'), incoming: locId('Ashland'), origin: 'log' }
    ])
    expect(objectiveOf(ingest(again, full)).pickups).toHaveLength(3)
  })

  it('two markers at one location still make two legs', () => {
    const s = ingest(emptyState(), [...pickupLines(['Ashland', 'Ashland']), dropoff, accepted, objective])
    expect(objectiveOf(s).pickups.map((l) => [l.id, l.location])).toEqual([
      [`${OID}~p0`, locId('Ashland')],
      [`${OID}~p1`, locId('Ashland')]
    ])
  })

  it('leaves a marker that matches no single location unlocated, without raw text', () => {
    const lines = [marker('pickup', 0, zOf('Ashland')), marker('pickup', 1, zOf('Ashland') + 5000), dropoff, accepted, objective]
    const legs = objectiveOf(ingest(emptyState(), lines)).pickups
    expect(legs.map((l) => [l.location, l.rawLocation])).toEqual([[locId('Ashland'), null], [null, null]])
  })

  it('numbers legs by marker index, so a missing slot never renumbers the rest', () => {
    const lines = [marker('pickup', 0, zOf('Ashland')), marker('pickup', 2, zOf('Fallow Field')), dropoff, accepted, objective]
    expect(objectiveOf(ingest(emptyState(), lines)).pickups.map((l) => l.id)).toEqual([`${OID}~p0`, `${OID}~p2`])
  })

  it('a one-pickup contract keeps one single leg carrying the total', () => {
    const atob = 'RedWind_Pyro_Iron_CargoHauling_AtoB'
    const lines = [marker('pickup', 0, zOf('Gaslight'), atob), marker('dropoff', 0, zOf('Ruin Station'), atob), accepted, objective]
    expect(objectiveOf(ingest(emptyState(), lines)).pickups).toEqual([
      { id: `${OID}~p0`, location: locId('Gaslight'), rawLocation: 'Pyro Run', scu: 300, source: 'single' }
    ])
  })

  it('rejects a pickupLegs list that repeats an index', () => {
    const r = applyCommand(
      ingest(emptyState(), [accepted]),
      { type: 'objective.added', origin: 'log', contractId: MID, commodity: 'Iron', scuTotal: 300, rawDestination: 'Ruin Station', pickupLegs: [{ index: 1, pos: null }, { index: 1, pos: null }] },
      ref,
      NOW
    )
    expect(r.ok).toBe(false)
  })
})

describe('pickupMarkers', () => {
  const entry = (contractName: string, indices: number[]): MarkerEntry => ({
    generator: 'RedWind_Hauling',
    contractName,
    dropoffs: [],
    pickups: indices.map((index) => ({ index, x: 0, y: 0, z: index }))
  })

  it('lists every marker of several, by index', () => {
    expect(pickupMarkers(entry('X_Multi3ToSingle', [2, 0, 1])).map((m) => m.index)).toEqual([0, 1, 2])
  })

  it('lists a lone marker only for a one-pickup shape', () => {
    expect(pickupMarkers(entry('X_AtoB', [0])).map((m) => m.index)).toEqual([0])
    expect(pickupMarkers(entry('X_Multi3ToSingle', [0]))).toEqual([])
    expect(pickupMarkers(entry('X_Intro', [0]))).toEqual([])
  })
})

describe('the fixture logs', () => {
  const FIXTURES = ['run-01.log', 'run-02.log', 'run-03.log', 'run-04.log', 'run-05.log', 'run-06.log', 'run-07.log', 'run-08.log', 'run-09.log']

  it('give a one-pickup objective one single leg, and a many-pickup one a log leg per marker', () => {
    let singles = 0
    let multis = 0
    for (const f of FIXTURES) {
      const ctx = createLogContext()
      const lines = readFileSync(resolve(__dirname, '../../fixtures/logs', f), 'utf8').split(/\r?\n/).filter(Boolean)
      const state = linesToCommands(lines, ctx).reduce((s, cmd) => {
        const r = applyCommand(s, cmd, ref, NOW)
        return r.ok ? r.state : s
      }, emptyState())
      for (const c of Object.values(state.contracts)) {
        for (const o of c.objectives) {
          const markers = ctx.markers.get(c.id)
          const expected = markers ? pickupMarkers(markers).length : 0
          if (expected > 1) {
            multis++
            expect(o.pickups.map((l) => l.source)).toEqual(Array(expected).fill('log'))
          } else {
            singles++
            expect(o.pickups).toHaveLength(1)
            expect(o.pickups[0]).toMatchObject({ source: 'single', scu: o.scuTotal })
          }
        }
      }
    }
    expect(singles).toBeGreaterThan(10)
    expect(multis).toBeGreaterThan(3)
  })
})

describe('owner removals and late markers', () => {
  const full = [...pickupLines(PICKUPS), dropoff, accepted, objective]
  const remove = (legId: string): Command => ({ type: 'leg.remove', origin: 'user', objectiveId: OID, legId })

  it('a removed leg stays removed after a resync', () => {
    const removed = apply(ingest(emptyState(), full), remove(`${OID}~p1`))
    expect(objectiveOf(removed).pickups.map((l) => l.id)).toEqual([`${OID}~p0`, `${OID}~p2`])
    const again = ingest(ingest(removed, full), full)
    expect(objectiveOf(again).pickups.map((l) => l.id)).toEqual([`${OID}~p0`, `${OID}~p2`])
  })

  it('the removal survives a restart', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'bca-removed-'))
    try {
      const file = join(dir, 'state.json')
      await saveState(file, apply(ingest(emptyState(), full), remove(`${OID}~p1`)))
      expect(objectiveOf(ingest(loadState(file), full)).pickups).toHaveLength(2)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('undo of the removal brings the leg back, and a resync keeps it once', () => {
    const store = new Store(emptyState(), ref, DEFAULT_COSTS, () => NOW)
    store.dispatchSettled(linesToCommands(full, createLogContext()))
    expect(store.dispatch(remove(`${OID}~p1`)).ok).toBe(true)
    expect(objectiveOf(store.state).pickups).toHaveLength(2)
    expect(store.undo()).toBe(true)
    expect(objectiveOf(store.state).pickups.map((l) => l.id)).toContain(`${OID}~p1`)
    expect(objectiveOf(store.state).removedLegs ?? []).toEqual([])
    store.dispatchSettled(linesToCommands(full, createLogContext()))
    expect(objectiveOf(store.state).pickups).toHaveLength(3)
  })

  it('markers parsed after the objective line add their legs as they arrive, without a resync', () => {
    const ctx = createLogContext()
    const store = new Store(emptyState(), ref, DEFAULT_COSTS, () => NOW)
    const feed = (lines: string[]): void => void store.dispatchSettled(linesToCommands(lines, ctx))
    feed([dropoff, accepted, objective])
    expect(objectiveOf(store.state).pickups).toHaveLength(1)
    feed([marker('pickup', 0, zOf(PICKUPS[0]!))])
    feed([marker('pickup', 1, zOf(PICKUPS[1]!))])
    expect(objectiveOf(store.state).pickups.map((l) => [l.id, l.location])).toEqual([
      [`${OID}~p0`, locId(PICKUPS[0]!)],
      [`${OID}~p1`, locId(PICKUPS[1]!)]
    ])
    feed([marker('pickup', 2, zOf(PICKUPS[2]!))])
    expect(objectiveOf(store.state).pickups).toHaveLength(3)
    expect(objectiveOf(store.state).pickups.map((l) => l.scu)).toEqual([null, null, null])
  })

  it('a user-set single pickup that a marker disagrees with keeps its value and raises one conflict', () => {
    const atob = 'RedWind_Pyro_Iron_CargoHauling_AtoB'
    const lines = [marker('pickup', 0, zOf('Gaslight'), atob), marker('dropoff', 0, zOf('Ruin Station'), atob), accepted, objective]
    const once = ingest(emptyState(), lines)
    const legId = `${OID}~p0`
    const set = apply(once, { type: 'leg.setLocation', origin: 'user', objectiveId: OID, legId, location: locId('Ashland') })
    const again = ingest(ingest(set, lines), lines)
    expect(objectiveOf(again).pickups[0]!.location).toBe(locId('Ashland'))
    expect(again.contracts[MID]!.conflicts).toMatchObject([
      { path: `objectives.${OID}.pickups.${legId}.location`, current: locId('Ashland'), incoming: locId('Gaslight') }
    ])
  })
})
