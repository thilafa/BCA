import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { App } from '../../src/client/App'
import { useBca } from '../../src/client/BcaProvider'
import { DEFAULT_COSTS } from '@core/plan/travel'
import { CAPTURE_NO_CROP } from '@shared/protocol'
import { objective } from '../builders'
import { bcaApi, FLIGHT_SETTINGS, OVERLAY_SETTINGS, contract, goTo } from './bcaFixtures'
import { read } from './readFixtures'

vi.mock('../../src/client/BcaProvider', async () => ({
  useBca: vi.fn(),
  BcaProvider: ({ children }: { children: React.ReactNode }) => children
}))
vi.mock('../../src/client/screens/ManifestScreen', () => ({ ManifestScreen: () => <div>MANIFEST SCREEN</div> }))

const SETTINGS = {
  logPath: null,
  channel: 'LIVE',
  costs: { ...DEFAULT_COSTS },
  lanEnabled: false,
  lanHttps: true,
  lanPort: 4787,
  capture: { displayId: null, crop: null, freightCrop: null, hotkey: 'Ctrl+Shift+F9', storeCaptures: true, autoAddClean: true, autoScanOnAccept: true, shutterSound: true },
  reader: { provider: 'ocr' as const, claudeModel: 'm', claudeWorkspaceIdSet: false, openaiModel: null },
  logConfirm: 'ask' as const, guideShown: false, overlay: OVERLAY_SETTINGS, flight: FLIGHT_SETTINGS
}

beforeEach(() => vi.mocked(useBca).mockReset())

/** a read of another offer than the fixture contract C1 */
const OTHER = read({
  matchedContractId: null,
  fields: {
    ...read().fields,
    title: 'CX-9999',
    objectives: [{ commodity: 'Scrap', scuTotal: 8, pickupId: 'tressler', rawPickup: 'Port Tressler', destinationId: 'everus', rawDestination: 'Everus Harbor' }]
  }
})
/** the contract the log creates for OTHER once the owner accepts it in game */
const LOGGED = contract({
  id: 'L9',
  title: 'CX-9999',
  objectives: [objective({ id: 'L9:0', commodity: 'Scrap', scuTotal: 8, pickup: 'tressler', rawPickup: 'Port Tressler', destination: 'everus', rawDestination: 'Everus Harbor' })]
})
const withContracts = (...cs: ReturnType<typeof contract>[]) => ({ contracts: Object.fromEntries(cs.map((c) => [c.id, c])) })

describe('App read flow', () => {
  it('+ CONTRACT › CAPTURE SCREEN reads once (SCAN until the top band went, spec §7a)', async () => {
    const api = bcaApi()
    vi.mocked(useBca).mockReturnValue(api)
    render(<App />)
    fireEvent.click(screen.getByRole('button', { name: '+ CONTRACT' }))
    fireEvent.click(screen.getByRole('button', { name: 'CAPTURE SCREEN' }))
    await waitFor(() => expect(api.readNow).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Add a contract' })).toBeNull())
    expect(api.readNow).toHaveBeenCalledTimes(1)
  })

  it('+ CONTRACT › CAPTURE SCREEN is off while the PC is unreachable, as SCAN was; ENTER BY HAND stays on', () => {
    const api = bcaApi({ connected: false })
    vi.mocked(useBca).mockReturnValue(api)
    render(<App />)
    fireEvent.click(screen.getByRole('button', { name: '+ CONTRACT' }))
    expect(screen.getByRole('button', { name: 'CAPTURE SCREEN' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'ENTER BY HAND' })).toBeEnabled()
    fireEvent.click(screen.getByRole('button', { name: 'CAPTURE SCREEN' }))
    expect(api.readNow).not.toHaveBeenCalled()
  })

  it('a result shows the banner and REVIEW opens Quick Fix prefilled; nothing is applied', async () => {
    const api = bcaApi({ read: read({ fields: { ...read().fields, reward: 250000 } }) })
    vi.mocked(useBca).mockReturnValue(api)
    render(<App />)
    expect(screen.getByRole('status', { name: 'Screen read' })).toHaveTextContent('MATCHED CX-2291')
    fireEvent.click(screen.getByRole('button', { name: 'REVIEW' }))
    expect(await screen.findByRole('dialog', { name: 'Fix contract CX-2291' })).toBeInTheDocument()
    expect(screen.getByLabelText('Reward')).toHaveValue('250000')
    expect(api.sendBatch).not.toHaveBeenCalled()
    expect(api.send).not.toHaveBeenCalled()
  })

  it('a read of an unknown contract opens a new contract draft', () => {
    vi.mocked(useBca).mockReturnValue(bcaApi({ read: OTHER }))
    render(<App />)
    expect(screen.getByRole('status', { name: 'Screen read' })).toHaveTextContent('NEW CONTRACT')
    fireEvent.click(screen.getByRole('button', { name: 'REVIEW' }))
    expect(screen.getByRole('dialog', { name: 'New contract' })).toBeInTheDocument()
  })

  it('DISMISS drops the banner through the connection', () => {
    const api = bcaApi({ read: read() })
    vi.mocked(useBca).mockReturnValue(api)
    render(<App />)
    fireEvent.click(screen.getByRole('button', { name: 'DISMISS' }))
    expect(api.dismissRead).toHaveBeenCalledTimes(1)
  })

  it('a refused CAPTURE SCREEN with no read result shows the reason in red', async () => {
    vi.mocked(useBca).mockReturnValue(bcaApi({ readNow: vi.fn().mockResolvedValue({ ok: false, error: 'SCREEN READING IS NOT AVAILABLE' }) }))
    render(<App />)
    fireEvent.click(screen.getByRole('button', { name: '+ CONTRACT' }))
    fireEvent.click(screen.getByRole('button', { name: 'CAPTURE SCREEN' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('SCREEN READING IS NOT AVAILABLE')
  })

  it('the Settings CALIBRATE button opens the calibration screen (a LAN device is told to use the PC)', async () => {
    vi.mocked(useBca).mockReturnValue(bcaApi({ local: false, settings: SETTINGS }))
    render(<App />)
    goTo('SETTINGS')
    fireEvent.click(screen.getByRole('button', { name: 'CALIBRATE' }))
    expect(await screen.findByText('CALIBRATE ON THE PC RUNNING BCA')).toBeInTheDocument()
  })

  it('matches against the contracts as they are now, not as they were when the screen was read', () => {
    // read before the log had the contract; the log created it since
    vi.mocked(useBca).mockReturnValue(bcaApi({ read: OTHER }, withContracts(contract(), LOGGED)))
    const { unmount } = render(<App />)
    expect(screen.getByRole('status', { name: 'Screen read' })).toHaveTextContent('MATCHED CX-9999')
    fireEvent.click(screen.getByRole('button', { name: 'REVIEW' }))
    expect(screen.getByRole('dialog', { name: 'Fix contract CX-9999' })).toBeInTheDocument()
    unmount()

    // matched when read, abandoned since: never a new contract of its title (CF-R2), REVIEW restores it
    vi.mocked(useBca).mockReturnValue(bcaApi({ read: read() }, withContracts(contract({ status: 'abandoned' }))))
    render(<App />)
    expect(screen.getByRole('status', { name: 'Screen read' })).toHaveTextContent('ABANDONED · CX-2291')
  })

  it('a contract the log created while the new-contract drawer was open stops APPLY and the drawer switches to it', async () => {
    const api = bcaApi({ read: OTHER })
    vi.mocked(useBca).mockReturnValue(api)
    const { rerender } = render(<App />)
    fireEvent.click(screen.getByRole('button', { name: 'REVIEW' }))
    expect(screen.getByRole('dialog', { name: 'New contract' })).toBeInTheDocument()
    vi.mocked(useBca).mockReturnValue({ ...api, state: { ...api.state!, ...withContracts(contract(), LOGGED) } })
    rerender(<App />)
    fireEvent.click(screen.getByRole('button', { name: 'APPLY & RECALCULATE' }))
    expect(await screen.findByRole('dialog', { name: 'Fix contract CX-9999' })).toBeInTheDocument()
    expect(screen.getByText('CX-9999 IS ACTIVE NOW — CHECK THE VALUES AGAIN')).toBeInTheDocument()
    expect(api.sendBatch).not.toHaveBeenCalled()
  })

  // CF-R4: a completed contract of the read's title is never changed, and nothing is created without the owner's choice
  it('a matched contract that was completed while its drawer was open stops APPLY and asks what to do', async () => {
    const api = bcaApi({ read: read({ fields: { ...read().fields, reward: 250000 } }) })
    vi.mocked(useBca).mockReturnValue(api)
    const { rerender } = render(<App />)
    fireEvent.click(screen.getByRole('button', { name: 'REVIEW' }))
    vi.mocked(useBca).mockReturnValue({ ...api, state: { ...api.state!, ...withContracts(contract({ status: 'completed' })) } })
    rerender(<App />)
    fireEvent.click(screen.getByRole('button', { name: 'APPLY & RECALCULATE' }))
    expect(await screen.findByRole('dialog', { name: 'Completed contract' })).toBeInTheDocument()
    expect(screen.getByText('CX-2291 HAS ENDED')).toBeInTheDocument()
    expect(api.sendBatch).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'ADD AS NEW CONTRACT' }))
    expect(screen.getByRole('dialog', { name: 'New contract' })).toBeInTheDocument()
  })

  it('a read of an abandoned or failed contract of the title restores it at APPLY, in the same batch as its values', async () => {
    for (const status of ['abandoned', 'failed'] as const) {
      const api = bcaApi({ read: read({ fields: { ...read().fields, reward: 250000 } }) }, withContracts(contract({ status })))
      vi.mocked(useBca).mockReturnValue(api)
      const { unmount } = render(<App />)
      expect(screen.getByRole('status', { name: 'Screen read' })).toHaveTextContent(`${status.toUpperCase()} · CX-2291`)
      fireEvent.click(screen.getByRole('button', { name: 'REVIEW' }))
      expect(screen.getByRole('dialog', { name: 'Fix contract CX-2291' })).toBeInTheDocument()
      expect(screen.getByText(`${status.toUpperCase()} — APPLY RESTORES IT TO ACTIVE`)).toBeInTheDocument()
      // an ended contract is not ended again from here
      expect(screen.queryByRole('group', { name: 'END CONTRACT' })).toBeNull()
      fireEvent.click(screen.getByRole('button', { name: 'APPLY & RECALCULATE' }))
      await waitFor(() => expect(api.sendBatch).toHaveBeenCalledTimes(1))
      const [cmds, readId] = vi.mocked(api.sendBatch).mock.calls[0]!
      expect(readId).toBe('R1')
      expect(cmds[0]).toEqual({ type: 'contract.restore', origin: 'user', id: 'C1' })
      expect(cmds).toContainEqual({ type: 'field.edit', origin: 'user', contractId: 'C1', objectiveId: null, field: 'reward', value: 250000 })
      unmount()
    }
  })

  it('a read of a completed contract of the title asks first: never applied to it, nothing added silently', () => {
    const api = bcaApi({ read: read() }, withContracts(contract({ status: 'completed' })))
    vi.mocked(useBca).mockReturnValue(api)
    render(<App />)
    expect(screen.getByRole('status', { name: 'Screen read' })).toHaveTextContent('COMPLETED · CX-2291')
    fireEvent.click(screen.getByRole('button', { name: 'REVIEW' }))
    expect(screen.getByRole('dialog', { name: 'Completed contract' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'APPLY & RECALCULATE' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'DISCARD' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(api.sendBatch).not.toHaveBeenCalled()
  })

  it('an active contract of the title the read does not fit is reviewed, not added as a second one (CF-R1)', () => {
    const api = bcaApi({ read: read({ fields: { ...read().fields, objectives: [{ ...read().fields.objectives[0]!, scuTotal: 48 }] } }) })
    vi.mocked(useBca).mockReturnValue(api)
    render(<App />)
    expect(screen.getByRole('status', { name: 'Screen read' })).toHaveTextContent('MATCHED CX-2291')
    expect(api.sendBatch).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'REVIEW' }))
    expect(screen.getByRole('dialog', { name: 'Fix contract CX-2291' })).toBeInTheDocument()
    expect(screen.getByText('WAS 64')).toBeInTheDocument()
  })

  it('APPLY of a new contract sends it under the id of the read, naming the read', async () => {
    const api = bcaApi({ read: OTHER })
    vi.mocked(useBca).mockReturnValue(api)
    render(<App />)
    fireEvent.click(screen.getByRole('button', { name: 'REVIEW' }))
    fireEvent.click(screen.getByRole('button', { name: 'APPLY & RECALCULATE' }))
    await waitFor(() => expect(api.sendBatch).toHaveBeenCalledTimes(1))
    const [cmds, readId] = vi.mocked(api.sendBatch).mock.calls[0]!
    expect(readId).toBe('R1')
    expect(cmds[0]).toMatchObject({ type: 'contract.manual', contract: { id: 'read-R1', title: 'CX-9999' } })
  })

  it('a matched read can still be added as a new contract', async () => {
    const api = bcaApi({ read: read() })
    vi.mocked(useBca).mockReturnValue(api)
    render(<App />)
    fireEvent.click(screen.getByRole('button', { name: 'REVIEW' }))
    fireEvent.click(screen.getByRole('button', { name: 'ADD AS NEW CONTRACT' }))
    expect(screen.getByRole('dialog', { name: 'New contract' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'ADD AS NEW CONTRACT' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'APPLY & RECALCULATE' }))
    // the owner chose a new contract: it is not re-matched away
    await waitFor(() => expect(api.sendBatch).toHaveBeenCalledTimes(1))
    expect(vi.mocked(api.sendBatch).mock.calls[0]![0][0]).toMatchObject({ type: 'contract.manual', contract: { id: 'read-R1' } })
  })

  it('an ambiguous read asks which contract it belongs to, or to add it as new', () => {
    const twin = contract({ id: 'C2', acceptedAt: '2026-11-26T11:30:00.000Z', objectives: [{ ...contract().objectives[0]!, id: 'C2:0' }] })
    vi.mocked(useBca).mockReturnValue(bcaApi({ read: read() }, withContracts(contract(), twin)))
    const { unmount } = render(<App />)
    expect(screen.getByRole('status', { name: 'Screen read' })).toHaveTextContent('2 POSSIBLE CONTRACTS')
    fireEvent.click(screen.getByRole('button', { name: 'REVIEW' }))
    const picker = screen.getByRole('dialog', { name: 'Which contract?' })
    const choices = within(picker).getAllByRole('button', { name: /^CX-2291/ })
    expect(choices).toHaveLength(2)
    fireEvent.click(choices[1]!)
    expect(screen.getByRole('dialog', { name: 'Fix contract CX-2291' })).toBeInTheDocument()
    unmount()

    render(<App />)
    fireEvent.click(screen.getByRole('button', { name: 'REVIEW' }))
    fireEvent.click(screen.getByRole('button', { name: 'ADD AS NEW CONTRACT' }))
    expect(screen.getByRole('dialog', { name: 'New contract' })).toBeInTheDocument()
  })

  it('a read refused for a missing crop offers CALIBRATE on the PC; a LAN device only gets the text', async () => {
    const failed = read({ fields: { title: null, reward: null, maxBoxSize: null, objectives: [], uncertain: [] }, error: CAPTURE_NO_CROP })
    vi.mocked(useBca).mockReturnValue(bcaApi({ read: failed, settings: SETTINGS }))
    const { unmount } = render(<App />)
    fireEvent.click(within(screen.getByRole('alert', { name: 'Screen read failed' })).getByRole('button', { name: 'CALIBRATE' }))
    expect(await screen.findByRole('region', { name: 'CALIBRATE' })).toBeInTheDocument()
    unmount()

    vi.mocked(useBca).mockReturnValue(bcaApi({ read: failed, settings: SETTINGS, local: false }))
    render(<App />)
    expect(screen.getByRole('alert', { name: 'Screen read failed' })).toHaveTextContent(CAPTURE_NO_CROP)
    expect(screen.queryByRole('button', { name: 'CALIBRATE' })).toBeNull()
  })
})
