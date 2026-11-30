import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import type { Contract } from '@core/model/types'
import { useBca } from '../../src/client/BcaProvider'
import { FinishedContracts } from '../../src/client/components/manifest/FinishedContracts'
import { ManifestScreen } from '../../src/client/screens/ManifestScreen'
import { bcaApi, contract } from './bcaFixtures'

vi.mock('../../src/client/BcaProvider', () => ({ useBca: vi.fn() }))

beforeEach(() => {
  vi.mocked(useBca).mockReset()
  localStorage.clear()
})

const done = contract({ id: 'D', title: 'DONE-D', status: 'completed', endedAt: '2026-11-27T10:00:00.000Z' })
const failed = contract({ id: 'F', title: 'FAIL-F', status: 'failed', endedAt: '2026-11-27T10:01:00.000Z' })
const aban = contract({ id: 'A', title: 'ABAN-A', status: 'abandoned', endedAt: '2026-11-27T10:02:00.000Z' })

function setup(list: Contract[] = [done, failed, aban]) {
  const onOpen = vi.fn()
  const onRestore = vi.fn()
  const onRemove = vi.fn()
  render(<FinishedContracts contracts={list} onOpen={onOpen} onRestore={onRestore} onRemove={onRemove} />)
  const ids: Record<string, string> = { 'DONE-D': 'D', 'FAIL-F': 'F', 'ABAN-A': 'A' }
  const row = (title: string): HTMLElement => document.querySelector(`li[data-contract-id="${ids[title]}"]`) as HTMLElement
  return { onOpen, onRestore, onRemove, row }
}

describe('FinishedContracts actions', () => {
  it('abandoned rows offer RESTORE and REMOVE; delivered and failed rows only REMOVE', () => {
    const { row } = setup()
    expect(within(row('ABAN-A')).getByRole('button', { name: 'RESTORE' })).toHaveClass('touch-target')
    expect(within(row('ABAN-A')).getByRole('button', { name: 'REMOVE' })).toHaveClass('touch-target')
    for (const t of ['DONE-D', 'FAIL-F']) {
      expect(within(row(t)).queryByRole('button', { name: 'RESTORE' })).toBeNull()
      expect(within(row(t)).getByRole('button', { name: 'REMOVE' })).toBeInTheDocument()
    }
  })

  it('RESTORE calls onRestore and does not open the detail', () => {
    const { row, onRestore, onOpen } = setup()
    fireEvent.click(within(row('ABAN-A')).getByRole('button', { name: 'RESTORE' }))
    expect(onRestore).toHaveBeenCalledWith('A')
    expect(onOpen).not.toHaveBeenCalled()
  })

  it('REMOVE asks inline; the second REMOVE removes', () => {
    const { row, onRemove, onOpen } = setup()
    fireEvent.click(within(row('DONE-D')).getByRole('button', { name: 'REMOVE' }))
    expect(onRemove).not.toHaveBeenCalled()
    const r = row('DONE-D')
    expect(r).toHaveTextContent('REMOVE "DONE-D"? NOT IN HISTORY OR EARNINGS.')
    expect(r).toHaveClass('asking')
    fireEvent.click(within(r).getByRole('button', { name: 'REMOVE' }))
    expect(onRemove).toHaveBeenCalledWith('D')
    expect(onOpen).not.toHaveBeenCalled()
  })

  it('CANCEL calls nothing and restores the row', () => {
    const { row, onRemove } = setup()
    fireEvent.click(within(row('FAIL-F')).getByRole('button', { name: 'REMOVE' }))
    fireEvent.click(screen.getByRole('button', { name: 'CANCEL' }))
    expect(onRemove).not.toHaveBeenCalled()
    expect(screen.queryByRole('button', { name: 'CANCEL' })).toBeNull()
    expect(row('FAIL-F')).not.toHaveClass('asking')
  })

  it('asking on another row closes the first', () => {
    const { row } = setup()
    fireEvent.click(within(row('DONE-D')).getByRole('button', { name: 'REMOVE' }))
    fireEvent.click(within(row('FAIL-F')).getByRole('button', { name: 'REMOVE' }))
    expect(screen.getAllByRole('button', { name: 'CANCEL' })).toHaveLength(1)
    expect(row('FAIL-F')).toHaveTextContent('REMOVE "FAIL-F"?')
    expect(row('DONE-D')).not.toHaveClass('asking')
  })

  it('the title area still opens the detail', () => {
    const { onOpen } = setup()
    fireEvent.click(screen.getByRole('button', { name: 'DONE-D · DELIVERED ✓' }))
    expect(onOpen).toHaveBeenCalledWith('D')
  })
})

describe('ManifestScreen finished actions', () => {
  const mount = () => {
    const api = bcaApi({}, { contracts: { C1: contract(), D: done, A: aban } })
    vi.mocked(useBca).mockReturnValue(api)
    render(<ManifestScreen onOpenSettings={() => {}} />)
    return api
  }

  it('RESTORE sends contract.restore', async () => {
    const api = mount()
    fireEvent.click(screen.getByRole('button', { name: 'RESTORE' }))
    await waitFor(() => expect(api.send).toHaveBeenCalledWith({ type: 'contract.restore', origin: 'user', id: 'A' }))
  })

  it('confirmed REMOVE sends contract.remove', async () => {
    const api = mount()
    const finished = screen.getByRole('region', { name: 'FINISHED CONTRACTS' })
    fireEvent.click(within(finished.querySelector('li[data-contract-id="D"]') as HTMLElement).getByRole('button', { name: 'REMOVE' }))
    expect(api.send).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'contract.remove' }))
    fireEvent.click(within(finished.querySelector('li[data-contract-id="D"]') as HTMLElement).getByRole('button', { name: 'REMOVE' }))
    await waitFor(() => expect(api.send).toHaveBeenCalledWith({ type: 'contract.remove', origin: 'user', id: 'D' }))
  })
})
