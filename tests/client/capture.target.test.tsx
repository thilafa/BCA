import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { App } from '../../src/client/App'
import { useBca, type BcaApi } from '../../src/client/BcaProvider'
import type { ReadAck } from '../../src/client/connection'
import { planAutoApply } from '../../src/client/components/autoApply'
import { readChoice } from '../../src/client/components/readModel'
import { FILL_GOT_FREIGHT, QuickFix } from '../../src/client/components/QuickFix'
import { ManifestScreen } from '../../src/client/screens/ManifestScreen'
import { DEFAULT_COSTS } from '@core/plan/travel'
import type { ReadResult } from '@core/reader/types'
import { CAPTURE_WINDOW_NOT_FOUND, READ_QUEUE_FULL } from '@shared/protocol'
import { bcaApi, FLIGHT_SETTINGS, OVERLAY_SETTINGS, contract, LOCATIONS } from './bcaFixtures'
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
  guideShown: true, overlay: OVERLAY_SETTINGS, flight: FLIGHT_SETTINGS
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
    render(<ManifestScreen onOpenSettings={() => {}} onAddContract={() => {}} />)
    const row = screen.getByRole('group', { name: /NO OBJECTIVES PARSED/ })
    const buttons = within(row).getAllByRole('button')
    expect(buttons.map((b) => b.textContent)).toEqual(['CAPTURE', 'FIX', 'DISMISS'])
    expect(buttons[0]).toHaveClass('primary', 'touch-target')
    fireEvent.click(buttons[0]!)
    await waitFor(() => expect(api.readNow).toHaveBeenCalledWith({ contractId: 'M-1', mode: 'apply' }))
  })

  it('a refusal that brings no read (the read queue is full) is shown on the Manifest', async () => {
    mount({ readNow: vi.fn().mockResolvedValue({ ok: false, error: READ_QUEUE_FULL }) }, bareState)
    render(<ManifestScreen onOpenSettings={() => {}} onAddContract={() => {}} />)
    fireEvent.click(within(screen.getByRole('group', { name: /NO OBJECTIVES PARSED/ })).getByRole('button', { name: 'CAPTURE' }))
    expect(await screen.findByText(READ_QUEUE_FULL)).toBeInTheDocument()
  })
})

describe('a targeted read in the app', () => {
  it('a clean one is applied to its contract whatever its title, even with AUTO-ADD CLEAN SCANS off, with UNDO', async () => {
    const api = mount({ read: targeted('apply'), ownRead: 'R-T', undoableRead: 'R-T' }, bareState, false)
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

  it('only the client that asked applies it (its UNDO is there); another one shows no banner and applies nothing (CF-R16)', () => {
    for (const autoAdd of [false, true]) {
      const api = mount({ read: targeted('apply'), ownRead: null }, bareState, autoAdd)
      const { unmount } = render(<App />)
      expect(api.sendBatch).not.toHaveBeenCalled()
      expect(screen.queryByRole('status', { name: 'Screen read' })).toBeNull()
      unmount()
    }
    // an uncertain one is a review like any read, on every device
    mount({ read: targeted('apply', { fields: { ...targeted('apply').fields, uncertain: ['reward'] } }), ownRead: null }, bareState)
    render(<App />)
    expect(screen.getByRole('status', { name: 'Screen read' })).toHaveTextContent('MATCHED Rookie Hauler Needed')
  })

  it('on another device, the snapshot of its apply (before read.applied) never flashes the banner (CF-R16)', () => {
    mount({ read: targeted('apply'), ownRead: null }, bareState)
    const { rerender } = render(<App />)
    expect(screen.queryByRole('status', { name: 'Screen read' })).toBeNull()
    // the store broadcasts the applied contract while the read is still the latest one
    const applied = contract({ id: 'M-1', title: 'Rookie Hauler Needed', objectives: [{ ...contract().objectives[0]!, id: 'M-1:0' }] })
    const after = mount({ read: targeted('apply'), ownRead: null }, { contracts: { C1: contract(), [applied.id]: applied } })
    // against it there is nothing left to apply
    expect(planAutoApply(targeted('apply'), after.state!, new Map(LOCATIONS.map((l) => [l.id, l])), '2026-11-30T12:00:00.000Z').ok).toBe(false)
    rerender(<App />)
    expect(screen.queryByRole('status', { name: 'Screen read' })).toBeNull()
    expect(after.sendBatch).not.toHaveBeenCalled()
  })

  it('a failed one shows READ FAILED', () => {
    mount({ read: FAILED('apply'), ownRead: 'R-T' }, bareState)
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
    // an inherited property of the contracts object is no contract
    for (const contractId of ['constructor', 'toString']) {
      const odd = targeted('apply', { target: { contractId, mode: 'apply' } })
      expect(planAutoApply(odd, state, locations, at)).toEqual({ ok: false, reason: 'invalid' })
      // it is matched as a read without a target
      expect(readChoice(odd, state)).toEqual(readChoice({ ...odd, target: undefined }, state))
    }
  })
})

describe('CAPTURE FROM SCREEN in the contract editor', () => {
  it('fills the fields from the capture in amber, applies nothing until APPLY, and DISCARD CHANGES goes back', async () => {
    let answer: (ack: { ok: boolean; read?: ReadResult }) => void = () => {}
    const api = mount({ readNow: vi.fn(() => new Promise<ReadAck>((resolve) => (answer = resolve))) }, bareState)
    render(<QuickFix contractId="M-1" onClose={() => {}} />)
    const button = screen.getByRole('button', { name: 'CAPTURE FROM SCREEN' })
    expect(button).toHaveClass('primary', 'touch-target')
    fireEvent.click(button)
    await waitFor(() => expect(api.readNow).toHaveBeenCalledWith({ contractId: 'M-1', mode: 'fill' }))
    expect(screen.getByRole('button', { name: 'READING…' })).toBeDisabled()
    // the read comes back with the ack, to this editor only (CF-R15)
    act(() => answer({ ok: true, read: targeted('fill') }))
    expect(await screen.findByText(/FROM SCREEN CAPTURE/)).toBeInTheDocument()
    expect(api.dismissRead).not.toHaveBeenCalled()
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
    const api = mount({ readNow: vi.fn().mockResolvedValue({ ok: true, read: targeted('fill') }) }, bareState)
    const onClose = vi.fn()
    render(<QuickFix contractId="M-1" onClose={onClose} />)
    fireEvent.click(screen.getByRole('button', { name: 'CAPTURE FROM SCREEN' }))
    await waitFor(() => expect(api.readNow).toHaveBeenCalled())
    await screen.findByText(/FROM SCREEN CAPTURE/)
    fireEvent.click(screen.getByRole('button', { name: 'APPLY & RECALCULATE' }))
    await waitFor(() => expect(onClose).toHaveBeenCalled())
    const [cmds, readId] = vi.mocked(api.sendBatch).mock.calls[0]!
    expect(readId).toBe('R-T')
    expect(cmds[0]).toMatchObject({ type: 'objective.added', contractId: 'M-1', commodity: 'Agricium' })
  })

  it('a refusal, a failed read or a freight terminal read leaves the fields alone and is said in the editor', async () => {
    const answers = [
      { ok: false, error: READ_QUEUE_FULL },
      { ok: false, error: CAPTURE_WINDOW_NOT_FOUND, read: FAILED('fill') },
      { ok: true, read: targeted('fill', { fields: { title: null, reward: null, maxBoxSize: null, objectives: [], uncertain: [] }, freight: {} as never }) }
    ]
    const readNow = vi.fn()
    for (const a of answers) readNow.mockResolvedValueOnce(a)
    const api = mount({ readNow }, bareState)
    const { rerender } = render(<QuickFix contractId="M-1" onClose={() => {}} />)
    for (const text of [READ_QUEUE_FULL, `READ FAILED · ${CAPTURE_WINDOW_NOT_FOUND}`, FILL_GOT_FREIGHT]) {
      fireEvent.click(screen.getByRole('button', { name: 'CAPTURE FROM SCREEN' }))
      expect(await screen.findByText(text)).toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'CAPTURE FROM SCREEN' })).toBeEnabled()
    }
    // the shared read (a free scan, the review's) never fills the editor
    vi.mocked(useBca).mockReturnValue({ ...api, read: read({ id: 'R-free' }) })
    rerender(<QuickFix contractId="M-1" onClose={() => {}} />)
    expect(screen.queryByText(/FROM SCREEN CAPTURE/)).toBeNull()
    expect(screen.getByRole('group', { name: 'NO DESTINATIONS YET' })).toBeInTheDocument()
  })

  it('a new contract draft has no CAPTURE FROM SCREEN (a capture needs a contract to bind to)', () => {
    mount({})
    render(<QuickFix contractId="new" onClose={() => {}} />)
    expect(screen.queryByRole('button', { name: 'CAPTURE FROM SCREEN' })).toBeNull()
  })
})
