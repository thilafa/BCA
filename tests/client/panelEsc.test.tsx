// Esc closes the side panels (README / spec §6 "Esc closes the dialog first"): contract detail, NEW CONTRACT and Quick
// Fix, the read reviews and STOP DONE close on Esc as their × / CANCEL do. Only the newest panel closes; a modal, a
// claim (a tip, a HOLD pin) or an edit outside the panels keeps its Esc; the open BCA menu takes the Esc first.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { App } from '../../src/client/App'
import { useBca } from '../../src/client/BcaProvider'
import { HoldDrawer } from '../../src/client/components/hold/HoldDrawer'
import { ContractDetail } from '../../src/client/components/manifest/ContractDetail'
import { QuickFix } from '../../src/client/components/QuickFix'
import { ReadReview } from '../../src/client/components/ReadReview'
import { StopDonePanel } from '../../src/client/components/route/StopDonePanel'
import { bcaApi, contract, menu, openMenu, startAt } from './bcaFixtures'
import { read } from './readFixtures'

vi.mock('../../src/client/BcaProvider', () => ({
  useBca: vi.fn(),
  BcaProvider: ({ children }: { children: React.ReactNode }) => children
}))
vi.mock('../../src/client/screens/ManifestScreen', () => ({ ManifestScreen: () => <div>MANIFEST SCREEN</div> }))

beforeEach(() => {
  vi.mocked(useBca).mockReset()
  vi.mocked(useBca).mockReturnValue(bcaApi())
})

const esc = (target: EventTarget = document, over: KeyboardEventInit = {}): void =>
  void act(() => void target.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true, ...over })))

describe('Esc closes each side panel as its × does', () => {
  it("a HOLD drawer (PARTIAL TURN-IN) over a contract detail: one Esc closes the drawer only, the next the detail", () => {
    const onDetail = vi.fn()
    const onDrawer = vi.fn()
    const { rerender } = render(<ContractDetail contractId="C1" onClose={onDetail} />)
    const both = (drawer: boolean): React.JSX.Element => (
      <>
        <ContractDetail contractId="C1" onClose={onDetail} />
        {drawer && (
          <HoldDrawer title="PARTIAL TURN-IN" label="Partial turn-in" onClose={onDrawer}>
            <p>rows</p>
          </HoldDrawer>
        )}
      </>
    )
    rerender(both(true))
    // the drawer takes the focus on open: the Esc starts there
    esc(document.activeElement!)
    expect(onDrawer).toHaveBeenCalledTimes(1)
    expect(onDetail).not.toHaveBeenCalled()
    rerender(both(false))
    esc()
    expect(onDetail).toHaveBeenCalledTimes(1)
  })

  it('contract detail', () => {
    const onClose = vi.fn()
    render(<ContractDetail contractId="C1" onClose={onClose} />)
    esc()
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('NEW CONTRACT (ENTER BY HAND) and Quick Fix of a contract', () => {
    const onNew = vi.fn()
    const { unmount } = render(<QuickFix contractId="new" onClose={onNew} />)
    expect(screen.getByRole('dialog', { name: 'New contract' })).toBeInTheDocument()
    esc()
    expect(onNew).toHaveBeenCalledTimes(1)
    unmount()

    const onFix = vi.fn()
    render(<QuickFix contractId="C1" onClose={onFix} />)
    esc()
    expect(onFix).toHaveBeenCalledTimes(1)
  })

  it('the read review, on its Quick Fix and on its WHICH CONTRACT? picker (one close each)', () => {
    const onMatched = vi.fn()
    const { unmount } = render(<ReadReview read={read()} onClose={onMatched} />)
    expect(screen.getByRole('dialog', { name: 'Fix contract CX-2291' })).toBeInTheDocument()
    esc()
    expect(onMatched).toHaveBeenCalledTimes(1)
    unmount()

    const twin = contract({ id: 'C2', acceptedAt: '2026-11-26T11:30:00.000Z', objectives: [{ ...contract().objectives[0]!, id: 'C2:0' }] })
    vi.mocked(useBca).mockReturnValue(bcaApi({}, { contracts: { C1: contract(), C2: twin } }))
    const onPick = vi.fn()
    render(<ReadReview read={read()} onClose={onPick} />)
    expect(screen.getByRole('dialog', { name: 'Which contract?' })).toBeInTheDocument()
    esc()
    expect(onPick).toHaveBeenCalledTimes(1)
  })

  it('STOP DONE: Esc is CANCEL', () => {
    const onCancel = vi.fn()
    const onConfirm = vi.fn()
    render(<StopDonePanel place="Port Tressler" rows={[]} busy={false} onConfirm={onConfirm} onCancel={onCancel} />)
    esc()
    expect(onCancel).toHaveBeenCalledTimes(1)
    expect(onConfirm).not.toHaveBeenCalled()
  })
})

describe('whose Esc it is', () => {
  it('only the newest panel open closes', () => {
    const older = vi.fn()
    const newer = vi.fn()
    const { rerender } = render(<ContractDetail contractId="C1" onClose={older} />)
    rerender(
      <>
        <ContractDetail contractId="C1" onClose={older} />
        <QuickFix contractId="new" onClose={newer} />
      </>
    )
    esc()
    expect(newer).toHaveBeenCalledTimes(1)
    expect(older).not.toHaveBeenCalled()
  })

  it('a modal dialog up (a chooser, the guide, the notices) keeps the Esc', () => {
    const onClose = vi.fn()
    render(<ContractDetail contractId="C1" onClose={onClose} />)
    const modal = document.createElement('div')
    modal.setAttribute('role', 'dialog')
    modal.setAttribute('aria-modal', 'true')
    document.body.appendChild(modal)
    try {
      esc()
      expect(onClose).not.toHaveBeenCalled()
    } finally {
      modal.remove()
    }
    esc()
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('a claim on screen (an open help tip, a HOLD pin, a map card) keeps the Esc', () => {
    const onClose = vi.fn()
    render(<ContractDetail contractId="C1" onClose={onClose} />)
    const claim = document.createElement('span')
    claim.setAttribute('data-esc-claim', '')
    document.body.appendChild(claim)
    esc()
    claim.remove()
    expect(onClose).not.toHaveBeenCalled()
  })

  it('a field being edited outside the panels keeps the Esc; a field inside the panel does not', () => {
    const onClose = vi.fn()
    render(<QuickFix contractId="C1" onClose={onClose} />)
    const outside = document.createElement('input')
    document.body.appendChild(outside)
    esc(outside)
    outside.remove()
    expect(onClose).not.toHaveBeenCalled()
    esc(within(screen.getByRole('dialog', { name: 'Fix contract CX-2291' })).getByLabelText('Reward'))
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('an Esc used up (a Stepper cancelling its edit stops it) or a held key closes nothing', () => {
    const onClose = vi.fn()
    render(<ContractDetail contractId="C1" onClose={onClose} />)
    const field = document.createElement('div')
    document.body.appendChild(field)
    field.addEventListener('keydown', (e) => e.stopPropagation())
    esc(field)
    field.remove()
    esc(document, { repeat: true })
    expect(onClose).not.toHaveBeenCalled()
  })
})

describe('the side panels and the BCA menu', () => {
  it('menu closed: Esc closes the contract detail and does not open the menu', () => {
    const api = bcaApi({ contractDetailId: 'C1' })
    vi.mocked(useBca).mockReturnValue(api)
    startAt('cargo/route')
    render(<App />)
    expect(screen.getByRole('dialog', { name: 'Contract CX-2291' })).toBeInTheDocument()
    esc()
    expect(api.closeContractDetail).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('dialog', { name: 'BCA menu' })).toBeNull()
  })

  it('menu open over a panel: Esc closes the menu only, the panel stays', () => {
    const api = bcaApi({ contractDetailId: 'C1' })
    vi.mocked(useBca).mockReturnValue(api)
    startAt('cargo/route')
    render(<App />)
    openMenu()
    expect(menu()).toBeInTheDocument()
    esc()
    expect(screen.queryByRole('dialog', { name: 'BCA menu' })).toBeNull()
    expect(api.closeContractDetail).not.toHaveBeenCalled()
  })

  it('+ CONTRACT chooser over a panel: Esc closes the chooser only', () => {
    const api = bcaApi({ contractDetailId: 'C1' })
    vi.mocked(useBca).mockReturnValue(api)
    startAt('cargo/route')
    render(<App />)
    fireEvent.click(screen.getAllByRole('button', { name: '+ CONTRACT' })[0]!)
    expect(screen.getByRole('dialog', { name: 'Add a contract' })).toBeInTheDocument()
    esc()
    expect(screen.queryByRole('dialog', { name: 'Add a contract' })).toBeNull()
    expect(api.closeContractDetail).not.toHaveBeenCalled()
    expect(screen.queryByRole('dialog', { name: 'BCA menu' })).toBeNull()
  })
})
