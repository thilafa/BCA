import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { applyCommand } from '@core/model/commands'
import { emptyState } from '@core/model/types'
import { loadReferenceData } from '@core/data/load'
import { parseClientCommand } from '../../src/main/clientCommand'

const ref = loadReferenceData(resolve(__dirname, '../../data/reference'))
const now = '2026-11-26T10:00:00.000Z'

/** what a client sends over the socket, through the gateway into the reducer with the real reference data */
const send = (raw: unknown) => {
  const parsed = parseClientCommand(JSON.parse(JSON.stringify(raw)))
  if ('error' in parsed) return { ok: false as const, error: parsed.error }
  return applyCommand(emptyState(), parsed.command, ref, now)
}

const leg = (n: number, location: string | null) => ({ id: `mp:0~p${n}`, location, rawLocation: location, scu: null, source: 'user' })
const manual = (pickups: unknown[]) => ({
  type: 'contract.manual',
  origin: 'user',
  contract: {
    id: 'mp', title: 'Multi', status: 'active', origin: 'user', acceptedAt: now, reward: 1000, maxBoxSize: 16, provenance: {}, conflicts: [],
    objectives: [{ id: 'mp:0', commodity: 'Agricium', rawCommodity: 'Agricium', scuTotal: 300, destination: 'Endgame', rawDestination: 'Endgame', pickups }]
  }
})

describe('contract.manual with pickups, real reference data', () => {
  it('accepts known location ids and null', () => {
    const r = send(manual([leg(0, 'Ruin Station'), leg(1, null), leg(2, 'Patch City')]))
    expect(r.ok).toBe(true)
  })

  it('rejects an unknown location id', () => {
    expect(send(manual([leg(0, 'Nowhere Station')]))).toMatchObject({ ok: false, error: 'pickup location must be a known location id' })
  })
})

describe('the panel and Quick Fix batches, real reference data', () => {
  const run = (cmds: unknown[]) => {
    let state = emptyState()
    for (const raw of cmds) {
      const parsed = parseClientCommand(JSON.parse(JSON.stringify(raw)))
      if ('error' in parsed) return { ok: false as const, error: parsed.error }
      const r = applyCommand(state, parsed.command, ref, now)
      if (!r.ok) return r
      state = r.state
    }
    return { ok: true as const, state }
  }
  const single = {
    type: 'contract.manual',
    origin: 'user',
    contract: {
      id: 'q', title: 'Quick', status: 'active', origin: 'user', acceptedAt: now, reward: null, maxBoxSize: null, provenance: {}, conflicts: [], rawPickup: 'Ruin Station',
      objectives: [{ id: 'q:0', commodity: 'Gold', rawCommodity: 'Gold', scuTotal: 64, destination: 'Endgame', rawDestination: 'Endgame', pickups: [{ id: 'q:0~p0', location: 'Ruin Station', rawLocation: 'Ruin Station', scu: 64, source: 'single' }] }]
    }
  }

  it('Quick Fix NEW CONTRACT (one explicit single leg) applies', () => {
    expect(run([single]).ok).toBe(true)
  })

  it('a panel batch of leg.add, leg.setLocation and leg.setScu applies', () => {
    const r = run([
      single,
      { type: 'leg.add', origin: 'user', objectiveId: 'q:0', location: 'Checkmate' },
      { type: 'leg.setLocation', origin: 'user', objectiveId: 'q:0', legId: 'q:0~p0', location: 'Orbituary' },
      { type: 'leg.setScu', origin: 'user', objectiveId: 'q:0', legId: 'q:0~u0', scu: 24 }
    ])
    expect(r.ok).toBe(true)
    if (r.ok) expect(r.state.contracts.q!.objectives[0]!.pickups.map((l) => [l.id, l.location, l.scu])).toEqual([['q:0~p0', 'Orbituary', null], ['q:0~u0', 'Checkmate', 24]])
  })
})
