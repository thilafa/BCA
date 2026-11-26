import { afterEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { ElevatorBadge } from '../../src/client/components/ElevatorBadge'

afterEach(() => vi.useRealTimers())

describe('ElevatorBadge', () => {
  it('labels each state with an aria-label, and draws nothing without an elevator', () => {
    const { rerender, container } = render(<ElevatorBadge has />)
    expect(screen.getByLabelText('EXTERNAL FREIGHT ELEVATOR')).toBeInTheDocument()
    rerender(<ElevatorBadge has={false} />)
    expect(container).toBeEmptyDOMElement()
  })

  it('toggles on long press and on right-click, not on a short press', () => {
    vi.useFakeTimers()
    const onToggle = vi.fn()
    render(<ElevatorBadge has onToggle={onToggle} />)
    const el = screen.getByRole('button')
    fireEvent.pointerDown(el)
    vi.advanceTimersByTime(200)
    fireEvent.pointerUp(el)
    vi.advanceTimersByTime(1000)
    expect(onToggle).not.toHaveBeenCalled()
    fireEvent.pointerDown(el)
    vi.advanceTimersByTime(500)
    expect(onToggle).toHaveBeenCalledTimes(1)
    fireEvent.pointerUp(el)
    expect(onToggle).toHaveBeenCalledTimes(1)
  })

  it('toggles on right-click', () => {
    const onToggle = vi.fn()
    render(<ElevatorBadge has onToggle={onToggle} />)
    fireEvent.contextMenu(screen.getByRole('button'))
    expect(onToggle).toHaveBeenCalledTimes(1)
  })

  it('toggles once when a touch long press is followed by a contextmenu event', () => {
    vi.useFakeTimers()
    const onToggle = vi.fn()
    render(<ElevatorBadge has onToggle={onToggle} />)
    const el = screen.getByRole('button')
    fireEvent.pointerDown(el, { pointerType: 'touch' })
    vi.advanceTimersByTime(500)
    fireEvent.contextMenu(el)
    fireEvent.pointerUp(el, { pointerType: 'touch' })
    expect(onToggle).toHaveBeenCalledTimes(1)
  })

  it('ignores auto-repeated Enter', () => {
    const onToggle = vi.fn()
    render(<ElevatorBadge has onToggle={onToggle} />)
    fireEvent.keyDown(screen.getByRole('button'), { key: 'Enter', repeat: true })
    expect(onToggle).not.toHaveBeenCalled()
  })

  it('toggles with Enter', () => {
    const onToggle = vi.fn()
    render(<ElevatorBadge has onToggle={onToggle} />)
    fireEvent.keyDown(screen.getByRole('button'), { key: 'Enter' })
    expect(onToggle).toHaveBeenCalledTimes(1)
  })

  it('is not interactive without onToggle', () => {
    render(<ElevatorBadge has />)
    expect(screen.queryByRole('button')).toBeNull()
  })
})
