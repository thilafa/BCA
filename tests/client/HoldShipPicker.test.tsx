// HOLD LOAD's ship button: shows the ship, opens RECENT + search, and changes the ship without leaving the Manifest.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import type { Ship } from '@core/data/reference'
import { HoldShipPicker, recentShipNames } from '../../src/client/components/manifest/HoldShipPicker'
import { ManifestScreen } from '../../src/client/screens/ManifestScreen'
import { useBca } from '../../src/client/BcaProvider'
import { bcaApi } from './bcaFixtures'

vi.mock('../../src/client/BcaProvider', () => ({ useBca: vi.fn() }))

const SHIPS: Ship[] = [
  { name: 'Drake Ironclad', scu: 1344, containerSizes: [1, 2, 4, 8, 16, 32] },
  { name: 'Crusader C2 Hercules Starlifter', scu: 696, containerSizes: [1, 2, 4, 8, 16, 32] },
  { name: 'RSI Galaxy', scu: 64, containerSizes: [1, 2, 4] },
  { name: 'MISC Hull A', scu: 64, containerSizes: [1, 2, 4, 8, 16] }
]

const mockBca = (over: Parameters<typeof bcaApi>[0] = {}, state: Parameters<typeof bcaApi>[1] = {}): ReturnType<typeof bcaApi> => {
  const api = bcaApi({ ships: SHIPS, ...over }, { shipName: 'Drake Ironclad', recentShips: ['Drake Ironclad', 'Crusader C2 Hercules Starlifter', 'RSI Galaxy'], ...state })
  vi.mocked(useBca).mockReturnValue(api)
  return api
}

const shipButton = (): HTMLElement => screen.getByRole('button', { name: 'Ship Drake Ironclad · change ship' })

beforeEach(() => vi.mocked(useBca).mockReset())

describe('recentShipNames', () => {
  it('is the server list, or the current ship alone while none are recorded', () => {
    expect(recentShipNames(['a', 'b'], 'a')).toEqual(['a', 'b'])
    expect(recentShipNames(undefined, 'a')).toEqual(['a'])
    expect(recentShipNames([], null)).toEqual([])
  })
})

describe('HoldShipPicker', () => {
  it('shows the ship name as a button, with the full name in its title', () => {
    mockBca()
    render(<HoldShipPicker />)
    const b = shipButton()
    expect(b).toHaveAttribute('title', 'Drake Ironclad')
    expect(b).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('opens RECENT with the current ship pressed, then the search', () => {
    mockBca()
    render(<HoldShipPicker />)
    fireEvent.click(shipButton())
    const dialog = screen.getByRole('dialog', { name: 'Change ship' })
    expect(within(dialog).getByText('RECENT')).toBeInTheDocument()
    const rows = within(dialog).getAllByRole('button')
    expect(rows.map((r) => r.textContent)).toEqual([
      expect.stringContaining('Drake Ironclad'),
      expect.stringContaining('Crusader C2 Hercules Starlifter'),
      expect.stringContaining('RSI Galaxy')
    ])
    expect(rows[0]).toHaveAttribute('aria-pressed', 'true')
    expect(rows[1]).toHaveAttribute('aria-pressed', 'false')
    expect(within(dialog).getByRole('searchbox', { name: 'Search ships' })).toBeInTheDocument()
    expect(shipButton()).toHaveAttribute('aria-expanded', 'true')
  })

  it('with no recent ships yet, RECENT holds the current ship alone', () => {
    mockBca({}, { recentShips: undefined })
    render(<HoldShipPicker />)
    fireEvent.click(shipButton())
    const rows = within(screen.getByRole('dialog')).getAllByRole('button')
    expect(rows).toHaveLength(1)
    expect(rows[0]).toHaveTextContent('Drake Ironclad')
  })

  it('choosing a recent ship sends ship.select, closes, and gives the focus back to the button', async () => {
    const api = mockBca()
    render(<HoldShipPicker />)
    fireEvent.click(shipButton())
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: /RSI Galaxy/ }))
    expect(api.send).toHaveBeenCalledWith({ type: 'ship.select', origin: 'user', name: 'RSI Galaxy' })
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(shipButton()).toHaveFocus()
  })

  it('the search lists matching ships, and choosing one sends ship.select', async () => {
    const api = mockBca()
    render(<HoldShipPicker />)
    fireEvent.click(shipButton())
    const dialog = screen.getByRole('dialog')
    fireEvent.change(within(dialog).getByRole('searchbox', { name: 'Search ships' }), { target: { value: 'hull' } })
    fireEvent.click(within(dialog).getByRole('button', { name: /MISC Hull A/ }))
    expect(api.send).toHaveBeenCalledWith({ type: 'ship.select', origin: 'user', name: 'MISC Hull A' })
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })

  it('keeps the picker open with the server error when the ship is refused', async () => {
    mockBca({ send: vi.fn().mockResolvedValue({ ok: false, error: 'unknown ship RSI Galaxy' }) })
    render(<HoldShipPicker />)
    fireEvent.click(shipButton())
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: /RSI Galaxy/ }))
    expect(await screen.findByText(/unknown ship RSI Galaxy/)).toBeInTheDocument()
    expect(screen.getByRole('dialog')).toBeInTheDocument()
  })

  it('Esc closes it and gives the focus back to the button', () => {
    const api = mockBca()
    render(<HoldShipPicker />)
    fireEvent.click(shipButton())
    act(() => {
      fireEvent.keyDown(document, { key: 'Escape' })
    })
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(shipButton()).toHaveFocus()
    expect(api.send).not.toHaveBeenCalled()
  })

  it('a tap outside or on the button again closes it', () => {
    mockBca()
    render(<HoldShipPicker />)
    fireEvent.click(shipButton())
    fireEvent.pointerDown(document.body)
    expect(screen.queryByRole('dialog')).toBeNull()
    fireEvent.click(shipButton())
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    fireEvent.click(shipButton())
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('renders nothing without a ship', () => {
    mockBca({}, { shipName: null, recentShips: undefined })
    const { container } = render(<HoldShipPicker />)
    expect(container).toBeEmptyDOMElement()
  })
})

describe('Manifest HOLD LOAD', () => {
  it('carries the ship button in its title row', () => {
    mockBca()
    render(<ManifestScreen onOpenSettings={() => {}} onAddContract={() => {}} />)
    const panel = screen.getByRole('region', { name: 'HOLD LOAD' })
    expect(within(panel).getByRole('button', { name: 'Ship Drake Ironclad · change ship' })).toBeInTheDocument()
  })
})
