import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { ReadResult } from '@core/reader/types'
import { useBca } from '../../src/client/BcaProvider'
import { planAutoApply } from '../../src/client/components/autoApply'
import { QuickFix } from '../../src/client/components/QuickFix'
import { bcaApi, contract, LOCATIONS } from './bcaFixtures'
import { read } from './readFixtures'

vi.mock('../../src/client/BcaProvider', () => ({ useBca: vi.fn() }))

beforeEach(() => vi.mocked(useBca).mockReset())

/** the log's contract with no objectives (the game logged none); the store-level proof is tests/core/reader/fillBareContract.test.ts */
const BARE = contract({ id: 'M-1', title: 'MIC-L2 Long Forest Station > Baijini Point, Port Tressler | Member - S [BP?]', reward: null, maxBoxSize: null, objectives: [], rawPickup: null })
const row = (scuTotal: number, destinationId: string, rawDestination: string): ReadResult['fields']['objectives'][number] => ({
  commodity: 'Corundum',
  scuTotal,
  pickupId: 'everus',
  rawPickup: 'Everus Harbor',
  pickups: [{ locationId: 'everus', rawLocation: 'Everus Harbor', scu: null }],
  destinationId,
  rawDestination
})
const CLEAN = read({
  id: 'R-MIC',
  matchedContractId: null,
  fields: {
    title: `${BARE.title} [50-8,000 Rep]`,
    reward: 85750,
    maxBoxSize: 4,
    objectives: [row(8, 'tressler', 'Port Tressler'), row(4, 'seraphim', 'Seraphim Station'), row(7, 'everus-annex', 'Everus Harbor Annex')],
    uncertain: []
  }
})

describe('Quick Fix of a read for a contract with no objectives', () => {
  it('shows every objective read and APPLY adds them all, as the clean read is auto-applied', async () => {
    const api = bcaApi({}, { contracts: { [BARE.id]: BARE } })
    vi.mocked(useBca).mockReturnValue(api)
    const unsure = { ...CLEAN, fields: { ...CLEAN.fields, uncertain: ['reward'] } }
    render(<QuickFix contractId="M-1" read={unsure} onClose={() => {}} />)
    expect(screen.getByLabelText('Commodity 1')).toHaveValue('Corundum')
    expect(screen.getByLabelText('Commodity 3')).toHaveValue('Corundum')
    fireEvent.click(screen.getByRole('button', { name: 'APPLY & RECALCULATE' }))
    await waitFor(() => expect(api.sendBatch).toHaveBeenCalledTimes(1))
    const [commands, readId] = vi.mocked(api.sendBatch).mock.calls[0]!
    expect(readId).toBe('R-MIC')
    expect(commands.filter((c) => c.type === 'objective.added').map((c) => c.type === 'objective.added' && c.scuTotal)).toEqual([8, 4, 7])
    expect(commands).toEqual(
      expect.arrayContaining([
        { type: 'field.edit', origin: 'user', contractId: 'M-1', objectiveId: 'M-1:2', field: 'destination', value: 'everus-annex' },
        { type: 'field.edit', origin: 'user', contractId: 'M-1', objectiveId: null, field: 'reward', value: 85750 },
        { type: 'field.edit', origin: 'user', contractId: 'M-1', objectiveId: null, field: 'maxBoxSize', value: 4 }
      ])
    )
    // the same commands the clean read is auto-applied with
    const plan = planAutoApply(CLEAN, api.state!, new Map(LOCATIONS.map((l) => [l.id, l])), '2026-11-30T12:00:00.000Z')
    expect(plan.ok && plan.commands).toEqual(commands)
  })
})
