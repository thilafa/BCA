import { describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { Stepper } from '../../src/client/components/Stepper'

describe('Stepper', () => {
  it('edits locally and commits only on confirm', () => {
    const onCommit = vi.fn()
    render(<Stepper value={48} min={0} max={100} step={1} onCommit={onCommit} />)
    fireEvent.click(screen.getByRole('button', { name: 'Increase' }))
    expect(screen.getByTestId('stepper-value')).toHaveTextContent('49')
    expect(onCommit).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }))
    expect(onCommit).toHaveBeenCalledWith(49)
  })

  it('steps through the given values only (e.g. the SCU whole boxes can add up to)', () => {
    const onCommit = vi.fn()
    render(<Stepper value={40} min={0} max={40} step={8} values={[0, 8, 32, 40]} onCommit={onCommit} />)
    const dec = screen.getByRole('button', { name: 'Decrease' })
    fireEvent.click(dec)
    expect(screen.getByTestId('stepper-value')).toHaveTextContent('32')
    fireEvent.click(dec)
    expect(screen.getByTestId('stepper-value')).toHaveTextContent('8')
    fireEvent.click(screen.getByRole('button', { name: 'Increase' }))
    expect(screen.getByTestId('stepper-value')).toHaveTextContent('32')
    fireEvent.click(dec)
    fireEvent.click(dec)
    expect(screen.getByTestId('stepper-value')).toHaveTextContent('0')
    expect(dec).toBeDisabled()
  })

  it('cancels with Escape', () => {
    const onCommit = vi.fn()
    render(<Stepper value={48} min={0} max={100} step={1} onCommit={onCommit} />)
    fireEvent.click(screen.getByRole('button', { name: 'Increase' }))
    fireEvent.keyDown(screen.getByRole('group'), { key: 'Escape' })
    expect(screen.getByTestId('stepper-value')).toHaveTextContent('48')
    expect(onCommit).not.toHaveBeenCalled()
  })

  it('commits with Enter', () => {
    const onCommit = vi.fn()
    render(<Stepper value={5} min={0} max={100} step={5} onCommit={onCommit} />)
    fireEvent.click(screen.getByRole('button', { name: 'Increase' }))
    fireEvent.keyDown(screen.getByRole('group'), { key: 'Enter' })
    expect(onCommit).toHaveBeenCalledWith(10)
  })

  it('cannot go below min or above max', () => {
    render(<Stepper value={1} min={0} max={2} step={1} onCommit={() => {}} />)
    const dec = screen.getByRole('button', { name: 'Decrease' })
    const inc = screen.getByRole('button', { name: 'Increase' })
    fireEvent.click(dec)
    fireEvent.click(dec)
    expect(screen.getByTestId('stepper-value')).toHaveTextContent('0')
    expect(dec).toBeDisabled()
    fireEvent.click(inc)
    fireEvent.click(inc)
    fireEvent.click(inc)
    expect(screen.getByTestId('stepper-value')).toHaveTextContent('2')
    expect(inc).toBeDisabled()
  })

  it('uses the 56px touch-target token on its buttons', () => {
    render(<Stepper value={1} min={0} max={9} step={1} onCommit={() => {}} />)
    for (const name of ['Decrease', 'Increase']) {
      expect(screen.getByRole('button', { name })).toHaveClass('touch-target')
    }
  })

  it('marks the pending value amber only when it differs and amberWhenEdited is set', () => {
    const { rerender } = render(<Stepper value={3} min={0} max={9} step={1} onCommit={() => {}} amberWhenEdited />)
    expect(screen.getByRole('group')).not.toHaveAttribute('data-edited')
    fireEvent.click(screen.getByRole('button', { name: 'Increase' }))
    expect(screen.getByRole('group')).toHaveAttribute('data-edited', 'true')
    rerender(<Stepper value={3} min={0} max={9} step={1} onCommit={() => {}} />)
    expect(screen.getByRole('group')).not.toHaveAttribute('data-edited')
  })

  it('does not commit when Enter is pressed on a button; Enter on + still steps', () => {
    const onCommit = vi.fn()
    render(<Stepper value={5} min={0} max={100} step={1} onCommit={onCommit} />)
    const inc = screen.getByRole('button', { name: 'Increase' })
    fireEvent.click(inc)
    fireEvent.keyDown(inc, { key: 'Enter' })
    expect(onCommit).not.toHaveBeenCalled()
    fireEvent.click(inc)
    expect(screen.getByTestId('stepper-value')).toHaveTextContent('7')
    fireEvent.keyDown(screen.getByRole('button', { name: 'Cancel' }), { key: 'Enter' })
    expect(onCommit).not.toHaveBeenCalled()
  })

  it('rounds to step precision', () => {
    render(<Stepper value={0.1} min={0} max={1} step={0.1} onCommit={() => {}} />)
    const inc = screen.getByRole('button', { name: 'Increase' })
    fireEvent.click(inc)
    fireEvent.click(inc)
    expect(screen.getByTestId('stepper-value')).toHaveTextContent('0.3')
  })
})
