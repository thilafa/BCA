import css from '../../src/client/theme.css?raw'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import type { Location } from '@core/data/reference'
import { ElevatorBadge } from '../../src/client/components/ElevatorBadge'
import { LocationPicker } from '../../src/client/components/manifest/LocationPicker'
import { StopList } from '../../src/client/components/route/StopList'
import { locationColorVar, setLocationColors } from '../../src/client/components/locationColors'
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
  setLocationColors({})
})
afterEach(() => vi.useRealTimers())

const rule = (selector: string): string => new RegExp(`${selector.replace(/[.[\]]/g, '\\$&')}\\s*\\{([^}]*)\\}`).exec(css)?.[1] ?? ''

const FREIGHT = 'EXTERNAL FREIGHT ELEVATOR'
const NONE = 'NO EXTERNAL ELEVATOR — LONG-PRESS TO OVERRIDE'
/** the slot button's name (its popover shows NONE) */
const NONE_BUTTON = 'NO EXTERNAL ELEVATOR — LONG-PRESS OR ENTER TO OVERRIDE'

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
    const slot = screen.getByRole('button', { name: NONE_BUTTON })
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

  it('places the popover fixed to the viewport, clamped on screen, so no scroll container clips it', () => {
    render(<ElevatorBadge has={false} onToggle={() => {}} />)
    fireEvent.click(screen.getByRole('button', { name: NONE_BUTTON }))
    const tip = screen.getByRole('tooltip')
    expect(tip.style.visibility).not.toBe('hidden')
    expect(parseFloat(tip.style.left)).toBeGreaterThanOrEqual(8)
    expect(parseFloat(tip.style.top)).toBeGreaterThanOrEqual(8)
    expect(rule('.elevator-popover')).toMatch(/position:\s*fixed/)
    expect(rule('.elevator-popover')).toMatch(/max-width:\s*280px/)
    expect(rule('.elevator-popover')).toMatch(/white-space:\s*normal/)
  })

  it('shows the override hint for the empty slot', () => {
    render(<ElevatorBadge has={false} onToggle={() => {}} />)
    fireEvent.click(screen.getByRole('button', { name: NONE_BUTTON }))
    expect(screen.getByRole('tooltip')).toHaveTextContent(NONE)
  })
})

describe('StopList', () => {
  const stops = planView().stops
  const renderList = (onToggleElevator = vi.fn(), over: Partial<React.ComponentProps<typeof StopList>> = {}) =>
    render(
      <StopList
        stops={stops}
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
    setLocationColors({ tressler: 1, seraphim: 2 })
    renderList()
    const [pick, drop] = Array.from(document.querySelectorAll('.stop-card'))
    expect(tagOf(pick!)).toBe(locationColorVar('tressler'))
    expect(tagOf(drop!)).toBe(locationColorVar('seraphim'))
    expect(tagOf(pick!)).not.toBe(tagOf(drop!))
  })

  it('keeps a long contract link on one line with an ellipsis and its full text in the title', () => {
    renderList(vi.fn(), { contractTitle: () => 'COVALEX SHIPPING: LOCAL DELIVERY', onOpenContract: () => {} })
    const link = screen.getAllByRole('button', { name: /Open contract/ })[0]!
    expect(link).toHaveClass('stop-link')
    expect(link).toHaveAttribute('title', 'COVALEX SHIPPING: LOCAL DELIVERY')
    expect(link.querySelector('.stop-link-text')).toHaveTextContent('COVALEX SHIPPING: LOCAL DELIVERY')
    expect(rule('.stop-link-text')).toMatch(/white-space:\s*nowrap/)
    expect(rule('.stop-link-text')).toMatch(/text-overflow:\s*ellipsis/)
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
    render(<ManifestScreen onOpenSettings={() => {}} onAddContract={() => {}} />)
    for (const view of ['CONTRACTS', 'PICKUPS', 'DROP-OFFS']) {
      fireEvent.click(screen.getByRole('button', { name: view }))
      expect(screen.queryByText(NOTHING)).toBeNull()
    }
  })

  it('Route', () => {
    mockBca({ plan: noElevatorStop() })
    render(<RouteScreen onOpenManifest={() => {}} />)
    expect(screen.queryByText(NOTHING)).toBeNull()
    expect(screen.getByRole('button', { name: NONE_BUTTON })).toBeInTheDocument()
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

  it('tapping the elevator icon of an option shows the label and does not select it', () => {
    const onChange = vi.fn()
    render(<LocationPicker label="Destination" value={null} raw={null} locations={locations} onChange={onChange} />)
    fireEvent.click(document.querySelector('.picker-list [aria-label="EXTERNAL FREIGHT ELEVATOR"]')!)
    expect(screen.getByRole('tooltip')).toHaveTextContent(FREIGHT)
    expect(onChange).not.toHaveBeenCalled()
    expect(document.querySelector('.picker-list button div')).toBeNull()
  })

  it('renders locations outside the run in neutral steel and run locations in their color', () => {
    setLocationColors({ seraphim: 4 })
    render(<LocationPicker label="Destination" value={null} raw={null} locations={locations} onChange={() => {}} />)
    const cards = Array.from(document.querySelectorAll('.picker-list .location-card'))
    for (const card of cards) {
      const swatch = card.querySelector('.loc-swatch') as HTMLElement
      const inRun = card.querySelector('.loc-name')!.textContent === 'Seraphim Station'
      expect(swatch.style.background).toBe(inRun ? 'var(--loc-4)' : 'var(--dest-unknown)')
    }
  })

  it('shows a color swatch from the location color', () => {
    setLocationColors({ seraphim: 3 })
    render(<LocationPicker label="Destination" value="seraphim" raw={null} locations={locations} onChange={() => {}} />)
    const swatch = document.querySelector('.picker-value .loc-swatch') as HTMLElement
    expect(swatch.style.background).toBe(locationColorVar('seraphim'))
  })
})

describe('CONTRACTS grid', () => {
  it('uses fixed column tracks so pickup and drop-off rows share their columns', () => {
    const tracks = /grid-template-columns:([^;]*);/.exec(rule('.contract-row'))![1]!
    expect(tracks).not.toMatch(/auto/)
    expect(tracks.match(/\d+px/g)).toHaveLength(2)
  })

  it('shares one grid between pickup and drop-off rows and colors pickup names', () => {
    mockBca()
    render(<ManifestScreen onOpenSettings={() => {}} onAddContract={() => {}} />)
    const card = screen.getByRole('group', { name: /^CX-2291/ })
    // every contract starts collapsed
    fireEvent.click(within(card).getByRole('button', { name: /^CX-2291/ }))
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

  it('caps the message stack over the map and keeps the list from collapsing', () => {
    // route layout: banners live in the stack over the map, which scrolls inside itself
    expect(rule('.route-messages')).toMatch(/max-height:/)
    expect(rule('.route-messages')).toMatch(/overflow-y:\s*auto/)
    expect(rule('.stop-scroll')).toMatch(/min-height:\s*[1-9]\d*px/)
    expect(rule('.screen.screen-fixed')).toMatch(/overflow:\s*hidden/)
  })

  it('styles the list as the only scroller', () => {
    expect(rule('.stop-scroll')).toMatch(/overflow-y:\s*auto/)
    expect(rule('.route-fixed')).toMatch(/min-height:\s*0/)
    expect(rule('.route-chart')).toMatch(/overflow:\s*hidden/)
    expect(rule('.chip.ellipsis')).toMatch(/text-overflow:\s*ellipsis/)
  })
})

describe('Hold screen scrolling', () => {
  it('fills the viewport; the 3D pane is outside the only scroller, the right panel', () => {
    mockBca()
    const { container } = render(<HoldScreen />)
    expect(container.querySelector('.hold-screen')).toHaveClass('hold-fixed')
    const side = container.querySelector('.hold-side')!
    const stage = container.querySelector('.hold-stage')!
    expect(side.contains(stage)).toBe(false)
    expect(stage.closest('.hold-side')).toBeNull()
    expect(container.querySelector('.stop-header')!.closest('.hold-side')).toBeNull()
    expect(side.querySelector('.checklist, .checklist-rows, h2')).not.toBeNull()
  })

  it('styles the right panel as the scroller and keeps the pane at the available height', () => {
    expect(rule('.hold-side')).toMatch(/overflow-y:\s*auto/)
    expect(rule('.hold-side')).toMatch(/min-height:\s*0/)
    expect(rule('.hold-fixed')).toMatch(/min-height:\s*0/)
    expect(rule('.hold-stage')).toMatch(/min-height:\s*0/)
    expect(rule('.hold-stage')).toMatch(/overflow:\s*hidden/)
    expect(rule('.hold-viewport')).toMatch(/min-height:\s*(2|3)\d\dpx/)
    expect(rule('.screen.screen-fixed')).toMatch(/overflow:\s*hidden/)
  })
})
