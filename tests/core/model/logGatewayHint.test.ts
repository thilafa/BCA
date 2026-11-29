// A log contract's places that several locations share ("Stanton Gateway") take the contract's system.
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { isLocationPlaceholder } from '@core/reader/normalize'
import { loadReferenceData } from '@core/data/load'
import { applyCommand, type Command } from '@core/model/commands'
import { emptyState, type AppState } from '@core/model/types'

const ref = loadReferenceData(resolve(__dirname, '../../../data/reference'))
const NOW = '2026-11-29T02:00:00.000Z'
const gw = (system: string): string => ref.locations.find((l) => l.name.startsWith('Stanton Gateway') && l.system === system)!.id
const PYRO_GW = gw('pyro')
const NYX_GW = gw('nyx')
const run = (state: AppState, ...cmds: Command[]): AppState =>
  cmds.reduce((s, c) => {
    const r = applyCommand(s, c, ref, NOW)
    if (!r.ok) throw new Error(r.error)
    return r.state
  }, state)

const accept = (rawPickup: string | null): Command => ({ type: 'contract.accepted', origin: 'log', id: 'C1', title: 'T', acceptedAt: NOW, rawPickup })
const add = (rawDestination: string, commodity = 'Iron'): Command => ({ type: 'objective.added', origin: 'log', contractId: 'C1', commodity, scuTotal: 8, rawDestination })
const dest = (s: AppState, i = 0): string | null => s.contracts.C1!.objectives[i]!.destination

describe('log contract places by the contract system', () => {
  it('a Pyro pickup resolves the shared "Stanton Gateway" to the Pyro one', () => {
    expect(dest(run(emptyState(), accept('Starlight Service Station'), add('Stanton Gateway')))).toBe(PYRO_GW)
  })

  it('pickup marker positions fix the system too (Starlight Service Station and Rats Nest)', () => {
    const posAt = (name: string) => ({ x: 1, y: 2, z: ref.locations.find((l) => l.name === name)!.pos!.z })
    const s = run(emptyState(), accept("Starlight Service Station, Rat's Nest"), {
      ...add('Stanton Gateway'),
      pickupLegs: [{ index: 0, pos: posAt('Starlight Service Station') }, { index: 1, pos: posAt("Rat's Nest") }]
    } as Command)
    expect(dest(s)).toBe(PYRO_GW)
    // the same objective seen again by a replay changes nothing
    expect(dest(run(s, { ...add('Stanton Gateway') } as Command))).toBe(PYRO_GW)
  })

  it('a Nyx pickup resolves it to the Nyx one', () => {
    const nyx = ref.locations.find((l) => l.system === 'nyx' && !l.name.includes('Gateway'))!
    expect(dest(run(emptyState(), accept(nyx.name), add('Stanton Gateway')))).toBe(NYX_GW)
  })

  it('stays unmatched when no system is known', () => {
    expect(dest(run(emptyState(), accept(null), add('Stanton Gateway')))).toBeNull()
  })

  it('the destination of an earlier objective follows once a later one fixes the system', () => {
    const s = run(emptyState(), accept(null), add('Stanton Gateway', 'Iron'), add("Rat's Nest", 'Gold'))
    expect(dest(s, 1)).toBe(ref.locations.find((l) => l.name === "Rat's Nest")!.id)
    expect(dest(s, 0)).toBe(PYRO_GW)
  })

  it('an ambiguous pickup text takes the system of the destination', () => {
    // "Stanton Gateway" as the pickup text of a contract that drops at a Pyro place
    const s = run(emptyState(), accept('Stanton Gateway'), add("Rat's Nest"))
    expect(s.contracts.C1!.objectives[0]!.pickups[0]!.location).toBe(PYRO_GW)
  })

  it('the numbered game placeholder "Location1name" matches no place', () => {
    expect(isLocationPlaceholder('Location1name')).toBe(true)
    expect(dest(run(emptyState(), accept('Starlight Service Station'), add('Location1name')))).toBeNull()
  })
})
