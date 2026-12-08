import { describe, expect, it } from 'vitest'
import type { AppState, Contract } from '@core/model/types'
import type { ReadResult } from '@core/reader/types'
import { planAutoApply } from '../../src/client/components/autoApply'
import { checkReadTarget, readChoice } from '../../src/client/components/readModel'
import { bcaApi, contract, LOCATIONS } from './bcaFixtures'
import { read } from './readFixtures'

// Bug 1 (2026-12-08): two contracts with NO OBJECTIVES PARSED banners; CAPTURE pressed on A's banner while the game
// showed B. The read (B's title) was applied to A: A got B's objectives and B stayed empty.

const AT = '2026-12-08T12:00:00.000Z'
const locations = new Map(LOCATIONS.map((l) => [l.id, l]))
const stateWith = (...cs: Contract[]): AppState => ({ ...bcaApi().state!, contracts: Object.fromEntries(cs.map((c) => [c.id, c])) })

/** two contracts the log gave no objectives */
const A = contract({ id: 'A-1', title: 'Fragile Freight Run', reward: null, maxBoxSize: null, objectives: [], rawPickup: null })
const B = contract({ id: 'B-1', title: 'Bulk Haul For Hire', reward: null, maxBoxSize: null, objectives: [], rawPickup: null })
const STATE = stateWith(A, B)

/** a clean read of the screen, CAPTURE pressed on `target`'s banner; the server set matchedContractId to the target */
const targeted = (title: string, target = 'A-1'): ReadResult =>
  read({ id: 'R9', matchedContractId: target, target: { contractId: target, mode: 'apply' }, fields: { ...read().fields, title } })

describe("a targeted CAPTURE whose read is another contract's", () => {
  it('the two-banner scenario: the read of B, captured on A, is applied to B, never to A', () => {
    const p = planAutoApply(targeted('Bulk Haul For Hire'), STATE, locations, AT)
    expect(p).toMatchObject({ ok: true, kind: 'updated', contractId: 'B-1', title: 'Bulk Haul For Hire', redirectedFrom: 'A-1' })
    expect(p.ok && p.commands.every((c) => !('contractId' in c) || c.contractId === 'B-1')).toBe(true)
    expect(p.ok && p.commands.some((c) => c.type === 'objective.added')).toBe(true)
  })

  it("its review goes to B as well (a read that is not clean)", () => {
    const unsure = read({ ...targeted('Bulk Haul For Hire'), fields: { ...read().fields, title: 'Bulk Haul For Hire', uncertain: ['reward'] } })
    expect(planAutoApply(unsure, STATE, locations, AT)).toEqual({ ok: false, reason: 'uncertain' })
    expect(readChoice(unsure, STATE)).toEqual({ kind: 'contract', id: 'B-1' })
  })

  it("a read with the target's own title (its rank suffix aside) behaves as before", () => {
    expect(checkReadTarget(targeted('Fragile Freight Run'), STATE)).toEqual({ kind: 'target' })
    expect(planAutoApply(targeted('Fragile Freight Run'), STATE, locations, AT)).toMatchObject({ ok: true, contractId: 'A-1' })
    expect(planAutoApply(targeted('Fragile Freight Run'), STATE, locations, AT)).not.toHaveProperty('redirectedFrom')
    expect(readChoice(targeted('Fragile Freight Run'), STATE)).toEqual({ kind: 'contract', id: 'A-1' })
  })

  it("a misread of the target's title is still the target's; a misread of another's is that one's review", () => {
    expect(checkReadTarget(targeted('Fragile Freigt Rnu'), STATE)).toEqual({ kind: 'target' })
    expect(planAutoApply(targeted('Fragile Freigt Rnu'), STATE, locations, AT)).toMatchObject({ ok: true, contractId: 'A-1' })
    expect(checkReadTarget(targeted('Bulk Haul For Hre'), STATE)).toEqual({ kind: 'other', id: 'B-1', near: true })
    // an untargeted read never matches on a near title, so it is not auto-applied: B's review
    expect(planAutoApply(targeted('Bulk Haul For Hre'), STATE, locations, AT)).toMatchObject({ ok: false })
    expect(readChoice(targeted('Bulk Haul For Hre'), STATE)).toEqual({ kind: 'contract', id: 'B-1' })
  })

  it("a read whose title is neither the target's nor any contract's opens the target's review", () => {
    const r = targeted('Something Else Entirely')
    expect(checkReadTarget(r, STATE)).toEqual({ kind: 'unmatched' })
    expect(planAutoApply(r, STATE, locations, AT)).toEqual({ ok: false, reason: 'mismatch' })
    expect(readChoice(r, STATE)).toEqual({ kind: 'contract', id: 'A-1' })
  })

  it('a read whose title several other contracts have is for the owner to pick', () => {
    const B2 = { ...B, id: 'B-2' }
    const s = stateWith(A, B, B2)
    expect(planAutoApply(targeted('Bulk Haul For Hire'), s, locations, AT)).toEqual({ ok: false, reason: 'ambiguous' })
    expect(readChoice(targeted('Bulk Haul For Hire'), s)).toEqual({ kind: 'pick', candidates: ['B-1', 'B-2'] })
  })

  it('a CAPTURE FROM SCREEN (fill) read of another contract is recognized too', () => {
    const fill = read({ ...targeted('Bulk Haul For Hire'), target: { contractId: 'A-1', mode: 'fill' } })
    expect(checkReadTarget(fill, STATE)).toEqual({ kind: 'other', id: 'B-1' })
  })
})
