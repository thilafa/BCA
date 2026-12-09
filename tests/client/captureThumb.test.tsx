import { describe, expect, it } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { CAPTURE_NOT_KEPT } from '@shared/protocol'
import { CaptureThumb, captureUrl } from '../../src/client/components/CaptureThumb'

describe('CaptureThumb', () => {
  it('serves the capture by read id from the authenticated route', () => {
    expect(captureUrl('r 1/2')).toBe('/captures/r%201%2F2.png')
    const { container } = render(<CaptureThumb readId="read-1" />)
    expect(container.querySelector('img')).toHaveAttribute('src', '/captures/read-1.png')
    expect(screen.getByRole('button', { name: 'VIEW' })).toHaveClass('touch-target')
  })

  it('img error shows CAPTURE NOT KEPT and no img', () => {
    const { container } = render(<CaptureThumb readId="read-1" size="group" />)
    fireEvent.error(container.querySelector('img')!)
    expect(screen.getByText(CAPTURE_NOT_KEPT)).toBeInTheDocument()
    expect(document.querySelector('img')).toBeNull()
    expect(screen.queryByRole('button', { name: 'VIEW' })).toBeNull()
  })

  it('a new read id tries its own capture again', () => {
    const { container, rerender } = render(<CaptureThumb readId="read-1" />)
    fireEvent.error(container.querySelector('img')!)
    rerender(<CaptureThumb readId="read-2" />)
    expect(container.querySelector('img')).toHaveAttribute('src', '/captures/read-2.png')
  })

  it('VIEW opens and Esc closes', () => {
    render(<CaptureThumb readId="read-1" />)
    fireEvent.click(screen.getByRole('button', { name: 'VIEW' }))
    const dialog = screen.getByRole('dialog', { name: 'CAPTURE' })
    expect(dialog.querySelector('img')).toHaveAttribute('src', '/captures/read-1.png')
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('the full-size view holds the focus on CLOSE (Tab wraps) and gives it back to VIEW on close', () => {
    render(<CaptureThumb readId="read-1" />)
    const view = screen.getByRole('button', { name: 'VIEW' })
    view.focus()
    fireEvent.click(view)
    const close = screen.getByRole('button', { name: 'CLOSE' })
    expect(close).toHaveFocus()
    expect(fireEvent.keyDown(close, { key: 'Tab' })).toBe(false)
    fireEvent.click(close)
    expect(view).toHaveFocus()
  })

  it('CLOSE closes the full-size view', () => {
    render(<CaptureThumb readId="read-1" />)
    fireEvent.click(screen.getByRole('button', { name: 'VIEW' }))
    fireEvent.click(screen.getByRole('button', { name: 'CLOSE' }))
    expect(screen.queryByRole('dialog')).toBeNull()
  })
})
