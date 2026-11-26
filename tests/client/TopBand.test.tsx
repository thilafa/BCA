import { describe, expect, it } from 'vitest'
import { render, screen } from '@testing-library/react'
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

  it('shows the connection indicator when the socket is down', () => {
    render(<TopBand active="manifest" log={null} ship={null} connected={false} />)
    expect(screen.getByRole('status')).toHaveTextContent('CONNECTION LOST')
  })
})
