// CC §4: a screen that lost its link to BCA says so, persistently, and its actions wait until it is back.
import { act, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SERVER_DOWN_GRACE_MS, ServerDownBanner, serverDownText, useServerDown } from '../../src/client/components/ServerDownBanner'

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

function Probe({ connected }: { connected: boolean }): React.JSX.Element {
  const down = useServerDown(connected)
  return <p data-testid="down">{String(down)}</p>
}

describe('useServerDown', () => {
  it('is down only after the link stayed lost for the grace period (a page load or a blip shows nothing)', () => {
    const view = render(<Probe connected={false} />)
    expect(screen.getByTestId('down')).toHaveTextContent('false')
    act(() => void vi.advanceTimersByTime(SERVER_DOWN_GRACE_MS - 1))
    expect(screen.getByTestId('down')).toHaveTextContent('false')
    act(() => void vi.advanceTimersByTime(1))
    expect(screen.getByTestId('down')).toHaveTextContent('true')
    view.rerender(<Probe connected />)
    expect(screen.getByTestId('down')).toHaveTextContent('false')
    // a blip shorter than the grace never shows
    view.rerender(<Probe connected={false} />)
    act(() => void vi.advanceTimersByTime(SERVER_DOWN_GRACE_MS / 2))
    view.rerender(<Probe connected />)
    act(() => void vi.advanceTimersByTime(SERVER_DOWN_GRACE_MS))
    expect(screen.getByTestId('down')).toHaveTextContent('false')
  })
})

describe('ServerDownBanner', () => {
  it('on a LAN device: BCA is not running on the PC', () => {
    expect(serverDownText(false)).toEqual({ title: 'BCA IS NOT RUNNING ON THE PC — OPEN BCA THERE', note: "RECONNECTING BY ITSELF · OR CHECK THIS DEVICE'S NETWORK" })
    render(<ServerDownBanner local={false} />)
    const banner = screen.getByRole('alert', { name: 'BCA not reachable' })
    expect(banner).toHaveClass('banner', 'red')
    expect(banner).toHaveTextContent('BCA IS NOT RUNNING ON THE PC — OPEN BCA THERE')
    // persistent status: no dismiss, it goes when the link is back
    expect(screen.queryByRole('button')).toBeNull()
  })

  it('on the PC: lost connection, reconnecting', () => {
    render(<ServerDownBanner local />)
    expect(screen.getByRole('alert')).toHaveTextContent('LOST CONNECTION TO BCA — RECONNECTING…')
  })
})
