// Shared by the golden full-cycle test and the seeded fuzzer: drives the real reducer, the real plan
// and the real STOP COMPLETE batch, and checks the box-identity invariants after every operation.
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { expect } from 'vitest'
import { loadReferenceData } from '@core/data/load'
import { isSupported } from '@core/hold/support'
import type { BoxPlacement } from '@core/hold/types'
import { applyCommand, type Command } from '@core/model/commands'
import { baysOf } from '@core/model/placement'
import type { AppState } from '@core/model/types'
import { buildPlan, type PlanView } from '@core/plan/buildPlan'
import { DEFAULT_COSTS } from '@core/plan/travel'
import { allChecked, stopCompleteCommands, type StopChecks } from '../../../src/client/components/hold/holdModel'
import { loadState, saveState } from '../../../src/main/persistence'

export const ref = loadReferenceData(resolve(__dirname, '../../../data/reference'))
export const NOW = '2026-11-26T10:00:00.000Z'
export const SHIPS = ['Crusader C2 Hercules Starlifter', 'Gatac Railen', 'MISC Hull B', 'MISC Hull C', 'Drake Ironclad'] as const

export const locId = (name: string): string => ref.locations.find((l) => l.name === name)!.id

export const spotKey = (p: BoxPlacement): string => `${p.bayId}:${p.x},${p.y},${p.z}:${p.w}x${p.l}x${p.h}`

const objectiveOf = (boxId: string): string => boxId.slice(0, boxId.lastIndexOf('#'))
const volume = (p: BoxPlacement): number => p.w * p.l * p.h

/** a multiset of sizes is contained in another */
function within(small: number[], big: number[]): boolean {
  const left = [...big]
  for (const s of small) {
    const i = left.indexOf(s)
    if (i < 0) return false
    left.splice(i, 1)
  }
  return true
}

export class Cycle {
  state: AppState
  readonly log: string[] = []

  constructor(state: AppState) {
    this.state = state
  }

  plan(): PlanView {
    return buildPlan(this.state, ref, DEFAULT_COSTS)
  }

  private trail(): string {
    return `\n${this.log.join('\n')}`
  }

  /** every confirmed spot rests on the floor or on confirmed boxes at least its size, after every command */
  private checkSupported(label: string, state: AppState, cmd: string): void {
    const now = Object.values(state.boxPlacements)
    const bays = baysOf(state, ref)
    for (const q of now) {
      const bay = bays.find((b) => b.id === q.bayId)
      if (bay) expect(isSupported(bay, q, now), `${label}: ${q.boxId} confirmed floating at ${spotKey(q)} after ${cmd}${this.trail()}`).toBe(true)
    }
  }

  /** applies commands in order; any rejection fails the run with the step that caused it */
  apply(label: string, cmds: Command[]): void {
    let s = this.state
    cmds.forEach((c, i) => {
      const r = applyCommand(s, c, ref, NOW)
      if (!r.ok) throw new Error(`${label}: command #${i} ${c.type} rejected: ${r.error}\n${this.log.join('\n')}`)
      this.checkSupported(label, r.state, c.type)
      s = r.state
    })
    this.log.push(label)
    this.state = s
  }

  /**
   * An ordinary operation: confirmed spots never move, and none is lost unless its objective's
   * aboard boxes changed. `guessed`: the operation removes aboard cargo without naming the boxes
   * (a log delivery, ADJUST ABOARD lower), so which spots go is the reducer's pull-order guess.
   */
  op(label: string, cmds: Command[], opts: { guessed?: boolean } = {}): void {
    const before = this.state
    this.apply(label, cmds)
    const all = new Set(Object.keys(before.boxPlacements))
    this.checkSpots(label, before, opts.guessed ? all : new Set(), new Set())
    this.check(label)
  }

  /**
   * STOP COMPLETE on the next stop, ticks edited by `edit` (default: everything as planned). Checks
   * that the batch is accepted, the boxes not pulled keep their confirmed spots and new spots are
   * only this stop's planned ones.
   */
  completeStop(label: string, edit?: (checks: StopChecks, plan: PlanView) => StopChecks): void {
    const p = this.plan()
    const step = p.hold.steps[0]
    const stop = p.stops[0]
    if (!step || !stop) throw new Error(`${label}: no stop to complete`)
    const checks = edit ? edit(allChecked(step), p) : allChecked(step)
    const before = this.state
    this.apply(label, stopCompleteCommands(step, stop, checks, stop.locationId, { state: before, hold: p.hold }))
    const planned = new Set([...p.hold.initial.placements, ...step.placements].map(spotKey))
    this.checkSpots(label, before, new Set(checks.unload), planned)
    this.check(label)
  }

  /** completes stops as planned until the route is empty; the route must finish */
  finish(label: string): void {
    for (let i = 0; i < 80; i++) {
      if (this.plan().stops.length === 0) break
      this.completeStop(`${label} ${i}`)
    }
    const p = this.plan()
    expect(p.stops, `${label}: route did not finish\n${this.log.join('\n')}`).toEqual([])
    expect(p.unfittable).toEqual([])
    for (const c of Object.values(this.state.contracts)) {
      if (c.status !== 'active') continue
      for (const o of c.objectives) {
        expect(this.state.delivered[o.id] ?? 0, `${label}: ${o.id} not delivered`).toBe(o.scuTotal)
        expect(this.state.aboard[o.id] ?? 0).toBe(0)
      }
    }
    expect(this.state.boxPlacements).toEqual({})
  }

  /** saves and loads the state through the real state file (an app restart) */
  async restart(label: string): Promise<void> {
    const dir = mkdtempSync(join(tmpdir(), 'bca-cycle-'))
    try {
      const file = join(dir, 'state.json')
      const before = this.state
      await saveState(file, before)
      this.state = loadState(file)
      expect(this.state).toEqual(before)
      this.log.push(label)
      this.check(label)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  }

  /**
   * Spots after an operation: every confirmed spot was confirmed before or is one of `fresh`
   * (planned spots this operation may confirm); a spot confirmed before is lost only when its box
   * left (`pulled`), its objective's aboard boxes no longer include its size, or a box it rested on
   * left or lost its confirmation.
   */
  checkSpots(label: string, before: AppState, pulled: Set<string>, fresh: Set<string>): void {
    const was = new Set(Object.values(before.boxPlacements).map(spotKey))
    const now = Object.values(this.state.boxPlacements)
    for (const p of now) {
      expect(was.has(spotKey(p)) || fresh.has(spotKey(p)), `${label}: ${p.boxId} appeared at ${spotKey(p)}\n${this.log.join('\n')}`).toBe(true)
    }
    const kept = new Set(now.map(spotKey))
    const p = this.plan()
    const aboardSizes = new Map<string, number[]>()
    for (const b of p.hold.boxes) {
      if (!aboardIds(p).has(b.id)) continue
      aboardSizes.set(b.objectiveId, [...(aboardSizes.get(b.objectiveId) ?? []), b.size])
    }
    const byObjective = new Map<string, BoxPlacement[]>()
    for (const q of Object.values(before.boxPlacements)) {
      if (pulled.has(q.boxId)) continue
      const o = objectiveOf(q.boxId)
      byObjective.set(o, [...(byObjective.get(o) ?? []), q])
    }
    for (const [o, stay] of byObjective) {
      if (!within(stay.map(volume), aboardSizes.get(o) ?? [])) continue
      for (const q of stay) {
        // a spot may go when a box it rested on left or lost its confirmation (the support fixpoint)
        const bay = baysOf(this.state, ref).find((b) => b.id === q.bayId)
        const survivors = Object.values(before.boxPlacements).filter((o) => kept.has(spotKey(o)) && o.boxId !== q.boxId)
        if (!kept.has(spotKey(q)) && bay && !isSupported(bay, q, survivors)) continue
        expect(kept.has(spotKey(q)), `${label}: ${q.boxId} lost its spot ${spotKey(q)}\n${this.log.join('\n')}`).toBe(true)
      }
    }
  }

  /** the plan agrees with the counts: no phantom or missing boxes, no stale placements, no empty stop */
  check(label: string): void {
    const p = this.plan()
    const trail = `\n${this.log.join('\n')}`
    expect(p.hold.warnings.filter((w) => w.includes('NO LONGER VALID') || w.includes('BOUNDARY')), label + trail).toEqual([])
    const ids = aboardIds(p)
    const sizeOf = new Map(p.hold.boxes.map((b) => [b.id, b]))
    const aboard = new Map<string, number>()
    for (const id of ids) {
      const b = sizeOf.get(id)
      expect(b, `${label}: aboard box ${id} not listed${trail}`).toBeDefined()
      aboard.set(b!.objectiveId, (aboard.get(b!.objectiveId) ?? 0) + b!.size)
    }
    for (const [o, scu] of Object.entries(this.state.aboard)) {
      if (scu === 0 || !p.hold.boxSizes[o]) continue
      expect(aboard.get(o) ?? 0, `${label}: ${o} hold boxes aboard vs aboard SCU${trail}`).toBe(scu)
    }
    for (const [o, scu] of aboard) expect(this.state.aboard[o] ?? 0, `${label}: phantom boxes of ${o}${trail}`).toBe(scu)
    // every confirmed placement is fixed in the view
    expect(p.hold.current.map((q) => q.boxId).sort(), label + trail).toEqual(
      Object.keys(this.state.boxPlacements).filter((id) => p.hold.boxSizes[objectiveOf(id)]).sort()
    )
    p.stops.forEach((stop, i) => {
      const step = p.hold.steps[i]!
      if (stop.picks.length > 0) expect(step.load.length, `${label}: stop ${i} picks with an empty LOAD HERE${trail}`).toBeGreaterThan(0)
      if (stop.drops.length > 0) expect(step.unload.length, `${label}: stop ${i} drops with an empty UNLOAD HERE${trail}`).toBeGreaterThan(0)
      const loadScu = step.load.reduce((a, id) => a + sizeOf.get(id)!.size, 0)
      const unloadScu = step.unload.reduce((a, u) => a + sizeOf.get(u.boxId)!.size, 0)
      expect(loadScu, `${label}: stop ${i} LOAD HERE vs picks${trail}`).toBe(stop.picks.reduce((a, l) => a + l.scu, 0))
      expect(unloadScu, `${label}: stop ${i} UNLOAD HERE vs drops${trail}`).toBe(stop.drops.reduce((a, l) => a + l.scu, 0))
    })
  }
}

/** box ids aboard now, as the hold view shows them before the first stop (on the grid, off it or unplaced) */
export function aboardIds(p: PlanView): Set<string> {
  return new Set([...p.hold.initial.placements, ...p.hold.initial.offGrid].map((q) => q.boxId).concat(p.hold.initial.unplaced))
}

/** a deterministic pseudo-random source (mulberry32) */
export function rng(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export const accept = (cmds: Command[], id: string, at: string, pickup: string, objectives: [string, number, string][], maxBox: number | null = null): void => {
  cmds.push({ type: 'contract.accepted', origin: 'log', id, title: id, acceptedAt: at, rawPickup: pickup })
  for (const [commodity, scu, dest] of objectives) {
    cmds.push({ type: 'objective.added', origin: 'log', contractId: id, commodity, scuTotal: scu, rawDestination: dest })
  }
  if (maxBox !== null) cmds.push({ type: 'field.edit', origin: 'user', contractId: id, objectiveId: null, field: 'maxBoxSize', value: maxBox })
}
