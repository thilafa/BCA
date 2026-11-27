import type { ReadResult } from '@core/reader/types'

/** A read of the fixture contract C1 (Agricium to Seraphim), matched to it. */
export const read = (over: Partial<ReadResult> = {}): ReadResult => ({
  id: 'R1',
  at: '2026-11-27T10:00:00.000Z',
  engine: 'claude',
  model: 'claude-opus-5-5',
  ms: 2430,
  fields: {
    title: 'CX-2291',
    reward: 210000,
    maxBoxSize: 16,
    objectives: [{ commodity: 'Agricium', scuTotal: 64, pickupId: 'tressler', rawPickup: 'Port Tressler', destinationId: 'seraphim', rawDestination: 'Seraphim Station' }],
    uncertain: []
  },
  matchedContractId: 'C1',
  ...over
})
