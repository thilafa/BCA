import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { App } from '../../src/client/App'
import { useBca, type BcaApi } from '../../src/client/BcaProvider'
import { DEFAULT_COSTS } from '@core/plan/travel'
import type { ReadResult } from '@core/reader/types'
import { READ_ALREADY_APPLIED, TOO_LATE_TO_UNDO } from '@shared/protocol'
import { bcaApi, FLIGHT_SETTINGS, OVERLAY_SETTINGS, contract } from './bcaFixtures'
import { read } from './readFixtures'

vi.mock('../../src/client/BcaProvider', async () => ({
  useBca: vi.fn(),
  BcaProvider: ({ children }: { children: React.ReactNode }) => children
}))
vi.mock('../../src/client/screens/ManifestScreen', () => ({ ManifestScreen: () => <div>MANIFEST SCREEN</div> }))

const settings = (autoAddClean: boolean) => ({
  logPath: null,
  channel: 'LIVE',
  costs: { ...DEFAULT_COSTS },
  lanEnabled: false,
  lanHttps: true,
  lanPort: 4787,
  capture: { displayId: null, crop: null, freightCrop: null, hotkey: 'Ctrl+Shift+F9', storeCaptures: true, autoAddClean, autoScanOnAccept: true, shutterSound: true },
  reader: { provider: 'ocr' as const, claudeModel: 'm', claudeWorkspaceIdSet: false, openaiModel: null },
  // the first-run guide was shown: a shipless state would open it over these reviews
  logConfirm: 'ask' as const, guideShown: true, overlay: OVERLAY_SETTINGS, flight: FLIGHT_SETTINGS
})

/** a read of an offer no contract has yet */
const NEW_READ = read({
  matchedContractId: null,
  fields: {
    ...read().fields,
    title: 'CX-9999',
    objectives: [{ commodity: 'Scrap', scuTotal: 8, pickupId: 'tressler', rawPickup: 'Port Tressler', destinationId: 'everus', rawDestination: 'Everus Harbor' }]
  }
})
/** the log's contract for read(): reward and box size not known yet */
const logged = { contracts: { C1: contract({ reward: null, maxBoxSize: null }) } }

const mount = (over: Partial<BcaApi>, state?: Parameters<typeof bcaApi>[1], autoAdd = true): BcaApi => {
  const api = bcaApi({ settings: settings(autoAdd), ...over }, state)
  vi.mocked(useBca).mockReturnValue(api)
  return api
}

beforeEach(() => vi.mocked(useBca).mockReset())
afterEach(() => vi.useRealTimers())

describe('auto-adding clean scans', () => {
  it('a clean read of a new contract is added with the APPLY batch, and says ADDED with OPEN and UNDO', async () => {
    const api = mount({ read: NEW_READ, undoableRead: 'R1' })
    render(<App />)
    await waitFor(() => expect(api.sendBatch).toHaveBeenCalledTimes(1))
    const [cmds, readId] = vi.mocked(api.sendBatch).mock.calls[0]!
    expect(readId).toBe('R1')
    expect(cmds).toEqual([expect.objectContaining({ type: 'contract.manual', contract: expect.objectContaining({ id: 'read-R1', title: 'CX-9999' }) })])
    const banner = await screen.findByRole('status', { name: 'Contract added' })
    expect(banner).toHaveTextContent('ADDED · CX-9999')
    expect(screen.queryByRole('button', { name: 'REVIEW' })).toBeNull()
    expect(screen.getByRole('button', { name: 'UNDO' })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'OPEN' }))
    expect(api.openContractDetail).toHaveBeenCalledWith('read-R1')
  })

  it('a clean read that only fills the one matching contract is applied and says UPDATED', async () => {
    const api = mount({ read: read() }, logged)
    render(<App />)
    expect(await screen.findByRole('status', { name: 'Contract updated' })).toHaveTextContent('UPDATED · CX-2291')
    expect(vi.mocked(api.sendBatch).mock.calls[0]![0]).toEqual([
      expect.objectContaining({ field: 'maxBoxSize', value: 16 }),
      expect.objectContaining({ field: 'reward', value: 210000 })
    ])
  })

  it.each<[string, ReadResult, Parameters<typeof bcaApi>[1]]>([
    ['an uncertain field', read({ fields: { ...read().fields, uncertain: ['maxBoxSize'] } }), logged],
    ['a reader warning', read({ error: 'CLAUDE KEY NEEDS A WORKSPACE ID — SET IT IN SETTINGS' }), logged],
    ['an ambiguous match', read(), { contracts: { ...logged.contracts, C2: contract({ id: 'C2', reward: null, maxBoxSize: null, objectives: [{ ...contract().objectives[0]!, id: 'C2:0' }] }) } }],
    ['a contradicting value', read({ fields: { ...read().fields, reward: 250000 } }), undefined],
    [
      'a pickup over the total',
      read({
        ...NEW_READ,
        fields: {
          ...NEW_READ.fields,
          objectives: [
            {
              ...NEW_READ.fields.objectives[0]!,
              pickupId: null,
              rawPickup: null,
              pickups: [
                { locationId: 'tressler', rawLocation: 'Port Tressler', scu: 6 },
                { locationId: 'seraphim', rawLocation: 'Seraphim Station', scu: 6 }
              ]
            }
          ]
        }
      }),
      undefined
    ]
  ])('%s opens the review as before', async (_, r, state) => {
    const api = mount({ read: r }, state)
    render(<App />)
    fireEvent.click(await screen.findByRole('button', { name: 'REVIEW' }))
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    expect(api.sendBatch).not.toHaveBeenCalled()
    expect(screen.queryByRole('status', { name: 'Contract added' })).toBeNull()
  })

  it('UNDO reverts exactly that apply by its read id, and the read comes back to review', async () => {
    const api = mount({ read: NEW_READ, undoableRead: 'R1' })
    render(<App />)
    fireEvent.click(await screen.findByRole('button', { name: 'UNDO' }))
    await waitFor(() => expect(api.undo).toHaveBeenCalledWith('R1'))
    expect(api.undo).toHaveBeenCalledTimes(1)
    await waitFor(() => expect(screen.queryByRole('status', { name: 'Contract added' })).toBeNull())
    expect(api.restoreRead).toHaveBeenCalledWith(NEW_READ)
  })

  it('UNDO goes away once anything else was done since, and a refused UNDO only says so', async () => {
    const api = mount({ read: NEW_READ, undoableRead: 'R1', undo: vi.fn().mockRejectedValue(new Error(TOO_LATE_TO_UNDO)) })
    const { rerender } = render(<App />)
    fireEvent.click(await screen.findByRole('button', { name: 'UNDO' }))
    expect(await screen.findByText(TOO_LATE_TO_UNDO)).toBeInTheDocument()
    expect(screen.queryByRole('alert')).toBeNull()
    expect(api.restoreRead).not.toHaveBeenCalled()
    // another user action on any client: the snapshot no longer names this read
    vi.mocked(useBca).mockReturnValue({ ...api, undoableRead: null })
    rerender(<App />)
    expect(screen.queryByRole('button', { name: 'UNDO' })).toBeNull()
    expect(screen.getByRole('button', { name: 'OPEN' })).toBeInTheDocument()
  })

  // a confirmation: 10 s (CONFIRMATION_BANNER_MS, banner audit), and ✕ closes it sooner
  it('the banner goes away on its own after 10 s', async () => {
    vi.useFakeTimers()
    mount({ read: NEW_READ })
    render(<App />)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0)
    })
    expect(screen.getByRole('status', { name: 'Contract added' })).toBeInTheDocument()
    await act(async () => {
      await vi.advanceTimersByTimeAsync(9000)
    })
    expect(screen.getByRole('status', { name: 'Contract added' })).toBeInTheDocument()
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1500)
    })
    expect(screen.queryByRole('status', { name: 'Contract added' })).toBeNull()
  })

  it('with AUTO-ADD CLEAN SCANS off the review always opens', async () => {
    const api = mount({ read: NEW_READ }, undefined, false)
    render(<App />)
    fireEvent.click(screen.getByRole('button', { name: 'REVIEW' }))
    expect(screen.getByRole('dialog', { name: 'New contract' })).toBeInTheDocument()
    expect(api.sendBatch).not.toHaveBeenCalled()
  })

  it('a read is never auto-applied twice; one another client applied first says ADDED with no UNDO of its own', async () => {
    const api = mount({ read: NEW_READ, undoableRead: 'R1', sendBatch: vi.fn().mockResolvedValue({ ok: false, error: READ_ALREADY_APPLIED }) })
    const { rerender } = render(<App />)
    expect(await screen.findByRole('status', { name: 'Contract added' })).toHaveTextContent('ADDED · CX-9999')
    expect(screen.queryByRole('button', { name: 'UNDO' })).toBeNull()
    // new snapshots with the same read do not send it again
    vi.mocked(useBca).mockReturnValue({ ...api, state: { ...api.state! } })
    rerender(<App />)
    rerender(<App />)
    expect(api.sendBatch).toHaveBeenCalledTimes(1)
  })

  it('a refused auto-apply leaves the read to review', async () => {
    const api = mount({ read: NEW_READ, sendBatch: vi.fn().mockResolvedValue({ ok: false, error: 'boom' }) })
    render(<App />)
    expect(await screen.findByRole('button', { name: 'REVIEW' })).toBeInTheDocument()
    expect(api.sendBatch).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('status', { name: 'Contract added' })).toBeNull()
  })
})
