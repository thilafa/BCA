import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { AppState, Contract } from '@core/model/types'
import type { ReadResult } from '@core/reader/types'
import { useBca } from '../../src/client/BcaProvider'
import { planAutoApply } from '../../src/client/components/autoApply'
import { QuickFix } from '../../src/client/components/QuickFix'
import { readChoice } from '../../src/client/components/readModel'
import { bcaApi, contract, LOCATIONS } from './bcaFixtures'
import { read } from './readFixtures'

vi.mock('../../src/client/BcaProvider', () => ({ useBca: vi.fn() }))

const AT = '2026-11-27T12:00:00.000Z'
const locations = new Map(LOCATIONS.map((l) => [l.id, l]))
const stateWith = (...cs: Contract[]): AppState => ({ ...bcaApi().state!, contracts: Object.fromEntries(cs.map((c) => [c.id, c])) })
const fields = (over: Partial<ReadResult['fields']>): ReadResult['fields'] => ({ ...read().fields, ...over })
const objective = (over: Partial<ReadResult['fields']['objectives'][number]> = {}): ReadResult['fields']['objectives'][number] => ({ ...read().fields.objectives[0]!, ...over })

/** a read of an offer no contract has yet */
const NEW_READ = read({
  matchedContractId: null,
  fields: fields({ title: 'CX-9999', objectives: [objective({ commodity: 'Scrap', scuTotal: 8, pickupId: 'tressler', rawPickup: 'Port Tressler', destinationId: 'everus', rawDestination: 'Everus Harbor' })] })
})
/** the log's contract for the read: reward and box size not known yet */
const LOGGED = contract({ reward: null, maxBoxSize: null })

const plan = (r: ReadResult, state: AppState) => planAutoApply(r, state, locations, AT)

describe('planAutoApply', () => {
  it('a clean read of a new contract is added under the read id', () => {
    const p = plan(NEW_READ, stateWith(contract()))
    expect(p).toMatchObject({ ok: true, kind: 'added', contractId: 'read-R1', title: 'CX-9999' })
    expect(p.ok && p.commands).toEqual([expect.objectContaining({ type: 'contract.manual', contract: expect.objectContaining({ id: 'read-R1', acceptedAt: AT }) })])
  })

  it('a clean read of the one matching contract that only fills values updates it', () => {
    const p = plan(read(), stateWith(LOGGED))
    expect(p).toMatchObject({ ok: true, kind: 'updated', contractId: 'C1', title: 'CX-2291' })
    expect(p.ok && p.commands).toEqual([
      { type: 'field.edit', origin: 'user', contractId: 'C1', objectiveId: null, field: 'maxBoxSize', value: 16 },
      { type: 'field.edit', origin: 'user', contractId: 'C1', objectiveId: null, field: 'reward', value: 210000 }
    ])
    // the log gave the contract no objectives: the read's one is added
    const bare = plan(read(), stateWith(contract({ objectives: [] })))
    expect(bare).toMatchObject({ ok: true, kind: 'updated' })
    expect(bare.ok && bare.commands[0]).toMatchObject({ type: 'objective.added', contractId: 'C1', commodity: 'Agricium', scuTotal: 64 })
  })

  it('an uncertain field, a reader warning, an ambiguous match, a contradicting value or a pickup over the total opens the review', () => {
    expect(plan(read({ fields: fields({ uncertain: ['reward'] }) }), stateWith(LOGGED))).toEqual({ ok: false, reason: 'uncertain' })
    expect(plan(read({ error: 'CLAUDE KEY NEEDS A WORKSPACE ID — SET IT IN SETTINGS' }), stateWith(LOGGED))).toEqual({ ok: false, reason: 'warning' })
    const twin = contract({ id: 'C2', reward: null, maxBoxSize: null, objectives: [{ ...contract().objectives[0]!, id: 'C2:0' }] })
    expect(plan(read(), stateWith(LOGGED, twin))).toEqual({ ok: false, reason: 'ambiguous' })
    // a stored reward the read disagrees with
    expect(plan(read({ fields: fields({ reward: 250000 }) }), stateWith(contract()))).toEqual({ ok: false, reason: 'contradicts' })
    // a contract of the same title whose objective the read does not fit is not a new contract
    expect(plan(read({ fields: fields({ objectives: [objective({ scuTotal: 48 })] }) }), stateWith(contract()))).toEqual({ ok: false, reason: 'contradicts' })
    // the screen shows pickup amounts above the total
    const over = fields({
      ...NEW_READ.fields,
      objectives: [
        objective({
          ...NEW_READ.fields.objectives[0],
          pickupId: null,
          rawPickup: null,
          pickups: [
            { locationId: 'tressler', rawLocation: 'Port Tressler', scu: 6 },
            { locationId: 'seraphim', rawLocation: 'Seraphim Station', scu: 6 }
          ]
        })
      ]
    })
    expect(plan(read({ ...NEW_READ, fields: over }), stateWith(contract()))).toEqual({ ok: false, reason: 'pickup-warning' })
  })

  it('a second pickup that makes a known pickup amount unknown (WAS n) opens the review', () => {
    const two = fields({
      reward: null,
      maxBoxSize: null,
      objectives: [
        objective({
          pickupId: null,
          rawPickup: null,
          pickups: [
            { locationId: 'tressler', rawLocation: 'Port Tressler', scu: null },
            { locationId: 'everus', rawLocation: 'Everus Harbor', scu: null }
          ]
        })
      ],
      uncertain: []
    })
    expect(plan(read({ fields: two }), stateWith(contract()))).toEqual({ ok: false, reason: 'pickup-warning' })
  })

  it("a place standing in for the game's location placeholder does not keep a clean read from being added", () => {
    const r = read({
      ...NEW_READ,
      fields: fields({
        ...NEW_READ.fields,
        objectives: [
          objective({
            ...NEW_READ.fields.objectives[0],
            pickupId: null,
            rawPickup: null,
            pickups: [
              { locationId: 'seraphim', rawLocation: 'location', scu: null, assumed: 'game-placeholder' },
              { locationId: 'tressler', rawLocation: 'Port Tressler', scu: null }
            ]
          })
        ]
      })
    })
    const p = plan(r, stateWith(contract()))
    expect(p).toMatchObject({ ok: true, kind: 'added' })
    // the note stays on the contract: its leg keeps the placeholder text
    expect(p.ok && p.commands[0]).toMatchObject({ contract: { objectives: [{ pickups: [{ location: 'seraphim', rawLocation: 'location' }, { location: 'tressler' }] }] } })
  })

  it('a matched contract that would get an assumed (placeholder) place opens the review', () => {
    const bare = contract({ reward: null, maxBoxSize: null, objectives: [] })
    const assumedDestination = read({ fields: fields({ objectives: [objective({ destinationAssumed: 'game-placeholder' })] }) })
    expect(plan(assumedDestination, stateWith(bare))).toEqual({ ok: false, reason: 'assumed' })
    const assumedPickup = read({ fields: fields({ objectives: [objective({ pickups: [{ locationId: 'tressler', rawLocation: 'location', scu: null, assumed: 'game-placeholder' }] })] }) })
    expect(plan(assumedPickup, stateWith(LOGGED))).toEqual({ ok: false, reason: 'assumed' })
  })

  it('a new contract read with an objective lacking a pickup or a destination opens the review', () => {
    const noPickup = read({ ...NEW_READ, fields: fields({ ...NEW_READ.fields, objectives: [objective({ ...NEW_READ.fields.objectives[0], pickupId: null, rawPickup: null, pickups: [] })] }) })
    expect(plan(noPickup, stateWith(contract()))).toEqual({ ok: false, reason: 'incomplete' })
    const noDestination = read({ ...NEW_READ, fields: fields({ ...NEW_READ.fields, objectives: [objective({ ...NEW_READ.fields.objectives[0], destinationId: null })] }) })
    expect(plan(noDestination, stateWith(contract()))).toEqual({ ok: false, reason: 'incomplete' })
    // a matched contract only gets nothing for a pickup the read lacks
    expect(plan(read({ fields: fields({ objectives: [objective({ pickupId: null, rawPickup: null })] }) }), stateWith(LOGGED))).toMatchObject({ ok: true })
  })

  it('a scan of a contract that has ended is never added as a new one', () => {
    const done = contract({ status: 'completed' })
    expect(plan(read(), stateWith(done))).toEqual({ ok: false, reason: 'ended' })
    // CF-R2/CF-R4: by title alone; restoring an abandoned or failed one is never silent
    const other = read({ fields: fields({ objectives: [objective({ scuTotal: 48 })] }) })
    for (const status of ['completed', 'abandoned', 'failed'] as const) expect(plan(other, stateWith(contract({ status })))).toEqual({ ok: false, reason: 'ended' })
  })

  it('an ended contract of the read title beats an active one of another title with the same objectives (CF-R5)', () => {
    // a read of the abandoned "CX-2291"; the active "Y" has its objectives (and values the read only fills)
    const abandoned = contract({ status: 'abandoned', reward: null })
    const y = contract({ id: 'Y1', title: 'Y', reward: null, objectives: [{ ...contract().objectives[0]!, id: 'Y1:0' }] })
    const state = stateWith(abandoned, y)
    expect(plan(read(), state)).toEqual({ ok: false, reason: 'ended' })
    expect(readChoice(read(), state)).toEqual({ kind: 'restore', id: 'C1' })
    // with no contract of the title at all, the objective-set fallback still finds Y
    expect(readChoice(read(), stateWith(y))).toEqual({ kind: 'contract', id: 'Y1' })
  })

  it('a read that only confirms the contract, or was applied already, is not applied again', () => {
    expect(plan(read(), stateWith(contract()))).toEqual({ ok: false, reason: 'nothing-to-apply' })
    expect(plan(NEW_READ, stateWith(contract({ id: 'read-R1', title: 'CX-9999' })))).toEqual({ ok: false, reason: 'already-applied' })
  })
})

describe('planAutoApply sends what APPLY sends', () => {
  beforeEach(() => {
    vi.mocked(useBca).mockReset()
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(AT))
  })
  afterEach(() => vi.useRealTimers())

  const applied = async (r: ReadResult, state: AppState, contractId: string) => {
    const api = bcaApi({}, state)
    vi.mocked(useBca).mockReturnValue(api)
    const { unmount } = render(<QuickFix contractId={contractId} read={r} newContractId="read-R1" onClose={() => {}} />)
    fireEvent.click(screen.getByRole('button', { name: 'APPLY & RECALCULATE' }))
    await waitFor(() => expect(api.sendBatch).toHaveBeenCalledTimes(1))
    unmount()
    return vi.mocked(api.sendBatch).mock.calls[0]!
  }

  it('for a new contract and for a contract it fills', async () => {
    const state = stateWith(contract())
    const added = plan(NEW_READ, state)
    expect(await applied(NEW_READ, state, 'new')).toEqual([added.ok && added.commands, 'R1'])

    const logged = stateWith(LOGGED)
    const filled = plan(read(), logged)
    expect(await applied(read(), logged, 'C1')).toEqual([filled.ok && filled.commands, 'R1'])
  })
})
