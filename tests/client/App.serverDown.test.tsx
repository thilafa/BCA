// CC §4: the shell says when BCA is away and its screen waits (inert) until the link is back.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, render, screen } from '@testing-library/react'
import { App } from '../../src/client/App'
import { useBca } from '../../src/client/BcaProvider'
import { SERVER_DOWN_GRACE_MS } from '../../src/client/components/ServerDownBanner'
import { bcaApi } from './bcaFixtures'

vi.mock('../../src/client/BcaProvider', async () => ({
  useBca: vi.fn(),
  BcaProvider: ({ children }: { children: React.ReactNode }) => children
}))
vi.mock('../../src/client/screens/ManifestScreen', () => ({ ManifestScreen: () => <button type="button">MANIFEST ACTION</button> }))

beforeEach(() => {
  vi.mocked(useBca).mockReset()
  vi.useFakeTimers()
})
afterEach(() => vi.useRealTimers())

describe('BCA away', () => {
  it('a LAN screen shows the banner and its screen goes inert; both clear on reconnect', () => {
    vi.mocked(useBca).mockReturnValue(bcaApi({ connected: false, local: false }))
    const view = render(<App />)
    expect(screen.queryByRole('alert', { name: 'BCA not reachable' })).toBeNull()
    act(() => void vi.advanceTimersByTime(SERVER_DOWN_GRACE_MS))
    expect(screen.getByRole('alert', { name: 'BCA not reachable' })).toHaveTextContent('BCA IS NOT RUNNING ON THE PC — OPEN BCA THERE')
    expect(screen.getByText('MANIFEST ACTION').closest('main')).toHaveAttribute('inert')
    vi.mocked(useBca).mockReturnValue(bcaApi({ connected: true, local: false }))
    view.rerender(<App />)
    expect(screen.queryByRole('alert', { name: 'BCA not reachable' })).toBeNull()
    expect(screen.getByText('MANIFEST ACTION').closest('main')).not.toHaveAttribute('inert')
  })

  it('the PC window says it lost its connection and is reconnecting', () => {
    vi.mocked(useBca).mockReturnValue(bcaApi({ connected: false, local: true }))
    render(<App />)
    act(() => void vi.advanceTimersByTime(SERVER_DOWN_GRACE_MS))
    expect(screen.getByRole('alert', { name: 'BCA not reachable' })).toHaveTextContent('LOST CONNECTION TO BCA — RECONNECTING…')
  })

  it('a tablet the server refused (not paired) is told to pair again, not that BCA is closed', () => {
    vi.mocked(useBca).mockReturnValue(bcaApi({ connected: false, local: false, refused: 'unpaired' }))
    render(<App />)
    act(() => void vi.advanceTimersByTime(SERVER_DOWN_GRACE_MS))
    expect(screen.getByRole('alert', { name: 'BCA not reachable' })).toHaveTextContent('THIS DEVICE IS NOT PAIRED — PAIR IT AGAIN')
  })
})
