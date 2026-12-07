// Past stops on the Route screen (spec 2026-12-07-past-stops §5.1, P7, P8): a done row opens in place.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, within } from '@testing-library/react'
import type { AppState, StopRecord } from '@core/model/types'
import { useBca } from '../../src/client/BcaProvider'
import { RouteScreen } from '../../src/client/screens/RouteScreen'
import { objective } from '../builders'
import { bcaApi, contract } from './bcaFixtures'

vi.mock('../../src/client/BcaProvider', () => ({ useBca: vi.fn() }))

const local = (h: number, m: number): string => new Date(2026, 11, 7, h, m).toISOString()

const C2 = contract({
  id: 'C2',
  title: 'CX-3300',
  acceptedAt: '2026-11-26T10:05:00.000Z',
  objectives: [objective({ id: 'C2:0', commodity: 'Stims', scuTotal: 32, pickup: 'everus', destination: 'tressler' })]
})

const STOPS: StopRecord[] = [
  {
    place: 'tressler',
    at: local(13, 2),
    cargo: [{ contractId: 'C1', side: 'pick', scu: 64, boxes: 4 }],
    moves: [{ contractId: 'C1', objectiveId: 'C1:0', legId: 'C1:0~p0', side: 'pick', scu: 64, boxes: 4 }],
    leg: null
  },
  {
    place: 'everus',
    at: local(13, 21),
    cargo: [{ contractId: 'C2', side: 'pick', scu: 32, boxes: 2 }],
    moves: [{ contractId: 'C2', objectiveId: 'C2:0', legId: 'C2:0~p0', side: 'pick', scu: 32, boxes: 2 }],
    leg: null
  },
  {
    place: 'seraphim',
    at: local(13, 44),
    cargo: [{ contractId: 'C1', side: 'drop', scu: 64, boxes: 4 }],
    moves: [{ contractId: 'C1', objectiveId: 'C1:0', legId: null, side: 'drop', scu: 64, boxes: 4 }],
    leg: null
  }
]

const stateWith = (stops: StopRecord[]): Partial<AppState> => ({
  contracts: { C1: contract(), C2 },
  aboard: { 'C2:0': 32 },
  run: { id: 'r', startedAt: local(12, 0), stops, contractIds: ['C1', 'C2'] }
})

const mount = (stops = STOPS): ReturnType<typeof render> => {
  vi.mocked(useBca).mockReturnValue(bcaApi({}, stateWith(stops)))
  return render(<RouteScreen onOpenManifest={() => {}} />)
}

const rows = (): HTMLElement[] => Array.from(document.querySelectorAll<HTMLElement>('.stop-scroll .done-row'))
const expanded = (): HTMLElement[] => rows().filter((r) => r.getAttribute('aria-expanded') === 'true')

beforeEach(() => {
  vi.mocked(useBca).mockReset()
  localStorage.clear()
})

describe('past stops on the Route list', () => {
  it('done rows are buttons and open in place', () => {
    mount()
    const row = rows()[0]!
    expect(row.tagName).toBe('BUTTON')
    expect(row).toHaveAttribute('aria-expanded', 'false')
    fireEvent.click(row)
    expect(row).toHaveAttribute('aria-expanded', 'true')
    const detail = document.querySelector<HTMLElement>('.done-detail')!
    expect(detail).not.toBeNull()
    expect(within(detail).getByText('PICK')).toBeInTheDocument()
    expect(detail.querySelector('.cargo-mark')).not.toBeNull()
    expect(within(detail).getByText('64 SCU · 4 BOXES → SERAPHIM STATION')).toBeInTheDocument()
    expect(within(detail).getByText(/^AFTER: .+ DELIVERED AT SERAPHIM STATION 13:44$/)).toBeInTheDocument()
    expect(within(detail).getByRole('button', { name: 'SHOW IN HOLD' })).toBeInTheDocument()
    fireEvent.click(row)
    expect(row).toHaveAttribute('aria-expanded', 'false')
    expect(document.querySelector('.done-detail')).toBeNull()
  })

  it('a drop line names where the cargo came from', () => {
    mount()
    fireEvent.click(rows()[2]!)
    const detail = document.querySelector<HTMLElement>('.done-detail')!
    expect(within(detail).getByText('DROP')).toBeInTheDocument()
    expect(within(detail).getByText('64 SCU · 4 BOXES · FROM PORT TRESSLER')).toBeInTheDocument()
  })

  it('only one done row open at a time', () => {
    mount()
    fireEvent.click(rows()[0]!)
    fireEvent.click(rows()[1]!)
    expect(expanded()).toEqual([rows()[1]])
    expect(document.querySelectorAll('.done-detail')).toHaveLength(1)
    expect(within(document.querySelector<HTMLElement>('.done-detail')!).getByText(/^AFTER: .+ STILL ABOARD$/)).toBeInTheDocument()
  })

  it('next stop card stays rendered while a done stop is open', () => {
    mount()
    const before = document.querySelectorAll('.stop-scroll .stop-card').length
    expect(before).toBeGreaterThan(0)
    fireEvent.click(rows()[0]!)
    expect(document.querySelectorAll('.stop-scroll .stop-card')).toHaveLength(before)
  })

  it('SHOW IN HOLD is hidden when the view has no objectiveIds', () => {
    mount()
    fireEvent.click(rows()[2]!) // a drop-only stop loaded nothing
    expect(document.querySelector('.done-detail')).not.toBeNull()
    expect(screen.queryByRole('button', { name: 'SHOW IN HOLD' })).toBeNull()
  })

  it('an open stop that disappears (UNDO) closes', () => {
    const { rerender } = mount()
    fireEvent.click(rows()[2]!)
    expect(expanded()).toHaveLength(1)
    vi.mocked(useBca).mockReturnValue(bcaApi({}, stateWith(STOPS.slice(0, 2))))
    rerender(<RouteScreen onOpenManifest={() => {}} />)
    expect(expanded()).toHaveLength(0)
    expect(document.querySelector('.done-detail')).toBeNull()
    // the stop coming back (REDO) does not reopen it unasked
    vi.mocked(useBca).mockReturnValue(bcaApi({}, stateWith(STOPS)))
    rerender(<RouteScreen onOpenManifest={() => {}} />)
    expect(expanded()).toHaveLength(0)
  })

  it('an open stop whose position shifts (a contract removed) closes instead of opening another stop', () => {
    const { rerender } = mount()
    fireEvent.click(rows()[1]!)
    expect(expanded()).toEqual([rows()[1]])
    // the first stop is gone: position 1 is now Seraphim Station, a different stop
    vi.mocked(useBca).mockReturnValue(bcaApi({}, stateWith(STOPS.slice(1))))
    rerender(<RouteScreen onOpenManifest={() => {}} />)
    expect(expanded()).toHaveLength(0)
    expect(document.querySelector('.done-detail')).toBeNull()
  })

  it('the done row chevron is not part of its accessible name', () => {
    mount()
    const row = rows()[0]!
    const chevron = row.querySelector('.done-chevron')!
    expect(chevron).toHaveAttribute('aria-hidden', 'true')
    expect(within(row).getByText(/^✓ /).textContent).not.toMatch(/[›⌄]/)
  })

  it('done rows carry no stop number', () => {
    mount()
    expect(rows()).toHaveLength(3)
    for (const r of rows()) expect(r.textContent).toMatch(/^✓ \d\d:\d\d · /)
  })
})
