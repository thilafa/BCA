import { beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import type { Location } from '@core/data/reference'
import { useBca } from '../../src/client/BcaProvider'
import type { MapCanvasProps } from '../../src/client/components/map/MapCanvas'
import { RouteScreen } from '../../src/client/screens/RouteScreen'
import { bcaApi, LOCATIONS } from './bcaFixtures'

vi.mock('../../src/client/BcaProvider', () => ({ useBca: vi.fn() }))
// the canvas needs WebGL: a stand-in records what the screen gives it
const map = vi.hoisted(() => ({ props: null as null | MapCanvasProps, webgl: true }))
vi.mock('../../src/client/components/map/LazyMapCanvas', () => ({
  LazyMapCanvas: (props: MapCanvasProps) => {
    map.props = props
    return <div data-testid="map" />
  }
}))
vi.mock('../../src/client/components/map/webgl', () => ({ hasWebGL: () => map.webgl }))

const mockBca = (...args: Parameters<typeof bcaApi>): ReturnType<typeof bcaApi> => {
  const api = bcaApi(...args)
  vi.mocked(useBca).mockReturnValue(api)
  return api
}

/** Port Tressler (stop 1) is in Stanton, Seraphim (stop 2) in Pyro; only Seraphim has a map position */
const PLACED: Location[] = LOCATIONS.map((l) => (l.id === 'seraphim' ? { ...l, system: 'pyro', pos: { x: 1e9, y: 0, z: 0 } } : l))

beforeEach(() => {
  vi.mocked(useBca).mockReset()
  map.props = null
  map.webgl = true
  Element.prototype.scrollIntoView = vi.fn()
})

const stopCards = (): HTMLElement[] => screen.getAllByRole('listitem').filter((li) => li.classList.contains('stop-card'))

describe('the stop list on the Route screen', () => {
  it('puts a JUMP TO divider between stops of different systems, and none between stops of one system', () => {
    mockBca({ locations: PLACED })
    render(<RouteScreen onOpenManifest={() => {}} />)
    const divider = screen.getByRole('separator')
    expect(divider).toHaveTextContent('— JUMP TO PYRO —')
    // between stop 1 and stop 2
    expect(divider.previousElementSibling).toBe(stopCards()[0])
    expect(divider.nextElementSibling).toBe(stopCards()[1])
    expect(screen.getAllByRole('separator')).toHaveLength(1)
  })

  it('has no divider when every stop is in one system', () => {
    mockBca({ locations: LOCATIONS })
    render(<RouteScreen onOpenManifest={() => {}} />)
    expect(screen.queryByRole('separator')).toBeNull()
  })

  it('a divider does not shift which card is selected or scrolled into view', () => {
    mockBca({ locations: PLACED })
    render(<RouteScreen onOpenManifest={() => {}} />)
    fireEvent.click(within(stopCards()[1]!).getByText('Seraphim Station'))
    expect(stopCards()[1]).toHaveClass('selected')
    expect(vi.mocked(Element.prototype.scrollIntoView).mock.contexts.at(-1)).toBe(stopCards()[1])
  })

  it('marks a stop without a map position with NO MAP POSITION, and only that stop', () => {
    mockBca({ locations: PLACED })
    render(<RouteScreen onOpenManifest={() => {}} />)
    expect(within(stopCards()[0]!).getByText('NO MAP POSITION')).toBeInTheDocument()
    expect(within(stopCards()[1]!).queryByText('NO MAP POSITION')).toBeNull()
  })
})

describe('the map and its 2D fallback', () => {
  it('shows the 3D map beside the list with WebGL', () => {
    mockBca({ locations: PLACED })
    render(<RouteScreen onOpenManifest={() => {}} />)
    expect(screen.getByTestId('map')).toBeInTheDocument()
    expect(screen.queryByRole('region', { name: 'System chart' })).toBeNull()
  })

  it('without WebGL the 2D SystemChart is drawn with the same list (and no map notes)', () => {
    map.webgl = false
    mockBca({ locations: PLACED })
    render(<RouteScreen onOpenManifest={() => {}} />)
    expect(screen.queryByTestId('map')).toBeNull()
    expect(screen.getByRole('region', { name: 'System chart' })).toBeInTheDocument()
    expect(stopCards()).toHaveLength(2)
    expect(screen.getByRole('separator')).toHaveTextContent('— JUMP TO PYRO —')
    expect(screen.queryByText('NO MAP POSITION')).toBeNull()
  })

  it('a lost WebGL context switches to the 2D chart without a crash, the list unchanged', () => {
    mockBca({ locations: PLACED })
    render(<RouteScreen onOpenManifest={() => {}} />)
    fireEvent.click(within(stopCards()[1]!).getByText('Seraphim Station'))
    act(() => map.props!.onContextLost!())
    expect(screen.queryByTestId('map')).toBeNull()
    expect(screen.getByRole('region', { name: 'System chart' })).toBeInTheDocument()
    expect(stopCards()).toHaveLength(2)
    expect(screen.getAllByText('Seraphim Station').length).toBeGreaterThan(0)
    // the list is the 2D chart's: nothing is selected there
    expect(stopCards()[1]).not.toHaveClass('selected')
  })
})

describe('ALL view', () => {
  it('draws the three system clusters with their summary tags', () => {
    mockBca({ locations: PLACED })
    render(<RouteScreen onOpenManifest={() => {}} />)
    fireEvent.click(screen.getByRole('button', { name: 'ALL' }))
    expect(map.props!.view).toEqual({ mode: 'all' })
    expect(map.props!.model.clusters?.map((c) => c.summary)).toEqual(['STANTON · 1 STOP · 0 SCU DROP', 'PYRO · 1 STOP · 64 SCU DROP', 'NYX · —'])
  })

  it('opening a cluster shows that system and its tab', () => {
    mockBca({ locations: PLACED })
    render(<RouteScreen onOpenManifest={() => {}} />)
    fireEvent.click(screen.getByRole('button', { name: 'ALL' }))
    act(() => map.props!.onOpenSystem!('nyx'))
    expect(map.props!.view).toEqual({ mode: 'system', system: 'nyx' })
    expect(screen.getByRole('button', { name: 'NYX' })).toHaveAttribute('aria-pressed', 'true')
  })
})

describe('the map pane never scrolls with the page (MP-R20)', () => {
  it('the map is outside the only scroller, which holds the stop list', () => {
    mockBca({ locations: PLACED })
    render(<RouteScreen onOpenManifest={() => {}} />)
    const scroller = document.querySelector('.stop-scroll')!
    expect(scroller.querySelector('.stop-list')).not.toBeNull()
    expect(scroller.contains(screen.getByTestId('map'))).toBe(false)
    expect(screen.getByTestId('map').closest('.route-chart')).not.toBeNull()
    expect(document.querySelector('.route-screen')).toHaveClass('route-fixed')
  })
})
