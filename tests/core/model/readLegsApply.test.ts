import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { loadReferenceData } from '@core/data/load'
import { applyCommand, type Command } from '@core/model/commands'
import { emptyState, type AppState, type PickupLeg } from '@core/model/types'
import { planLegs, type ProposedLeg } from '../../../src/client/components/readLegs'

// the review must show what the reducer will do: rows are checked against the state APPLY leaves
const ref = loadReferenceData(resolve(__dirname, '../../../data/reference'))
const NOW = '2026-11-26T10:00:00.000Z'
const locId = (name: string): string => ref.locations.find((l) => l.name === name)!.id
const tressler = locId('Port Tressler')
const everus = locId('Everus Harbor')
const ruin = locId('Ruin Station')

function run(state: AppState, cmd: Command): AppState {
  const r = applyCommand(state, cmd, ref, NOW)
  if (!r.ok) throw new Error(`${cmd.type} rejected: ${r.error}`)
  return r.state
}

/** Iron 40 to Ruin Station from the log: one `single` leg at Port Tressler carrying the whole 40 */
function logSingle(): AppState {
  const s = run(emptyState(), { type: 'contract.accepted', origin: 'log', id: 'c1', title: 'Haul', acceptedAt: NOW, rawPickup: 'Port Tressler' })
  return run(s, { type: 'objective.added', origin: 'log', contractId: 'c1', commodity: 'Iron', scuTotal: 40, rawDestination: 'Ruin Station' })
}
const objectiveOf = (s: AppState) => s.contracts.c1!.objectives[0]!
const target = (s: AppState) => ({ contract: s.contracts.c1!, objective: objectiveOf(s), collected: s.collected })
const pk = (location: string, scu: number | null = null): ProposedLeg => ({ location, rawLocation: location, scu, uncertain: false })
const legAt = (s: AppState, location: string): PickupLeg => objectiveOf(s).pickups.find((l) => l.location === location)!

describe('planLegs on a single-pickup objective that gets more pickups (MP-R1)', () => {
  it('nothing collected yet: the single leg loses its whole-total amount, so the screen amount fills it', () => {
    const s = logSingle()
    expect(objectiveOf(s).pickups).toMatchObject([{ location: tressler, scu: 40, source: 'single' }])
    const { rows, commands } = planLegs(target(s), 40, [pk(tressler, 10), pk(everus), pk(ruin)])
    expect(rows.map((r) => [r.kind, r.scu, r.over])).toEqual([
      ['known', 10, null],
      ['new', null, null],
      ['new', null, null]
    ])
    expect(rows[0]!.disagrees).toBe(false)
    const after = commands.reduce(run, s)
    expect(legAt(after, tressler).scu).toBe(10)
    expect(legAt(after, everus).scu).toBeNull()
    expect(legAt(after, ruin).scu).toBeNull()
  })

  it('nothing collected and no amount on screen: the row shows the amount becomes unknown, WAS the total', () => {
    const s = logSingle()
    const { rows, commands } = planLegs(target(s), 40, [pk(tressler), pk(everus)])
    expect(rows[0]).toMatchObject({ kind: 'known', scu: null, was: 40 })
    const after = commands.reduce(run, s)
    expect(legAt(after, tressler).scu).toBeNull()
  })

  it('cargo already collected there: the leg keeps the total, and an amount that would pass it is shown, not sent', () => {
    let s = logSingle()
    s = run(s, { type: 'cargo.pickedUp', origin: 'user', objectiveId: 'c1:0', scu: 8 })
    expect(s.collected[objectiveOf(s).pickups[0]!.id]).toBe(8)
    const { rows, commands } = planLegs(target(s), 40, [pk(tressler), pk(everus, 30)])
    expect(rows[0]).toMatchObject({ kind: 'known', scu: 40, was: null, over: null })
    expect(rows[1]).toMatchObject({ kind: 'new', scu: null, over: '30 SCU NOT SET — MORE THAN THE CONTRACT TOTAL (40 SCU)' })
    expect(commands).toEqual([{ type: 'leg.add', origin: 'user', objectiveId: 'c1:0', location: everus }])
    const after = commands.reduce(run, s)
    expect(legAt(after, tressler).scu).toBe(40)
    expect(legAt(after, everus).scu).toBeNull()
  })

  it('a new total in the same read: a kept single leg carries the new total, as field.edit leaves it', () => {
    let s = logSingle()
    s = run(s, { type: 'cargo.pickedUp', origin: 'user', objectiveId: 'c1:0', scu: 8 })
    const edit: Command = { type: 'field.edit', origin: 'user', contractId: 'c1', objectiveId: 'c1:0', field: 'scuTotal', value: 48 }
    const { rows, commands } = planLegs(target(s), 48, [pk(tressler), pk(everus, 8)])
    expect(rows[0]).toMatchObject({ kind: 'known', scu: 48 })
    expect(rows[1]!.over).toBe('8 SCU NOT SET — MORE THAN THE CONTRACT TOTAL (48 SCU)')
    const after = [edit, ...commands].reduce(run, s)
    expect(legAt(after, tressler).scu).toBe(48)
  })

  it('an amount the owner entered on the single leg is kept', () => {
    let s = logSingle()
    s = run(s, { type: 'leg.setScu', origin: 'user', objectiveId: 'c1:0', legId: objectiveOf(s).pickups[0]!.id, scu: 25 })
    const { rows, commands } = planLegs(target(s), 40, [pk(tressler, 30), pk(everus, 15)])
    expect(rows.map((r) => [r.scu, r.disagrees, r.over])).toEqual([
      [25, true, null],
      [15, false, null]
    ])
    const after = commands.reduce(run, s)
    expect(legAt(after, tressler).scu).toBe(25)
    expect(legAt(after, everus).scu).toBe(15)
  })
})
