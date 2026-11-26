import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { QuickFix } from '../../src/client/components/QuickFix'
import { Stepper } from '../../src/client/components/Stepper'
import { useBca } from '../../src/client/BcaProvider'
import { bcaApi } from './bcaFixtures'

vi.mock('../../src/client/BcaProvider', () => ({ useBca: vi.fn() }))

const field = (): HTMLInputElement => screen.getByRole('textbox', { name: /value$/ }) as HTMLInputElement
const type = (text: string): void => {
  field().focus()
  fireEvent.change(field(), { target: { value: text } })
}

describe('Stepper typed entry', () => {
  it('is a text input with a numeric keyboard', () => {
    render(<Stepper value={48} min={1} max={9999} step={1} onCommit={() => {}} />)
    expect(field()).toHaveAttribute('type', 'text')
    expect(field()).toHaveAttribute('inputmode', 'numeric')
    expect(field()).toHaveValue('48')
  })

  it('focus selects the whole value, so typing replaces it', () => {
    render(<Stepper value={64} min={1} max={9999} step={1} onCommit={() => {}} />)
    fireEvent.focus(field())
    expect(field().selectionStart).toBe(0)
    expect(field().selectionEnd).toBe(2)
  })

  it('typing 173 gives 173, commits on Enter', () => {
    const onCommit = vi.fn()
    render(<Stepper value={64} min={1} max={9999} step={1} onCommit={onCommit} />)
    type('173')
    expect(field()).toHaveValue('173')
    fireEvent.keyDown(field(), { key: 'Enter' })
    expect(onCommit).toHaveBeenCalledWith(173)
  })

  it('commits with the check button', () => {
    const onCommit = vi.fn()
    render(<Stepper value={64} min={1} max={9999} step={1} onCommit={onCommit} />)
    type('70')
    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }))
    expect(onCommit).toHaveBeenCalledWith(70)
  })

  it('commits a valid typed value on blur', () => {
    const onCommit = vi.fn()
    render(<Stepper value={64} min={1} max={9999} step={1} onCommit={onCommit} />)
    type('90')
    fireEvent.blur(field())
    expect(onCommit).toHaveBeenCalledWith(90)
  })

  it('Escape restores the committed value', () => {
    const onCommit = vi.fn()
    render(<Stepper value={64} min={1} max={9999} step={1} onCommit={onCommit} />)
    type('173')
    fireEvent.keyDown(field(), { key: 'Escape' })
    expect(field()).toHaveValue('64')
    expect(onCommit).not.toHaveBeenCalled()
  })

  it('filters non-digits', () => {
    render(<Stepper value={64} min={1} max={9999} step={1} onCommit={() => {}} />)
    type('1a7-3')
    expect(field()).toHaveValue('173')
  })

  it.each([
    ['empty', ''],
    ['below min', '0'],
    ['above max', '10000']
  ])('a %s value is red and never committed', (_name, text) => {
    const onCommit = vi.fn()
    render(<Stepper value={64} min={1} max={9999} step={1} onCommit={onCommit} />)
    type(text)
    expect(field()).toHaveAttribute('aria-invalid', 'true')
    expect(screen.getByRole('group')).toHaveAttribute('data-invalid', 'true')
    fireEvent.keyDown(field(), { key: 'Enter' })
    fireEvent.blur(field())
    expect(onCommit).not.toHaveBeenCalled()
  })

  it('rejects a typed value that is not in `values`', () => {
    const onCommit = vi.fn()
    render(<Stepper value={32} min={0} max={40} step={8} values={[0, 8, 32, 40]} onCommit={onCommit} />)
    type('16')
    expect(screen.getByRole('group')).toHaveAttribute('data-invalid', 'true')
    fireEvent.keyDown(field(), { key: 'Enter' })
    expect(onCommit).not.toHaveBeenCalled()
    type('8')
    fireEvent.keyDown(field(), { key: 'Enter' })
    expect(onCommit).toHaveBeenCalledWith(8)
  })

  it('Enter then blur commits exactly once', () => {
    const onCommit = vi.fn()
    render(<Stepper value={64} min={1} max={9999} step={1} onCommit={onCommit} />)
    type('173')
    fireEvent.keyDown(field(), { key: 'Enter' })
    fireEvent.blur(field())
    expect(onCommit).toHaveBeenCalledTimes(1)
  })

  it('re-selects the whole value after Enter and after Escape, so the next typing replaces it', () => {
    render(<Stepper value={64} min={1} max={9999} step={1} onCommit={() => {}} />)
    type('173')
    field().setSelectionRange(3, 3)
    fireEvent.keyDown(field(), { key: 'Enter' })
    expect([field().selectionStart, field().selectionEnd]).toEqual([0, field().value.length])
    type('90')
    field().setSelectionRange(2, 2)
    fireEvent.keyDown(field(), { key: 'Escape' })
    expect([field().selectionStart, field().selectionEnd]).toEqual([0, 2])
  })

  it('blurring to another field after typing leaves focus and typing with that field', () => {
    const onCommit = vi.fn()
    render(
      <>
        <Stepper value={64} min={1} max={9999} step={1} onCommit={onCommit} />
        <input aria-label="Reward" />
      </>
    )
    type('50')
    // a real browser's select() focuses the field, which would pull focus back: it must not run after the blur
    const select = vi.spyOn(HTMLInputElement.prototype, 'select')
    const reward = screen.getByLabelText('Reward') as HTMLInputElement
    reward.focus()
    fireEvent.change(reward, { target: { value: '1000' } })
    expect(onCommit).toHaveBeenCalledWith(50)
    expect(document.activeElement).toBe(reward)
    expect(reward).toHaveValue('1000')
    expect(select.mock.contexts).not.toContain(field())
    select.mockRestore()
  })

  it('a click into the focused field selects all without a draft, but places the caret with one', () => {
    render(<Stepper value={64} min={1} max={9999} step={1} onCommit={() => {}} />)
    field().setSelectionRange(2, 2)
    fireEvent.mouseUp(field())
    expect([field().selectionStart, field().selectionEnd]).toEqual([0, 2])
    type('173')
    field().setSelectionRange(1, 1)
    fireEvent.mouseUp(field())
    expect([field().selectionStart, field().selectionEnd]).toEqual([1, 1])
  })

  it('the ± buttons step from a typed value', () => {
    render(<Stepper value={64} min={1} max={9999} step={1} onCommit={() => {}} />)
    type('100')
    fireEvent.click(screen.getByRole('button', { name: 'Increase' }))
    expect(field()).toHaveValue('101')
  })

  it('bigStep adds ±10 buttons', () => {
    const onCommit = vi.fn()
    render(<Stepper value={64} min={1} max={9999} step={1} bigStep={10} onCommit={onCommit} />)
    fireEvent.click(screen.getByRole('button', { name: 'Increase 10' }))
    expect(field()).toHaveValue('74')
    fireEvent.click(screen.getByRole('button', { name: 'Decrease 10' }))
    fireEvent.click(screen.getByRole('button', { name: 'Decrease 10' }))
    expect(field()).toHaveValue('54')
    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }))
    expect(onCommit).toHaveBeenCalledWith(54)
    expect(screen.getByRole('button', { name: 'Increase 10' })).toHaveClass('touch-target')
  })
})

describe('QuickFix total SCU field', () => {
  beforeEach(() => vi.mocked(useBca).mockReset())

  it('is labeled TOTAL SCU (CONTRACT) with helper text and no 16/32/48/64 quick picks', () => {
    vi.mocked(useBca).mockReturnValue(bcaApi())
    render(<QuickFix contractId="C1" onClose={() => {}} />)
    expect(screen.getByText('TOTAL SCU (CONTRACT)')).toBeInTheDocument()
    expect(screen.getByText('ANY AMOUNT — BOX SIZE IS MAX BOX SIZE BELOW')).toBeInTheDocument()
    for (const n of [16, 32, 48, 64]) expect(screen.queryByRole('button', { name: `SCU ${n}` })).toBeNull()
    expect(screen.getByRole('button', { name: 'Increase 10' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Decrease 10' })).toBeInTheDocument()
  })
})
