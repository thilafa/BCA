// Stop advance on Route and Hold (spec 2026-12-08): the YOU LEFT card, UNDO, REOPEN, LEFT AT, and a stop another
// device already finished.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import type { AppState, Run } from '@core/model/types'
import { NOTHING_TO_UNDO } from '@shared/protocol'
import { useBca } from '../../src/client/BcaProvider'
import { clearDismissed } from '../../src/client/components/banners'
import { HoldScreen } from '../../src/client/screens/HoldScreen'
import { RouteScreen } from '../../src/client/screens/RouteScreen'
import { bcaApi, line, planView } from './bcaFixtures'

vi.mock('../../src/client/BcaProvider', () => ({ useBca: vi.fn() }))
vi.mock('../../src/client/components/hold/LazyHoldCanvas', () => ({ LazyHoldCanvas: () => <div data-testid="hold-canvas" /> }))

beforeEach(() => {
  vi.mocked(useBca).mockReset()
  clearDismissed()
})

const AT = '2026-12-08T20:30:00.000Z'
const mock = (over: Parameters<typeof bcaApi>[0] = {}, state: Partial<AppState> = {}) => {
  const api = bcaApi(over, state)
  vi.mocked(useBca).mockReturnValue(api)
  return api
}
const route = (): void => void render(<RouteScreen onOpenManifest={() => {}} />)

describe('the YOU LEFT card (spec §4)', () => {
  const left = { departures: [{ place: 'tressler', at: AT, scu: 64, since: null }] }

  it('says which stop was left and what is not recorded, on Route and Hold', () => {
    mock({}, left)
    const { unmount } = render(<RouteScreen onOpenManifest={() => {}} />)
    const card = screen.getByRole('alert', { name: 'YOU LEFT PORT TRESSLER' })
    expect(card).toHaveTextContent('64 SCU NOT RECORDED')
    expect(within(card).getAllByRole('button').map((b) => b.textContent)).toEqual(['DONE', 'PARTIAL', 'NOT DONE'])
    unmount()
    render(<HoldScreen />)
    expect(screen.getByRole('alert', { name: 'YOU LEFT PORT TRESSLER' })).toBeInTheDocument()
  })

  it('DONE records that stop as planned without moving START; NOT DONE only answers the card', async () => {
    const api = mock({}, left)
    route()
    fireEvent.click(within(screen.getByRole('alert', { name: 'YOU LEFT PORT TRESSLER' })).getByRole('button', { name: 'DONE' }))
    const batch = vi.mocked(api.sendBatch).mock.calls[0]![0]
    expect(batch.at(-1)).toEqual({ type: 'stop.done', origin: 'user', id: 'tressler#1', place: 'tressler', at: AT, start: false })
    expect(batch.some((c) => c.type === 'location.setCurrent')).toBe(false)
    await waitFor(() => expect(within(screen.getByRole('alert', { name: 'YOU LEFT PORT TRESSLER' })).getByRole('button', { name: 'NOT DONE' })).toBeEnabled())
    fireEvent.click(within(screen.getByRole('alert', { name: 'YOU LEFT PORT TRESSLER' })).getByRole('button', { name: 'NOT DONE' }))
    expect(api.send).toHaveBeenCalledWith({ type: 'departure.dismiss', origin: 'user', place: 'tressler' })
  })

  it('PARTIAL opens that stop’s FINISH check on its ADJUST list', () => {
    mock({}, left)
    route()
    fireEvent.click(screen.getByRole('button', { name: 'PARTIAL' }))
    const check = screen.getByRole('dialog', { name: 'STOP DONE' })
    expect(check).toHaveTextContent('FINISH PORT TRESSLER?')
    expect(within(check).getByRole('button', { name: 'CONFIRM & NEXT' })).toBeInTheDocument()
  })

  it('offers no DONE when nothing there can be recorded now (cargo not aboard yet): PARTIAL and NOT DONE only (SA-R15)', () => {
    const [pick, drop] = planView().stops
    const stops = [{ ...pick!, locationId: 'everus', picks: [] , drops: [line({ objectiveId: 'C1:0', scu: 16, boxes: [16] })] }, drop!]
    mock({ plan: planView({ stops, nextStop: stops[0]! }) }, { departures: [{ place: 'everus', at: AT, scu: 16, since: null }] })
    route()
    const card = screen.getByRole('alert', { name: 'YOU LEFT EVERUS HARBOR' })
    expect(within(card).getAllByRole('button').map((b) => b.textContent)).toEqual(['PARTIAL', 'NOT DONE'])
  })

  it('is hidden once the plan has no work left there', () => {
    mock({}, { departures: [{ place: 'everus', at: AT, scu: 64, since: null }] })
    route()
    expect(screen.queryByText(/YOU LEFT/)).toBeNull()
  })
})

describe('the FINISH check on Route (spec §3.1)', () => {
  it('reads FINISH <STOP>? with DONE AS PLANNED, ADJUST and SKIP; SKIP sends nothing', () => {
    const api = mock()
    route()
    fireEvent.click(screen.getByRole('button', { name: 'STOP DONE' }))
    const check = screen.getByRole('dialog', { name: 'STOP DONE' })
    expect(check).toHaveTextContent('FINISH PORT TRESSLER?')
    expect(within(check).getAllByRole('button').map((b) => b.textContent)).toEqual(['DONE AS PLANNED', 'ADJUST', 'SKIP'])
    fireEvent.click(within(check).getByRole('button', { name: 'SKIP' }))
    expect(screen.queryByRole('dialog', { name: 'STOP DONE' })).toBeNull()
    expect(api.sendBatch).not.toHaveBeenCalled()
  })

  it('STOP ALREADY DONE for a visit really finished (another device first) closes quietly, no red banner', async () => {
    let answer: (r: { ok: false; error: string }) => void = () => {}
    const api = mock({ sendBatch: vi.fn(() => new Promise((resolve) => (answer = resolve))) as never })
    const view = render(<RouteScreen onOpenManifest={() => {}} />)
    fireEvent.click(screen.getByRole('button', { name: 'STOP DONE' }))
    fireEvent.click(screen.getByRole('button', { name: 'DONE AS PLANNED' }))
    // the other device's snapshot arrives first: this visit is finished
    vi.mocked(useBca).mockReturnValue({ ...api, state: { ...api.state!, run: { id: 'r', startedAt: AT, stops: [], contractIds: ['C1'], doneStops: ['tressler#1'] } } })
    view.rerender(<RouteScreen onOpenManifest={() => {}} />)
    answer({ ok: false, error: '3: STOP ALREADY DONE' })
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'STOP DONE' })).toBeNull())
    expect(screen.queryByText(/STOP ALREADY DONE/)).toBeNull()
  })

  it('STOP ALREADY DONE for a visit nobody finished is shown, never swallowed (SA-R14)', async () => {
    mock({ sendBatch: vi.fn().mockResolvedValue({ ok: false, error: '3: STOP ALREADY DONE' }) })
    route()
    fireEvent.click(screen.getByRole('button', { name: 'STOP DONE' }))
    fireEvent.click(screen.getByRole('button', { name: 'DONE AS PLANNED' }))
    expect(await screen.findByText('3: STOP ALREADY DONE')).toBeInTheDocument()
  })
})

describe('UNDO on Route and Hold (spec §3.3)', () => {
  it('sends the server UNDO from either screen', () => {
    const api = mock()
    const { unmount } = render(<RouteScreen onOpenManifest={() => {}} />)
    fireEvent.click(screen.getByRole('button', { name: 'UNDO' }))
    expect(api.undo).toHaveBeenCalledTimes(1)
    unmount()
    render(<HoldScreen />)
    fireEvent.click(screen.getByRole('button', { name: 'UNDO' }))
    expect(api.undo).toHaveBeenCalledTimes(2)
  })

  it('on Route, UNDO sits in the START row right after SET / CHANGE, one group; the side column has no tools row', () => {
    const api = mock()
    const { container } = render(<RouteScreen onOpenManifest={() => {}} />)
    const start = screen.getByRole('region', { name: 'START' })
    const undo = within(start).getByRole('button', { name: 'UNDO' })
    // the screen's only UNDO
    expect(screen.getAllByRole('button', { name: 'UNDO' })).toEqual([undo])
    const group = undo.closest('.start-row-actions')!
    expect(group).not.toBeNull()
    const buttons = within(group as HTMLElement).getAllByRole('button')
    expect(buttons.map((b) => b.textContent)).toEqual([buttons[0]!.textContent === 'SET' ? 'SET' : 'CHANGE', 'UNDO'])
    expect(container.querySelector('.route-side-tools')).toBeNull()
    fireEvent.click(undo)
    expect(api.undo).toHaveBeenCalledTimes(1)
  })

  it('on Route with no stops the START row still has UNDO (it can undo a removed contract)', () => {
    const api = mock({ plan: planView({ stops: [], nextStop: null, stopCount: 0 }) })
    render(<RouteScreen onOpenManifest={() => {}} />)
    const undo = within(screen.getByRole('region', { name: 'START' })).getByRole('button', { name: 'UNDO' })
    expect(undo).toBeEnabled()
    fireEvent.click(undo)
    expect(api.undo).toHaveBeenCalledTimes(1)
  })

  it('with the START picker open, UNDO stays in the line beside SET / CHANGE', () => {
    mock()
    render(<RouteScreen onOpenManifest={() => {}} />)
    const start = screen.getByRole('region', { name: 'START' })
    fireEvent.click(within(start).getByRole('button', { name: /^(SET|CHANGE)$/ }))
    expect(start.querySelector('.start-row-picker')).not.toBeNull()
    expect(within(start).getByRole('button', { name: 'UNDO' }).closest('.start-row-line')).not.toBeNull()
  })

  it('NOTHING TO UNDO is a passing notice, not an error', async () => {
    mock({ undo: vi.fn().mockRejectedValue(new Error(NOTHING_TO_UNDO)) })
    route()
    fireEvent.click(screen.getByRole('button', { name: 'UNDO' }))
    expect(await screen.findByRole('status')).toHaveTextContent(NOTHING_TO_UNDO)
  })
})

describe('REOPEN and LEFT AT', () => {
  const run = (stops: Run['stops'], doneStops: string[]): Run => ({ id: 'r', startedAt: AT, stops, contractIds: ['C1'], doneStops })
  const record = { id: 'tressler#1', place: 'tressler', at: AT, cargo: [{ contractId: 'C1', side: 'pick' as const, scu: 32, boxes: 2 }], moves: [{ contractId: 'C1', objectiveId: 'C1:0', legId: 'C1:0~p0', side: 'pick' as const, scu: 32, boxes: 2 }], leg: null }

  it('an open done stop offers REOPEN while its visit can be taken back', () => {
    const api = mock({ reopenable: ['tressler#1'] }, { run: run([record], ['tressler#1']) })
    route()
    fireEvent.click(screen.getByRole('button', { name: /PORT TRESSLER/, expanded: false }))
    fireEvent.click(screen.getByRole('button', { name: 'REOPEN' }))
    expect(api.reopenStop).toHaveBeenCalledWith('tressler#1')
  })

  it('no REOPEN for a stop recorded before BCA opened', () => {
    mock({ reopenable: [] }, { run: run([record], ['tressler#1']) })
    route()
    fireEvent.click(screen.getByRole('button', { name: /PORT TRESSLER/, expanded: false }))
    expect(screen.queryByRole('button', { name: 'REOPEN' })).toBeNull()
  })

  it('LEFT AT <PLACE> · <n> SCU names what a finished visit left at its place', () => {
    const [pick, drop] = planView().stops
    const stops = [{ ...pick!, picks: [line({ legId: 'C1:0~p0', scu: 32, boxes: [16, 16] })] }, drop!]
    mock({ plan: planView({ stops, nextStop: stops[0]! }) }, { run: run([record], ['tressler#1']) })
    route()
    expect(screen.getByText('LEFT AT PORT TRESSLER · 32 SCU')).toBeInTheDocument()
  })
})
