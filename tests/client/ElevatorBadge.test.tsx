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

  it('toggles with Space as with Enter (once per press, never on auto-repeat)', () => {
    const onToggle = vi.fn()
    render(<ElevatorBadge has onToggle={onToggle} />)
    fireEvent.keyDown(screen.getByRole('button'), { key: ' ' })
    expect(onToggle).toHaveBeenCalledTimes(1)
    fireEvent.keyDown(screen.getByRole('button'), { key: ' ', repeat: true })
    expect(onToggle).toHaveBeenCalledTimes(1)
  })

  it('the button without an elevator names Enter beside the long press; its popover keeps the visible words', () => {
    render(<ElevatorBadge has={false} onToggle={() => {}} />)
    const button = screen.getByRole('button', { name: 'NO EXTERNAL ELEVATOR — LONG-PRESS OR ENTER TO OVERRIDE' })
    fireEvent.click(button)
    expect(screen.getByRole('tooltip')).toHaveTextContent(/^NO EXTERNAL ELEVATOR — LONG-PRESS TO OVERRIDE$/)
  })

  it('toggles with Enter', () => {
    const onToggle = vi.fn()
    render(<ElevatorBadge has onToggle={onToggle} />)
    fireEvent.keyDown(screen.getByRole('button'), { key: 'Enter' })
    expect(onToggle).toHaveBeenCalledTimes(1)
  })

  it('places its label by the icon on screen also inside a moved container (a map card or tooltip)', () => {
    const rect = (left: number, top: number, width: number, height: number): DOMRect =>
      ({ left, top, width, height, right: left + width, bottom: top + height, x: left, y: top, toJSON: () => ({}) }) as DOMRect
    // the container's origin is at (100, 50) on screen: a fixed popover at top/left 0 lands there
    const spy = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      return this.classList.contains('elevator-popover') ? rect(100, 50, 120, 20) : rect(300, 200, 20, 20)
    })
    render(<ElevatorBadge has />)
    fireEvent.mouseEnter(screen.getByRole('img'))
    const pop = screen.getByRole('tooltip')
    // on screen: right-aligned to the icon (320 - 120) and just below it (220 + 6), less the container's origin
    expect(pop.style.left).toBe('100px')
    expect(pop.style.top).toBe('176px')
    spy.mockRestore()
  })

  it('is not interactive without onToggle', () => {
    render(<ElevatorBadge has />)
    expect(screen.queryByRole('button')).toBeNull()
  })
})
