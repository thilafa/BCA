import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import type { Location } from '@core/data/reference'
import { RouteScreen } from '../../src/client/screens/RouteScreen'
import { SystemChart } from '../../src/client/components/route/SystemChart'
import { StopList } from '../../src/client/components/route/StopList'
import { useBca } from '../../src/client/BcaProvider'
import { bcaApi, LOCATIONS, line, planView } from './bcaFixtures'

vi.mock('../../src/client/BcaProvider', () => ({ useBca: vi.fn() }))

const mockBca = (...args: Parameters<typeof bcaApi>): ReturnType<typeof bcaApi> => {
  const api = bcaApi(...args)
  vi.mocked(useBca).mockReturnValue(api)
  return api
}

beforeEach(() => vi.mocked(useBca).mockReset())

describe('RouteScreen', () => {
  it('shows the next stop, its pick/drop counts and totals in the header', () => {
    mockBca()
    render(<RouteScreen onOpenManifest={() => {}} />)
    const header = screen.getByRole('banner')
    expect(within(header).getByText('Port Tressler')).toBeInTheDocument()
    expect(header).toHaveTextContent('PICK 1 (64 SCU)')
    expect(header).toHaveTextContent('DROP 0 (0 SCU)')
    expect(header).toHaveTextContent('2 STOPS')
    expect(header).toHaveTextContent('10.0 Gm')
    expect(header).toHaveTextContent('EXACT')
  })

  it('shows a calm empty state without contracts', () => {
    mockBca({ plan: planView({ stops: [], nextStop: null, stopCount: 0, travelGm: 0, method: 'empty' }) }, { contracts: {} })
    render(<RouteScreen onOpenManifest={() => {}} />)
    expect(screen.getAllByText('NO ACTIVE CONTRACTS').length).toBeGreaterThan(0)
    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.getByRole('button', { name: 'STOP DONE' })).toBeDisabled()
    // no stops: STOPS and DISTANCE are missing values, — like the ROUTE method, never a 0 or 0.0 Gm
    const values = Array.from(screen.getByRole('banner').querySelectorAll('.total-value')).map((t) => t.textContent)
    expect(values).toEqual(['—', '—', '—'])
  })

  it('renders the side column, the START row and the timeline with zero stops', () => {
    mockBca({ plan: planView({ stops: [], nextStop: null, stopCount: 0, travelGm: 0, method: 'empty' }) }, { contracts: {} })
    const { container } = render(<RouteScreen onOpenManifest={() => {}} />)
    const side = container.querySelector('.route-body > .route-side')
    expect(side).not.toBeNull()
    expect(side!.contains(screen.getByRole('region', { name: 'START' }))).toBe(true)
    expect(side!.querySelector('.stop-scroll + .hold-timeline')).not.toBeNull()
    expect(screen.getAllByTestId('hold-bar-placeholder')).toHaveLength(4)
    // the old whole-screen placeholder panel is gone
    expect(container.querySelector('.route-screen > .panel.placeholder')).toBeNull()
    expect(container.querySelector('.route-body > .route-map-zone.panel')).not.toBeNull()
  })

  it('empty state inside the side column offers + CONTRACT', () => {
    mockBca({ plan: planView({ stops: [], nextStop: null, stopCount: 0, travelGm: 0, method: 'empty' }) }, { contracts: {} })
    const onAddContract = vi.fn()
    const { container } = render(<RouteScreen onOpenManifest={() => {}} onAddContract={onAddContract} />)
    const side = container.querySelector<HTMLElement>('.route-side')!
    expect(side).toHaveTextContent('NO ACTIVE CONTRACTS')
    expect(side).toHaveTextContent('ACCEPT A CONTRACT IN GAME, OR')
    fireEvent.click(within(side).getByRole('button', { name: '+ CONTRACT' }))
    expect(onAddContract).toHaveBeenCalledTimes(1)
  })

  it('empty state without + CONTRACT does not end on a dangling OR', () => {
    mockBca({ plan: planView({ stops: [], nextStop: null, stopCount: 0, travelGm: 0, method: 'empty' }) }, { contracts: {} })
    const { container } = render(<RouteScreen onOpenManifest={() => {}} />)
    const empty = container.querySelector<HTMLElement>('.route-side .route-empty')!
    expect(empty).toHaveTextContent('NO ACTIVE CONTRACTS')
    expect(empty).not.toHaveTextContent(/, OR/)
    expect(within(empty).queryByRole('button')).toBeNull()
  })

  it('map zone shows NO POSITION YET when there are no stops and no known position', () => {
    mockBca({ plan: planView({ stops: [], nextStop: null, stopCount: 0, travelGm: 0, method: 'empty' }) }, { contracts: {}, currentLocation: null })
    const { container } = render(<RouteScreen onOpenManifest={() => {}} />)
    const zone = container.querySelector<HTMLElement>('.route-map-zone')!
    expect(within(zone).getByText('NO POSITION YET')).toHaveClass('map-empty')
  })

  it('the side column and timeline stay mounted when the first contract arrives', () => {
    mockBca({ plan: planView({ stops: [], nextStop: null, stopCount: 0, travelGm: 0, method: 'empty' }) }, { contracts: {} })
    const { container, rerender } = render(<RouteScreen onOpenManifest={() => {}} />)
    const side = container.querySelector('.route-side')!
    const timeline = container.querySelector('.hold-timeline')!
    mockBca()
    rerender(<RouteScreen onOpenManifest={() => {}} />)
    expect(screen.getAllByTestId('hold-bar')).toHaveLength(2)
    expect(side.isConnected && container.contains(side)).toBe(true)
    expect(timeline.isConnected && container.contains(timeline)).toBe(true)
    expect(container.querySelector('.route-side')).toBe(side)
    expect(container.querySelector('.hold-timeline')).toBe(timeline)
  })

  it('lists unmatched and unfittable objectives in an amber banner that opens the Manifest', () => {
    const empty = { stops: [], nextStop: null, stopCount: 0, travelGm: 0, method: 'empty' as const }
    const api = mockBca({
      plan: planView({
        ...empty,
        unmatched: [
          { contractId: 'C1', objectiveId: 'C1:0', field: 'destination', raw: 'Stanton System' },
          { contractId: 'C1', objectiveId: 'C1:0', field: 'pickup', raw: null }
        ],
        // boxes larger than the hold: unfittable
        capacity: 16,
        unfittable: [line({ contractId: 'C2', objectiveId: 'C2:0', commodity: 'Quantanium', scu: 64, boxes: [32, 32] })]
      })
    })
    const onOpenManifest = vi.fn()
    render(<RouteScreen onOpenManifest={onOpenManifest} />)
    const banner = screen.getByRole('alert')
    expect(banner).toHaveClass('amber')
    expect(banner).toHaveTextContent('2 OBJECTIVES NOT ROUTED · FIX IN MANIFEST')
    expect(banner).toHaveTextContent('Agricium')
    expect(banner).toHaveTextContent('Stanton System')
    expect(banner).toHaveTextContent('Quantanium')
    expect(screen.getAllByText('NO ROUTABLE STOPS').length).toBeGreaterThan(0)
    expect(screen.queryByText('NO ACTIVE CONTRACTS')).toBeNull()
    fireEvent.click(within(banner).getByRole('button', { name: 'OPEN MANIFEST' }))
    expect(onOpenManifest).toHaveBeenCalled()
    expect(api.send).not.toHaveBeenCalled()
  })

  it('cargo that fits but the manual order leaves out is a loud NOT IN ROUTE with its place, reason and AUTO-ORDER (RRF-R6)', () => {
    const legs = [
      { id: 'C1:0~p0', location: 'tressler', rawLocation: 'Port Tressler', scu: 42, source: 'log' as const },
      { id: 'C1:0~p1', location: 'everus', rawLocation: 'Everus Harbor', scu: 222, source: 'log' as const }
    ]
    const base = bcaApi().state!
    const c1 = { ...base.contracts.C1!, objectives: [{ ...base.contracts.C1!.objectives[0]!, commodity: 'Potassium', scuTotal: 264, pickups: legs }] }
    const api = mockBca(
      { plan: planView({ method: 'manual', unfittable: [line({ objectiveId: 'C1:0', legId: 'C1:0~p1', commodity: 'Potassium', scu: 222, boxes: [32, 32, 32, 32, 32, 32, 24, 4, 2] })] }) },
      { contracts: { C1: c1 }, manualOrder: ['seraphim', 'everus'] }
    )
    render(<RouteScreen onOpenManifest={() => {}} />)
    const banner = screen.getByRole('alert', { name: 'Cargo not in route' })
    expect(banner).toHaveClass('red')
    expect(banner).toHaveTextContent('NOT IN ROUTE · 222 SCU POTASSIUM AT EVERUS HARBOR')
    expect(banner).toHaveTextContent('YOUR MANUAL ORDER CANNOT LOAD IT ON THE WAY')
    // it is not called unfittable: it fits
    expect(screen.queryByText(/UNFITTABLE/)).toBeNull()
    fireEvent.click(within(banner).getByRole('button', { name: 'AUTO-ORDER' }))
    expect(api.send).toHaveBeenCalledWith({ type: 'route.setManualOrder', origin: 'user', order: null })
  })

  it('a stored manual order the plan does not follow (stale) shows the route as automatic', () => {
    mockBca({}, { manualOrder: ['nowhere'] })
    render(<RouteScreen onOpenManifest={() => {}} />)
    expect(screen.getByRole('banner')).toHaveTextContent('EXACT')
    expect(screen.queryByRole('alert', { name: 'Cargo not in route' })).toBeNull()
  })

  it('the stop list starts with START · NOT SET in amber and a SET action when there is no start point', () => {
    mockBca({}, { currentLocation: null })
    render(<RouteScreen onOpenManifest={() => {}} />)
    const start = screen.getByRole('region', { name: 'START' })
    expect(start).toHaveTextContent('START · NOT SET')
    expect(within(start).getByText('NOT SET')).toHaveClass('amber')
    expect(within(start).getByRole('button', { name: 'SET' })).toBeInTheDocument()
    // no start yet: nothing came from the game log either
    expect(start).not.toHaveTextContent('FROM GAME LOG')
  })

  it('START · <place> · CHANGE opens the location search; picking one sends location.setCurrent and closes it', async () => {
    const api = mockBca({}, { currentLocation: 'seraphim' })
    render(<RouteScreen onOpenManifest={() => {}} />)
    const start = screen.getByRole('region', { name: 'START' })
    expect(start).toHaveTextContent('START · Seraphim Station')
    expect(within(start).queryByRole('searchbox')).toBeNull()
    fireEvent.click(within(start).getByRole('button', { name: 'CHANGE' }))
    fireEvent.change(within(start).getByRole('searchbox', { name: 'Search start point' }), { target: { value: 'everus' } })
    fireEvent.click(within(start).getByRole('button', { name: 'Start point: Everus Harbor' }))
    expect(api.send).toHaveBeenCalledWith({ type: 'location.setCurrent', origin: 'user', id: 'everus' })
    await waitFor(() => expect(within(start).queryByRole('searchbox')).toBeNull())
  })

  it('CANCEL closes the start point search without sending anything; a rejection is shown', async () => {
    const api = mockBca({ send: vi.fn().mockResolvedValue({ ok: false, error: 'unknown location x' }) }, { currentLocation: null })
    render(<RouteScreen onOpenManifest={() => {}} />)
    const start = screen.getByRole('region', { name: 'START' })
    fireEvent.click(within(start).getByRole('button', { name: 'SET' }))
    fireEvent.click(within(start).getByRole('button', { name: 'CANCEL' }))
    expect(within(start).queryByRole('searchbox')).toBeNull()
    expect(api.send).not.toHaveBeenCalled()
    fireEvent.click(within(start).getByRole('button', { name: 'SET' }))
    fireEvent.click(within(start).getByRole('button', { name: 'Start point: Port Tressler' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('unknown location x')
  })

  it('the NEXT STOP header says where the route starts: FROM <START>; without one, START NOT SET · SET opens the START row picker', () => {
    mockBca({}, { currentLocation: 'seraphim', currentLocationSet: { origin: 'user', at: new Date().toISOString() } })
    const { unmount } = render(<RouteScreen onOpenManifest={() => {}} />)
    expect(screen.getByRole('banner').querySelector('.next-from')).toHaveTextContent('FROM SERAPHIM STATION · SET BY YOU')
    unmount()
    mockBca({}, { currentLocation: null })
    render(<RouteScreen onOpenManifest={() => {}} />)
    const header = screen.getByRole('banner')
    expect(header.querySelector('.next-from')).toHaveTextContent('START NOT SET · SET')
    const start = screen.getByRole('region', { name: 'START' })
    expect(within(start).queryByRole('searchbox')).toBeNull()
    fireEvent.click(within(header).getByRole('button', { name: 'SET START' }))
    expect(within(start).getByRole('searchbox', { name: 'Search start point' })).toBeInTheDocument()
    // the row's own CANCEL closes the picker the header opened
    fireEvent.click(within(start).getByRole('button', { name: 'CANCEL' }))
    expect(within(start).queryByRole('searchbox')).toBeNull()
  })

  it('the start point can be set before there are any stops', () => {
    mockBca({ plan: planView({ stops: [], nextStop: null, stopCount: 0, travelGm: 0, method: 'empty' }) }, { contracts: {}, currentLocation: null })
    render(<RouteScreen onOpenManifest={() => {}} />)
    expect(screen.getByRole('region', { name: 'START' })).toHaveTextContent('START · NOT SET')
  })

  it('keeps the chart with the YOU marker after the last stop is done', () => {
    const placed = LOCATIONS.map((l, i) => ({ ...l, pos: { x: i * 1e9, y: 0, z: 0 } }))
    mockBca(
      { locations: placed, plan: planView({ stops: [], nextStop: null, stopCount: 0, travelGm: 0, method: 'empty' }) },
      { contracts: {}, currentLocation: 'seraphim' }
    )
    render(<RouteScreen onOpenManifest={() => {}} />)
    expect(screen.getByTestId('chart-you')).toHaveTextContent('YOU')
  })

  it('STOP DONE in manual mode also removes the visit from the manual order (one batch)', async () => {
    const stops = planView().stops
    const idle = { ...stops[0]!, picks: [], drops: [] }
    const api = mockBca({ plan: planView({ stops: [idle, stops[1]!], nextStop: idle, method: 'manual' }) }, { manualOrder: ['tressler', 'seraphim'] })
    render(<RouteScreen onOpenManifest={() => {}} />)
    fireEvent.click(screen.getByRole('button', { name: 'STOP DONE' }))
    fireEvent.click(screen.getByRole('button', { name: 'DONE AS PLANNED' }))
    expect(api.sendBatch).toHaveBeenCalledWith([
      { type: 'route.setManualOrder', origin: 'user', order: ['seraphim'] },
      { type: 'stop.done', origin: 'user', id: 'tressler#1', place: 'tressler', start: true }
    ])
    await screen.findByRole('button', { name: 'STOP DONE' })
  })

  it('STOP DONE sends one batch of deliveries and pickups of the stop visit, closed by stop.done (no setCurrent: SA-R1)', async () => {
    const stops = planView().stops
    const both = { ...stops[0]!, picks: [line({ objectiveId: 'C1:0', scu: 64 })], drops: [line({ objectiveId: 'C2:0', scu: 8, boxes: [8] })] }
    const api = mockBca({ plan: planView({ stops: [both, stops[1]!], nextStop: both }) }, { aboard: { 'C2:0': 8 } })
    render(<RouteScreen onOpenManifest={() => {}} />)
    fireEvent.click(screen.getByRole('button', { name: 'STOP DONE' }))
    fireEvent.click(screen.getByRole('button', { name: 'DONE AS PLANNED' }))
    expect(api.sendBatch).toHaveBeenCalledTimes(1)
    expect(api.sendBatch).toHaveBeenCalledWith([
      { type: 'cargo.delivered', origin: 'user', objectiveId: 'C2:0', scu: 8, boxIds: ['C2:0#0'], stop: { id: 'tressler#1' } },
      { type: 'cargo.pickedUp', origin: 'user', objectiveId: 'C1:0', scu: 64, boxIds: ['C1:0#0', 'C1:0#1', 'C1:0#2', 'C1:0#3'], placements: [], stop: { id: 'tressler#1' } },
      { type: 'stop.done', origin: 'user', id: 'tressler#1', place: 'tressler', start: true }
    ])
    await screen.findByRole('button', { name: 'STOP DONE' })
  })

  it('shows the server text when STOP DONE is rejected', async () => {
    mockBca({ sendBatch: vi.fn().mockResolvedValue({ ok: false, error: 'delivered more than is aboard' }) })
    render(<RouteScreen onOpenManifest={() => {}} />)
    fireEvent.click(screen.getByRole('button', { name: 'STOP DONE' }))
    fireEvent.click(screen.getByRole('button', { name: 'DONE AS PLANNED' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('delivered more than is aboard')
  })

  it('moving the next stop down asks FINISH first (SA-R19); SKIP sends the reordered location ids, recording nothing', async () => {
    const api = mockBca()
    render(<RouteScreen onOpenManifest={() => {}} />)
    fireEvent.click(screen.getByRole('button', { name: 'Move stop 1 down' }))
    expect(api.send).not.toHaveBeenCalled()
    const check = screen.getByRole('dialog', { name: 'STOP DONE' })
    expect(check).toHaveTextContent('FINISH PORT TRESSLER?')
    fireEvent.click(within(check).getByRole('button', { name: 'SKIP' }))
    expect(api.sendBatch).not.toHaveBeenCalled()
    expect(api.send).toHaveBeenCalledWith({ type: 'route.setManualOrder', origin: 'user', order: ['seraphim', 'tressler'] })
    await screen.findByRole('button', { name: 'STOP DONE' })
  })

  it('moving the next stop down, then DONE AS PLANNED: the stop is recorded, then the rest of the order applies (SA-R26)', async () => {
    const api = mockBca()
    render(<RouteScreen onOpenManifest={() => {}} />)
    fireEvent.click(screen.getByRole('button', { name: 'Move stop 1 down' }))
    fireEvent.click(within(screen.getByRole('dialog', { name: 'STOP DONE' })).getByRole('button', { name: 'DONE AS PLANNED' }))
    expect(api.sendBatch).toHaveBeenCalledTimes(1)
    await waitFor(() => expect(api.send).toHaveBeenCalledWith({ type: 'route.setManualOrder', origin: 'user', order: ['seraphim'] }))
  })

  it('AUTO-ORDER sends order null and MANUAL sends the current order', async () => {
    // the plan follows the stored order (RRF-R5: the mode shown is the plan's)
    const api = mockBca({ plan: planView({ method: 'manual' }) }, { manualOrder: ['tressler', 'seraphim'] })
    render(<RouteScreen onOpenManifest={() => {}} />)
    expect(screen.getByRole('button', { name: 'MANUAL' })).toHaveAttribute('aria-pressed', 'true')
    fireEvent.click(screen.getByRole('button', { name: 'AUTO-ORDER' }))
    expect(api.send).toHaveBeenLastCalledWith({ type: 'route.setManualOrder', origin: 'user', order: null })
    await screen.findByRole('button', { name: 'STOP DONE' })
    fireEvent.click(screen.getByRole('button', { name: 'MANUAL' }))
    expect(api.send).toHaveBeenLastCalledWith({ type: 'route.setManualOrder', origin: 'user', order: ['tressler', 'seraphim'] })
    await screen.findByRole('button', { name: 'STOP DONE' })
  })

  it('shows the server text when a reorder is rejected', async () => {
    mockBca({ send: vi.fn().mockResolvedValue({ ok: false, error: 'order is invalid' }) })
    render(<RouteScreen onOpenManifest={() => {}} />)
    fireEvent.click(screen.getByRole('button', { name: 'Move stop 2 up' }))
    fireEvent.click(within(screen.getByRole('dialog', { name: 'STOP DONE' })).getByRole('button', { name: 'SKIP' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('order is invalid')
  })

  it('toggling a card elevator badge sends the override', async () => {
    const api = mockBca()
    render(<RouteScreen onOpenManifest={() => {}} />)
    const badge = screen.getAllByRole('button', { name: 'EXTERNAL FREIGHT ELEVATOR' })[0]!
    fireEvent.keyDown(badge, { key: 'Enter' })
    expect(api.send).toHaveBeenCalledWith({ type: 'location.setElevatorOverride', origin: 'user', id: 'tressler', value: false })
    await screen.findByRole('button', { name: 'STOP DONE' })
  })
})

describe('RouteScreen: the message stack over the map (route layout spec)', () => {
  const unroutedPlan = () =>
    planView({
      stops: [],
      nextStop: null,
      stopCount: 0,
      travelGm: 0,
      method: 'empty',
      unmatched: [{ contractId: 'C1', objectiveId: 'C1:0', field: 'destination', raw: 'Stanton System' }]
    })

  it('banners render inside the message stack, not around the header', () => {
    mockBca({ plan: unroutedPlan() })
    const { container } = render(<RouteScreen onOpenManifest={() => {}} />)
    const alert = screen.getByRole('alert')
    expect(alert.closest('.route-map-zone .route-messages')).not.toBeNull()
    // nothing variable sits between the header and the body: the screen holds exactly these two
    const screenEl = container.querySelector('.route-screen')!
    expect([...screenEl.children].map((c) => c.className.split(' ')[0])).toEqual(['route-header', 'route-body'])
  })

  it('shows no message when there is none (an empty stack is hidden by .route-messages:empty)', () => {
    mockBca()
    const { container } = render(<RouteScreen onOpenManifest={() => {}} />)
    expect(container.querySelector('.route-messages')?.childElementCount ?? 0).toBe(0)
  })

  it('STOP DONE opens inside the message stack, first', () => {
    mockBca({ plan: planView({ unmatched: unroutedPlan().unmatched }) })
    render(<RouteScreen onOpenManifest={() => {}} />)
    fireEvent.click(screen.getByRole('button', { name: 'STOP DONE' }))
    const dialog = screen.getByRole('dialog', { name: 'STOP DONE' })
    const stack = document.querySelector('.route-map-zone .route-messages')!
    expect(stack.firstElementChild).toBe(dialog)
    // the NOT ROUTED banner still shows, under it
    expect(within(stack as HTMLElement).getByRole('alert')).toHaveTextContent('NOT ROUTED')
  })

  it('the sheet backdrop exists only while STOP DONE is open, just before the stack; it closes nothing itself', () => {
    mockBca()
    const { container } = render(<RouteScreen onOpenManifest={() => {}} />)
    expect(container.querySelector('.route-sheet-backdrop')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'STOP DONE' }))
    const backdrop = container.querySelector('.route-map-zone > .route-sheet-backdrop')!
    expect(backdrop).not.toBeNull()
    expect(backdrop.nextElementSibling).toBe(container.querySelector('.route-messages'))
    // a tap on the backdrop is swallowed: no new close path, only CONFIRM / CANCEL close the sheet
    fireEvent.click(backdrop)
    expect(screen.getByRole('dialog', { name: 'STOP DONE' })).toBeInTheDocument()
    fireEvent.click(within(screen.getByRole('dialog', { name: 'STOP DONE' })).getByRole('button', { name: 'SKIP' }))
    expect(screen.queryByRole('dialog', { name: 'STOP DONE' })).toBeNull()
    expect(container.querySelector('.route-sheet-backdrop')).toBeNull()
  })

  describe('the portrait sheet makes what is behind it inert (keyboard)', () => {
    const portrait = (yes: boolean) => vi.stubGlobal('matchMedia', (q: string) => ({ matches: q === '(max-width: 899px)' ? yes : false, addEventListener() {}, removeEventListener() {} }))
    afterEach(() => vi.unstubAllGlobals())
    const behind = (c: HTMLElement): Element[] => [c.querySelector('.route-header')!, c.querySelector('.route-side')!, c.querySelector('.route-map-zone > .map-empty, .route-map-zone > .map-canvas, .route-map-zone > :not(.route-messages):not(.route-sheet-backdrop)')!]

    it('below 900 px: header, side column and map are inert while STOP DONE is open, and not after CANCEL', () => {
      portrait(true)
      mockBca()
      const { container } = render(<RouteScreen onOpenManifest={() => {}} />)
      for (const el of behind(container)) expect(el).not.toHaveAttribute('inert')
      fireEvent.click(screen.getByRole('button', { name: 'STOP DONE' }))
      for (const el of behind(container)) expect(el).toHaveAttribute('inert')
      // the sheet itself stays reachable
      expect(container.querySelector('.route-messages')).not.toHaveAttribute('inert')
      expect(screen.getByRole('dialog', { name: 'STOP DONE' }).closest('[inert]')).toBeNull()
      fireEvent.click(within(screen.getByRole('dialog', { name: 'STOP DONE' })).getByRole('button', { name: 'SKIP' }))
      for (const el of behind(container)) expect(el).not.toHaveAttribute('inert')
    })

    it('from 900 px wide STOP DONE is no sheet: nothing is inert', () => {
      portrait(false)
      mockBca()
      const { container } = render(<RouteScreen onOpenManifest={() => {}} />)
      fireEvent.click(screen.getByRole('button', { name: 'STOP DONE' }))
      expect(container.querySelector('[inert]')).toBeNull()
    })
  })

  it('header has no GAME LOG lines or log notes; the next stop card still shows the line', () => {
    const LEG = 'C1:0~p0'
    const plan = planView({ stops: planView().stops.map((s, i) => (i === 0 ? { ...s, picks: [line({ legId: LEG })] } : s)) })
    mockBca({ plan }, { logCompletions: { 'C1/pickup/0': { missionId: 'C1', side: 'pickup', index: 0, at: '2026-11-27T01:30:00.000Z', handled: false, stop: 'tressler' } } })
    const { container } = render(<RouteScreen onOpenManifest={() => {}} />)
    const header = screen.getByRole('banner')
    expect(within(header).queryByText(/GAME LOG/)).toBeNull()
    expect(header).not.toHaveClass('has-log')
    const card = container.querySelector('.route-side .stop-card.next') as HTMLElement
    expect(within(card).getByRole('button', { name: /GAME LOG: PICKUP DONE ✓ — CONFIRM/ })).toBeInTheDocument()
  })
})

describe('StopList drag', () => {
  it('dropping the dragged handle over another card calls onReorder(from, to)', () => {
    const onReorder = vi.fn()
    render(
      <StopList
        stops={planView().stops}
        locationById={new Map(LOCATIONS.map((l) => [l.id, l]))}
        nextIndex={0}
        onReorder={onReorder}
        onToggleElevator={() => {}}
      />
    )
    screen.getAllByRole('listitem').forEach((card, i) => {
      card.getBoundingClientRect = () => ({ top: i * 100, height: 100, bottom: i * 100 + 100, left: 0, right: 0, width: 0, x: 0, y: i * 100, toJSON: () => ({}) })
    })
    const handle = screen.getByRole('button', { name: 'Drag stop 1 to reorder' })
    fireEvent.pointerDown(handle, { pointerId: 1 })
    fireEvent.pointerMove(handle, { pointerId: 1, clientY: 180 })
    fireEvent.pointerUp(handle, { pointerId: 1, clientY: 180 })
    expect(onReorder).toHaveBeenCalledWith(0, 1)
  })
})

describe('SystemChart', () => {
  const at = (id: string, system: Location['system'], x: number, y: number, over: Partial<Location> = {}): Location => ({
    ...LOCATIONS[0]!,
    id,
    name: id,
    system,
    pos: { x, y, z: 0 },
    ...over
  })
  const locations = [
    at('tressler', 'stanton', 0, 0),
    at('seraphim', 'stanton', 100, 50),
    at('ruin', 'pyro', 0, 0),
    at('hidden', 'stanton', 0, 0, { pos: null }),
    at('Pyro Gateway (Stanton)', 'stanton', 200, 0, { isGateway: true })
  ]
  const [first, second] = planView().stops
  const plan = planView({ stops: [first!, second!, { ...first!, locationId: 'ruin' }] })

  it('renders only the stops of the selected system and a gate marker where the route leaves it', () => {
    render(<SystemChart plan={plan} locations={locations} system="stanton" currentLocation="tressler" />)
    expect(screen.getAllByTestId('chart-stop')).toHaveLength(2)
    expect(screen.getByTestId('chart-gate')).toHaveTextContent('→ PYRO')
    expect(screen.getByTestId('chart-you')).toHaveTextContent('YOU')
    expect(screen.getAllByTestId('chart-route')).toHaveLength(1)
  })

  it('switches system with the tabs and defaults to the next stop system', () => {
    render(<SystemChart plan={plan} locations={locations} currentLocation={null} />)
    expect(screen.getByRole('button', { name: 'STANTON' })).toHaveAttribute('aria-pressed', 'true')
    fireEvent.click(screen.getByRole('button', { name: 'PYRO' }))
    expect(screen.getAllByTestId('chart-stop')).toHaveLength(1)
    expect(screen.queryByTestId('chart-gate')).toBeNull()
  })
})

describe('StopList: compact-friendly names and contract chips', () => {
  const three = planView({
    stops: [
      {
        ...planView().stops[0]!,
        picks: [line({ contractId: 'C1' }), line({ contractId: 'C2' }), line({ contractId: 'C3' })]
      }
    ],
    stopCount: 1
  })
  const list = (onOpenContract = vi.fn()) =>
    render(
      <StopList
        stops={three.stops}
        locationById={new Map(LOCATIONS.map((l) => [l.id, l]))}
        nextIndex={0}
        onReorder={() => {}}
        onToggleElevator={() => {}}
        contractTitle={(id) => `TITLE ${id}`}
        onOpenContract={onOpenContract}
      />
    )

  it('gives every stop name its full text as a title (the compact card ellipsizes it)', () => {
    list()
    expect(screen.getByText('Port Tressler')).toHaveAttribute('title', 'Port Tressler')
  })

  it('a stop with several contracts links them as "N CONTRACTS ›", which opens the chooser (Polish 1 §7)', () => {
    const onOpenContract = vi.fn()
    list(onOpenContract)
    const more = screen.getByRole('button', { name: 'Show 3 contracts' })
    expect(more).toHaveTextContent('3 CONTRACTS ›')
    expect(more).toHaveAttribute('aria-expanded', 'false')
    expect(document.querySelector('.stop-contracts')).toBeNull()
    fireEvent.click(more)
    expect(document.querySelector('.stop-contracts')).not.toBeNull()
    expect(more).toHaveAttribute('aria-expanded', 'true')
    fireEvent.click(screen.getByRole('button', { name: 'Open contract TITLE C3' }))
    expect(onOpenContract).toHaveBeenCalledWith('C3')
  })

  it('one contract: its title is the link, no chooser', () => {
    render(
      <StopList
        stops={planView().stops}
        locationById={new Map(LOCATIONS.map((l) => [l.id, l]))}
        nextIndex={0}
        onReorder={() => {}}
        onToggleElevator={() => {}}
        contractTitle={(id) => id}
        onOpenContract={() => {}}
      />
    )
    expect(screen.queryByRole('button', { name: /^Show \d+ contracts$/ })).toBeNull()
    expect(screen.getAllByRole('button', { name: 'Open contract C1' })[0]).toHaveClass('stop-link')
  })
})
