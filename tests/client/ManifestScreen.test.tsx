import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { ManifestScreen } from '../../src/client/screens/ManifestScreen'
import { useBca } from '../../src/client/BcaProvider'
import { bcaApi, contract, line, planView } from './bcaFixtures'

vi.mock('../../src/client/BcaProvider', () => ({ useBca: vi.fn() }))

const mockBca = (...args: Parameters<typeof bcaApi>): ReturnType<typeof bcaApi> => {
  const api = bcaApi(...args)
  vi.mocked(useBca).mockReturnValue(api)
  return api
}

beforeEach(() => vi.mocked(useBca).mockReset())
afterEach(() => vi.useRealTimers())

describe('ManifestScreen', () => {
  it('tapping a SCU cell opens an inline Stepper and confirming sends one user field.edit', async () => {
    const api = mockBca()
    render(<ManifestScreen onOpenSettings={() => {}} onAddContract={() => {}} />)
    fireEvent.click(screen.getByRole('button', { name: /edit scu/i }))
    fireEvent.click(screen.getByRole('button', { name: 'Decrease' }))
    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }))
    expect(api.send).toHaveBeenCalledTimes(1)
    expect(api.send).toHaveBeenCalledWith({
      type: 'field.edit',
      origin: 'user',
      contractId: 'C1',
      objectiveId: 'C1:0',
      field: 'scuTotal',
      value: 63
    })
    await screen.findByRole('button', { name: /edit scu/i })
  })

  it('shows the server error when an inline edit is rejected', async () => {
    mockBca({ send: vi.fn().mockResolvedValue({ ok: false, error: 'scuTotal is below the cargo already aboard' }) })
    render(<ManifestScreen onOpenSettings={() => {}} onAddContract={() => {}} />)
    fireEvent.click(screen.getByRole('button', { name: /edit scu/i }))
    fireEvent.click(screen.getByRole('button', { name: 'Decrease' }))
    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('scuTotal is below the cargo already aboard')
  })

  it('renders an unmatched destination as raw text in the amber UNMATCHED group', () => {
    const c = contract()
    const obj = { ...c.objectives[0]!, destination: null, rawDestination: 'Everus Harbour' }
    mockBca(
      { plan: planView({ unmatched: [{ contractId: 'C1', objectiveId: 'C1:0', field: 'destination', raw: 'Everus Harbour' }] }) },
      { contracts: { C1: { ...c, objectives: [obj] } } }
    )
    render(<ManifestScreen onOpenSettings={() => {}} onAddContract={() => {}} />)
    expect(screen.getByText('UNMATCHED')).toHaveClass('amber')
    expect(screen.getByText('Everus Harbour')).toHaveClass('amber')
  })

  it('groups active contracts by destination with totals and shows boxes as count x size', () => {
    const done = contract({ id: 'C2', title: 'DONE-1', status: 'completed' })
    mockBca({}, { contracts: { C1: contract(), C2: done } })
    render(<ManifestScreen onOpenSettings={() => {}} onAddContract={() => {}} />)
    const group = screen.getByRole('region', { name: /Seraphim Station/ })
    expect(group).toHaveTextContent('1 CONTRACT')
    expect(group).toHaveTextContent('64 SCU')
    expect(within(group).getByText('4×16')).toBeInTheDocument()
    expect(within(group).queryByText('DONE-1')).toBeNull()
    // Polish 4: a finished contract stays in the Manifest, greyed, until the run is archived
    expect(within(screen.getByRole('region', { name: 'FINISHED CONTRACTS' })).getByText('DONE-1')).toBeInTheDocument()
  })

  it('marks a field with a conflict amber', () => {
    const c = contract({
      conflicts: [{ path: 'objectives.C1:0.scuTotal', current: 64, incoming: 80, origin: 'log', at: 'x' }]
    })
    mockBca({}, { contracts: { C1: c } })
    render(<ManifestScreen onOpenSettings={() => {}} onAddContract={() => {}} />)
    expect(screen.getByRole('button', { name: /edit scu/i })).toHaveClass('amber')
  })

  it('shows a red NO SHIP SELECTED banner linking to Settings when capacity is null', () => {
    mockBca({ plan: planView({ capacity: null }) })
    const onOpenSettings = vi.fn()
    render(<ManifestScreen onOpenSettings={onOpenSettings} onAddContract={() => {}} />)
    const banner = screen.getByText(/NO SHIP SELECTED/).closest('[role="alert"]') as HTMLElement
    expect(banner).toHaveClass('red')
    fireEvent.click(within(banner).getByRole('button', { name: /settings/i }))
    expect(onOpenSettings).toHaveBeenCalled()
  })

  it('lists unfittable cargo in an amber banner', () => {
    // a box larger than the hold
    mockBca({ plan: planView({ capacity: 16, unfittable: [line({ commodity: 'Quantanium', scu: 32, boxes: [32] })] }) })
    render(<ManifestScreen onOpenSettings={() => {}} onAddContract={() => {}} />)
    const banner = screen.getByText(/UNFITTABLE/).closest('[role="alert"]') as HTMLElement
    expect(banner).toHaveClass('amber')
    expect(banner).toHaveTextContent('Quantanium')
  })

  it('cargo that fits but the route leaves out is CARGO NOT IN ROUTE, with its reason (RRF-R6)', () => {
    mockBca({ plan: planView({ method: 'manual', unfittable: [line({ commodity: 'Quantanium', scu: 32, boxes: [32] })] }) })
    render(<ManifestScreen onOpenSettings={() => {}} onAddContract={() => {}} />)
    const banner = screen.getByText('CARGO NOT IN ROUTE').closest('[role="alert"]') as HTMLElement
    expect(banner).toHaveTextContent('NOT IN ROUTE · 32 SCU QUANTANIUM')
    expect(banner).toHaveTextContent('YOUR MANUAL ORDER CANNOT LOAD IT ON THE WAY')
  })

  it('oversized and left-out cargo together are two groups, each under its own title (RVF-R7)', () => {
    mockBca({
      plan: planView({
        capacity: 16,
        unfittable: [line({ commodity: 'Quantanium', scu: 32, boxes: [32] }), line({ objectiveId: 'C1:1', commodity: 'Gold', scu: 8, boxes: [8] })]
      })
    })
    render(<ManifestScreen onOpenSettings={() => {}} onAddContract={() => {}} />)
    const banner = screen.getByRole('alert', { name: 'CARGO OUT OF THE ROUTE' })
    const oversized = within(banner).getByRole('group', { name: 'UNFITTABLE CARGO' })
    const left = within(banner).getByRole('group', { name: 'CARGO NOT IN ROUTE' })
    expect(oversized).toHaveTextContent('Quantanium · 32 SCU')
    expect(oversized).not.toHaveTextContent('Gold')
    expect(left).toHaveTextContent('NOT IN ROUTE · 8 SCU GOLD')
    expect(left).not.toHaveTextContent('QUANTANIUM')
  })

  it('computes the run summary and the hold load', () => {
    mockBca()
    render(<ManifestScreen onOpenSettings={() => {}} onAddContract={() => {}} />)
    // Polish 4 (M11): the side panel is the route ahead; the reward is the summary's STILL TO EARN
    const run = screen.getByRole('region', { name: 'ROUTE AHEAD' })
    expect(run).toHaveTextContent('ROUTE AHEAD')
    expect(run).not.toHaveTextContent('REWARD')
    expect(run).not.toHaveTextContent('210,000')
    expect(within(run).getByText('STOPS').nextSibling).toHaveTextContent('2')
    expect(within(run).getByText('BOXES').nextSibling).toHaveTextContent('4')
    expect(screen.getByRole('region', { name: 'HOLD LOAD' })).toHaveTextContent('64 / 696 SCU')
  })

  it('shows a parse warning chip that lists the raw lines', () => {
    mockBca({}, { parseWarnings: [{ line: 'weird log line', at: 't' }] })
    render(<ManifestScreen onOpenSettings={() => {}} onAddContract={() => {}} />)
    const chip = screen.getByRole('button', { name: '1 LOG WARNINGS' })
    expect(chip).toHaveClass('amber')
    fireEvent.click(chip)
    expect(screen.getByText('weird log line')).toBeInTheDocument()
  })

  it('DISMISS next to the LOG WARNINGS chip sends one user dismiss, list open or not', async () => {
    const api = mockBca({}, { parseWarnings: [{ line: 'weird log line', at: 't' }] })
    render(<ManifestScreen onOpenSettings={() => {}} onAddContract={() => {}} />)
    const dismiss = screen.getByRole('button', { name: 'DISMISS LOG WARNINGS' })
    expect(dismiss).toHaveClass('touch-target', 'primary')
    fireEvent.click(screen.getByRole('button', { name: '1 LOG WARNINGS' }))
    expect(screen.getByRole('button', { name: 'DISMISS LOG WARNINGS' })).toBeInTheDocument()
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'DISMISS LOG WARNINGS' }))
    })
    expect(api.send).toHaveBeenCalledTimes(1)
    expect(api.send).toHaveBeenCalledWith({ type: 'parse.warnings.dismiss', origin: 'user' })
  })

  it('shows no DISMISS without log warnings', () => {
    mockBca()
    render(<ManifestScreen onOpenSettings={() => {}} onAddContract={() => {}} />)
    expect(screen.queryByRole('button', { name: 'DISMISS LOG WARNINGS' })).toBeNull()
  })

  it('shows ROUTE RECALCULATED after a user edit reorders stops, then auto-hides', async () => {
    vi.useFakeTimers()
    const api = mockBca()
    const { rerender } = render(<ManifestScreen onOpenSettings={() => {}} onAddContract={() => {}} />)
    fireEvent.click(screen.getByRole('button', { name: /edit scu/i }))
    fireEvent.click(screen.getByRole('button', { name: 'Increase' }))
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Confirm' }))
    })
    expect(api.send).toHaveBeenCalled()
    const next = planView()
    const reordered = { ...next, stops: [next.stops[1]!, next.stops[0]!], travelGm: -24 }
    vi.mocked(useBca).mockReturnValue({ ...api, plan: reordered })
    rerender(<ManifestScreen onOpenSettings={() => {}} onAddContract={() => {}} />)
    expect(screen.getByRole('status')).toHaveTextContent('ROUTE RECALCULATED · 2 STOPS REORDERED · -34.0 Gm')
    // a confirmation: CONFIRMATION_BANNER_MS (10 s, banner audit)
    act(() => void vi.advanceTimersByTime(10_100))
    expect(screen.queryByText(/ROUTE RECALCULATED/)).toBeNull()
  })

  it('does not show the notice for plan changes the user did not cause', () => {
    const api = mockBca()
    const { rerender } = render(<ManifestScreen onOpenSettings={() => {}} onAddContract={() => {}} />)
    const next = planView()
    vi.mocked(useBca).mockReturnValue({ ...api, plan: { ...next, stops: [next.stops[1]!, next.stops[0]!] } })
    rerender(<ManifestScreen onOpenSettings={() => {}} onAddContract={() => {}} />)
    expect(screen.queryByText(/ROUTE RECALCULATED/)).toBeNull()
  })

  it('UNDO calls undo and shows the error text if it rejects', async () => {
    const api = mockBca({ undo: vi.fn().mockRejectedValue(new Error('nothing to undo')) })
    render(<ManifestScreen onOpenSettings={() => {}} onAddContract={() => {}} />)
    fireEvent.click(screen.getByRole('button', { name: 'UNDO' }))
    expect(api.undo).toHaveBeenCalled()
    expect(await screen.findByRole('alert')).toHaveTextContent('nothing to undo')
  })

  it('offers MARK COMPLETE when every objective of an active contract is delivered', async () => {
    const api = mockBca({}, { delivered: { 'C1:0': 64 } })
    render(<ManifestScreen onOpenSettings={() => {}} onAddContract={() => {}} />)
    const offer = screen.getByRole('group', { name: /CX-2291/ })
    expect(offer).toHaveTextContent('ALL DELIVERED · MARK COMPLETE?')
    fireEvent.click(within(offer).getByRole('button', { name: 'MARK COMPLETE' }))
    expect(api.send).toHaveBeenCalledWith({ type: 'contract.ended', origin: 'user', id: 'C1', status: 'completed' })
    await screen.findByRole('button', { name: 'UNDO' })
  })

  it('does not offer MARK COMPLETE while cargo is still due', () => {
    mockBca({}, { delivered: { 'C1:0': 63 } })
    render(<ManifestScreen onOpenSettings={() => {}} onAddContract={() => {}} />)
    expect(screen.queryByText(/ALL DELIVERED/)).toBeNull()
  })

  it('shows an active contract with no parsed objectives as an amber row that opens Quick Fix', () => {
    const empty = contract({ id: 'C2', title: 'Rookie Hauler Needed', objectives: [] })
    mockBca({}, { contracts: { C1: contract(), C2: empty } })
    render(<ManifestScreen onOpenSettings={() => {}} onAddContract={() => {}} />)
    const row = screen.getByRole('group', { name: /NO OBJECTIVES PARSED/ })
    expect(row).toHaveClass('amber')
    expect(row).toHaveTextContent('Rookie Hauler Needed')
    fireEvent.click(within(row).getByRole('button', { name: 'FIX' }))
    expect(screen.getByRole('dialog', { name: /Fix contract Rookie Hauler Needed/ })).toBeInTheDocument()
  })

  it('marks the box chips amber with MAX BOX — when the max box size is unknown', () => {
    mockBca({}, { contracts: { C1: contract({ maxBoxSize: null }) } })
    render(<ManifestScreen onOpenSettings={() => {}} onAddContract={() => {}} />)
    const group = screen.getByRole('region', { name: /Seraphim Station/ })
    const chip = within(group).getByText(/^MAX BOX/)
    expect(chip).toHaveClass('amber')
    expect(chip).toHaveTextContent('MAX BOX —')
    expect(within(chip).getByText('—')).toHaveClass('value-missing')
    expect(within(group).getByText('4×16')).toHaveClass('amber')
  })

  it('UNDO with nothing to undo shows a neutral notice, not an error', async () => {
    mockBca({ undo: vi.fn().mockRejectedValue(new Error('NOTHING TO UNDO')) })
    render(<ManifestScreen onOpenSettings={() => {}} onAddContract={() => {}} />)
    fireEvent.click(screen.getByRole('button', { name: 'UNDO' }))
    const notice = await screen.findByRole('status')
    expect(notice).toHaveTextContent('NOTHING TO UNDO')
    expect(notice).toHaveClass('notice')
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('+ CONTRACT asks the shell for the + CONTRACT chooser (spec §7a); it opens no form of its own', () => {
    mockBca()
    const onAddContract = vi.fn()
    render(<ManifestScreen onOpenSettings={() => {}} onAddContract={onAddContract} />)
    fireEvent.click(screen.getByRole('button', { name: '+ CONTRACT' }))
    expect(onAddContract).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('dialog', { name: /new contract/i })).toBeNull()
  })
})
