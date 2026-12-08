import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import type { Contract } from '@core/model/types'
import { useBca } from '../../src/client/BcaProvider'
import { FinishedContracts } from '../../src/client/components/manifest/FinishedContracts'
import { ManifestScreen } from '../../src/client/screens/ManifestScreen'
import rawCss from '../../src/client/theme.css?raw'
import { bcaApi, contract } from './bcaFixtures'

const css = rawCss.replace(/\r\n/g, '\n')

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

  // CC-R3: a contract the owner completed may be restored; one the game log completed (or confirmed) may not
  it('a row the owner completed offers RESTORE; one the log completed does not', () => {
    const mine = contract({ id: 'U', title: 'MINE-U', status: 'completed', provenance: { status: { origin: 'user', at: '2026-11-27T10:03:00.000Z' } } })
    const confirmed = contract({ id: 'L', title: 'LOGGED-L', status: 'completed', provenance: { status: { origin: 'user', at: '2026-11-27T10:03:00.000Z', seenIncoming: ['completed'] } } })
    const logged = contract({ id: 'G', title: 'GAME-G', status: 'completed', provenance: { status: { origin: 'log', at: '2026-11-27T10:03:00.000Z' } } })
    const onRestore = vi.fn()
    render(<FinishedContracts contracts={[mine, confirmed, logged]} onOpen={vi.fn()} onRestore={onRestore} onRemove={vi.fn()} />)
    const rowOf = (id: string): HTMLElement => document.querySelector(`li[data-contract-id="${id}"]`) as HTMLElement
    fireEvent.click(within(rowOf('U')).getByRole('button', { name: 'RESTORE' }))
    expect(onRestore).toHaveBeenCalledWith('U')
    expect(within(rowOf('L')).queryByRole('button', { name: 'RESTORE' })).toBeNull()
    expect(within(rowOf('G')).queryByRole('button', { name: 'RESTORE' })).toBeNull()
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

  // final review F2: the consequence is never cut off — only the quoted title may ellipsize
  it('the ask keeps its whole warning outside the ellipsized title', () => {
    const { row } = setup()
    fireEvent.click(within(row('DONE-D')).getByRole('button', { name: 'REMOVE' }))
    const ask = row('DONE-D').querySelector('.finished-ask') as HTMLElement
    expect(ask).toHaveTextContent('REMOVE "DONE-D"? NOT IN HISTORY OR EARNINGS.')
    expect(ask).not.toHaveClass('ellipsis')
    const title = ask.querySelector('.ellipsis') as HTMLElement
    expect(title).toHaveTextContent(/^"DONE-D"\?$/)
    expect(title).toHaveAttribute('title', 'DONE-D')
  })

  // final review F3: a row's action can't be sent twice while its command is pending
  it('double-tapping RESTORE sends one command', async () => {
    let settle: () => void = () => {}
    const onRestore = vi.fn(() => new Promise<void>((r) => (settle = r)))
    render(<FinishedContracts contracts={[aban]} onOpen={vi.fn()} onRestore={onRestore} onRemove={vi.fn()} />)
    const btn = screen.getByRole('button', { name: 'RESTORE' })
    fireEvent.click(btn)
    fireEvent.click(btn)
    expect(onRestore).toHaveBeenCalledTimes(1)
    expect(btn).toBeDisabled()
    expect(screen.getByRole('button', { name: 'REMOVE' })).toBeDisabled()
    settle()
    await waitFor(() => expect(btn).not.toBeDisabled())
  })

  it('a confirmed REMOVE is sent once and the row waits for it', async () => {
    const onRemove = vi.fn(() => new Promise<void>(() => {}))
    render(<FinishedContracts contracts={[done]} onOpen={vi.fn()} onRestore={vi.fn()} onRemove={onRemove} />)
    fireEvent.click(screen.getByRole('button', { name: 'REMOVE' }))
    const confirm = screen.getAllByRole('button', { name: 'REMOVE' })[0]!
    fireEvent.click(confirm)
    fireEvent.click(confirm)
    expect(onRemove).toHaveBeenCalledTimes(1)
    // back on the plain row, its REMOVE can't ask again until the command settles
    expect(screen.getByRole('button', { name: 'REMOVE' })).toBeDisabled()
  })

  // final review F4: a stale ask does not come back with its row
  it('an asked row that leaves the list and comes back is not asking', () => {
    const props = { onOpen: vi.fn(), onRestore: vi.fn(), onRemove: vi.fn() }
    const { rerender } = render(<FinishedContracts contracts={[done, failed]} {...props} />)
    const rowD = (): HTMLElement => document.querySelector('li[data-contract-id="D"]') as HTMLElement
    fireEvent.click(within(rowD()).getByRole('button', { name: 'REMOVE' }))
    expect(rowD()).toHaveClass('asking')
    rerender(<FinishedContracts contracts={[failed]} {...props} />)
    rerender(<FinishedContracts contracts={[done, failed]} {...props} />)
    expect(rowD()).not.toHaveClass('asking')
    expect(screen.queryByRole('button', { name: 'CANCEL' })).toBeNull()
  })

  // final review F5: the ask is a labelled group and focus lands on the safe choice
  it('the REMOVE ask is a labelled group with CANCEL focused', () => {
    const { row } = setup()
    fireEvent.click(within(row('DONE-D')).getByRole('button', { name: 'REMOVE' }))
    const group = screen.getByRole('group', { name: 'Remove contract DONE-D' })
    expect(group).toBe(row('DONE-D'))
    expect(within(group).getByRole('button', { name: 'CANCEL' })).toHaveFocus()
  })
})

describe('ManifestScreen finished actions', () => {
  const mount = () => {
    const api = bcaApi({}, { contracts: { C1: contract(), D: done, A: aban } })
    vi.mocked(useBca).mockReturnValue(api)
    render(<ManifestScreen onOpenSettings={() => {}} onAddContract={() => {}} />)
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

  // final review F3: a rejection reads without the batch index
  it('a refused RESTORE or REMOVE shows its reason without the batch prefix', async () => {
    const api = mount()
    vi.mocked(api.send).mockResolvedValue({ ok: false, error: '0: contract A is not abandoned or failed' })
    fireEvent.click(screen.getByRole('button', { name: 'RESTORE' }))
    expect(await screen.findByText('contract A is not abandoned or failed')).toBeInTheDocument()
    vi.mocked(api.send).mockResolvedValue({ ok: false, error: '0: unknown contract D' })
    const finished = screen.getByRole('region', { name: 'FINISHED CONTRACTS' })
    const rowD = (): HTMLElement => finished.querySelector('li[data-contract-id="D"]') as HTMLElement
    fireEvent.click(within(rowD()).getByRole('button', { name: 'REMOVE' }))
    fireEvent.click(within(rowD()).getByRole('button', { name: 'REMOVE' }))
    expect(await screen.findByText('unknown contract D')).toBeInTheDocument()
  })
})

describe('REMOVE confirmation at 360 px', () => {
  // jsdom has no layout and vitest does not apply CSS (RK-R1): the rules are checked in the stylesheet text
  const rule = (selector: string): string => {
    const at = css.indexOf(`${selector} {`)
    expect(at, `${selector} rule`).toBeGreaterThanOrEqual(0)
    return css.slice(at, css.indexOf('}', at))
  }

  it('both buttons keep their content and the ask text can shrink and wrap', () => {
    const buttons = rule('.finished-item.asking > .tip-anchor,\n.finished-item.asking > button')
    expect(buttons).toMatch(/flex:\s*none/)
    expect(buttons).toMatch(/white-space:\s*nowrap/)
    const ask = rule('.finished-ask')
    expect(ask).toMatch(/flex:\s*1 1 auto/)
    expect(ask).toMatch(/min-width:\s*0/)
  })

  it('below 480 px the row wraps with the buttons on their own line, at the end', () => {
    const at = css.search(/@media \(max-width: 480px\) \{\s*\.finished-item\.asking \{/)
    expect(at, 'narrow asking rule').toBeGreaterThanOrEqual(0)
    const block = css.slice(at, css.indexOf('}\n}', at))
    expect(block).toMatch(/flex-wrap:\s*wrap/)
    expect(block).toMatch(/\.finished-ask\s*{[^}]*flex-basis:\s*100%/)
    expect(block).toMatch(/justify-content:\s*flex-end/)
  })
})
