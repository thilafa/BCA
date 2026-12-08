import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { QuickFix } from '../../src/client/components/QuickFix'
import { useBca } from '../../src/client/BcaProvider'
import type { PickupLeg } from '@core/model/types'
import { objective as objectiveOf } from '../builders'
import { bcaApi } from './bcaFixtures'
import { read } from './readFixtures'

vi.mock('../../src/client/BcaProvider', () => ({ useBca: vi.fn() }))

const mockBca = (...args: Parameters<typeof bcaApi>): ReturnType<typeof bcaApi> => {
  const api = bcaApi(...args)
  vi.mocked(useBca).mockReturnValue(api)
  return api
}

/** type a total into the SCU field and commit it with Enter */
const setScu = (n: number): void => {
  const input = screen.getByRole('textbox', { name: 'SCU value' })
  fireEvent.change(input, { target: { value: String(n) } })
  fireEvent.keyDown(input, { key: 'Enter' })
}

beforeEach(() => vi.mocked(useBca).mockReset())

const fields = (over: Partial<ReturnType<typeof read>['fields']>): ReturnType<typeof read>['fields'] => ({ ...read().fields, ...over })
const objective = (over = {}): ReturnType<typeof read>['fields']['objectives'][number] => ({ ...read().fields.objectives[0]!, ...over })

describe('QuickFix from a read, matched contract', () => {
  it('prefills the read values, marks only the uncertain ones amber and sends nothing until APPLY', async () => {
    const api = mockBca()
    const r = read({
      fields: fields({ reward: 250000, uncertain: ['reward', 'objectives.0.scuTotal'], objectives: [objective({ scuTotal: 48 })] })
    })
    render(<QuickFix contractId="C1" read={r} onClose={() => {}} />)
    expect(screen.getByText(/FROM SCREEN READ/)).toBeInTheDocument()
    expect(screen.getByLabelText('Reward')).toHaveValue('250000')
    expect(screen.getByLabelText('Reward')).toHaveClass('amber')
    expect(screen.getByRole('group', { name: 'SCU' }).parentElement).toHaveClass('unsure')
    expect(screen.getByLabelText('Commodity')).not.toHaveClass('amber')
    await waitFor(() => expect(api.preview).toHaveBeenCalled())
    expect(api.send).not.toHaveBeenCalled()
    expect(api.sendBatch).not.toHaveBeenCalled()
  })

  it('shows the capture of the read under review under the header; a plain fix shows none', () => {
    mockBca()
    const r = read()
    const { unmount } = render(<QuickFix contractId="C1" read={r} onClose={() => {}} />)
    expect(screen.getByRole('dialog').querySelector('img')).toHaveAttribute('src', `/captures/${r.id}.png`)
    unmount()
    render(<QuickFix contractId="C1" onClose={() => {}} />)
    expect(screen.getByRole('dialog').querySelector('img')).toBeNull()
  })

  it('APPLY sends one user batch of the differences, none for what already matches', async () => {
    const api = mockBca()
    const onClose = vi.fn()
    const r = read({ fields: fields({ reward: 250000, maxBoxSize: 8, objectives: [objective({ scuTotal: 48, pickupId: 'everus', rawPickup: 'Everus Harbor' })] }) })
    render(<QuickFix contractId="C1" read={r} onClose={onClose} />)
    fireEvent.click(screen.getByRole('button', { name: 'APPLY & RECALCULATE' }))
    await waitFor(() => expect(onClose).toHaveBeenCalled())
    expect(api.sendBatch).toHaveBeenCalledTimes(1)
    const cmds = vi.mocked(api.sendBatch).mock.calls[0]![0]
    expect(cmds.every((c) => c.origin === 'user' && c.type === 'field.edit')).toBe(true)
    expect(cmds).toEqual(
      expect.arrayContaining([
        { type: 'field.edit', origin: 'user', contractId: 'C1', objectiveId: 'C1:0', field: 'scuTotal', value: 48 },
        { type: 'field.edit', origin: 'user', contractId: 'C1', objectiveId: 'C1:0', field: 'pickup', value: 'everus' },
        { type: 'field.edit', origin: 'user', contractId: 'C1', objectiveId: null, field: 'reward', value: 250000 },
        { type: 'field.edit', origin: 'user', contractId: 'C1', objectiveId: null, field: 'maxBoxSize', value: 8 }
      ])
    )
    expect(cmds).toHaveLength(4)
    expect(api.send).not.toHaveBeenCalled()
  })

  it('editing an uncertain field clears its amber and a value the read could not establish keeps the contract value', () => {
    mockBca()
    const r = read({ fields: fields({ reward: null, uncertain: ['reward', 'objectives.0.scuTotal'], objectives: [objective({ scuTotal: 48 })] }) })
    render(<QuickFix contractId="C1" read={r} onClose={() => {}} />)
    expect(screen.getByLabelText('Reward')).toHaveValue('210000')
    setScu(32)
    expect(screen.getByRole('group', { name: 'SCU' }).parentElement).not.toHaveClass('unsure')
  })

  it('pairs read objectives with the contract objectives by commodity, destination and SCU, not by order', async () => {
    const two = {
      objectives: [
        objectiveOf({ id: 'C1:0', commodity: 'Agricium', scuTotal: 64, pickup: 'tressler', rawPickup: 'Port Tressler', destination: 'seraphim', rawDestination: 'Seraphim Station' }),
        objectiveOf({ id: 'C1:1', commodity: 'Scrap', scuTotal: 32, pickup: 'tressler', rawPickup: 'Port Tressler', destination: 'everus', rawDestination: 'Everus Harbor' })
      ]
    }
    const api = mockBca({}, { contracts: { C1: { ...bcaApi().state!.contracts.C1!, ...two } } })
    const r = read({
      fields: fields({
        // the read lists them the other way round, and Scrap's pickup was misread
        objectives: [objective({ commodity: 'Scrap', scuTotal: 32, destinationId: 'everus', pickupId: 'seraphim', rawPickup: 'Seraphim' }), objective()]
      })
    })
    render(<QuickFix contractId="C1" read={r} onClose={() => {}} />)
    fireEvent.click(screen.getByRole('button', { name: 'APPLY & RECALCULATE' }))
    await waitFor(() => expect(api.sendBatch).toHaveBeenCalled())
    expect(vi.mocked(api.sendBatch).mock.calls[0]![0]).toEqual([{ type: 'field.edit', origin: 'user', contractId: 'C1', objectiveId: 'C1:1', field: 'pickup', value: 'seraphim' }])
  })
})

describe('QuickFix from a read: disagreements with the current contract', () => {
  it('every read value that differs from the current one is amber with WAS <current>, however confident the read was', () => {
    mockBca()
    const r = read({
      fields: fields({
        reward: 250000,
        maxBoxSize: 8,
        uncertain: [],
        objectives: [objective({ commodity: 'Scrap', destinationId: 'everus', rawDestination: 'Everus Harbor', pickupId: 'seraphim', rawPickup: 'Seraphim Station', scuTotal: 48 })]
      })
    })
    render(<QuickFix contractId="C1" read={r} onClose={() => {}} />)
    expect(screen.getByLabelText('Commodity')).toHaveClass('amber')
    expect(screen.getByText('WAS Agricium')).toBeInTheDocument()
    expect(screen.getByText('WAS Seraphim Station')).toBeInTheDocument()
    expect(screen.getByText('WAS Port Tressler')).toBeInTheDocument()
    expect(document.querySelectorAll('.picker-value.amber')).toHaveLength(2)
    expect(screen.getByRole('group', { name: 'SCU' }).parentElement).toHaveClass('unsure')
    expect(screen.getByText('WAS 64')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Max box size 8' }).parentElement).toHaveClass('unsure')
    expect(screen.getByText('WAS 16')).toBeInTheDocument()
    expect(screen.getByLabelText('Reward')).toHaveClass('amber')
    expect(screen.getByText('WAS 210,000')).toBeInTheDocument()
  })

  it('a confident read that agrees with the contract shows no amber and no WAS', () => {
    mockBca()
    render(<QuickFix contractId="C1" read={read()} onClose={() => {}} />)
    expect(screen.getByLabelText('Commodity')).not.toHaveClass('amber')
    expect(screen.getByLabelText('Reward')).not.toHaveClass('amber')
    expect(document.querySelector('.picker-value.amber')).toBeNull()
    expect(document.querySelector('.unsure')).toBeNull()
    expect(screen.queryByText(/^WAS /)).toBeNull()
  })

  it('filling a value the contract does not have yet is not a disagreement', () => {
    mockBca({}, { contracts: { C1: { ...bcaApi().state!.contracts.C1!, reward: null, maxBoxSize: null } } })
    render(<QuickFix contractId="C1" read={read()} onClose={() => {}} />)
    expect(screen.getByLabelText('Reward')).toHaveValue('210000')
    expect(screen.getByLabelText('Reward')).not.toHaveClass('amber')
    expect(screen.queryByText(/^WAS /)).toBeNull()
  })

  it("names the picker's raw text by where it came from: SCREEN READ for the read, LOG READ for the log", () => {
    mockBca()
    render(<QuickFix contractId="C1" read={read({ fields: fields({ objectives: [objective({ rawPickup: null, pickupId: null })] }) })} onClose={() => {}} />)
    expect(screen.getByText('SCREEN READ:')).toBeInTheDocument()
    // the read had no pickup text: the pickup picker shows the log's
    expect(screen.getByText('LOG READ:')).toBeInTheDocument()
    expect(screen.getByText("'Port Tressler'")).toBeInTheDocument()
  })
})

describe('QuickFix from a read: applying it', () => {
  it('APPLY names the read, so the server applies it once', async () => {
    const api = mockBca()
    const r = read({ fields: fields({ reward: 250000 }) })
    render(<QuickFix contractId="C1" read={r} onClose={() => {}} />)
    fireEvent.click(screen.getByRole('button', { name: 'APPLY & RECALCULATE' }))
    await waitFor(() => expect(api.sendBatch).toHaveBeenCalled())
    expect(vi.mocked(api.sendBatch).mock.calls[0]![1]).toBe('R1')
  })

  it('a new contract from a read gets the id it is given (one per read), not a random one', async () => {
    const api = mockBca()
    render(<QuickFix contractId="new" newContractId="read-R1" read={read({ fields: fields({ title: 'CX-9999' }) })} onClose={() => {}} />)
    fireEvent.click(screen.getByRole('button', { name: 'APPLY & RECALCULATE' }))
    await waitFor(() => expect(api.sendBatch).toHaveBeenCalled())
    expect(vi.mocked(api.sendBatch).mock.calls[0]![0][0]).toMatchObject({ type: 'contract.manual', contract: { id: 'read-R1', objectives: [{ id: 'read-R1:0' }] } })
  })

  it('beforeApply can stop APPLY (the match changed since the drawer opened)', () => {
    const api = mockBca()
    const beforeApply = vi.fn(() => false)
    render(<QuickFix contractId="C1" read={read({ fields: fields({ reward: 250000 }) })} beforeApply={beforeApply} onClose={() => {}} />)
    fireEvent.click(screen.getByRole('button', { name: 'APPLY & RECALCULATE' }))
    expect(beforeApply).toHaveBeenCalledTimes(1)
    expect(api.sendBatch).not.toHaveBeenCalled()
  })

  it('a matched drawer offers ADD AS NEW CONTRACT; the notice explains a changed match', () => {
    mockBca()
    const onAddAsNew = vi.fn()
    render(<QuickFix contractId="C1" read={read()} onAddAsNew={onAddAsNew} notice="CX-2291 HAS ENDED" onClose={() => {}} />)
    expect(screen.getByText('CX-2291 HAS ENDED')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'ADD AS NEW CONTRACT' }))
    expect(onAddAsNew).toHaveBeenCalledTimes(1)
  })
})

describe('QuickFix from a read, unmatched', () => {
  it('drafts a NEW CONTRACT from the read, with the read title, and applies it as one user contract.manual', async () => {
    const api = mockBca()
    const onClose = vi.fn()
    const r = read({
      matchedContractId: null,
      fields: fields({ title: 'CX-9999', reward: 99000, uncertain: ['objectives.0.destination'], objectives: [objective({ commodity: 'Scrap', scuTotal: 8, pickupId: null, rawPickup: 'Somewhere', destinationId: 'everus', rawDestination: 'Evrus Harbr' })] })
    })
    render(<QuickFix contractId="new" read={r} onClose={onClose} />)
    expect(screen.getByRole('dialog', { name: 'New contract' })).toBeInTheDocument()
    expect(screen.getByLabelText('Commodity')).toHaveValue('Scrap')
    expect(screen.getByLabelText('Reward')).toHaveValue('99000')
    // the read's own text is shown next to the matcher's pick; the unmatched pickup is amber
    expect(screen.getByText("'Evrus Harbr'")).toBeInTheDocument()
    expect(screen.getByText('NOT MATCHED')).toBeInTheDocument()
    expect(document.querySelector('.picker-value.amber')).not.toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'APPLY & RECALCULATE' }))
    await waitFor(() => expect(onClose).toHaveBeenCalled())
    expect(api.sendBatch).toHaveBeenCalledTimes(1)
    const [cmd] = vi.mocked(api.sendBatch).mock.calls[0]![0]
    expect(cmd).toMatchObject({
      type: 'contract.manual',
      origin: 'user',
      contract: { title: 'CX-9999', reward: 99000, maxBoxSize: 16, objectives: [{ commodity: 'Scrap', scuTotal: 8, destination: 'everus', pickups: [{ location: null, scu: 8, source: 'single' }] }] }
    })
  })

  it('keeps every objective the read found in the draft', async () => {
    const api = mockBca()
    const r = read({
      matchedContractId: null,
      fields: fields({ objectives: [objective(), objective({ commodity: 'Scrap', scuTotal: 8, destinationId: 'everus' })] })
    })
    render(<QuickFix contractId="new" read={r} onClose={() => {}} />)
    expect(screen.getByLabelText('Commodity 1')).toHaveValue('Agricium')
    expect(screen.getByLabelText('Commodity 2')).toHaveValue('Scrap')
    fireEvent.click(screen.getByRole('button', { name: 'APPLY & RECALCULATE' }))
    await waitFor(() => expect(api.sendBatch).toHaveBeenCalled())
    const [cmd] = vi.mocked(api.sendBatch).mock.calls[0]![0]
    expect(cmd).toMatchObject({ contract: { objectives: [{ commodity: 'Agricium' }, { commodity: 'Scrap' }] } })
  })

  it('cannot apply while an objective the read left incomplete has no SCU', () => {
    mockBca()
    const r = read({ matchedContractId: null, fields: fields({ objectives: [objective({ scuTotal: null })] }) })
    render(<QuickFix contractId="new" read={r} onClose={() => {}} />)
    expect(screen.getByRole('button', { name: 'APPLY & RECALCULATE' })).toBeDisabled()
  })
})

describe('QuickFix from a read with a pickup list', () => {
  const leg = (n: number, location: string | null, scu: number | null = null): PickupLeg => ({ id: `C1:0~p${n}`, location, rawLocation: null, scu, source: 'log' })
  const pk = (locationId: string | null, scu: number | null = null) => ({ locationId, rawLocation: locationId, scu })
  const withLegs = (scuTotal: number, ...legs: PickupLeg[]) => ({
    contracts: {
      C1: {
        ...bcaApi().state!.contracts.C1!,
        objectives: [objectiveOf({ id: 'C1:0', commodity: 'Agricium', scuTotal, pickups: legs, destination: 'seraphim', rawDestination: 'Seraphim Station' })]
      }
    }
  })
  const listRead = (scuTotal: number, ...pickups: ReturnType<typeof pk>[]) =>
    read({ fields: fields({ objectives: [objective({ scuTotal, pickupId: null, rawPickup: null, pickups })] }) })
  const batchOf = async (api: ReturnType<typeof bcaApi>) => {
    fireEvent.click(screen.getByRole('button', { name: 'APPLY & RECALCULATE' }))
    await waitFor(() => expect(api.sendBatch).toHaveBeenCalled())
    return vi.mocked(api.sendBatch).mock.calls[0]![0]
  }

  it('fills the unknown locations of a matched 3-leg contract and leaves known amounts and locations alone', async () => {
    const api = mockBca({}, withLegs(60, leg(0, 'tressler', 20), leg(1, null), leg(2, null)))
    // the read disagrees with the known 20 SCU at Tressler: the known amount stays
    render(<QuickFix contractId="C1" read={listRead(60, pk('tressler', 25), pk('everus', 15), pk('everus-annex'))} onClose={() => {}} />)
    expect(api.sendBatch).not.toHaveBeenCalled()
    const rows = screen.getByRole('list', { name: 'Pickups from screen' })
    expect(rows.textContent).toContain('Everus Harbor')
    expect(rows.querySelectorAll('li.amber')).toHaveLength(3)
    expect(await batchOf(api)).toEqual([
      { type: 'leg.setLocation', origin: 'user', objectiveId: 'C1:0', legId: 'C1:0~p1', location: 'everus', rawLocation: 'everus' },
      { type: 'leg.setScu', origin: 'user', objectiveId: 'C1:0', legId: 'C1:0~p1', scu: 15 },
      { type: 'leg.setLocation', origin: 'user', objectiveId: 'C1:0', legId: 'C1:0~p2', location: 'everus-annex', rawLocation: 'everus-annex' }
    ])
  })

  it('a read pickup no leg has becomes a new leg with its amount, in order', async () => {
    const api = mockBca({}, withLegs(60, leg(0, 'tressler', 20)))
    render(<QuickFix contractId="C1" read={listRead(60, pk('tressler'), pk('everus', 10), pk('seraphim'))} onClose={() => {}} />)
    expect(await batchOf(api)).toEqual([
      { type: 'leg.add', origin: 'user', objectiveId: 'C1:0', location: 'everus' },
      { type: 'leg.setScu', origin: 'user', objectiveId: 'C1:0', legId: 'C1:0~u0', scu: 10 },
      { type: 'leg.add', origin: 'user', objectiveId: 'C1:0', location: 'seraphim' }
    ])
  })

  it('an amount over the remaining total is amber in plain words, is not sent, and the rest still applies', async () => {
    const api = mockBca({}, withLegs(60, leg(0, 'tressler', 50)))
    render(<QuickFix contractId="C1" read={listRead(60, pk('tressler'), pk('everus', 30))} onClose={() => {}} />)
    expect(screen.getByRole('alert')).toHaveTextContent('30 SCU NOT SET — MORE THAN THE CONTRACT TOTAL (60 SCU)')
    expect(screen.getByRole('alert')).toHaveClass('amber')
    expect(await batchOf(api)).toEqual([{ type: 'leg.add', origin: 'user', objectiveId: 'C1:0', location: 'everus' }])
  })

  it('a single pickup getting others: the review shows what APPLY leaves (MP-R1), before APPLY', async () => {
    const single: PickupLeg = { id: 'C1:0~p0', location: 'tressler', rawLocation: null, scu: 60, source: 'single' }
    // nothing collected: the single pickup's 60 becomes unknown, and the screen amount fills it
    let api = mockBca({}, withLegs(60, single))
    const { unmount } = render(<QuickFix contractId="C1" read={listRead(60, pk('tressler'), pk('everus'))} onClose={() => {}} />)
    const first = screen.getByRole('list', { name: 'Pickups from screen' }).querySelectorAll('li')[0]!
    expect(first).toHaveClass('amber')
    expect(first.textContent).toContain('— SCU')
    expect(first.textContent).toContain('WAS 60')
    expect(await batchOf(api)).toEqual([{ type: 'leg.add', origin: 'user', objectiveId: 'C1:0', location: 'everus' }])
    unmount()
    // cargo already collected there: it keeps 60, so the screen's 30 elsewhere cannot be set, and says so
    api = mockBca({}, { ...withLegs(60, single), collected: { 'C1:0~p0': 8 }, aboard: { 'C1:0': 8 } })
    render(<QuickFix contractId="C1" read={listRead(60, pk('tressler'), pk('everus', 30))} onClose={() => {}} />)
    expect(screen.getByRole('list', { name: 'Pickups from screen' }).querySelectorAll('li')[0]!.textContent).toContain('60 SCU')
    expect(screen.getByRole('alert')).toHaveTextContent('30 SCU NOT SET — MORE THAN THE CONTRACT TOTAL (60 SCU)')
    expect(screen.getByRole('alert')).toHaveClass('amber')
    expect(await batchOf(api)).toEqual([{ type: 'leg.add', origin: 'user', objectiveId: 'C1:0', location: 'everus' }])
  })

  it('a confident place the contract lacks is shown as an amber NEW PICKUP and sent only on APPLY', async () => {
    const api = mockBca({}, withLegs(60, leg(0, 'tressler'), leg(1, 'everus')))
    render(<QuickFix contractId="C1" read={listRead(60, pk('tressler'), pk('seraphim'))} onClose={() => {}} />)
    const row = screen.getByRole('list', { name: 'Pickups from screen' }).querySelectorAll('li')[1]!
    expect(row).toHaveClass('amber')
    expect(row.textContent).toContain('Seraphim Station')
    expect(row.textContent).toContain('NEW PICKUP')
    expect(api.sendBatch).not.toHaveBeenCalled()
    expect(await batchOf(api)).toEqual([{ type: 'leg.add', origin: 'user', objectiveId: 'C1:0', location: 'seraphim' }])
  })

  it('each proposed pickup has a KEEP/SKIP toggle: skipping one sends only the other', async () => {
    const api = mockBca({}, withLegs(60, leg(0, 'tressler')))
    render(<QuickFix contractId="C1" read={listRead(60, pk('tressler'), pk('everus'), pk('seraphim'))} onClose={() => {}} />)
    const skips = screen.getAllByRole('button', { name: /^SKIP / })
    expect(skips).toHaveLength(2)
    fireEvent.click(skips[0]!)
    expect(screen.getByRole('button', { name: /^KEEP Everus Harbor/ })).toBeInTheDocument()
    expect(await batchOf(api)).toEqual([{ type: 'leg.add', origin: 'user', objectiveId: 'C1:0', location: 'seraphim' }])
  })

  it('a pickup the reader was unsure of starts included, amber, and SKIP leaves it out (RRF-R4: never silently dropped)', async () => {
    const api = mockBca({}, withLegs(60, leg(0, 'tressler')))
    const r = listRead(60, pk('tressler'), pk('everus'))
    const { unmount } = render(<QuickFix contractId="C1" read={{ ...r, fields: { ...r.fields, uncertain: ['objectives.0.pickups.1.location'] } }} onClose={() => {}} />)
    const row = screen.getByRole('list', { name: 'Pickups from screen' }).querySelectorAll('li')[1]!
    expect(row).toHaveClass('amber')
    expect(screen.getByRole('button', { name: /^SKIP Everus Harbor/ })).toBeInTheDocument()
    expect(await batchOf(api)).toEqual([{ type: 'leg.add', origin: 'user', objectiveId: 'C1:0', location: 'everus' }])
    unmount()
    mockBca({}, withLegs(60, leg(0, 'tressler')))
    render(<QuickFix contractId="C1" read={{ ...r, fields: { ...r.fields, uncertain: ['objectives.0.pickups.1.location'] } }} onClose={() => {}} />)
    fireEvent.click(screen.getByRole('button', { name: /^SKIP Everus Harbor/ }))
    expect(screen.getByRole('button', { name: 'APPLY & RECALCULATE' })).toBeDisabled() // nothing kept
  })

  it('a place listed twice is one proposal, and a place the contract has gets no new leg', async () => {
    const api = mockBca({}, withLegs(60, leg(0, 'tressler'), leg(1, 'everus')))
    render(<QuickFix contractId="C1" read={listRead(60, pk('everus'), pk('seraphim'), pk('seraphim', 5), pk('everus'))} onClose={() => {}} />)
    expect(screen.getByRole('list', { name: 'Pickups from screen' }).querySelectorAll('li')).toHaveLength(2)
    expect(await batchOf(api)).toEqual([
      { type: 'leg.add', origin: 'user', objectiveId: 'C1:0', location: 'seraphim' },
      { type: 'leg.setScu', origin: 'user', objectiveId: 'C1:0', legId: 'C1:0~u0', scu: 5 }
    ])
  })

  it('an unrecognized pickup is shown amber with the read text and proposes nothing', async () => {
    const api = mockBca({}, withLegs(60, leg(0, 'tressler'), leg(1, null)))
    const r = listRead(60, pk('tressler'), { locationId: null, rawLocation: 'Prt Tresler', scu: null })
    render(<QuickFix contractId="C1" read={{ ...r, fields: { ...r.fields, uncertain: ['objectives.0.pickups.1.location'] } }} onClose={() => {}} />)
    expect(screen.getByText(/Prt Tresler/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'APPLY & RECALCULATE' })).toBeDisabled() // nothing to send
    expect(api.sendBatch).not.toHaveBeenCalled()
  })

  it('a new contract from a read with two pickups sends reader legs', async () => {
    const api = mockBca()
    const r = read({ matchedContractId: null, fields: fields({ objectives: [objective({ scuTotal: 60, pickupId: null, rawPickup: null, pickups: [pk('tressler', 40), pk('everus')] })] }) })
    render(<QuickFix contractId="new" newContractId="read-R1" read={r} onClose={() => {}} />)
    const [cmd] = await batchOf(api)
    expect(cmd).toMatchObject({
      type: 'contract.manual',
      contract: {
        objectives: [
          {
            id: 'read-R1:0',
            scuTotal: 60,
            pickups: [
              { id: 'read-R1:0~p0', location: 'tressler', scu: 40, source: 'reader' },
              { id: 'read-R1:0~p1', location: 'everus', scu: null, source: 'reader' }
            ]
          }
        ]
      }
    })
  })

  it("a pickup that stands in for the game's location placeholder is noted, and keeps the placeholder text it was read as", async () => {
    const api = mockBca({}, withLegs(60, leg(0, 'tressler', 20)))
    const assumed = { locationId: 'everus', rawLocation: 'location', scu: null, assumed: 'game-placeholder' as const }
    render(<QuickFix contractId="C1" read={listRead(60, pk('tressler'), assumed)} onClose={() => {}} />)
    const rows = screen.getByRole('list', { name: 'Pickups from screen' }).querySelectorAll('li')
    expect(rows[1]!.textContent).toContain('≈ NYX GATEWAY (GAME TEXT PLACEHOLDER)')
    expect(rows[0]!.textContent).not.toContain('PLACEHOLDER')
    expect(await batchOf(api)).toEqual([{ type: 'leg.add', origin: 'user', objectiveId: 'C1:0', location: 'everus', rawLocation: 'location' }])
  })

  it('a new contract whose destination and single pickup stand in for the placeholder notes both and keeps the placeholder text', async () => {
    const api = mockBca()
    const r = read({
      matchedContractId: null,
      fields: fields({
        title: 'CX-7000',
        objectives: [
          objective({
            pickupId: 'everus',
            rawPickup: 'Locationname',
            pickups: [{ locationId: 'everus', rawLocation: 'Locationname', scu: null, assumed: 'game-placeholder' }],
            destinationId: 'seraphim',
            rawDestination: 'LocationAddress',
            destinationAssumed: 'game-placeholder'
          })
        ]
      })
    })
    render(<QuickFix contractId="new" newContractId="read-R1" read={r} onClose={() => {}} />)
    expect(screen.getAllByText('≈ NYX GATEWAY (GAME TEXT PLACEHOLDER)')).toHaveLength(2)
    const [cmd] = await batchOf(api)
    expect(cmd).toMatchObject({
      type: 'contract.manual',
      contract: { objectives: [{ destination: 'seraphim', rawDestination: 'LocationAddress', pickups: [{ location: 'everus', rawLocation: 'Locationname' }] }] }
    })
  })

  it('a matched contract keeps the placeholder text of an assumed destination or pickup, also when the log gave it no objective', async () => {
    const assumedRead = (scuTotal: number) =>
      read({
        fields: fields({
          objectives: [
            objective({
              scuTotal,
              pickupId: 'everus',
              rawPickup: 'location',
              pickups: [{ locationId: 'everus', rawLocation: 'location', scu: null, assumed: 'game-placeholder' }],
              destinationId: 'everus-annex',
              rawDestination: 'Locationname',
              destinationAssumed: 'game-placeholder'
            })
          ]
        })
      })
    const api = mockBca()
    const { unmount } = render(<QuickFix contractId="C1" read={assumedRead(64)} onClose={() => {}} />)
    expect(await batchOf(api)).toEqual([
      { type: 'field.edit', origin: 'user', contractId: 'C1', objectiveId: 'C1:0', field: 'pickup', value: 'everus', rawText: 'location' },
      { type: 'field.edit', origin: 'user', contractId: 'C1', objectiveId: 'C1:0', field: 'destination', value: 'everus-annex', rawText: 'Locationname' }
    ])
    unmount()

    const empty = mockBca({}, { contracts: { C1: { ...bcaApi().state!.contracts.C1!, objectives: [] } } })
    render(<QuickFix contractId="C1" read={assumedRead(64)} onClose={() => {}} />)
    const cmds = await batchOf(empty)
    expect(cmds.slice(0, 3)).toEqual([
      expect.objectContaining({ type: 'objective.added', contractId: 'C1', commodity: 'Agricium', scuTotal: 64 }),
      { type: 'field.edit', origin: 'user', contractId: 'C1', objectiveId: 'C1:0', field: 'destination', value: 'everus-annex', rawText: 'Locationname' },
      { type: 'field.edit', origin: 'user', contractId: 'C1', objectiveId: 'C1:0', field: 'pickup', value: 'everus', rawText: 'location' }
    ])
  })

  it('one read pickup still goes through the single pickup field, as before', async () => {
    const api = mockBca()
    const cmds = await (async () => {
      render(<QuickFix contractId="C1" read={listRead(64, pk('everus'))} onClose={() => {}} />)
      return batchOf(api)
    })()
    expect(cmds).toEqual([{ type: 'field.edit', origin: 'user', contractId: 'C1', objectiveId: 'C1:0', field: 'pickup', value: 'everus' }])
  })
})
