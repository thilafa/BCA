// Polish 3 (START): where BCA thinks the owner is. The START row and the NEXT STOP header say how old a
// log-derived start is, refreshed each minute; past 30 minutes it turns amber and asks to CHECK START.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import type { Location } from '@core/data/reference'
import { agoText, START_CHECK_MIN, startSource } from '../../src/client/components/route/routeModel'
import { StartRow } from '../../src/client/components/route/StartRow'
import { RouteHeader } from '../../src/client/components/route/RouteHeader'
import { LOCATIONS, planView } from './bcaFixtures'

const T0 = Date.parse('2026-11-27T09:53:00.000Z')
const MIN = 60_000
const AT = new Date(T0).toISOString()

describe('startSource', () => {
  it('a start set by hand says SET BY YOU, with no age and no warning', () => {
    expect(startSource({ origin: 'user', at: AT }, T0 + 90 * MIN)).toEqual({ origin: 'user', age: null, stale: false })
  })

  it("a start the game log set carries its age, stale only past 30 minutes", () => {
    expect(startSource({ origin: 'log', at: AT }, T0 + 12 * MIN + 30_000)).toEqual({ origin: 'log', age: '12 MIN AGO', stale: false })
    expect(startSource({ origin: 'log', at: AT }, T0 + START_CHECK_MIN * MIN)).toMatchObject({ stale: false })
    expect(startSource({ origin: 'log', at: AT }, T0 + START_CHECK_MIN * MIN + 1000)).toMatchObject({ age: '30 MIN AGO', stale: true })
  })

  it('no start source, or a log time this device cannot read, gives no age', () => {
    expect(startSource(null, T0)).toBeNull()
    expect(startSource(undefined, T0)).toBeNull()
    expect(startSource({ origin: 'log', at: 'not a time' }, T0)).toEqual({ origin: 'log', age: null, stale: false })
  })

  it('a log time ahead of this device clock reads JUST NOW', () => {
    expect(startSource({ origin: 'log', at: AT }, T0 - 5 * MIN)).toEqual({ origin: 'log', age: 'JUST NOW', stale: false })
  })
})

describe('agoText', () => {
  it('reads minutes, then hours and minutes, then days', () => {
    expect(agoText(0)).toBe('JUST NOW')
    expect(agoText(1)).toBe('1 MIN AGO')
    expect(agoText(59)).toBe('59 MIN AGO')
    expect(agoText(60)).toBe('1 H AGO')
    expect(agoText(75)).toBe('1 H 15 MIN AGO')
    expect(agoText(26 * 60)).toBe('1 D AGO')
  })
})

describe('the START row', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'] })
    vi.setSystemTime(T0 + 12 * MIN)
  })
  afterEach(() => vi.useRealTimers())

  const row = (set: { origin: 'log' | 'user'; at: string } | null, locations: Location[] = LOCATIONS) =>
    render(<StartRow current="seraphim" locations={locations} onChange={async () => true} set={set} />)

  it('says FROM GAME LOG · 12 MIN AGO for a log start, and refreshes each minute', () => {
    row({ origin: 'log', at: AT })
    const start = screen.getByRole('region', { name: 'START' })
    expect(start).toHaveTextContent('START · Seraphim Station · FROM GAME LOG · 12 MIN AGO')
    expect(start).not.toHaveTextContent('CHECK START')
    act(() => void vi.advanceTimersByTime(MIN))
    expect(start).toHaveTextContent('FROM GAME LOG · 13 MIN AGO')
  })

  it('past 30 minutes the age turns amber and reads CHECK START', () => {
    row({ origin: 'log', at: AT })
    const start = screen.getByRole('region', { name: 'START' })
    act(() => void vi.advanceTimersByTime(19 * MIN))
    expect(start).toHaveTextContent('FROM GAME LOG · 31 MIN AGO · CHECK START')
    expect(within(start).getByText(/CHECK START/)).toHaveClass('amber')
  })

  it('a manual start says SET BY YOU and never warns', () => {
    row({ origin: 'user', at: AT })
    const start = screen.getByRole('region', { name: 'START' })
    act(() => void vi.advanceTimersByTime(120 * MIN))
    expect(start).toHaveTextContent('START · Seraphim Station · SET BY YOU')
    expect(start).not.toHaveTextContent('FROM GAME LOG')
    expect(start).not.toHaveTextContent('CHECK START')
    expect(start.querySelector('.amber')).toBeNull()
  })

  it('can be opened from outside (the header SET): it shows the same picker', () => {
    const onOpenChange = vi.fn()
    render(<StartRow current={null} locations={LOCATIONS} onChange={async () => true} open onOpenChange={onOpenChange} />)
    const start = screen.getByRole('region', { name: 'START' })
    expect(within(start).getByRole('searchbox', { name: 'Search start point' })).toBeInTheDocument()
    fireEvent.click(within(start).getByRole('button', { name: 'CANCEL' }))
    expect(onOpenChange).toHaveBeenCalledWith(false)
  })
})

describe('the NEXT STOP header', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'] })
    vi.setSystemTime(T0 + 12 * MIN)
  })
  afterEach(() => vi.useRealTimers())

  const locationById = new Map(LOCATIONS.map((l) => [l.id, l]))
  const header = (start: { name: string | null; set: { origin: 'log' | 'user'; at: string } | null }, onSetStart = vi.fn()) => {
    render(
      <RouteHeader
        plan={planView()}
        locationById={locationById}
        manual={false}
        busy={false}
        emptyText=""
        onStopDone={vi.fn()}
        onAuto={vi.fn()}
        onManual={vi.fn()}
        start={start}
        onSetStart={onSetStart}
      />
    )
    return screen.getByRole('banner')
  }

  it('shows FROM <START NAME> in muted text with the log age, under the next stop', () => {
    const h = header({ name: 'Ruin Station', set: { origin: 'log', at: AT } })
    const from = h.querySelector('.next-from')!
    expect(from).toHaveTextContent('FROM RUIN STATION · 12 MIN AGO')
    expect(from.querySelector('.amber')).toBeNull()
    act(() => void vi.advanceTimersByTime(MIN))
    expect(from).toHaveTextContent('FROM RUIN STATION · 13 MIN AGO')
  })

  it('a stale log start reads CHECK START in amber', () => {
    const h = header({ name: 'Ruin Station', set: { origin: 'log', at: new Date(T0 - 40 * MIN).toISOString() } })
    const from = h.querySelector('.next-from')!
    expect(from).toHaveTextContent('FROM RUIN STATION · 52 MIN AGO · CHECK START')
    expect(within(from as HTMLElement).getByText(/CHECK START/)).toHaveClass('amber')
  })

  it('a manual start says SET BY YOU', () => {
    const h = header({ name: 'Ruin Station', set: { origin: 'user', at: AT } })
    expect(h.querySelector('.next-from')).toHaveTextContent('FROM RUIN STATION · SET BY YOU')
  })

  it('without a START: amber START NOT SET and a SET that opens the start picker', () => {
    const onSetStart = vi.fn()
    const h = header({ name: null, set: null }, onSetStart)
    const from = h.querySelector('.next-from')!
    expect(from).toHaveTextContent('START NOT SET · SET')
    expect(within(from as HTMLElement).getByText('START NOT SET')).toHaveClass('amber')
    const set = within(h).getByRole('button', { name: 'SET START' })
    expect(set).toHaveTextContent('SET')
    // a full 56 px touch target, beside the name (the row is 56 px already for STOP DONE)
    expect(set).toHaveClass('touch-target', 'start-set')
    fireEvent.click(set)
    expect(onSetStart).toHaveBeenCalledTimes(1)
  })
})
