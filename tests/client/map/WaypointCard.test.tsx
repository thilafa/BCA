import { describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { stopCard } from '../../../src/client/components/map/mapModel'
import { WaypointCard } from '../../../src/client/components/map/WaypointCard'
import { LocationTooltip } from '../../../src/client/components/map/LocationTooltip'
import { MapControlsBar } from '../../../src/client/components/map/MapControlsBar'
import { bcaApi, line, LOCATIONS, planView } from '../bcaFixtures'

const state = bcaApi().state!
// stop 1 loads an unknown pickup leg (an estimate); stop 2 drops Agricium and picks Copper, no elevator
const plan = planView({
  stops: [
    {
      locationId: 'tressler',
      picks: [line({ legId: 'C1:0~p0', scu: 100, estimated: true })],
      drops: [],
      loadAfter: 100,
      loadRange: { min: 100, max: 140 },
      mayNotFit: false,
      loadPct: 0.1,
      hasElevator: true,
      legGm: 4.25,
      flags: []
    },
    {
      locationId: 'everus-annex',
      picks: [line({ commodity: 'Copper', scu: 48 })],
      drops: [line({ scu: 64 })],
      loadAfter: 84,
      loadRange: { min: 84, max: 84 },
      mayNotFit: false,
      loadPct: 0.1,
      hasElevator: false,
      legGm: 52.3,
      flags: []
    }
  ]
})

const renderCard = (index: number, over: Partial<Parameters<typeof WaypointCard>[0]> = {}) => {
  const props = {
    card: stopCard(plan, index, state, LOCATIONS),
    contracts: [{ id: 'C1', title: 'CX-2291' }],
    onOpenContract: vi.fn(),
    onScuHere: vi.fn(),
    onClose: vi.fn(),
    ...over
  }
  render(<WaypointCard {...props} />)
  return { props, card: screen.getByRole('region', { name: `STOP ${index + 1}` }) }
}

describe('WaypointCard', () => {
  it('shows a drop+pick stop: STOP n · NAME, its DROP and PICK lines, the leg and OPEN CONTRACTS; no elevator says nothing', () => {
    const { card } = renderCard(1)
    expect(within(card).getByRole('heading')).toHaveTextContent('STOP 2 · EVERUS HARBOR ANNEX')
    const lines = within(card).getAllByRole('listitem')
    expect(lines.map((l) => l.textContent)).toEqual(['DROP 64 SCU AGRICIUM', 'PICK 48 SCU COPPER'])
    expect(lines.some((l) => l.classList.contains('amber'))).toBe(false)
    expect(card).toHaveTextContent('LEG 52.3 Gm')
    expect(within(card).getByRole('button', { name: 'OPEN CONTRACTS' })).toBeInTheDocument()
    expect(within(card).queryByRole('button', { name: 'SCU HERE?' })).toBeNull()
    expect(within(card).queryByRole('img', { name: /ELEVATOR/ })).toBeNull()
    expect(card).not.toHaveTextContent(/ELEV/)
  })

  it('colors each line with its destination: a drop in this stop color, a pick in its destination color', () => {
    const { card } = renderCard(1)
    const swatches = card.querySelectorAll<HTMLElement>('.map-card-swatch')
    expect(swatches).toHaveLength(2)
    // the drop here: Everus Annex is outside the run (steel); the pick goes to Seraphim, which the run colors
    const seraphim = stopCard(plan, 1, state, LOCATIONS).picks[0]!.color!
    expect(seraphim).toMatch(/^#/)
    const expected = document.createElement('span')
    expected.style.background = seraphim
    expect(swatches[0]!.style.background).toBe('var(--dest-unknown)')
    expect(swatches[1]!.style.background).toBe(expected.style.background)
  })

  it('shows an unknown pickup as PICK ? SCU <commodity> (EST n) in amber, the elevator icon, and SCU HERE?', () => {
    const { card, props } = renderCard(0)
    const pick = within(card).getByRole('listitem')
    expect(pick).toHaveTextContent('PICK ? SCU AGRICIUM (EST 100)')
    expect(pick).toHaveClass('amber')
    expect(within(card).getByRole('img', { name: 'EXTERNAL FREIGHT ELEVATOR' })).toBeInTheDocument()
    fireEvent.click(within(card).getByRole('button', { name: 'SCU HERE?' }))
    expect(props.onScuHere).toHaveBeenCalledTimes(1)
  })

  it('offers no SCU HERE? where the Hold screen cannot ask (no handler given)', () => {
    const { card } = renderCard(0, { onScuHere: undefined })
    expect(within(card).queryByRole('button', { name: 'SCU HERE?' })).toBeNull()
    expect(within(card).getByRole('listitem')).toHaveClass('amber')
  })

  it('OPEN CONTRACTS opens the one contract directly', () => {
    const { card, props } = renderCard(1)
    fireEvent.click(within(card).getByRole('button', { name: 'OPEN CONTRACTS' }))
    expect(props.onOpenContract).toHaveBeenCalledWith('C1')
  })

  it('OPEN CONTRACTS with several contracts offers a small chooser', () => {
    const { card, props } = renderCard(1, {
      contracts: [
        { id: 'C1', title: 'CX-2291' },
        { id: 'C2', title: 'HX-0007' }
      ]
    })
    fireEvent.click(within(card).getByRole('button', { name: 'OPEN CONTRACTS' }))
    expect(props.onOpenContract).not.toHaveBeenCalled()
    fireEvent.click(within(card).getByRole('button', { name: 'Open contract HX-0007' }))
    expect(props.onOpenContract).toHaveBeenCalledWith('C2')
  })

  it('closes with its close button', () => {
    const { card, props } = renderCard(1)
    fireEvent.click(within(card).getByRole('button', { name: 'Close stop card' }))
    expect(props.onClose).toHaveBeenCalled()
  })

  it('has only 56 px touch targets', () => {
    const { card } = renderCard(0, {
      contracts: [
        { id: 'C1', title: 'CX-2291' },
        { id: 'C2', title: 'HX-0007' }
      ]
    })
    fireEvent.click(within(card).getByRole('button', { name: 'OPEN CONTRACTS' }))
    const buttons = within(card).getAllByRole('button')
    expect(buttons.length).toBeGreaterThanOrEqual(5)
    for (const b of buttons) expect(b).toHaveClass('touch-target')
  })
})

describe('LocationTooltip', () => {
  it('reads only the place name, with the small elevator icon when there is one', () => {
    const { container } = render(<LocationTooltip name="Ruin Station" hasElevator approx={false} />)
    expect(container.querySelector('.map-tooltip-line')).toHaveTextContent(/^RUIN STATION$/)
    expect(container).not.toHaveTextContent(/NO STOP|MAX BOX/)
    const icon = screen.getByRole('img', { name: 'EXTERNAL FREIGHT ELEVATOR' })
    expect(icon.closest('.elevator-badge')).toHaveClass('compact')
    expect(container).not.toHaveTextContent('≈')
  })

  it('says nothing about an absent elevator, and ≈ POSITION ESTIMATED at an estimated body', () => {
    const { container } = render(<LocationTooltip name="Checkmate" hasElevator={false} approx />)
    expect(container.querySelector('.map-tooltip-line')).toHaveTextContent(/^CHECKMATE$/)
    expect(container).not.toHaveTextContent(/NO STOP|MAX BOX|ELEV/)
    expect(screen.queryByRole('img', { name: /ELEVATOR/ })).toBeNull()
    expect(screen.getByText('≈ POSITION ESTIMATED')).toHaveClass('amber')
  })
})

describe('MapControlsBar', () => {
  const setup = (view: Parameters<typeof MapControlsBar>[0]['view'], bodyName: string | null = null) => {
    const props = { view, bodyName, onView: vi.fn(), onFitRoute: vi.fn(), onResetView: vi.fn() }
    render(<MapControlsBar {...props} />)
    return props
  }

  it('has the system tabs, FIT ROUTE, RESET VIEW and the legend; the shown system is pressed', () => {
    const props = setup({ mode: 'system', system: 'pyro' })
    expect(screen.getAllByRole('button').map((b) => b.textContent)).toEqual(['STANTON', 'PYRO', 'NYX', 'ALL', 'FIT ROUTE', 'RESET VIEW'])
    expect(screen.getByRole('button', { name: 'PYRO' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('button', { name: 'ALL' })).toHaveAttribute('aria-pressed', 'false')
    // the legend's copy is kept; each hint is its own one-line span, so a narrow map wraps between hints
    const legend = document.querySelector('.map-legend')!
    expect(legend).toHaveTextContent('LEFT DRAG PAN · RIGHT DRAG ROTATE · WHEEL ZOOM · DOUBLE-CLICK FOCUS')
    expect([...legend.querySelectorAll('.map-legend-hint')].map((h) => h.textContent)).toEqual(['LEFT DRAG PAN', 'RIGHT DRAG ROTATE', 'WHEEL ZOOM', 'DOUBLE-CLICK FOCUS'])
    fireEvent.click(screen.getByRole('button', { name: 'NYX' }))
    fireEvent.click(screen.getByRole('button', { name: 'ALL' }))
    expect(props.onView.mock.calls).toEqual([[{ mode: 'system', system: 'nyx' }], [{ mode: 'all' }]])
    fireEvent.click(screen.getByRole('button', { name: 'FIT ROUTE' }))
    fireEvent.click(screen.getByRole('button', { name: 'RESET VIEW' }))
    expect(props.onFitRoute).toHaveBeenCalledTimes(1)
    expect(props.onResetView).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('button', { name: '◂ BACK TO SYSTEM' })).toBeNull()
  })

  it('in focus shows the breadcrumb PYRO › PYRO V and ◂ BACK TO SYSTEM', () => {
    const props = setup({ mode: 'focus', system: 'pyro', bodyId: 'pyro-v' }, 'Pyro V')
    expect(screen.getByText('PYRO › PYRO V')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '◂ BACK TO SYSTEM' }))
    expect(props.onView).toHaveBeenCalledWith({ mode: 'system', system: 'pyro' })
  })

  it('has only 56 px touch targets', () => {
    setup({ mode: 'focus', system: 'pyro', bodyId: 'pyro-v' }, 'Pyro V')
    for (const b of screen.getAllByRole('button')) expect(b).toHaveClass('touch-target')
  })
})
