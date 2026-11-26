import css from '../../src/client/theme.css?raw'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import type { Location } from '@core/data/reference'
import { ElevatorBadge } from '../../src/client/components/ElevatorBadge'
import { LocationPicker } from '../../src/client/components/manifest/LocationPicker'
import { StopList } from '../../src/client/components/route/StopList'
import { locationColorVar, resetLocationColors } from '../../src/client/components/locationColors'
import { ManifestScreen } from '../../src/client/screens/ManifestScreen'
import { RouteScreen } from '../../src/client/screens/RouteScreen'
import { HoldScreen } from '../../src/client/screens/HoldScreen'
import { useBca } from '../../src/client/BcaProvider'
import { objective } from '../builders'
import { bcaApi, contract, LOCATIONS, planView } from './bcaFixtures'

vi.mock('../../src/client/BcaProvider', () => ({ useBca: vi.fn() }))
vi.mock('../../src/client/components/hold/LazyHoldCanvas', () => ({ LazyHoldCanvas: () => <div data-testid="hold-canvas" /> }))

const mockBca = (...args: Parameters<typeof bcaApi>): ReturnType<typeof bcaApi> => {
  const api = bcaApi(...args)
  vi.mocked(useBca).mockReturnValue(api)
  return api
}
const tagOf = (el: Element): string => (el as HTMLElement).style.getPropertyValue('--tag')

beforeEach(() => {
  vi.mocked(useBca).mockReset()
  localStorage.clear()
  resetLocationColors()
})
afterEach(() => vi.useRealTimers())

const FREIGHT = 'EXTERNAL FREIGHT ELEVATOR'
const NONE = 'NO EXTERNAL ELEVATOR — LONG-PRESS TO OVERRIDE'

describe('elevator icon', () => {
  it('renders the icon (no text chip) with the label on aria-label', () => {
    render(<ElevatorBadge has />)
    const badge = screen.getByLabelText(FREIGHT)
    expect(badge.querySelector('svg')).not.toBeNull()
    expect(badge).toHaveTextContent('')
  })

  it('renders nothing for a location without an elevator when it is not interactive', () => {
    const { container } = render(<ElevatorBadge has={false} />)
    expect(container).toBeEmptyDOMElement()
  })

  it('renders a faint text-less dashed slot when interactive without an elevator', () => {
    render(<ElevatorBadge has={false} onToggle={() => {}} />)
    const slot = screen.getByRole('button', { name: NONE })
    expect(slot).toHaveClass('slot')
    expect(slot).toHaveTextContent('')
  })

  it('shows the label popover on hover and hides it on leave', () => {
    render(<ElevatorBadge has />)
    const badge = screen.getByLabelText(FREIGHT)
    expect(screen.queryByRole('tooltip')).toBeNull()
    fireEvent.mouseEnter(badge)
    expect(screen.getByRole('tooltip')).toHaveTextContent(FREIGHT)
    fireEvent.mouseLeave(badge)
    expect(screen.queryByRole('tooltip')).toBeNull()
  })

  it('shows the popover on tap and an outside tap dismisses it', () => {
    render(<ElevatorBadge has />)
    fireEvent.click(screen.getByLabelText(FREIGHT))
    expect(screen.getByRole('tooltip')).toHaveTextContent(FREIGHT)
    fireEvent.pointerDown(document.body)
    expect(screen.queryByRole('tooltip')).toBeNull()
  })

  it('shows the override hint for the empty slot', () => {
    render(<ElevatorBadge has={false} onToggle={() => {}} />)
    fireEvent.click(screen.getByRole('button', { name: NONE }))
    expect(screen.getByRole('tooltip')).toHaveTextContent(NONE)
  })
})

describe('StopList', () => {
  const stops = planView().stops
  const renderList = (onToggleElevator = vi.fn(), over: Partial<React.ComponentProps<typeof StopList>> = {}) =>
    render(
      <StopList
        stops={stops}
        capacity={696}
        locationById={new Map(LOCATIONS.map((l) => [l.id, l]))}
        nextIndex={0}
        onReorder={() => {}}
        onToggleElevator={onToggleElevator}
        {...over}
      />
    )

  it('a long-press still toggles the override and a tap shows the label', () => {
    vi.useFakeTimers()
    const onToggle = vi.fn()
    renderList(onToggle)
    const badge = screen.getAllByRole('button', { name: FREIGHT })[0]!
    fireEvent.pointerDown(badge)
    act(() => void vi.advanceTimersByTime(500))
    fireEvent.pointerUp(badge)
    expect(onToggle).toHaveBeenCalledWith('tressler', true)
    // a later tap: press, release, click
    fireEvent.pointerDown(badge)
    fireEvent.pointerUp(badge)
    fireEvent.click(badge)
    expect(onToggle).toHaveBeenCalledTimes(1)
    expect(screen.getByRole('tooltip')).toHaveTextContent(FREIGHT)
  })

  it('gives a pickup-only stop its own color, different from the destination stop', () => {
    renderList()
    const [pick, drop] = Array.from(document.querySelectorAll('.stop-card'))
    expect(tagOf(pick!)).toBe(locationColorVar('tressler'))
    expect(tagOf(drop!)).toBe(locationColorVar('seraphim'))
    expect(tagOf(pick!)).not.toBe(tagOf(drop!))
  })

  it('keeps a long contract chip on one line with an ellipsis and its full text in the title', () => {
    renderList(vi.fn(), { contractTitle: () => 'COVALEX SHIPPING: LOCAL DELIVERY', onOpenContract: () => {} })
    const chip = screen.getAllByRole('button', { name: /Open contract/ })[0]!
    expect(chip).toHaveClass('ellipsis')
    expect(chip).toHaveAttribute('title', 'COVALEX SHIPPING: LOCAL DELIVERY')
  })
})

describe('no NO EXT ELEV text on the screens', () => {
  const noElevatorStop = (): ReturnType<typeof planView> => {
    const base = planView()
    return planView({ stops: base.stops.map((s, i) => (i === 0 ? { ...s, hasElevator: false } : s)) })
  }
  const NOTHING = /EXT ELEV/

  it('Manifest (all three views)', () => {
    const c = contract({
      objectives: [objective({ id: 'C1:0', scuTotal: 64, commodity: 'Agricium', pickup: 'everus-annex', rawPickup: 'Annex', destination: 'seraphim', rawDestination: 'Seraphim Station' })]
    })
    mockBca({ plan: noElevatorStop() }, { contracts: { C1: c } })
    render(<ManifestScreen onOpenSettings={() => {}} />)
    for (const view of ['CONTRACTS', 'PICKUPS', 'DROP-OFFS']) {
      fireEvent.click(screen.getByRole('button', { name: view }))
      expect(screen.queryByText(NOTHING)).toBeNull()
    }
  })

  it('Route', () => {
    mockBca({ plan: noElevatorStop() })
    render(<RouteScreen onOpenManifest={() => {}} />)
    expect(screen.queryByText(NOTHING)).toBeNull()
    expect(screen.getByRole('button', { name: NONE })).toBeInTheDocument()
  })

  it('Hold', () => {
    mockBca({ plan: noElevatorStop() })
    render(<HoldScreen />)
    expect(screen.queryByText(NOTHING)).toBeNull()
  })
})

describe('location cards', () => {
  const long = 'Orbituary Low Orbit Extraction Platform Of The Long Winded Name Company'
  const locations: Location[] = [...LOCATIONS, { ...LOCATIONS[0]!, id: 'long', name: long, hasElevator: false }]

  it('picker options and the selected value share the location-card class', () => {
    render(<LocationPicker label="Destination" value="seraphim" raw={null} locations={locations} onChange={() => {}} />)
    const list = document.querySelector('.picker-list')!
    expect(list.querySelectorAll('.location-card')).toHaveLength(list.querySelectorAll('li').length)
    expect(document.querySelectorAll('.picker-value .location-card')).toHaveLength(1)
  })

  it('truncates a long name with the ellipsis class and the full text in the title', () => {
    render(<LocationPicker label="Destination" value={null} raw={null} locations={locations} onChange={() => {}} />)
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'Orbituary' } })
    const name = document.querySelector('.picker-list .loc-name') as HTMLElement
    expect(name).toHaveTextContent(long)
    expect(name).toHaveAttribute('title', long)
    expect(name).toHaveClass('ellipsis')
  })

  it('shows a color swatch from the location color', () => {
    render(<LocationPicker label="Destination" value="seraphim" raw={null} locations={locations} onChange={() => {}} />)
    const swatch = document.querySelector('.picker-value .loc-swatch') as HTMLElement
    expect(swatch.style.background).toBe(locationColorVar('seraphim'))
  })
})

describe('CONTRACTS grid', () => {
  it('shares one grid between pickup and drop-off rows and colors pickup names', () => {
    mockBca()
    render(<ManifestScreen onOpenSettings={() => {}} />)
    const card = screen.getByRole('group', { name: /^CX-2291/ })
    const pick = within(card).getByRole('row', { name: /^Pickup / })
    const drop = within(card).getByRole('row', { name: /^Drop-off / })
    expect(pick).toHaveClass('contract-row')
    expect(drop).toHaveClass('contract-row')
    expect(within(card).getByText('↑ PICK')).toBeInTheDocument()
    expect(within(card).getByText('↓ DROP')).toBeInTheDocument()
    expect(tagOf(within(pick).getByText('Port Tressler'))).toBe(locationColorVar('tressler'))
    expect(tagOf(within(drop).getByText('Seraphim Station'))).toBe(locationColorVar('seraphim'))
  })
})

describe('Route screen scrolling', () => {
  const rule = (selector: string): string => new RegExp(`${selector.replace(/[.[\]]/g, '\\$&')}\\s*\\{([^}]*)\\}`).exec(css)?.[1] ?? ''

  it('uses a fixed-height layout, with the list in its own scroll container and the chart outside it', () => {
    mockBca()
    const { container } = render(<RouteScreen onOpenManifest={() => {}} />)
    expect(container.querySelector('.route-screen')).toHaveClass('route-fixed')
    const scroll = container.querySelector('.stop-scroll')!
    expect(scroll.querySelector('.stop-list')).not.toBeNull()
    const chart = container.querySelector('.route-chart')!
    expect(chart.closest('.stop-scroll')).toBeNull()
    expect(scroll.contains(chart)).toBe(false)
    expect(container.querySelector('.route-header')!.closest('.stop-scroll')).toBeNull()
  })

  it('styles the list as the only scroller', () => {
    expect(rule('.stop-scroll')).toMatch(/overflow-y:\s*auto/)
    expect(rule('.route-fixed')).toMatch(/min-height:\s*0/)
    expect(rule('.route-chart')).toMatch(/overflow:\s*hidden/)
    expect(rule('.chip.ellipsis')).toMatch(/text-overflow:\s*ellipsis/)
  })
})
