import { beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import { ManifestScreen } from '../../src/client/screens/ManifestScreen'
import { RouteScreen } from '../../src/client/screens/RouteScreen'
import { HoldTimeline } from '../../src/client/components/route/HoldTimeline'
import { SystemChart } from '../../src/client/components/route/SystemChart'
import { StopList } from '../../src/client/components/route/StopList'
import { ShipChip } from '../../src/client/components/StatusChips'
import { NoticeText } from '../../src/client/components/manifest/NoticeText'
import { locationColorVar } from '../../src/client/components/locationColors'
import { useBca } from '../../src/client/BcaProvider'
import { bcaApi, contract, LOCATIONS, planView } from './bcaFixtures'
import { objective } from '../builders'

vi.mock('../../src/client/BcaProvider', () => ({ useBca: vi.fn() }))

const mockBca = (...args: Parameters<typeof bcaApi>): ReturnType<typeof bcaApi> => {
  const api = bcaApi(...args)
  vi.mocked(useBca).mockReturnValue(api)
  return api
}
const tagOf = (el: Element): string => (el as HTMLElement).style.getPropertyValue('--tag')
const destVar = (id: string): string => locationColorVar(id)

beforeEach(() => vi.mocked(useBca).mockReset())

describe('Manifest accents', () => {
  it('tints the group (name, bar) with the destination color and bolds the SCU total', () => {
    mockBca()
    render(<ManifestScreen onOpenSettings={() => {}} onAddContract={() => {}} />)
    const group = screen.getByRole('region', { name: /Seraphim Station/ })
    expect(tagOf(group)).toBe(destVar('seraphim'))
    expect(within(group).getByRole('heading', { name: 'Seraphim Station' })).toHaveClass('dest-name')
    expect(group.querySelector('.dest-total')).toHaveTextContent('64 SCU')
  })

  it('shows picked bright and total dim in the SCU cell', () => {
    mockBca({}, { delivered: { 'C1:0': 16 } })
    render(<ManifestScreen onOpenSettings={() => {}} onAddContract={() => {}} />)
    const cell = screen.getByRole('button', { name: /edit scu/i })
    expect(cell).toHaveTextContent('16 / 64')
    expect(cell.querySelector('.scu-picked')).toHaveTextContent('16')
    expect(cell.querySelector('.scu-total')).toHaveTextContent('/ 64')
  })

  it('tints every matched pickup with its own location color, destination or not', () => {
    const c = contract()
    const second = objective({ ...c.objectives[0]!, pickups: undefined, id: 'C1:1', pickup: 'seraphim', destination: 'tressler', rawPickup: 'Seraphim Station' })
    mockBca({}, { contracts: { C1: { ...c, objectives: [c.objectives[0]!, second] } } })
    render(<ManifestScreen onOpenSettings={() => {}} onAddContract={() => {}} />)
    const tinted = Array.from(document.querySelectorAll('td.pickup-loc'))
    expect(tinted.map(tagOf).sort()).toEqual([destVar('seraphim'), destVar('tressler')].sort())
  })

  it('tints a pickup that is not a destination in the run too', () => {
    mockBca()
    render(<ManifestScreen onOpenSettings={() => {}} onAddContract={() => {}} />)
    expect(tagOf(document.querySelector('td.pickup-loc')!)).toBe(destVar('tressler'))
  })

  it('uses filled/outlined status pills: PLANNED outline, ABOARD filled, EDITED amber filled', () => {
    mockBca()
    const first = render(<ManifestScreen onOpenSettings={() => {}} onAddContract={() => {}} />)
    expect(screen.getByText('PLANNED')).toHaveClass('status', 'planned')
    first.unmount()
    mockBca({}, { aboard: { 'C1:0': 16 } })
    const second = render(<ManifestScreen onOpenSettings={() => {}} onAddContract={() => {}} />)
    expect(screen.getByText('ABOARD')).toHaveClass('status', 'aboard')
    second.unmount()
    mockBca({}, { contracts: { C1: contract({ provenance: { 'objectives.C1:0.scuTotal': { origin: 'user', at: 'x' } } }) } })
    render(<ManifestScreen onOpenSettings={() => {}} onAddContract={() => {}} />)
    expect(screen.getByText('EDITED')).toHaveClass('status', 'edited')
  })

  it('does not call a hand-made (user-origin) contract EDITED; it shows its normal status', () => {
    mockBca({}, { contracts: { C1: contract({ origin: 'user', provenance: { 'objectives.C1:0.scuTotal': { origin: 'user', at: 'x' } } }) } })
    render(<ManifestScreen onOpenSettings={() => {}} onAddContract={() => {}} />)
    expect(screen.queryByText('EDITED')).toBeNull()
    expect(screen.getByText('PLANNED')).toHaveClass('status', 'planned')
  })

  it('shows a conflict as a distinct amber-outline pill, not the filled EDITED one', () => {
    const c = contract({ conflicts: [{ path: 'objectives.C1:0.scuTotal', current: 64, incoming: 80, origin: 'log', at: 'x' }] })
    mockBca({}, { contracts: { C1: c } })
    render(<ManifestScreen onOpenSettings={() => {}} onAddContract={() => {}} />)
    const pill = screen.getByText('CONFLICT')
    expect(pill).toHaveClass('status', 'conflict')
    expect(pill).not.toHaveClass('edited')
  })

  it('marks an unmatched destination pill amber-outlined with its own class', () => {
    const c = contract()
    const obj = { ...c.objectives[0]!, destination: null, rawDestination: 'Nowhere' }
    mockBca(
      { plan: planView({ unmatched: [{ contractId: 'C1', objectiveId: 'C1:0', field: 'destination', raw: 'Nowhere' }] }) },
      { contracts: { C1: { ...c, objectives: [obj] } } }
    )
    render(<ManifestScreen onOpenSettings={() => {}} onAddContract={() => {}} />)
    expect(screen.getByText('NO MATCH')).toHaveClass('status', 'unmatched')
  })

  it('shows the NEXT STOP card with the name in its destination color and PICK/DROP chips', () => {
    mockBca()
    render(<ManifestScreen onOpenSettings={() => {}} onAddContract={() => {}} />)
    const run = screen.getByRole('region', { name: 'ROUTE AHEAD' })
    const card = run.querySelector('.next-card')!
    expect(within(card as HTMLElement).getByText('Port Tressler')).toHaveClass('next-card-name')
    expect(card.querySelector('.chip-pick')).toHaveTextContent('PICK 1')
    expect(card.querySelector('.chip-drop')).toHaveTextContent('DROP 0')
    expect(card.querySelector('.chip-drop')).toHaveClass('zero')
  })

  it('gives the next stop its location color, a pickup-only one included', () => {
    const [, drop] = planView().stops
    mockBca({ plan: planView({ nextStop: drop! }) })
    const first = render(<ManifestScreen onOpenSettings={() => {}} onAddContract={() => {}} />)
    expect(tagOf(first.container.querySelector('.next-card')!)).toBe(destVar('seraphim'))
    first.unmount()
    mockBca()
    const second = render(<ManifestScreen onOpenSettings={() => {}} onAddContract={() => {}} />)
    const card = second.container.querySelector('.next-card')!
    expect(tagOf(card)).toBe(destVar('tressler'))
  })

  it('renders no group-header separator dot before the total', () => {
    mockBca()
    render(<ManifestScreen onOpenSettings={() => {}} onAddContract={() => {}} />)
    expect(document.querySelector('.dest-meta')!.textContent).toBe('1 CONTRACT')
  })

  it('splits ROUTE AHEAD values from their units so the values can be large', () => {
    mockBca()
    render(<ManifestScreen onOpenSettings={() => {}} onAddContract={() => {}} />)
    const run = screen.getByRole('region', { name: 'ROUTE AHEAD' })
    const distance = within(run).getByText('DISTANCE').nextSibling as HTMLElement
    expect(distance.querySelector('.run-value')).toHaveTextContent('10.0')
    expect(distance.querySelector('.run-unit')).toHaveTextContent('Gm')
  })

  it('emphasizes the stops-added part of the recalc notice in cyan', () => {
    render(<NoticeText text="ROUTE RECALCULATED · +2 STOPS ADDED · +52.0 Gm" />)
    expect(screen.getByText('+2 STOPS ADDED')).toHaveClass('notice-add')
    expect(screen.getByText('+52.0 Gm')).toHaveClass('mono')
    expect(document.body).toHaveTextContent('ROUTE RECALCULATED · +2 STOPS ADDED · +52.0 Gm')
  })
})

describe('Route accents', () => {
  it('shows the next stop with a cyan PICK chip and a destination-colored DROP chip', () => {
    mockBca()
    render(<RouteScreen onOpenManifest={() => {}} />)
    const header = screen.getByRole('banner')
    expect(within(header).getByText('Port Tressler')).toHaveClass('next-name')
    expect(header.querySelector('.chip-pick')).toHaveTextContent('PICK 1 (64 SCU)')
    const drop = header.querySelector('.chip-drop')!
    expect(drop).toHaveTextContent('DROP 0 (0 SCU)')
    expect(drop).toHaveClass('zero')
    expect(tagOf(drop)).toBe('')
    expect(header.querySelector('.chip-row')!.textContent).not.toMatch(/·/)
  })

  it('colors the DROP chip with the destination color when the next stop drops cargo', () => {
    const [, drop] = planView().stops
    mockBca({ plan: planView({ nextStop: drop! }) })
    render(<RouteScreen onOpenManifest={() => {}} />)
    expect(tagOf(screen.getByRole('banner').querySelector('.chip-drop')!)).toBe(destVar('seraphim'))
  })

  it('renders totals as big values over small labels', () => {
    mockBca()
    render(<RouteScreen onOpenManifest={() => {}} />)
    const header = screen.getByRole('banner')
    expect(Array.from(header.querySelectorAll('.total-value')).map((t) => t.textContent)).toEqual(['2', '10.0 Gm', 'EXACT'])
    expect(header.querySelectorAll('.total-label')).toHaveLength(3)
  })

  it('gives each stop card its location color, the pick SCU and the drop SCU (Polish 1 §7)', () => {
    const byId = new Map(LOCATIONS.map((l) => [l.id, l]))
    render(<StopList stops={planView().stops} locationById={byId} nextIndex={0} onReorder={() => {}} onToggleElevator={() => {}} />)
    const card = screen.getAllByRole('listitem')[0]!
    // pickup-only stop: its own location color, zero delta dim
    expect(tagOf(card)).toBe(destVar('tressler'))
    expect(card.querySelector('.stop-number')).toHaveTextContent('1')
    expect(card.querySelector('.stop-side.pick .side-scu')).toHaveTextContent(/^64$/)
    // nothing dropped: a muted dash
    expect(card.querySelector('.stop-side.drop .side-scu')).toHaveTextContent(/^—$/)
    expect(card.querySelector('.stop-side.drop .side-scu')).toHaveClass('none')
    expect(card.querySelector('.stop-name')).toHaveTextContent('Port Tressler')
    // a destination stop wears its color
    const dest = screen.getAllByRole('listitem')[1]!
    expect(tagOf(dest)).toBe(destVar('seraphim'))
    expect(dest.querySelector('.stop-side.drop .side-scu')).toHaveTextContent(/^64$/)
  })

  it('fills chart stop squares with the destination color', () => {
    const placed = LOCATIONS.map((l, i) => ({ ...l, pos: { x: i * 1e9, y: i * 5e8, z: 0 } }))
    render(<SystemChart plan={planView()} locations={placed} currentLocation={null} />)
    const [pickupOnly, dest] = screen.getAllByTestId('chart-stop')
    expect(tagOf(dest!)).toBe(destVar('seraphim'))
    expect(tagOf(pickupOnly!)).toBe(destVar('tressler'))
  })

  it('shows the percentage above each bar and an amber near-full flag', () => {
    const [a, b] = planView().stops
    render(<HoldTimeline stops={[{ ...a!, loadPct: 0.5, flags: [] }, { ...b!, loadPct: 0.94, flags: ['near-full'] }]} capacity={696} />)
    const bars = screen.getAllByTestId('hold-bar')
    expect(bars[0]!.querySelector('.hold-pct')).toHaveTextContent('50%')
    expect(bars[1]!.querySelector('.hold-pct')).toHaveTextContent('94%')
    expect(bars[1]).toHaveClass('near-full')
  })
})

describe('ship chip accents', () => {
  it('marks the ship chip for emphasis', () => {
    render(<ShipChip ship="C2 HERCULES" />)
    expect(screen.getByTestId('ship-chip')).toHaveClass('chip-ship')
  })
})
