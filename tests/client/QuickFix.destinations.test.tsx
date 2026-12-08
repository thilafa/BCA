import { beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import type { ReadResult } from '@core/reader/types'
import { useBca } from '../../src/client/BcaProvider'
import { QuickFix } from '../../src/client/components/QuickFix'
import { bcaApi, contract } from './bcaFixtures'
import { read } from './readFixtures'

vi.mock('../../src/client/BcaProvider', () => ({ useBca: vi.fn() }))

beforeEach(() => vi.mocked(useBca).mockReset())

const mockBca = (...args: Parameters<typeof bcaApi>): ReturnType<typeof bcaApi> => {
  const api = bcaApi(...args)
  vi.mocked(useBca).mockReturnValue(api)
  return api
}

/** the log's contract with no objectives (the game logged none) */
const BARE = contract({ id: 'M-1', title: 'Rookie Hauler Needed', reward: null, maxBoxSize: null, objectives: [], rawPickup: null })

/** type a total into an SCU field and commit it with Enter */
const setScu = (label: string, n: number): void => {
  const input = screen.getByRole('textbox', { name: `${label} value` })
  fireEvent.change(input, { target: { value: String(n) } })
  fireEvent.keyDown(input, { key: 'Enter' })
}
const row = (name: string): HTMLElement => screen.getByRole('group', { name })
const apply = (): HTMLElement => screen.getByRole('button', { name: 'APPLY & RECALCULATE' })

describe('+ DESTINATION in Quick Fix', () => {
  it('a contract with no objectives shows NO DESTINATIONS YET; + DESTINATION drafts a NEW row that blocks APPLY until complete', async () => {
    const api = mockBca({}, { contracts: { [BARE.id]: BARE } })
    const onClose = vi.fn()
    render(<QuickFix contractId="M-1" onClose={onClose} />)
    expect(screen.getByRole('button', { name: 'CAPTURE FROM SCREEN' })).toBeInTheDocument()
    const empty = screen.getByRole('group', { name: 'NO DESTINATIONS YET' })
    expect(apply()).toBeDisabled()
    fireEvent.click(within(empty).getByRole('button', { name: '+ DESTINATION' }))
    expect(screen.queryByRole('group', { name: 'NO DESTINATIONS YET' })).toBeNull()
    const added = row('DESTINATION 1 · NEW')
    expect(added).toHaveClass('new')
    expect(within(added).getByText('NEEDS COMMODITY, SCU, DESTINATION — FILL IT IN OR REMOVE IT')).toBeInTheDocument()
    fireEvent.change(within(added).getByLabelText('Commodity'), { target: { value: 'Waste' } })
    setScu('SCU', 48)
    expect(apply()).toBeDisabled()
    fireEvent.click(within(added).getByRole('button', { name: 'Destination: Seraphim Station' }))
    fireEvent.click(within(added).getByRole('button', { name: 'Pickup: Port Tressler' }))
    expect(within(added).queryByText(/NEEDS/)).toBeNull()
    expect(apply()).toBeEnabled()
    fireEvent.click(apply())
    await waitFor(() => expect(onClose).toHaveBeenCalled())
    expect(api.sendBatch).toHaveBeenCalledWith([
      { type: 'objective.added', origin: 'user', contractId: 'M-1', commodity: 'Waste', scuTotal: 48, rawDestination: 'Seraphim Station' },
      { type: 'field.edit', origin: 'user', contractId: 'M-1', objectiveId: 'M-1:0', field: 'destination', value: 'seraphim' },
      { type: 'field.edit', origin: 'user', contractId: 'M-1', objectiveId: 'M-1:0', field: 'pickup', value: 'tressler' }
    ])
  })

  it('adds a destination to a contract with one: the pickup is prefilled from destination 1, and APPLY adds it in one batch', async () => {
    const api = mockBca()
    const onClose = vi.fn()
    render(<QuickFix contractId="C1" onClose={onClose} />)
    const saved = row('DESTINATION 1')
    expect(saved).not.toHaveClass('new')
    // a saved objective cannot be removed here
    expect(within(saved).queryByRole('button', { name: /Remove destination/ })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '+ DESTINATION' }))
    const added = row('DESTINATION 2 · NEW')
    expect(within(added).getByText('SAME AS DESTINATION 1')).toBeInTheDocument()
    expect(within(added).getByRole('button', { name: 'Pickup 2: Port Tressler' })).toHaveAttribute('aria-pressed', 'true')
    fireEvent.change(within(added).getByLabelText('Commodity 2'), { target: { value: 'Waste' } })
    setScu('SCU 2', 8)
    fireEvent.click(within(added).getByRole('button', { name: 'Destination 2: Everus Harbor' }))
    fireEvent.click(apply())
    await waitFor(() => expect(onClose).toHaveBeenCalled())
    expect(api.sendBatch).toHaveBeenCalledWith([
      { type: 'objective.added', origin: 'user', contractId: 'C1', commodity: 'Waste', scuTotal: 8, rawDestination: 'Everus Harbor' },
      { type: 'field.edit', origin: 'user', contractId: 'C1', objectiveId: 'C1:1', field: 'destination', value: 'everus' },
      { type: 'field.edit', origin: 'user', contractId: 'C1', objectiveId: 'C1:1', field: 'pickup', value: 'tressler' }
    ])
  })

  it('a contract saved with an id gap (:0 and :2): two new rows are :3 and :4, as the store numbers them, and the pins name them', async () => {
    const c = contract()
    const gold = { ...c.objectives[0]!, id: 'C1:2', commodity: 'Gold', rawCommodity: 'Gold', destination: 'everus', rawDestination: 'Everus Harbor' }
    const api = mockBca({}, { contracts: { C1: { ...c, objectives: [c.objectives[0]!, gold] } } })
    const onClose = vi.fn()
    render(<QuickFix contractId="C1" onClose={onClose} />)
    fireEvent.click(screen.getByRole('button', { name: '+ DESTINATION' }))
    fireEvent.click(screen.getByRole('button', { name: '+ DESTINATION' }))
    for (const [n, commodity, place] of [[3, 'Waste', 'Everus Harbor'], [4, 'Scrap', 'Seraphim Station']] as const) {
      const added = row(`DESTINATION ${n} · NEW`)
      fireEvent.change(within(added).getByLabelText(`Commodity ${n}`), { target: { value: commodity } })
      setScu(`SCU ${n}`, 8)
      fireEvent.click(within(added).getByRole('button', { name: `Destination ${n}: ${place}` }))
    }
    fireEvent.click(apply())
    await waitFor(() => expect(onClose).toHaveBeenCalled())
    const cmds = vi.mocked(api.sendBatch).mock.calls[0]![0]
    expect(cmds.filter((x) => x.type === 'objective.added').map((x) => x.type === 'objective.added' && x.commodity)).toEqual(['Waste', 'Scrap'])
    expect(cmds.filter((x) => x.type === 'field.edit').map((x) => x.type === 'field.edit' && `${x.objectiveId}.${x.field}`)).toEqual([
      'C1:3.destination',
      'C1:3.pickup',
      'C1:4.destination',
      'C1:4.pickup'
    ])
  })

  it('a placeholder destination the owner replaces is not sent as the row text, so the store merges nothing (review #4)', async () => {
    const base = read().fields.objectives[0]!
    const unplaced = { ...base, destinationId: null, rawDestination: 'Location Name' }
    const r = read({ id: 'R-P', matchedContractId: 'M-1', fields: { ...read().fields, objectives: [unplaced, unplaced] } })
    const api = mockBca({}, { contracts: { [BARE.id]: BARE } })
    const onClose = vi.fn()
    render(<QuickFix contractId="M-1" read={r} onClose={onClose} />)
    fireEvent.click(within(row('DESTINATION 1 · NEW')).getByRole('button', { name: 'Destination 1: Seraphim Station' }))
    fireEvent.click(within(row('DESTINATION 2 · NEW')).getByRole('button', { name: 'Destination 2: Everus Harbor' }))
    fireEvent.click(apply())
    await waitFor(() => expect(onClose).toHaveBeenCalled())
    const cmds = vi.mocked(api.sendBatch).mock.calls[0]![0]
    expect(cmds.filter((x) => x.type === 'objective.added').map((x) => x.type === 'objective.added' && x.rawDestination)).toEqual(['Seraphim Station', 'Everus Harbor'])
    expect(cmds.some((x) => x.type === 'field.edit' && x.rawText !== undefined)).toBe(false)
  })

  describe('the log gives the contract objectives under rows this edit drafted (review #8, CF-R20)', () => {
    const LOGGED = { ...BARE, objectives: [{ ...contract().objectives[0]!, id: 'M-1:0' }] }
    const NOTICE = /THE GAME LOG CHANGED THIS CONTRACT'S DESTINATIONS/

    it('a read drafted on the bare contract is drafted again against them, and the drawer says so', () => {
      const base = read().fields.objectives[0]!
      const r = read({ id: 'R-B', matchedContractId: 'M-1', fields: { ...read().fields, reward: 99000, objectives: [base, { ...base, commodity: 'Gold', destinationId: 'everus', rawDestination: 'Everus Harbor' }] } })
      mockBca({}, { contracts: { [BARE.id]: BARE } })
      const { rerender } = render(<QuickFix contractId="M-1" read={r} onClose={() => {}} />)
      expect(row('DESTINATION 2 · NEW')).toBeInTheDocument()
      vi.mocked(useBca).mockReturnValue(bcaApi({}, { contracts: { [BARE.id]: LOGGED } }))
      rerender(<QuickFix contractId="M-1" read={r} onClose={() => {}} />)
      expect(screen.getByRole('status')).toHaveTextContent(NOTICE)
      // the read now fills the log's objective, as a read of a contract with objectives does
      expect(row('DESTINATION 1')).not.toHaveClass('new')
      expect(screen.getByLabelText('Reward')).toHaveValue('99000')
    })

    it('a + DESTINATION row whose id the log took is cleared, never sent as edits of the log objective', () => {
      mockBca({}, { contracts: { [BARE.id]: BARE } })
      const { rerender } = render(<QuickFix contractId="M-1" onClose={() => {}} />)
      fireEvent.click(screen.getByRole('button', { name: '+ DESTINATION' }))
      fireEvent.change(within(row('DESTINATION 1 · NEW')).getByLabelText('Commodity'), { target: { value: 'Waste' } })
      vi.mocked(useBca).mockReturnValue(bcaApi({}, { contracts: { [BARE.id]: LOGGED } }))
      rerender(<QuickFix contractId="M-1" onClose={() => {}} />)
      expect(screen.getByRole('status')).toHaveTextContent(NOTICE)
      expect(screen.getByLabelText('Commodity')).toHaveValue('Agricium')
      expect(screen.queryByRole('group', { name: /· NEW/ })).toBeNull()
    })

    it('a CAPTURE FROM SCREEN asked on the bare contract and answered after the log gave it objectives is drafted against them, and the drawer says so', async () => {
      const base = read().fields.objectives[0]!
      const objectives: ReadResult['fields']['objectives'] = [base, { ...base, commodity: 'Gold', destinationId: 'everus', rawDestination: 'Everus Harbor' }]
      const fill = read({ id: 'R-C', matchedContractId: 'M-1', target: { contractId: 'M-1', mode: 'fill' }, fields: { ...read().fields, reward: 99000, objectives } })
      let answer: (ack: { ok: boolean; read?: ReadResult }) => void = () => {}
      const readNow = vi.fn(() => new Promise<{ ok: boolean; read?: ReadResult }>((resolve) => (answer = resolve)))
      mockBca({ readNow }, { contracts: { [BARE.id]: BARE } })
      const { rerender } = render(<QuickFix contractId="M-1" onClose={() => {}} />)
      fireEvent.click(screen.getByRole('button', { name: 'CAPTURE FROM SCREEN' }))
      await waitFor(() => expect(readNow).toHaveBeenCalled())
      // while the read runs, the game log adds the contract's objective
      vi.mocked(useBca).mockReturnValue(bcaApi({ readNow }, { contracts: { [BARE.id]: LOGGED } }))
      rerender(<QuickFix contractId="M-1" onClose={() => {}} />)
      expect(screen.queryByRole('status')).toBeNull()
      act(() => answer({ ok: true, read: fill }))
      await screen.findByText(/FROM SCREEN CAPTURE/)
      expect(screen.getByRole('status')).toHaveTextContent(NOTICE)
      // drafted as a read of a contract with objectives: it fills the log's objective, no row is paired by position
      expect(row('DESTINATION 1')).not.toHaveClass('new')
      expect(screen.queryByRole('group', { name: /· NEW/ })).toBeNull()
      expect(screen.getByLabelText('Reward')).toHaveValue('99000')
    })
  })

  it('the prefilled pickup can be changed, which drops the SAME AS note', () => {
    mockBca()
    render(<QuickFix contractId="C1" onClose={() => {}} />)
    fireEvent.click(screen.getByRole('button', { name: '+ DESTINATION' }))
    const added = row('DESTINATION 2 · NEW')
    fireEvent.click(within(added).getByRole('button', { name: 'Pickup 2: Everus Harbor' }))
    expect(within(added).queryByText('SAME AS DESTINATION 1')).toBeNull()
  })

  it('✕ removes a new row; the drawer goes back to what it was', () => {
    mockBca()
    render(<QuickFix contractId="C1" onClose={() => {}} />)
    fireEvent.click(screen.getByRole('button', { name: '+ DESTINATION' }))
    expect(apply()).toBeDisabled()
    fireEvent.click(within(row('DESTINATION 2 · NEW')).getByRole('button', { name: 'Remove destination 2' }))
    expect(screen.queryByRole('group', { name: 'DESTINATION 2 · NEW' })).toBeNull()
    expect(screen.getByLabelText('Commodity')).toHaveValue('Agricium')
  })

  it('a new row with the commodity and destination of another is refused inline instead of failing the batch', () => {
    mockBca()
    render(<QuickFix contractId="C1" onClose={() => {}} />)
    fireEvent.click(screen.getByRole('button', { name: '+ DESTINATION' }))
    const added = row('DESTINATION 2 · NEW')
    fireEvent.change(within(added).getByLabelText('Commodity 2'), { target: { value: 'agricium' } })
    setScu('SCU 2', 8)
    fireEvent.click(within(added).getByRole('button', { name: 'Destination 2: Seraphim Station' }))
    expect(within(added).getByText('SAME COMMODITY AND DESTINATION AS DESTINATION 1 — CHANGE ITS SCU INSTEAD')).toBeInTheDocument()
    expect(apply()).toBeDisabled()
    fireEvent.click(within(added).getByRole('button', { name: 'Destination 2: Everus Harbor' }))
    expect(apply()).toBeEnabled()
  })

  it('a capture into a bare contract drafts its rows as NEW; the owner removes one and adds one before APPLY', async () => {
    const base = read().fields.objectives[0]!
    const objectives: ReadResult['fields']['objectives'] = [base, { ...base, commodity: 'Gold', destinationId: 'everus', rawDestination: 'Everus Harbor' }]
    const fill = read({ id: 'R-T', matchedContractId: 'M-1', target: { contractId: 'M-1', mode: 'fill' }, fields: { ...read().fields, objectives } })
    const api = mockBca({ readNow: vi.fn().mockResolvedValue({ ok: true, read: fill }) }, { contracts: { [BARE.id]: BARE } })
    const onClose = vi.fn()
    render(<QuickFix contractId="M-1" onClose={onClose} />)
    fireEvent.click(screen.getByRole('button', { name: 'CAPTURE FROM SCREEN' }))
    await waitFor(() => expect(api.readNow).toHaveBeenCalledWith({ contractId: 'M-1', mode: 'fill' }))
    await screen.findByText(/FROM SCREEN CAPTURE/)
    expect(row('DESTINATION 1 · NEW')).toBeInTheDocument()
    expect(screen.getByLabelText('Commodity 2')).toHaveValue('Gold')
    fireEvent.click(within(row('DESTINATION 2 · NEW')).getByRole('button', { name: 'Remove destination 2' }))
    fireEvent.click(screen.getByRole('button', { name: '+ DESTINATION' }))
    const added = row('DESTINATION 2 · NEW')
    fireEvent.change(within(added).getByLabelText('Commodity 2'), { target: { value: 'Scrap' } })
    setScu('SCU 2', 4)
    fireEvent.click(within(added).getByRole('button', { name: 'Destination 2: Port Tressler' }))
    fireEvent.click(apply())
    await waitFor(() => expect(onClose).toHaveBeenCalled())
    const [cmds, readId] = vi.mocked(api.sendBatch).mock.calls[0]!
    expect(readId).toBe('R-T')
    expect(cmds.filter((c) => c.type === 'objective.added').map((c) => c.type === 'objective.added' && c.commodity)).toEqual(['Agricium', 'Scrap'])
    expect(cmds).toEqual(expect.arrayContaining([{ type: 'field.edit', origin: 'user', contractId: 'M-1', objectiveId: 'M-1:1', field: 'destination', value: 'tressler' }]))
  })

  it("a capture that read another contract fills nothing here and waits in that contract's read banner (RRF-R1)", async () => {
    const OTHER = contract({ id: 'B-1', title: 'Bulk Haul For Hire', reward: null, maxBoxSize: null, objectives: [], rawPickup: null })
    const fill = read({ id: 'R-X', matchedContractId: 'M-1', target: { contractId: 'M-1', mode: 'fill' }, fields: { ...read().fields, title: 'Bulk Haul For Hire' } })
    const api = mockBca({ readNow: vi.fn().mockResolvedValue({ ok: true, read: fill }) }, { contracts: { [BARE.id]: BARE, [OTHER.id]: OTHER } })
    render(<QuickFix contractId="M-1" onClose={vi.fn()} />)
    fireEvent.click(screen.getByRole('button', { name: 'CAPTURE FROM SCREEN' }))
    expect(await screen.findByText(/READ WAS FOR BULK HAUL FOR HIRE — NOTHING WAS FILLED/)).toBeInTheDocument()
    expect(screen.getByRole('group', { name: 'NO DESTINATIONS YET' })).toBeInTheDocument()
    expect(api.restoreRead).toHaveBeenCalledWith(expect.not.objectContaining({ target: expect.anything() }))
    expect(vi.mocked(api.restoreRead).mock.calls[0]![0]).toMatchObject({ id: 'R-X', fields: { title: 'Bulk Haul For Hire' } })
  })

  it("a capture whose title is only near another contract's fills this editor, never goes back as an untargeted read (review fix)", async () => {
    const OTHER = contract({ id: 'B-1', title: 'Bulk Haul For Hire', reward: null, maxBoxSize: null, objectives: [], rawPickup: null })
    const fill = read({ id: 'R-N', matchedContractId: 'M-1', target: { contractId: 'M-1', mode: 'fill' }, fields: { ...read().fields, title: 'Bulk Haul For Hira' } })
    const api = mockBca({ readNow: vi.fn().mockResolvedValue({ ok: true, read: fill }) }, { contracts: { [BARE.id]: BARE, [OTHER.id]: OTHER } })
    render(<QuickFix contractId="M-1" onClose={vi.fn()} />)
    fireEvent.click(screen.getByRole('button', { name: 'CAPTURE FROM SCREEN' }))
    await screen.findByText(/FROM SCREEN CAPTURE/)
    expect(row('DESTINATION 1 · NEW')).toBeInTheDocument()
    expect(screen.getByText(/READ TITLE IS NEAR BULK HAUL FOR HIRE — CHECK IT IS THIS CONTRACT BEFORE APPLY/)).toBeInTheDocument()
    expect(api.restoreRead).not.toHaveBeenCalled()
  })

  it('a capture that read another contract that AUTO-ADD applies says it was applied there (review fix)', async () => {
    const OTHER = contract({ id: 'B-1', title: 'Bulk Haul For Hire', reward: null, maxBoxSize: null, objectives: [], rawPickup: null })
    const fill = read({ id: 'R-Y', matchedContractId: 'M-1', target: { contractId: 'M-1', mode: 'fill' }, fields: { ...read().fields, title: 'Bulk Haul For Hire' } })
    const settings = { capture: { autoAddClean: true } } as unknown as NonNullable<ReturnType<typeof bcaApi>['settings']>
    const api = mockBca({ settings, readNow: vi.fn().mockResolvedValue({ ok: true, read: fill }) }, { contracts: { [BARE.id]: BARE, [OTHER.id]: OTHER } })
    render(<QuickFix contractId="M-1" onClose={vi.fn()} />)
    fireEvent.click(screen.getByRole('button', { name: 'CAPTURE FROM SCREEN' }))
    expect(await screen.findByText('READ WAS FOR BULK HAUL FOR HIRE — APPLIED THERE; NOTHING WAS FILLED HERE')).toBeInTheDocument()
    expect(api.restoreRead).toHaveBeenCalled()
  })

  it('a new contract can take a second destination, removable while there are two', () => {
    mockBca()
    render(<QuickFix contractId="new" onClose={() => {}} />)
    expect(screen.queryByRole('button', { name: /Remove destination/ })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '+ DESTINATION' }))
    expect(screen.getAllByRole('button', { name: /Remove destination/ })).toHaveLength(2)
    fireEvent.click(screen.getByRole('button', { name: 'Remove destination 1' }))
    expect(screen.queryByRole('button', { name: /Remove destination/ })).toBeNull()
  })
})
