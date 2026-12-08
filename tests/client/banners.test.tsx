import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { AutoAddBanner } from '../../src/client/components/AutoAddBanner'
import { clearDismissed, CONFIRMATION_BANNER_MS, ERROR_BANNER_MS, ErrorBanner } from '../../src/client/components/banners'
import { ReadBanner } from '../../src/client/components/ReadBanner'
import { useBca } from '../../src/client/BcaProvider'
import { ManifestScreen } from '../../src/client/screens/ManifestScreen'
import { READ_TIMED_OUT } from '@shared/protocol'
import { bcaApi, contract } from './bcaFixtures'
import { read } from './readFixtures'

vi.mock('../../src/client/BcaProvider', () => ({ useBca: vi.fn() }))

/** Owner rule: every banner goes away (inventory: tests/core/bannerAudit.test.ts). */
beforeEach(() => {
  vi.mocked(useBca).mockReset()
  clearDismissed()
})
afterEach(() => vi.useRealTimers())

const wait = (ms: number): void => act(() => void vi.advanceTimersByTime(ms))

describe('timings', () => {
  it('a confirmation goes after 10 s, an error after 30 s', () => {
    expect(CONFIRMATION_BANNER_MS).toBe(10_000)
    expect(ERROR_BANNER_MS).toBe(30_000)
  })
})

describe('an error banner', () => {
  it('has DISMISS and goes by itself after 30 s, not before; another text shows again', () => {
    vi.useFakeTimers()
    const onDismiss = vi.fn()
    const { rerender } = render(<ErrorBanner text="THE SERVER REJECTED THE CHANGE" />)
    wait(ERROR_BANNER_MS - 1)
    expect(screen.getByRole('alert')).toHaveTextContent('THE SERVER REJECTED THE CHANGE')
    wait(1)
    expect(screen.queryByRole('alert')).toBeNull()
    rerender(<ErrorBanner text="ANOTHER ERROR" onDismiss={onDismiss} />)
    fireEvent.click(within(screen.getByRole('alert')).getByRole('button', { name: 'DISMISS' }))
    expect(screen.queryByRole('alert')).toBeNull()
    expect(onDismiss).toHaveBeenCalledTimes(1)
  })

  it('READ FAILED and READ TIMED OUT go by themselves after 30 s; a read to review waits', () => {
    vi.useFakeTimers()
    const empty = { title: null, reward: null, maxBoxSize: null, objectives: [], uncertain: [] }
    for (const failed of [read({ fields: empty, error: 'STAR CITIZEN WINDOW NOT FOUND' }), read({ fields: empty, error: READ_TIMED_OUT })]) {
      const onDismiss = vi.fn()
      const { unmount } = render(<ReadBanner read={failed} matchedTitle={null} onReview={() => {}} onDismiss={onDismiss} />)
      wait(ERROR_BANNER_MS - 1)
      expect(onDismiss).not.toHaveBeenCalled()
      wait(1)
      expect(onDismiss).toHaveBeenCalledTimes(1)
      unmount()
    }
    const onDismiss = vi.fn()
    render(<ReadBanner read={read()} matchedTitle="CX-2291" onReview={() => {}} onDismiss={onDismiss} />)
    wait(ERROR_BANNER_MS * 2)
    expect(onDismiss).not.toHaveBeenCalled()
  })
})

describe('a confirmation banner', () => {
  it('ADDED has ✕ and goes after 10 s; a refused UNDO is an error that stays 30 s with DISMISS', async () => {
    vi.useFakeTimers()
    const onDismiss = vi.fn()
    const { unmount } = render(<AutoAddBanner kind="added" title="CX-1" onOpen={() => {}} onDismiss={onDismiss} />)
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss notice' }))
    expect(onDismiss).toHaveBeenCalledTimes(1)
    wait(CONFIRMATION_BANNER_MS)
    expect(onDismiss).toHaveBeenCalledTimes(2)
    unmount()

    const later = vi.fn()
    render(<AutoAddBanner kind="updated" title="CX-1" onOpen={() => {}} onUndo={() => Promise.reject(new Error('TOO LATE TO UNDO HERE — USE UNDO'))} onDismiss={later} />)
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'UNDO' }))
      await Promise.resolve()
    })
    expect(screen.getByText('TOO LATE TO UNDO HERE — USE UNDO')).toBeInTheDocument()
    wait(CONFIRMATION_BANNER_MS)
    expect(later).not.toHaveBeenCalled()
    wait(ERROR_BANNER_MS - CONFIRMATION_BANNER_MS)
    expect(later).toHaveBeenCalledTimes(1)
  })

  it('a CAPTURE that read another contract says where it went, with UNDO (RRF-R1)', () => {
    render(<AutoAddBanner kind="redirected" title="Bulk Haul For Hire" onOpen={() => {}} onUndo={() => Promise.resolve()} onDismiss={() => {}} />)
    expect(screen.getByRole('status', { name: 'Read applied to another contract' })).toHaveTextContent('READ WAS FOR Bulk Haul For Hire — APPLIED THERE')
    expect(screen.getByRole('button', { name: 'UNDO' })).toBeInTheDocument()
  })
})

describe('banners of a pending contract', () => {
  const bare = contract({ id: 'C2', title: 'Rookie Hauler Needed', objectives: [] })
  const mount = (state: Parameters<typeof bcaApi>[1]): void => {
    vi.mocked(useBca).mockReturnValue(bcaApi({}, state))
  }
  const noObjectives = (): HTMLElement | null => screen.queryByRole('group', { name: /NO OBJECTIVES PARSED/ })

  it('NO OBJECTIVES PARSED never goes by itself; DISMISS hides it on this device, across screens, until it gains objectives', () => {
    vi.useFakeTimers()
    mount({ contracts: { C1: contract(), C2: bare } })
    const { unmount } = render(<ManifestScreen onOpenSettings={() => {}} onAddContract={() => {}} />)
    wait(ERROR_BANNER_MS * 2)
    fireEvent.click(within(noObjectives()!).getByRole('button', { name: 'DISMISS' }))
    expect(noObjectives()).toBeNull()
    // another screen and back
    unmount()
    const again = render(<ManifestScreen onOpenSettings={() => {}} onAddContract={() => {}} />)
    expect(noObjectives()).toBeNull()
    // the contract gains objectives (the banner goes), then loses them again (an UNDO): it shows again
    mount({ contracts: { C1: contract(), C2: { ...bare, objectives: contract().objectives.map((o) => ({ ...o, id: 'C2:0' })) } } })
    again.rerender(<ManifestScreen onOpenSettings={() => {}} onAddContract={() => {}} />)
    mount({ contracts: { C1: contract(), C2: bare } })
    again.rerender(<ManifestScreen onOpenSettings={() => {}} onAddContract={() => {}} />)
    expect(noObjectives()).not.toBeNull()
  })

  it('ALL DELIVERED · MARK COMPLETE? DISMISS holds until it is delivered again after changes', () => {
    mount({ delivered: { 'C1:0': 64 } })
    const { rerender } = render(<ManifestScreen onOpenSettings={() => {}} onAddContract={() => {}} />)
    const offer = (): HTMLElement | null => screen.queryByRole('group', { name: /ALL DELIVERED/ })
    fireEvent.click(within(offer()!).getByRole('button', { name: 'DISMISS' }))
    expect(offer()).toBeNull()
    rerender(<ManifestScreen onOpenSettings={() => {}} onAddContract={() => {}} />)
    expect(offer()).toBeNull()
    // the total was corrected and the rest delivered: another situation
    mount({ contracts: { C1: contract({ objectives: contract().objectives.map((o) => ({ ...o, scuTotal: 80 })) }) }, delivered: { 'C1:0': 80 } })
    rerender(<ManifestScreen onOpenSettings={() => {}} onAddContract={() => {}} />)
    expect(offer()).not.toBeNull()
  })

  it('a dismissed banner of one contract leaves the others', () => {
    mount({ contracts: { C1: contract(), C2: bare, C3: { ...bare, id: 'C3', title: 'Second Hauler' } } })
    render(<ManifestScreen onOpenSettings={() => {}} onAddContract={() => {}} />)
    const rows = screen.getAllByRole('group', { name: /NO OBJECTIVES PARSED/ })
    expect(rows).toHaveLength(2)
    fireEvent.click(within(rows[0]!).getByRole('button', { name: 'DISMISS' }))
    expect(screen.getAllByRole('group', { name: /NO OBJECTIVES PARSED/ })).toHaveLength(1)
    expect(screen.getByRole('group', { name: /NO OBJECTIVES PARSED/ })).toHaveTextContent('Second Hauler')
  })
})
