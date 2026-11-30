import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { App } from '../../src/client/App'
import { useBca, type BcaApi } from '../../src/client/BcaProvider'
import { planAutoApply } from '../../src/client/components/autoApply'
import { QuickFix } from '../../src/client/components/QuickFix'
import { ManifestScreen } from '../../src/client/screens/ManifestScreen'
import { DEFAULT_COSTS } from '@core/plan/travel'
import type { ReadResult } from '@core/reader/types'
import { CAPTURE_WINDOW_NOT_FOUND, READ_BUSY } from '@shared/protocol'
import { bcaApi, contract, LOCATIONS } from './bcaFixtures'
import { read } from './readFixtures'

vi.mock('../../src/client/BcaProvider', async () => ({
  useBca: vi.fn(),
  BcaProvider: ({ children }: { children: React.ReactNode }) => children
}))

const settings = (autoAddClean: boolean) => ({
  logPath: null,
  channel: 'LIVE',
  costs: { ...DEFAULT_COSTS },
  lanEnabled: false,
  lanHttps: true,
  lanPort: 4787,
  capture: { displayId: null, crop: null, freightCrop: null, hotkey: 'Ctrl+Shift+F9', storeCaptures: true, autoAddClean, autoScanOnAccept: true, shutterSound: true },
  reader: { provider: 'ocr' as const, claudeModel: 'm', claudeWorkspaceIdSet: false, openaiModel: null },
  logConfirm: 'ask' as const,
  guideShown: true
})

/** the log's contract with no objectives (the game logged none) */
const BARE = contract({ id: 'M-1', title: 'Rookie Hauler Needed', reward: null, maxBoxSize: null, objectives: [], rawPickup: null })
const bareState = { contracts: { C1: contract(), [BARE.id]: BARE } }
/** a clean read of BARE whose title the OCR got differently: a target never needs the title */
const targeted = (mode: 'apply' | 'fill', over: Partial<ReadResult> = {}): ReadResult =>
  read({ id: 'R-T', matchedContractId: 'M-1', target: { contractId: 'M-1', mode }, fields: { ...read().fields, title: 'Rookie Haulr Needd' }, ...over })
const FAILED = (mode: 'apply' | 'fill'): ReadResult =>
  targeted(mode, { fields: { title: null, reward: null, maxBoxSize: null, objectives: [], uncertain: [] }, error: CAPTURE_WINDOW_NOT_FOUND })

const mount = (over: Partial<BcaApi>, state?: Parameters<typeof bcaApi>[1], autoAdd = true): BcaApi => {
  const api = bcaApi({ settings: settings(autoAdd), ...over }, state)
  vi.mocked(useBca).mockReturnValue(api)
  return api
}

beforeEach(() => vi.mocked(useBca).mockReset())
afterEach(() => vi.useRealTimers())

describe('CAPTURE on the NO OBJECTIVES PARSED banner', () => {
  it('sits before FIX as a primary button and asks for a read bound to that contract', async () => {
    const api = mount({}, bareState)
    render(<ManifestScreen onOpenSettings={() => {}} />)
    const row = screen.getByRole('group', { name: /NO OBJECTIVES PARSED/ })
    const buttons = within(row).getAllByRole('button')
    expect(buttons.map((b) => b.textContent)).toEqual(['CAPTURE', 'FIX', 'DISMISS'])
    expect(buttons[0]).toHaveClass('primary', 'touch-target')
    fireEvent.click(buttons[0]!)
    await waitFor(() => expect(api.readNow).toHaveBeenCalledWith({ contractId: 'M-1', mode: 'apply' }))
  })

  it('a refusal that brings no read (another read running) is shown on the Manifest', async () => {
    mount({ readNow: vi.fn().mockResolvedValue({ ok: false, error: READ_BUSY }) }, bareState)
    render(<ManifestScreen onOpenSettings={() => {}} />)
    fireEvent.click(within(screen.getByRole('group', { name: /NO OBJECTIVES PARSED/ })).getByRole('button', { name: 'CAPTURE' }))
    expect(await screen.findByText(READ_BUSY)).toBeInTheDocument()
  })
})

describe('a targeted read in the app', () => {
  it('a clean one is applied to its contract whatever its title, even with AUTO-ADD CLEAN SCANS off, with UNDO', async () => {
    const api = mount({ read: targeted('apply'), undoableRead: 'R-T' }, bareState, false)
    render(<App />)
    await waitFor(() => expect(api.sendBatch).toHaveBeenCalledTimes(1))
    const [cmds, readId] = vi.mocked(api.sendBatch).mock.calls[0]!
    expect(readId).toBe('R-T')
    expect(cmds[0]).toMatchObject({ type: 'objective.added', contractId: 'M-1', commodity: 'Agricium', scuTotal: 64 })
    const banner = await screen.findByRole('status', { name: 'Contract updated' })
    expect(banner).toHaveTextContent('UPDATED · Rookie Hauler Needed')
    expect(within(banner).getByRole('button', { name: 'UNDO' })).toBeInTheDocument()
  })

  it('an uncertain one opens its contract in the review, not a match by title', () => {
    const unsure = targeted('apply', { fields: { ...targeted('apply').fields, uncertain: ['reward'] } })
    const api = mount({ read: unsure }, bareState)
    render(<App />)
    expect(api.sendBatch).not.toHaveBeenCalled()
    expect(screen.getByRole('status', { name: 'Screen read' })).toHaveTextContent('MATCHED Rookie Hauler Needed')
    fireEvent.click(screen.getByRole('button', { name: 'REVIEW' }))
    expect(screen.getByRole('dialog', { name: 'Fix contract Rookie Hauler Needed' })).toBeInTheDocument()
  })

  it('a fill read belongs to the editor that asked: no banner and no auto-apply; a failed one shows READ FAILED', () => {
    const api = mount({ read: targeted('fill') }, bareState)
    const { unmount } = render(<App />)
    expect(screen.queryByRole('status', { name: 'Screen read' })).toBeNull()
    expect(api.sendBatch).not.toHaveBeenCalled()
    unmount()
    mount({ read: FAILED('fill') }, bareState)
    render(<App />)
    expect(screen.getByRole('alert', { name: 'Screen read failed' })).toHaveTextContent(CAPTURE_WINDOW_NOT_FOUND)
  })

  it('planAutoApply: a fill read is never applied, and a target that ended or is gone is not either', () => {
    const at = '2026-11-30T12:00:00.000Z'
    const locations = new Map(LOCATIONS.map((l) => [l.id, l]))
    const state = bcaApi({}, bareState).state!
    expect(planAutoApply(targeted('fill'), state, locations, at)).toEqual({ ok: false, reason: 'fill' })
    const abandoned = { ...state, contracts: { ...state.contracts, 'M-1': { ...BARE, status: 'abandoned' as const } } }
    expect(planAutoApply(targeted('apply'), abandoned, locations, at)).toEqual({ ok: false, reason: 'ended' })
    const gone = { ...state, contracts: { C1: state.contracts.C1! } }
    expect(planAutoApply(targeted('apply'), gone, locations, at)).toEqual({ ok: false, reason: 'invalid' })
  })
})

describe('CAPTURE FROM SCREEN in the contract editor', () => {
  it('fills the fields from the capture in amber, applies nothing until APPLY, and DISCARD CHANGES goes back', async () => {
    const api = mount({}, bareState)
    const { rerender } = render(<QuickFix contractId="M-1" onClose={() => {}} />)
    const button = screen.getByRole('button', { name: 'CAPTURE FROM SCREEN' })
    expect(button).toHaveClass('primary', 'touch-target')
    fireEvent.click(button)
    await waitFor(() => expect(api.readNow).toHaveBeenCalledWith({ contractId: 'M-1', mode: 'fill' }))
    expect(screen.getByRole('button', { name: 'READING…' })).toBeDisabled()
    // the read arrives
    vi.mocked(useBca).mockReturnValue({ ...api, read: targeted('fill') })
    rerender(<QuickFix contractId="M-1" onClose={() => {}} />)
    expect(await screen.findByText(/FROM SCREEN CAPTURE/)).toBeInTheDocument()
    expect(api.dismissRead).toHaveBeenCalled()
    expect(screen.getByLabelText('Commodity')).toHaveValue('Agricium')
    expect(screen.getByLabelText('Commodity')).toHaveClass('amber')
    expect(screen.getByLabelText('Reward')).toHaveValue('210000')
    expect(screen.getByLabelText('Reward')).toHaveClass('amber')
    expect(api.sendBatch).not.toHaveBeenCalled()
    // an owner's change is no longer the capture's
    fireEvent.change(screen.getByLabelText('Commodity'), { target: { value: 'Gold' } })
    expect(screen.getByLabelText('Commodity')).not.toHaveClass('amber')
    fireEvent.click(screen.getByRole('button', { name: 'DISCARD CHANGES' }))
    // back to the contract as it is: no destinations yet
    expect(screen.getByRole('group', { name: 'NO DESTINATIONS YET' })).toBeInTheDocument()
    expect(screen.queryByLabelText('Commodity')).toBeNull()
    expect(screen.queryByText(/FROM SCREEN CAPTURE/)).toBeNull()
    expect(screen.getByRole('button', { name: 'DISCARD' })).toBeInTheDocument()
  })

  it('APPLY sends the captured values in one batch, naming the read', async () => {
    const api = mount({}, bareState)
    const onClose = vi.fn()
    const { rerender } = render(<QuickFix contractId="M-1" onClose={onClose} />)
    fireEvent.click(screen.getByRole('button', { name: 'CAPTURE FROM SCREEN' }))
    await waitFor(() => expect(api.readNow).toHaveBeenCalled())
    vi.mocked(useBca).mockReturnValue({ ...api, read: targeted('fill') })
    rerender(<QuickFix contractId="M-1" onClose={onClose} />)
    await screen.findByText(/FROM SCREEN CAPTURE/)
    fireEvent.click(screen.getByRole('button', { name: 'APPLY & RECALCULATE' }))
    await waitFor(() => expect(onClose).toHaveBeenCalled())
    const [cmds, readId] = vi.mocked(api.sendBatch).mock.calls[0]!
    expect(readId).toBe('R-T')
    expect(cmds[0]).toMatchObject({ type: 'objective.added', contractId: 'M-1', commodity: 'Agricium' })
  })

  it('a read for another contract, a free scan, or a refusal leaves the fields alone; a refusal is shown', async () => {
    const api = mount({ readNow: vi.fn().mockResolvedValue({ ok: false, error: READ_BUSY }) }, bareState)
    const { rerender } = render(<QuickFix contractId="M-1" onClose={() => {}} />)
    fireEvent.click(screen.getByRole('button', { name: 'CAPTURE FROM SCREEN' }))
    expect(await screen.findByText(READ_BUSY)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'CAPTURE FROM SCREEN' })).toBeEnabled()
    vi.mocked(useBca).mockReturnValue({ ...api, readNow: vi.fn().mockResolvedValue({ ok: true }) })
    rerender(<QuickFix contractId="M-1" onClose={() => {}} />)
    fireEvent.click(screen.getByRole('button', { name: 'CAPTURE FROM SCREEN' }))
    for (const other of [read({ id: 'R-free' }), targeted('fill', { id: 'R-other', target: { contractId: 'C1', mode: 'fill' } })]) {
      vi.mocked(useBca).mockReturnValue({ ...api, read: other })
      rerender(<QuickFix contractId="M-1" onClose={() => {}} />)
    }
    expect(screen.queryByText(/FROM SCREEN CAPTURE/)).toBeNull()
    expect(screen.getByRole('group', { name: 'NO DESTINATIONS YET' })).toBeInTheDocument()
  })

  it('a new contract draft has no CAPTURE FROM SCREEN (a capture needs a contract to bind to)', () => {
    mount({})
    render(<QuickFix contractId="new" onClose={() => {}} />)
    expect(screen.queryByRole('button', { name: 'CAPTURE FROM SCREEN' })).toBeNull()
  })
})
