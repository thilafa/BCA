import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import type { Location, Ship } from '@core/data/reference'
import { DEFAULT_COSTS } from '@core/plan/travel'
import { useIncrementalList } from '../../src/client/components/useIncrementalList'
import { filterLocations } from '../../src/client/components/manifest/manifestModel'
import { SettingsScreen } from '../../src/client/screens/SettingsScreen'
import { filterShips } from '../../src/client/components/ShipLine'
import { useBca } from '../../src/client/BcaProvider'
import { bcaApi, FLIGHT_SETTINGS, OVERLAY_SETTINGS } from './bcaFixtures'

vi.mock('../../src/client/BcaProvider', () => ({ useBca: vi.fn() }))

const ships: Ship[] = Array.from({ length: 20 }, (_, i) => ({ name: `Ship ${String(i).padStart(2, '0')}`, scu: 10 + i, containerSizes: [1, 2] }))
const locations: Location[] = Array.from({ length: 20 }, (_, i) => ({ id: `loc-${i}`, name: `Place ${String(i).padStart(2, '0')}`, system: 'Stanton', hasElevator: true }) as unknown as Location)
const ITEMS = Array.from({ length: 70 }, (_, i) => i)

function List({ items, resetKey }: { items: number[]; resetKey?: unknown }): React.JSX.Element {
  const { visible, listRef, sentinel } = useIncrementalList(items, { resetKey })
  return (
    <ul ref={listRef} data-testid="list">
      {visible.map((n) => (
        <li key={n}>item {n}</li>
      ))}
      {sentinel}
    </ul>
  )
}
const count = (): number => screen.getAllByText(/^item /).length

describe('filters return every match', () => {
  it('filterShips', () => {
    expect(filterShips('', ships)).toHaveLength(20)
    expect(filterShips('ship 1', ships)).toHaveLength(11)
  })
  it('filterLocations', () => {
    expect(filterLocations('', locations)).toHaveLength(20)
    expect(filterLocations('place 0', locations)).toHaveLength(10)
  })
})

describe('useIncrementalList', () => {
  const original = globalThis.IntersectionObserver
  let callbacks: IntersectionObserverCallback[] = []
  const fire = (isIntersecting: boolean): void => {
    act(() => callbacks[callbacks.length - 1]!([{ isIntersecting } as IntersectionObserverEntry], {} as IntersectionObserver))
  }

  describe('with IntersectionObserver', () => {
    beforeEach(() => {
      callbacks = []
      globalThis.IntersectionObserver = class {
        constructor(cb: IntersectionObserverCallback) {
          callbacks.push(cb)
        }
        observe = vi.fn()
        disconnect = vi.fn()
        unobserve = vi.fn()
        takeRecords = (): IntersectionObserverEntry[] => []
      } as unknown as typeof IntersectionObserver
    })
    afterEach(() => {
      globalThis.IntersectionObserver = original
    })

    it('pages 30 at a time as the sentinel comes into view, then drops the sentinel', () => {
      const { container } = render(<List items={ITEMS} />)
      expect(count()).toBe(30)
      expect(container.querySelector('li[aria-hidden]')).not.toBeNull()
      fire(false)
      expect(count()).toBe(30)
      fire(true)
      expect(count()).toBe(60)
      fire(true)
      expect(count()).toBe(70)
      expect(container.querySelector('li[aria-hidden]')).toBeNull()
    })

    it('goes back to the first page and the top when the reset key changes', () => {
      const { rerender } = render(<List items={ITEMS} resetKey="a" />)
      fire(true)
      expect(count()).toBe(60)
      screen.getByTestId('list').scrollTop = 200
      rerender(<List items={ITEMS} resetKey="b" />)
      expect(count()).toBe(30)
      expect(screen.getByTestId('list').scrollTop).toBe(0)
    })
  })

  it('renders every item, with no sentinel, when IntersectionObserver is unavailable', () => {
    globalThis.IntersectionObserver = undefined as unknown as typeof IntersectionObserver
    try {
      const { container } = render(<List items={ITEMS} />)
      expect(count()).toBe(70)
      expect(container.querySelector('li[aria-hidden]')).toBeNull()
    } finally {
      globalThis.IntersectionObserver = original
    }
  })
})

describe('SettingsScreen ship picker', () => {
  it('no longer says SHOWING FIRST and lists more than 12 ships', () => {
    vi.mocked(useBca).mockReturnValue(
      bcaApi({ ships, settings: { logPath: null, channel: 'LIVE', costs: { ...DEFAULT_COSTS }, lanEnabled: false, lanHttps: true, lanPort: 4787, capture: { displayId: null, crop: null, freightCrop: null, hotkey: 'Ctrl+Shift+F9', storeCaptures: true, autoAddClean: true, autoScanOnAccept: true, shutterSound: true }, reader: { provider: 'claude', claudeModel: 'm', claudeWorkspaceIdSet: false, openaiModel: null }, logConfirm: 'ask', guideShown: false, overlay: OVERLAY_SETTINGS, flight: FLIGHT_SETTINGS } } as never)
    )
    render(<SettingsScreen />)
    expect(screen.queryByText(/SHOWING FIRST/)).toBeNull()
    const ship = screen.getByRole('region', { name: 'SHIP' })
    expect(within(ship).getAllByRole('button', { name: /^Ship \d\d/ }).length).toBeGreaterThan(12)
    fireEvent.change(within(ship).getByRole('searchbox', { name: 'Search ships' }), { target: { value: 'ship 19' } })
    expect(within(ship).getAllByRole('button', { name: /^Ship \d\d/ })).toHaveLength(1)
  })
})
