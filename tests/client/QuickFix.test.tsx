import type { Command } from '@core/model/commands'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { QuickFix } from '../../src/client/components/QuickFix'
import { useBca } from '../../src/client/BcaProvider'
import { bcaApi, contract, diff, planView } from './bcaFixtures'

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

const scuEdit = (value: number): unknown => ({
  type: 'field.edit',
  origin: 'user',
  contractId: 'C1',
  objectiveId: 'C1:0',
  field: 'scuTotal',
  value
})

describe('QuickFix (existing contract)', () => {
  it.each([
    ['COMPLETE', 'completed'],
    ['ABANDON', 'abandoned']
  ] as const)('END CONTRACT %s sends one undoable user contract.ended and closes', async (label, status) => {
    const api = mockBca()
    const onClose = vi.fn()
    render(<QuickFix contractId="C1" onClose={onClose} />)
    const section = screen.getByRole('group', { name: 'END CONTRACT' })
    fireEvent.click(within(section).getByRole('button', { name: label }))
    await waitFor(() => expect(onClose).toHaveBeenCalled())
    expect(api.send).toHaveBeenCalledWith({ type: 'contract.ended', origin: 'user', id: 'C1', status })
  })

  it('a new contract has no END CONTRACT section', () => {
    mockBca()
    render(<QuickFix contractId="new" onClose={() => {}} />)
    expect(screen.queryByRole('group', { name: 'END CONTRACT' })).toBeNull()
  })

  it('previews an SCU change, shows the STOPS delta and applies via one batch', async () => {
    const api = mockBca({
      preview: vi
        .fn()
        .mockResolvedValue({ plan: planView(), diff: diff({ stopCountDelta: 1, travelGmDelta: -34.2, changedLocations: ['everus'] }) })
    })
    const onClose = vi.fn()
    render(<QuickFix contractId="C1" onClose={onClose} />)
    setScu(48)
    await waitFor(() => expect(api.preview).toHaveBeenCalledWith([scuEdit(48)]))
    const preview = await screen.findByRole('region', { name: 'IMPACT PREVIEW' })
    await waitFor(() => expect(preview).toHaveTextContent('STOPS+1'))
    expect(preview).toHaveTextContent('-34.2 Gm')
    expect(preview).toHaveTextContent('Everus Harbor')
    fireEvent.click(screen.getByRole('button', { name: 'APPLY & RECALCULATE' }))
    await waitFor(() => expect(onClose).toHaveBeenCalled())
    expect(api.sendBatch).toHaveBeenCalledTimes(1)
    expect(api.sendBatch).toHaveBeenCalledWith([scuEdit(48)])
    expect(api.send).not.toHaveBeenCalled()
  })

  it('batches every changed field (box size, reward, destination) into one atomic call', async () => {
    const api = mockBca()
    render(<QuickFix contractId="C1" onClose={() => {}} />)
    fireEvent.click(screen.getByRole('button', { name: 'Max box size 8' }))
    fireEvent.change(screen.getByLabelText('Reward'), { target: { value: '300000' } })
    fireEvent.click(screen.getByRole('button', { name: 'Destination: Everus Harbor' }))
    fireEvent.click(screen.getByRole('button', { name: 'APPLY & RECALCULATE' }))
    await waitFor(() => expect(api.sendBatch).toHaveBeenCalledTimes(1))
    const cmds = vi.mocked(api.sendBatch).mock.calls[0]![0]
    expect(cmds).toEqual(
      expect.arrayContaining([
        { type: 'field.edit', origin: 'user', contractId: 'C1', objectiveId: null, field: 'maxBoxSize', value: 8 },
        { type: 'field.edit', origin: 'user', contractId: 'C1', objectiveId: null, field: 'reward', value: 300000 },
        { type: 'field.edit', origin: 'user', contractId: 'C1', objectiveId: 'C1:0', field: 'destination', value: 'everus' }
      ])
    )
    expect(cmds).toHaveLength(3)
  })

  it('shows the server error from a rejected preview and a rejected apply', async () => {
    const api = mockBca({
      preview: vi.fn().mockRejectedValue(new Error('scuTotal is below the cargo already aboard')),
      sendBatch: vi.fn().mockResolvedValue({ ok: false, error: 'rejected by server' })
    })
    const onClose = vi.fn()
    render(<QuickFix contractId="C1" onClose={onClose} />)
    setScu(16)
    expect(await screen.findByText('scuTotal is below the cargo already aboard')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'APPLY & RECALCULATE' }))
    expect(await screen.findByText('rejected by server')).toBeInTheDocument()
    expect(api.sendBatch).toHaveBeenCalled()
    expect(onClose).not.toHaveBeenCalled()
  })

  it('DISCARD sends nothing and closes', () => {
    const api = mockBca()
    const onClose = vi.fn()
    render(<QuickFix contractId="C1" onClose={onClose} />)
    setScu(32)
    fireEvent.click(screen.getByRole('button', { name: 'DISCARD' }))
    expect(onClose).toHaveBeenCalled()
    expect(api.send).not.toHaveBeenCalled()
    expect(api.sendBatch).not.toHaveBeenCalled()
  })

  it('shows the raw text and up to 3 suggestions for an unmatched destination', () => {
    const c = contract()
    const obj = { ...c.objectives[0]!, destination: null, rawDestination: 'Everus Harbour Annex Dock' }
    mockBca({}, { contracts: { C1: { ...c, objectives: [obj] } } })
    render(<QuickFix contractId="C1" onClose={() => {}} />)
    expect(screen.getByText(/Everus Harbour Annex Dock/)).toHaveClass('amber')
    const suggestions = screen.getAllByRole('button', { name: /^Suggest: / })
    expect(suggestions.length).toBeLessThanOrEqual(3)
    expect(suggestions[0]).toHaveAccessibleName('Suggest: Everus Harbor Annex')
  })

  it('filters locations by typed text', () => {
    mockBca()
    render(<QuickFix contractId="C1" onClose={() => {}} />)
    fireEvent.change(screen.getByLabelText('Search destination'), { target: { value: 'tress' } })
    expect(screen.getByRole('button', { name: 'Destination: Port Tressler' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Destination: Everus Harbor' })).toBeNull()
  })

  it('"keep mine" sends a user field.edit with the current value', async () => {
    const c = contract({ conflicts: [{ path: 'objectives.C1:0.scuTotal', current: 64, incoming: 80, origin: 'log', at: 'x' }] })
    const api = mockBca({}, { contracts: { C1: c } })
    render(<QuickFix contractId="C1" onClose={() => {}} />)
    fireEvent.click(screen.getByRole('button', { name: 'KEEP MINE' }))
    await waitFor(() => expect(api.send).toHaveBeenCalledWith(scuEdit(64)))
    expect(api.send).toHaveBeenCalledTimes(1)
  })

  it('"take incoming" sends a user field.edit with the incoming value', async () => {
    const c = contract({ conflicts: [{ path: 'objectives.C1:0.scuTotal', current: 64, incoming: 80, origin: 'log', at: 'x' }] })
    const api = mockBca({}, { contracts: { C1: c } })
    render(<QuickFix contractId="C1" onClose={() => {}} />)
    fireEvent.click(screen.getByRole('button', { name: 'TAKE INCOMING' }))
    await waitFor(() => expect(api.send).toHaveBeenCalledWith(scuEdit(80)))
  })

  it('resolves a contract-level conflict (reward) with a null objectiveId', async () => {
    const c = contract({ conflicts: [{ path: 'reward', current: 210000, incoming: 1, origin: 'reader', at: 'x' }] })
    const api = mockBca({}, { contracts: { C1: c } })
    render(<QuickFix contractId="C1" onClose={() => {}} />)
    fireEvent.click(screen.getByRole('button', { name: 'TAKE INCOMING' }))
    await waitFor(() =>
      expect(api.send).toHaveBeenCalledWith({
        type: 'field.edit',
        origin: 'user',
        contractId: 'C1',
        objectiveId: null,
        field: 'reward',
        value: 1
      })
    )
  })
})

describe('QuickFix (contract with no parsed objectives)', () => {
  it('adds the first objective as one user batch', async () => {
    const api = mockBca({}, { contracts: { C1: contract({ objectives: [], rawPickup: null }) } })
    const onClose = vi.fn()
    render(<QuickFix contractId="C1" onClose={onClose} />)
    const apply = screen.getByRole('button', { name: 'APPLY & RECALCULATE' })
    // no destinations yet: + DESTINATION drafts the first one
    fireEvent.click(screen.getByRole('button', { name: '+ DESTINATION' }))
    fireEvent.change(screen.getByLabelText('Commodity'), { target: { value: 'Waste' } })
    setScu(48)
    expect(apply).toBeDisabled()
    fireEvent.click(screen.getByRole('button', { name: 'Destination: Seraphim Station' }))
    fireEvent.click(screen.getByRole('button', { name: 'Pickup: Port Tressler' }))
    fireEvent.click(apply)
    await waitFor(() => expect(onClose).toHaveBeenCalled())
    expect(api.sendBatch).toHaveBeenCalledWith([
      { type: 'objective.added', origin: 'user', contractId: 'C1', commodity: 'Waste', scuTotal: 48, rawDestination: 'Seraphim Station' },
      { type: 'field.edit', origin: 'user', contractId: 'C1', objectiveId: 'C1:0', field: 'destination', value: 'seraphim' },
      { type: 'field.edit', origin: 'user', contractId: 'C1', objectiveId: 'C1:0', field: 'pickup', value: 'tressler' }
    ])
  })
})

describe('QuickFix (new contract)', () => {
  it('requires commodity, SCU and destination before Apply enables, then sends contract.manual', async () => {
    const api = mockBca()
    const onClose = vi.fn()
    render(<QuickFix contractId="new" onClose={onClose} />)
    const apply = screen.getByRole('button', { name: 'APPLY & RECALCULATE' })
    expect(apply).toBeDisabled()
    fireEvent.change(screen.getByLabelText('Commodity'), { target: { value: 'Scrap' } })
    expect(apply).toBeDisabled()
    setScu(32)
    expect(apply).toBeDisabled()
    fireEvent.change(screen.getByLabelText('Search destination'), { target: { value: 'sera' } })
    fireEvent.click(screen.getByRole('button', { name: 'Destination: Seraphim Station' }))
    expect(apply).toBeEnabled()
    fireEvent.click(apply)
    await waitFor(() => expect(onClose).toHaveBeenCalled())
    const cmds = vi.mocked(api.sendBatch).mock.calls[0]![0]
    expect(cmds).toHaveLength(1)
    const cmd = cmds[0]!
    expect(cmd.type).toBe('contract.manual')
    if (cmd.type !== 'contract.manual') return
    expect(cmd.origin).toBe('user')
    expect(cmd.contract).toMatchObject({
      status: 'active',
      origin: 'user',
      reward: null,
      provenance: {},
      conflicts: [],
      objectives: [
        { id: `${cmd.contract.id}:0`, commodity: 'Scrap', rawCommodity: 'Scrap', scuTotal: 32, destination: 'seraphim', rawDestination: 'Seraphim Station' }
      ]
    })
    expect(cmd.contract.id).toMatch(/^[0-9a-f-]{36}$/)
  })

  it('previews a new contract once with a stable acceptedAt even when the clock moves between renders', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-11-26T10:00:00.000Z') })
    try {
      const calls: string[] = []
      const preview = vi.fn(async (cmds: Command[]) => {
        const cmd = cmds[0]
        if (cmd?.type === 'contract.manual') calls.push(cmd.contract.acceptedAt)
        // every preview moves the clock, so a per-render timestamp would change the command key
        if (calls.length < 5) vi.setSystemTime(Date.now() + 10) // bounded, so a regression fails the count instead of looping forever
        await new Promise((r) => setTimeout(r, 0))
        return { plan: planView(), diff: diff() }
      })
      mockBca({ preview })
      render(<QuickFix contractId="new" onClose={() => {}} />)
      fireEvent.change(screen.getByLabelText('Commodity'), { target: { value: 'Scrap' } })
      setScu(32)
      vi.setSystemTime(Date.now() + 10)
      fireEvent.click(screen.getByRole('button', { name: 'Destination: Seraphim Station' }))
      await screen.findByRole('region', { name: 'IMPACT PREVIEW' })
      await new Promise((r) => setTimeout(r, 80))
      expect(preview).toHaveBeenCalledTimes(1)
      expect(new Set(calls).size).toBe(1)
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('QuickFix invalid fields', () => {
  it('flags a cleared commodity amber with a reason and disables Apply', () => {
    mockBca()
    render(<QuickFix contractId="C1" onClose={() => {}} />)
    setScu(32)
    const apply = screen.getByRole('button', { name: 'APPLY & RECALCULATE' })
    expect(apply).toBeEnabled()
    fireEvent.change(screen.getByLabelText('Commodity'), { target: { value: '  ' } })
    expect(screen.getByLabelText('Commodity')).toHaveClass('amber')
    expect(screen.getByText('Commodity is required')).toBeInTheDocument()
    expect(apply).toBeDisabled()
  })

  it('flags a cleared reward on an existing contract and disables Apply', () => {
    mockBca()
    render(<QuickFix contractId="C1" onClose={() => {}} />)
    fireEvent.change(screen.getByLabelText('Reward'), { target: { value: '' } })
    expect(screen.getByText('Reward needs a number')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'APPLY & RECALCULATE' })).toBeDisabled()
  })
})
