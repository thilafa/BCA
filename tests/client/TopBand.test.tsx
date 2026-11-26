import { describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { TopBand } from '../../src/client/components/TopBand'

describe('TopBand', () => {
  it('shows the log error text and a red NO SHIP chip', () => {
    render(<TopBand active="manifest" log={{ connected: false, path: null, error: 'file not found' }} ship={null} />)
    expect(screen.getByTestId('log-chip')).toHaveTextContent('file not found')
    expect(screen.getByTestId('log-chip')).toHaveClass('bad')
    expect(screen.getByTestId('ship-chip')).toHaveTextContent('NO SHIP')
    expect(screen.getByTestId('ship-chip')).toHaveClass('bad')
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
