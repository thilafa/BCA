// Polish 3 QT: the estimated quantum travel time of each leg (stop list, map card) and of the remaining route
// (NEXT STOP header). The ≈ is amber while the ship has no learned jumps (the default).
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import type { Location } from '@core/data/reference'
import type { QtView } from '@core/plan/qt'
import { routeQt } from '@core/plan/qt'
import { RouteScreen } from '../../src/client/screens/RouteScreen'
import { QtTime } from '../../src/client/components/route/QtTime'
import { WaypointCard } from '../../src/client/components/map/WaypointCard'
import { stopCard } from '../../src/client/components/map/mapModel'
import { useBca } from '../../src/client/BcaProvider'
import { bcaApi, LOCATIONS, planView } from './bcaFixtures'

vi.mock('../../src/client/BcaProvider', () => ({ useBca: vi.fn() }))

const GM = 1e9
const placed = (id: string, x: number): Location => ({ ...LOCATIONS.find((l) => l.id === id)!, pos: { x, y: 0, z: 0 } })
// everus (the start) → tressler (52 Gm) → seraphim (20 Gm more); the fixture plan is tressler then seraphim
const PLACED: Location[] = [placed('everus', 0), placed('tressler', 52 * GM), placed('seraphim', 72 * GM), placed('everus-annex', 1 * GM)]
const DEFAULTS = { overheadS: 130, sPerGm: 2.9, gatewayS: 120 }
const view = (ships: QtView['ships'] = {}): QtView => ({ defaults: DEFAULTS, ships })
const LEARNED = { 'Drake Ironclad': { overheadS: 60, sPerGm: 1, samples: 5, speedLearned: true } }

const status = (qt: QtView | null) => ({ ...({} as object), type: 'status', qt }) as unknown as ReturnType<typeof bcaApi>['status']
const mockBca = (qt: QtView | null, shipName: string | null = null, currentLocation: string | null = 'everus') => {
  const api = bcaApi({ locations: PLACED, status: status(qt) }, { currentLocation, shipName })
  vi.mocked(useBca).mockReturnValue(api)
  return api
}

beforeEach(() => vi.mocked(useBca).mockReset())

describe('routeQt', () => {
  it('estimates each leg from the start, and the remaining route', () => {
    const q = routeQt([{ locationId: 'tressler' }, { locationId: 'seraphim' }], 'everus', PLACED, { ...DEFAULTS, learned: false })
    expect(q.legs.map((l) => l && Math.round(l.seconds))).toEqual([Math.round(130 + 52 * 2.9), Math.round(130 + 20 * 2.9)])
    expect(q.total!.seconds).toBeCloseTo(260 + 72 * 2.9, 6)
    expect(q.total!.learned).toBe(false)
  })

  it('without a start the first leg has no estimate; the total counts the legs it has', () => {
    const q = routeQt([{ locationId: 'tressler' }, { locationId: 'seraphim' }], null, PLACED, { ...DEFAULTS, learned: true })
    expect(q.legs[0]).toBeNull()
    expect(q.total).toEqual({ seconds: 130 + 20 * 2.9, learned: true })
    expect(routeQt([{ locationId: 'tressler' }], null, PLACED, { ...DEFAULTS, learned: true }).total).toBeNull()
  })
})

describe('QtTime', () => {
  it('reads ≈ N MIN QT, muted; the ≈ amber while it is the default', () => {
    const { container, rerender } = render(<QtTime est={{ seconds: 185, learned: false }} />)
    const el = container.querySelector('.qt-time')!
    expect(el).toHaveTextContent('≈ 3 MIN QT')
    expect(within(el as HTMLElement).getByText('≈')).toHaveClass('amber')
    rerender(<QtTime est={{ seconds: 30, learned: true }} />)
    expect(container.querySelector('.qt-time')).toHaveTextContent('≈ < 1 MIN QT')
    expect(container.querySelector('.qt-time .amber')).toBeNull()
  })
})

describe('the Route screen', () => {
  it('each stop card shows its leg and QT time; the NEXT STOP header the remaining total (default: amber ≈)', () => {
    mockBca(view())
    render(<RouteScreen onOpenManifest={() => {}} />)
    const legs = Array.from(document.querySelectorAll('.stop-card .stop-leg'))
    expect(legs).toHaveLength(2)
    // the leg distance, then its QT time beside it, muted
    for (const l of legs) expect(l).toHaveTextContent(/^\d+\.\d Gm · ≈ /)
    expect(legs.map((l) => l.querySelector('.qt-time')!.textContent)).toEqual(['≈ 5 MIN QT', '≈ 3 MIN QT'])
    expect(within(legs[0] as HTMLElement).getByText('≈')).toHaveClass('amber')
    const total = screen.getByRole('banner').querySelector('.qt-total')!
    expect(total).toHaveTextContent('≈ 8 MIN QT')
    expect(within(total as HTMLElement).getByText('≈')).toHaveClass('amber')
  })

  it("with the ship's learned jumps the times follow its own fit and the ≈ is muted", () => {
    mockBca(view(LEARNED), 'Drake Ironclad')
    render(<RouteScreen onOpenManifest={() => {}} />)
    expect(Array.from(document.querySelectorAll('.stop-card .qt-time')).map((l) => l.textContent)).toEqual(['≈ 2 MIN QT', '≈ 1 MIN QT'])
    const total = screen.getByRole('banner').querySelector('.qt-total')!
    expect(total).toHaveTextContent('≈ 3 MIN QT')
    expect(total.querySelector('.amber')).toBeNull()
  })

  it('M9: without a START the first leg has no estimate, and the total says it is a lower bound (≈ N+ MIN QT)', () => {
    mockBca(view(), null, null)
    render(<RouteScreen onOpenManifest={() => {}} />)
    expect(screen.getByRole('banner').querySelector('.qt-total')).toHaveTextContent('≈ 3+ MIN QT')
    expect(routeQt([{ locationId: 'tressler' }, { locationId: 'seraphim' }], null, PLACED, { ...DEFAULTS, learned: false }).partial).toBe(true)
    expect(routeQt([{ locationId: 'tressler' }, { locationId: 'seraphim' }], 'everus', PLACED, { ...DEFAULTS, learned: false }).partial).toBe(false)
  })

  it('no QT estimates before the PC sends them', () => {
    mockBca(null)
    render(<RouteScreen onOpenManifest={() => {}} />)
    expect(document.querySelector('.qt-time')).toBeNull()
    expect(document.querySelector('.qt-total')).toBeNull()
  })
})

describe("the map's waypoint card", () => {
  it('shows the QT time on its LEG line', () => {
    const state = bcaApi().state!
    const plan = planView()
    render(<WaypointCard card={stopCard(plan, 0, state, LOCATIONS)} contracts={[]} onOpenContract={() => {}} onClose={() => {}} qt={{ seconds: 185, learned: true }} />)
    expect(document.querySelector('.map-card-leg')).toHaveTextContent('≈ 3 MIN QT')
  })
})
