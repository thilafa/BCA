import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { TopBand } from '../../src/client/components/TopBand'

describe('TopBand', () => {
  it('shows the log error text and a red NO SHIP chip', () => {
    render(<TopBand active="manifest" log={{ connected: false, path: null, error: 'file not found' }} ship={null} />)
    expect(screen.getByTestId('log-chip')).toHaveTextContent('file not found')
    expect(screen.getByTestId('log-chip')).toHaveClass('bad')
    expect(screen.getByTestId('ship-chip')).toHaveTextContent('NO SHIP')
    expect(screen.getByTestId('ship-chip')).toHaveClass('bad')
  })

  it('the ship chip is a touch-size button, with or without a ship, that calls onShip', () => {
    const onShip = vi.fn()
    const { rerender } = render(<TopBand active="manifest" log={null} ship={null} onShip={onShip} />)
    fireEvent.click(screen.getByRole('button', { name: 'No ship · choose one in Settings' }))
    rerender(<TopBand active="manifest" log={null} ship="Caterpillar" onShip={onShip} />)
    const chip = screen.getByRole('button', { name: 'Ship Caterpillar · change in Settings' })
    expect(chip).toHaveClass('touch-target')
    fireEvent.click(chip)
    expect(onShip).toHaveBeenCalledTimes(2)
  })

  it('shows a healthy log chip and the ship name', () => {
    render(<TopBand active="route" log={{ connected: true, path: 'p' }} ship="Caterpillar" />)
    expect(screen.getByTestId('log-chip')).toHaveClass('ok')
    expect(screen.getByTestId('ship-chip')).toHaveTextContent('Caterpillar')
    expect(screen.getByRole('button', { name: 'ROUTE' })).toHaveAttribute('aria-current', 'page')
    expect(screen.queryByText('CONNECTION LOST')).toBeNull()
  })

  it('shows a red STATE NOT SAVED chip and amber warning chips', () => {
    render(
      <TopBand
        active="manifest"
        log={null}
        ship="Caterpillar"
        stateError="STATE NOT SAVED: EACCES"
        warnings={['STATE RESET: saved state could not be planned (x); moved to state.json.bad']}
      />
    )
    expect(screen.getByTestId('state-chip')).toHaveTextContent('STATE NOT SAVED: EACCES')
    expect(screen.getByTestId('state-chip')).toHaveClass('bad')
    expect(screen.getByText(/STATE RESET/)).toHaveClass('amber')
  })

  it('has no state chip while saves succeed', () => {
    render(<TopBand active="manifest" log={null} ship="Caterpillar" />)
    expect(screen.queryByTestId('state-chip')).toBeNull()
  })

  it('shows the connection indicator when the socket is down', () => {
    render(<TopBand active="manifest" log={null} ship={null} connected={false} />)
    expect(screen.getByRole('status')).toHaveTextContent('CONNECTION LOST')
  })

  it('has a HOLD tab between ROUTE and SETTINGS that selects the hold screen', () => {
    const onSelect = vi.fn()
    render(<TopBand active="hold" log={null} ship={null} onSelect={onSelect} />)
    const tabs = within(screen.getByRole('navigation', { name: 'Screens' })).getAllByRole('button')
    expect(tabs.map((t) => t.textContent)).toEqual(['MANIFEST', 'ROUTE', 'HOLD', 'SETTINGS'])
    expect(screen.getByRole('button', { name: 'HOLD' })).toHaveAttribute('aria-current', 'page')
    fireEvent.click(screen.getByRole('button', { name: 'HOLD' }))
    expect(onSelect).toHaveBeenCalledWith('hold')
  })
})

describe('TopBand SCAN', () => {
  it('SCAN is a touch-sized button outside the screen tabs; it calls onScan and is disabled while reading or offline', () => {
    const onScan = vi.fn()
    const { rerender } = render(<TopBand active="manifest" log={null} ship={null} onScan={onScan} />)
    const scan = screen.getByRole('button', { name: 'SCAN' })
    expect(scan).toHaveClass('touch-target')
    expect(within(screen.getByRole('navigation', { name: 'Screens' })).queryByRole('button', { name: 'SCAN' })).toBeNull()
    fireEvent.click(scan)
    expect(onScan).toHaveBeenCalledTimes(1)
    rerender(<TopBand active="manifest" log={null} ship={null} onScan={onScan} scanning />)
    expect(screen.getByRole('button', { name: 'READING…' })).toBeDisabled()
    rerender(<TopBand active="manifest" log={null} ship={null} onScan={onScan} connected={false} />)
    expect(screen.getByRole('button', { name: 'SCAN' })).toBeDisabled()
  })
})

describe('TopBand read queue status', () => {
  afterEach(() => vi.useRealTimers())

  it('shows the line in the status chips, and drops it when the capture notice ages', () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] })
    vi.setSystemTime(Date.parse('2026-12-06T12:00:00.000Z'))
    const readQueue = { reading: true, waiting: 2, capturedAt: new Date().toISOString(), fullAt: null, failed: null }
    render(<TopBand active="manifest" log={null} ship={null} readQueue={readQueue} />)
    const chips = screen.getByRole('group', { name: 'Status' })
    expect(within(chips).getByTestId('read-queue-chip')).toHaveTextContent('CAPTURED · READING 1/3')
    act(() => vi.advanceTimersByTime(3000))
    expect(within(chips).getByTestId('read-queue-chip')).toHaveTextContent(/^READING 1\/3$/)
  })

  it('a full queue is an amber chip; idle shows none', () => {
    const now = new Date().toISOString()
    const { rerender } = render(<TopBand active="manifest" log={null} ship={null} readQueue={{ reading: true, waiting: 10, capturedAt: null, fullAt: now, failed: null }} />)
    expect(screen.getByTestId('read-queue-chip')).toHaveTextContent('READ QUEUE FULL')
    expect(screen.getByTestId('read-queue-chip')).toHaveClass('amber')
    rerender(<TopBand active="manifest" log={null} ship={null} readQueue={{ reading: false, waiting: 0, capturedAt: null, fullAt: null, failed: null }} />)
    expect(screen.queryByTestId('read-queue-chip')).toBeNull()
  })
})
