// Polish 4 UI: the Route screen's done stops, the Manifest's earnings summary (scopes, ARCHIVE RUN, UNDO), the
// finished contracts and HISTORY.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { runSummary } from '@core/model/run'
import type { ArchivedRun, StopRecord } from '@core/model/types'
import { useBca } from '../../src/client/BcaProvider'
import { DoneStops } from '../../src/client/components/route/DoneStops'
import { ARCHIVE_QUESTION } from '../../src/client/components/manifest/EarningsSummary'
import { HistoryPanel } from '../../src/client/components/manifest/HistoryPanel'
import { durationText } from '../../src/client/components/manifest/runsModel'
import { ManifestScreen } from '../../src/client/screens/ManifestScreen'
import { RouteScreen } from '../../src/client/screens/RouteScreen'
import { bcaApi, contract, LOCATIONS } from './bcaFixtures'

vi.mock('../../src/client/BcaProvider', () => ({ useBca: vi.fn() }))

const mockBca = (...args: Parameters<typeof bcaApi>): ReturnType<typeof bcaApi> => {
  const api = bcaApi(...args)
  vi.mocked(useBca).mockReturnValue(api)
  return api
}

beforeEach(() => {
  vi.mocked(useBca).mockReset()
  localStorage.clear()
  // these tests drive the expanded EARNINGS (the setup's key, cleared above; earningsCollapse.test covers collapsed)
  localStorage.setItem('bca.earnCollapsed', '0')
})
afterEach(() => vi.useRealTimers())

/** a local time today (the rows show this device's HH:MM) */
const local = (h: number, m: number, day = 27): string => new Date(2026, 10, day, h, m).toISOString()
const byId = new Map(LOCATIONS.map((l) => [l.id, l]))

const STOPS: StopRecord[] = [
  { place: 'tressler', at: local(13, 2), cargo: [{ contractId: 'C1', side: 'pick', scu: 149, boxes: 10 }], leg: { jumpsGm: [12], gateways: 0 } },
  { place: 'seraphim', at: local(13, 40), cargo: [{ contractId: 'C1', side: 'drop', scu: 64, boxes: 4 }, { contractId: 'C2', side: 'pick', scu: 8, boxes: 1 }], leg: { jumpsGm: [8.5], gateways: 0 } }
]

/** DoneStops with no stop open (past stops: the open stop belongs to the Route screen) */
const closed = { openIndex: null, onToggle: () => {}, view: null, marks: new Map<string, string>(), onShowInHold: () => {} }

describe('DoneStops (Route)', () => {
  it('lists the done stops in completion order as compact rows', () => {
    render(<DoneStops stops={STOPS} locationById={byId} {...closed} />)
    const rows = within(screen.getByRole('region', { name: 'DONE STOPS' })).getAllByRole('listitem')
    // the row's chevron is an aria-hidden span beside its text
    expect(rows.map((r) => r.querySelector('.done-text')!.textContent)).toEqual(['✓ 13:02 · PORT TRESSLER — PICK 149 SCU', '✓ 13:40 · SERAPHIM STATION — DROP 64 SCU · PICK 8 SCU'])
    const row = rows[0]!.querySelector('.done-row')!
    expect(row.tagName).toBe('BUTTON')
    expect(row.querySelector('.done-text')).not.toBeNull()
  })

  it('collapses behind SHOW DONE (n), and this device remembers it', () => {
    const { unmount } = render(<DoneStops stops={STOPS} locationById={byId} {...closed} />)
    fireEvent.click(screen.getByRole('button', { name: 'HIDE DONE (2)' }))
    expect(screen.queryAllByRole('listitem')).toHaveLength(0)
    expect(screen.getByRole('button', { name: 'SHOW DONE (2)' })).toHaveAttribute('aria-expanded', 'false')
    unmount()
    render(<DoneStops stops={STOPS} locationById={byId} {...closed} />)
    expect(screen.getByRole('button', { name: 'SHOW DONE (2)' })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'SHOW DONE (2)' }))
    expect(screen.getAllByRole('listitem')).toHaveLength(2)
  })

  it('a stop whose place is unknown reads UNKNOWN PLACE', () => {
    render(<DoneStops stops={[{ place: null, at: local(14, 5), cargo: [{ contractId: 'C1', side: 'drop', scu: 8, boxes: 1 }], leg: null }]} locationById={byId} {...closed} />)
    expect(screen.getByRole('listitem')).toHaveTextContent('✓ 14:05 · UNKNOWN PLACE — DROP 8 SCU')
  })

  it('shows nothing without done stops', () => {
    const { container } = render(<DoneStops stops={[]} locationById={byId} {...closed} />)
    expect(container).toBeEmptyDOMElement()
  })

  it('the Route screen shows them first, above the START and the remaining stops', () => {
    mockBca({}, { run: { id: 'r', startedAt: local(12, 0), stops: STOPS, contractIds: ['C1'] } })
    render(<RouteScreen onOpenManifest={() => {}} />)
    const done = screen.getByRole('region', { name: 'DONE STOPS' })
    const firstStop = document.querySelector('.stop-card')!
    expect(done.compareDocumentPosition(firstStop) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })
})

describe('the earnings summary (Manifest)', () => {
  const run = { id: 'r', startedAt: new Date(Date.now() - 2 * 3_600_000).toISOString(), stops: STOPS, contractIds: ['C1', 'P', 'Q'] }
  const paid = contract({ id: 'P', title: 'PAID-1', status: 'completed', reward: 10_000, awarded: { amount: 12_000, at: new Date().toISOString() }, endedAt: new Date().toISOString() })
  const unpaid = contract({ id: 'Q', title: 'UNPAID-1', status: 'completed', reward: 8_000, endedAt: new Date().toISOString() })

  it('THIS RUN by default: EARNED, STILL TO EARN, DELIVERED, TIME with aUEC/H, FLOWN with ≈ QT and stops', () => {
    // started exactly two hours before the render (the module's `run` can be older under a loaded suite)
    const now = { ...run, startedAt: new Date(Date.now() - 2 * 3_600_000).toISOString() }
    mockBca(
      { status: { qt: { defaults: { overheadS: 60, sPerGm: 10, gatewayS: 0 }, ships: {} } } as never },
      { contracts: { C1: contract(), P: paid }, run: now }
    )
    render(<ManifestScreen onOpenSettings={() => {}} onAddContract={() => {}} />)
    const summary = screen.getByRole('region', { name: 'EARNINGS' })
    expect(within(summary).getByRole('button', { name: 'THIS RUN' })).toHaveAttribute('aria-pressed', 'true')
    const card = (label: string): HTMLElement => within(summary).getByRole('group', { name: label })
    expect(card('EARNED')).toHaveTextContent('12,000 aUEC')
    // only paid: green, no ≈
    expect(within(card('EARNED')).getByText('12,000')).toHaveClass('paid')
    expect(card('EARNED')).not.toHaveTextContent('≈')
    expect(card('STILL TO EARN')).toHaveTextContent('210,000 aUEC')
    expect(card('DELIVERED')).toHaveTextContent('64 SCU · 4 BOX')
    expect(card('TIME')).toHaveTextContent(/^TIME2 H 00 MIN6,000 aUEC\/H$/)
    expect(card('FLOWN')).toHaveTextContent('20.5 Gm')
    expect(card('FLOWN')).toHaveTextContent('≈ 5 MIN QT · 2 STOPS')
  })

  it('a completed reward without the log’s payment reads ≈ in amber', () => {
    mockBca({}, { contracts: { C1: contract(), P: paid, Q: unpaid }, run })
    render(<ManifestScreen onOpenSettings={() => {}} onAddContract={() => {}} />)
    const earned = within(screen.getByRole('region', { name: 'EARNINGS' })).getByRole('group', { name: 'EARNED' })
    expect(earned).toHaveTextContent('≈ 20,000 aUEC')
    expect(within(earned).getAllByText('≈', { exact: false })[0]).toHaveClass('amber')
    expect(within(earned).getByText('20,000')).not.toHaveClass('paid')
  })

  it('switches between THIS RUN, SINCE BCA OPENED, TODAY and ALL TIME', () => {
    const old: ArchivedRun = {
      id: 'old', startedAt: '2026-01-01T10:00:00.000Z', endedAt: '2026-01-01T11:00:00.000Z', stops: [], systems: ['stanton'],
      contracts: [{ id: 'X', title: 'X', status: 'completed', reward: 5_000, awarded: { amount: 5_000, at: '2026-01-01T10:30:00.000Z' }, acceptedAt: '2026-01-01T10:00:00.000Z', endedAt: '2026-01-01T10:30:00.000Z', objectives: [] }],
      totals: { earned: 5_000, earnedEstimated: 0, scu: 0, boxes: 0, ms: 3_600_000, gm: 0, stops: 0, contracts: 1 }
    }
    // ALL TIME counts every archived run from its summary (the snapshot's historyIndex)
    mockBca({ status: { startedAt: new Date(Date.now() - 3_600_000).toISOString() } as never, historyIndex: [runSummary(old)] }, { contracts: { C1: contract(), P: paid }, run, history: [] })
    render(<ManifestScreen onOpenSettings={() => {}} onAddContract={() => {}} />)
    const summary = screen.getByRole('region', { name: 'EARNINGS' })
    const earned = (): HTMLElement => within(summary).getByRole('group', { name: 'EARNED' })
    const time = (): HTMLElement => within(summary).getByRole('group', { name: 'TIME' })
    fireEvent.click(within(summary).getByRole('button', { name: 'ALL TIME' }))
    expect(earned()).toHaveTextContent('17,000 aUEC')
    expect(time()).toHaveTextContent('3 H 00 MIN')
    fireEvent.click(within(summary).getByRole('button', { name: 'SINCE BCA OPENED' }))
    expect(earned()).toHaveTextContent('12,000 aUEC')
    expect(time()).toHaveTextContent('1 H 00 MIN')
    fireEvent.click(within(summary).getByRole('button', { name: 'TODAY' }))
    expect(earned()).toHaveTextContent('12,000 aUEC')
    expect(within(summary).getByRole('button', { name: 'TODAY' })).toHaveAttribute('aria-pressed', 'true')
  })

  it('ARCHIVE RUN asks inline, sends run.archive, then offers UNDO while the archive is the latest user command', async () => {
    const api = mockBca({ undoableArchive: true }, { contracts: { C1: contract(), P: paid }, run })
    render(<ManifestScreen onOpenSettings={() => {}} onAddContract={() => {}} />)
    fireEvent.click(screen.getByRole('button', { name: 'ARCHIVE RUN' }))
    const ask = screen.getByRole('alertdialog', { name: 'ARCHIVE RUN' })
    expect(ask).toHaveTextContent(ARCHIVE_QUESTION)
    expect(ARCHIVE_QUESTION).toBe('ARCHIVE THIS RUN? COMPLETED, FAILED AND ABANDONED CONTRACTS MOVE TO HISTORY; ACTIVE ONES STAY.')
    expect(api.send).not.toHaveBeenCalled()
    fireEvent.click(within(ask).getByRole('button', { name: 'ARCHIVE' }))
    await waitFor(() => expect(api.send).toHaveBeenCalledWith({ type: 'run.archive', origin: 'user' }))
    const done = await screen.findByText('RUN ARCHIVED')
    fireEvent.click(within(done.closest('.banner') as HTMLElement).getByRole('button', { name: 'UNDO' }))
    await waitFor(() => expect(api.undo).toHaveBeenCalledTimes(1))
  })

  it('hides the archive banner once something else is the latest user command (its UNDO would revert that)', async () => {
    mockBca({ undoableArchive: true }, { contracts: { C1: contract(), P: paid }, run })
    const view = render(<ManifestScreen onOpenSettings={() => {}} onAddContract={() => {}} />)
    fireEvent.click(screen.getByRole('button', { name: 'ARCHIVE RUN' }))
    fireEvent.click(screen.getByRole('button', { name: 'ARCHIVE' }))
    await screen.findByText('RUN ARCHIVED')
    mockBca({ undoableArchive: false }, { contracts: { C1: contract(), P: paid }, run })
    view.rerender(<ManifestScreen onOpenSettings={() => {}} onAddContract={() => {}} />)
    expect(screen.queryByText('RUN ARCHIVED')).toBeNull()
    expect(screen.queryByRole('button', { name: 'UNDO' })).not.toBeNull() // the bottom bar's UNDO only
    expect(screen.getAllByRole('button', { name: 'UNDO' })).toHaveLength(1)
  })

  it('THIS RUN between runs shows the last archived run as LAST RUN · <date>, or NO RUN YET', () => {
    const last: ArchivedRun = {
      id: 'last', startedAt: local(9, 0, 26), endedAt: local(11, 0, 26), stops: [], systems: ['stanton'], contracts: [],
      totals: { earned: 7_000, earnedEstimated: 0, scu: 40, boxes: 5, ms: 2 * 3_600_000, gm: 12, stops: 3, contracts: 2 }
    }
    mockBca({ historyIndex: [runSummary(last)] }, { contracts: {}, run: null })
    const view = render(<ManifestScreen onOpenSettings={() => {}} onAddContract={() => {}} />)
    const summary = screen.getByRole('region', { name: 'EARNINGS' })
    expect(summary).toHaveTextContent('LAST RUN · 26 NOV 2026 · 09:00')
    expect(within(summary).getByRole('group', { name: 'EARNED' })).toHaveTextContent('7,000 aUEC')
    expect(within(summary).getByRole('group', { name: 'DELIVERED' })).toHaveTextContent('40 SCU · 5 BOX')
    view.unmount()
    mockBca({ historyIndex: [] }, { contracts: {}, run: null })
    render(<ManifestScreen onOpenSettings={() => {}} onAddContract={() => {}} />)
    expect(screen.getByRole('region', { name: 'EARNINGS' })).toHaveTextContent('NO RUN YET')
  })

  it('CANCEL sends nothing; a refusal shows its words without the batch index', async () => {
    const api = mockBca({ send: vi.fn().mockResolvedValue({ ok: false, error: '0: NOTHING TO ARCHIVE YET' }) }, { run })
    render(<ManifestScreen onOpenSettings={() => {}} onAddContract={() => {}} />)
    fireEvent.click(screen.getByRole('button', { name: 'ARCHIVE RUN' }))
    fireEvent.click(screen.getByRole('button', { name: 'CANCEL' }))
    expect(screen.queryByRole('alertdialog')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'ARCHIVE RUN' }))
    fireEvent.click(screen.getByRole('button', { name: 'ARCHIVE' }))
    expect(await screen.findByText('NOTHING TO ARCHIVE YET')).toBeInTheDocument()
    expect(api.send).toHaveBeenCalledTimes(1)
  })

  it('the summary’s buttons are touch targets; ARCHIVE RUN is the cyan action', () => {
    mockBca({}, { run })
    render(<ManifestScreen onOpenSettings={() => {}} onAddContract={() => {}} />)
    const summary = screen.getByRole('region', { name: 'EARNINGS' })
    for (const b of within(summary).getAllByRole('button')) expect(b).toHaveClass('touch-target')
    expect(within(summary).getByRole('button', { name: 'ARCHIVE RUN' })).toHaveClass('primary')
  })
})

describe('finished contracts (Manifest)', () => {
  it('stay greyed as DELIVERED ✓, FAILED or ABANDONED until archived, and open their detail', () => {
    const api = mockBca(
      {},
      {
        contracts: {
          C1: contract(),
          D: contract({ id: 'D', title: 'DONE-D', status: 'completed', endedAt: '2026-11-27T10:00:00.000Z' }),
          F: contract({ id: 'F', title: 'FAIL-F', status: 'failed', endedAt: '2026-11-27T10:01:00.000Z' }),
          A: contract({ id: 'A', title: 'ABAN-A', status: 'abandoned', endedAt: '2026-11-27T10:02:00.000Z' })
        }
      }
    )
    render(<ManifestScreen onOpenSettings={() => {}} onAddContract={() => {}} />)
    const finished = screen.getByRole('region', { name: 'FINISHED CONTRACTS' })
    expect(within(finished).getAllByRole('button', { name: /·/ }).map((b) => b.getAttribute('aria-label'))).toEqual(['DONE-D · DELIVERED ✓', 'FAIL-F · FAILED', 'ABAN-A · ABANDONED'])
    expect(finished).toHaveClass('finished')
    expect(within(finished).getByRole('button', { name: 'DONE-D · DELIVERED ✓' })).toHaveTextContent('≈ 210,000 aUEC')
    fireEvent.click(within(finished).getByRole('button', { name: 'FAIL-F · FAILED' }))
    expect(api.openContractDetail).toHaveBeenCalledWith('F')
  })
})

describe('HISTORY', () => {
  const runAt = (id: string, day: number, systems: string[], earned: number, estimated = 0): ArchivedRun => ({
    id, startedAt: local(9, 0, day), endedAt: local(11, 30, day), systems,
    stops: [{ place: 'tressler', at: local(9, 30, day), cargo: [{ contractId: `${id}-c`, side: 'drop', scu: 32, boxes: 2 }], leg: null }],
    contracts: [{ id: `${id}-c`, title: `${id.toUpperCase()}-CONTRACT`, status: 'completed', reward: earned, awarded: estimated ? null : { amount: earned, at: local(10, 0, day) }, acceptedAt: local(9, 0, day), endedAt: local(10, 0, day), objectives: [{ commodity: 'Iron', scu: 32, delivered: 32, pickups: ['tressler'], destination: 'seraphim' }] }],
    totals: { earned, earnedEstimated: estimated, scu: 32, boxes: 2, ms: 2.5 * 3_600_000, gm: 0, stops: 1, contracts: 1 }
  })
  const history = [runAt('first', 25, ['stanton'], 40_000), runAt('second', 26, ['stanton', 'pyro'], 9_000, 9_000)]
  const index = history.map(runSummary)
  const fetchRun = (id: string): Promise<ArchivedRun | null> => Promise.resolve(history.find((r) => r.id === id) ?? null)

  it('lists the archived runs newest first from their summaries: date, systems and contract count, earned, SCU and time', () => {
    render(<HistoryPanel index={index} fetchRun={fetchRun} locationById={byId} onClose={() => {}} />)
    const rows = within(screen.getByRole('region', { name: 'HISTORY' })).getAllByRole('button', { name: /^Open run/ })
    expect(rows).toHaveLength(2)
    expect(rows[0]).toHaveTextContent('26 NOV 2026 · 09:00')
    expect(rows[0]).toHaveTextContent('STANTON · PYRO · 1 CONTRACT')
    expect(rows[0]).toHaveTextContent('≈ 9,000 aUEC')
    expect(rows[0]).toHaveTextContent('32 SCU')
    expect(rows[0]).toHaveTextContent(durationText(2.5 * 3_600_000))
    expect(rows[1]).toHaveTextContent('25 NOV 2026 · 09:00')
    expect(within(rows[1]!).getByText('40,000')).toHaveClass('paid')
  })

  it('opening a run fetches it and shows its contracts and its stops with times; back returns to the list', async () => {
    const fetch = vi.fn(fetchRun)
    render(<HistoryPanel index={index} fetchRun={fetch} locationById={byId} onClose={() => {}} />)
    fireEvent.click(screen.getByRole('button', { name: 'Open run 25 NOV 2026 · 09:00' }))
    expect(fetch).toHaveBeenCalledWith('first')
    const detail = await screen.findByRole('group', { name: 'RUN 25 NOV 2026 · 09:00' })
    expect(detail).toHaveTextContent('FIRST-CONTRACT')
    expect(detail).toHaveTextContent('DELIVERED ✓')
    expect(detail).toHaveTextContent('Iron 32/32 SCU')
    expect(within(detail).getByText('✓ 09:30 · PORT TRESSLER — DROP 32 SCU')).toBeInTheDocument()
    expect(detail).not.toHaveTextContent('STILL ACTIVE')
    fireEvent.click(screen.getByRole('button', { name: '‹ ALL RUNS' }))
    expect(screen.getAllByRole('button', { name: /^Open run/ })).toHaveLength(2)
  })

  it('an open run is fetched again when its totals change (a late payment), not on every snapshot', async () => {
    const fetch = vi.fn(fetchRun)
    const view = render(<HistoryPanel index={index} fetchRun={fetch} locationById={byId} onClose={() => {}} />)
    fireEvent.click(screen.getByRole('button', { name: 'Open run 26 NOV 2026 · 09:00' }))
    await screen.findByRole('group', { name: 'RUN 26 NOV 2026 · 09:00' })
    expect(fetch).toHaveBeenCalledTimes(1)
    // a new snapshot with the same summaries
    view.rerender(<HistoryPanel index={history.map(runSummary)} fetchRun={fetch} locationById={byId} onClose={() => {}} />)
    expect(fetch).toHaveBeenCalledTimes(1)
    const paid = history.map((r) => (r.id === 'second' ? { ...runSummary(r), totals: { ...r.totals, earnedEstimated: 0, earned: 9_500 } } : runSummary(r)))
    view.rerender(<HistoryPanel index={paid} fetchRun={fetch} locationById={byId} onClose={() => {}} />)
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(2))
    expect(fetch).toHaveBeenLastCalledWith('second')
    // the detail stays on screen meanwhile
    expect(screen.getByRole('group', { name: 'RUN 26 NOV 2026 · 09:00' })).toBeInTheDocument()
  })

  it('says when a run also holds stops of contracts that stayed active (M8), and when a run cannot be fetched', async () => {
    const carried = { ...history[0]!, stops: [...history[0]!.stops, { place: 'seraphim', at: local(10, 15, 25), cargo: [{ contractId: 'still-active', side: 'pick' as const, scu: 8, boxes: 1 }], leg: null }] }
    const { unmount } = render(<HistoryPanel index={index} fetchRun={() => Promise.resolve(carried)} locationById={byId} onClose={() => {}} />)
    fireEvent.click(screen.getByRole('button', { name: 'Open run 25 NOV 2026 · 09:00' }))
    expect(await screen.findByText('+ STOPS OF CONTRACTS STILL ACTIVE')).toBeInTheDocument()
    unmount()
    render(<HistoryPanel index={index} fetchRun={() => Promise.reject(new Error('disconnected'))} locationById={byId} onClose={() => {}} />)
    fireEvent.click(screen.getByRole('button', { name: 'Open run 25 NOV 2026 · 09:00' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('RUN NOT LOADED: disconnected')
  })

  it('says so when nothing is archived yet; the Manifest opens and closes it from the summary', () => {
    mockBca({ historyIndex: [] }, { history: [] })
    render(<ManifestScreen onOpenSettings={() => {}} onAddContract={() => {}} />)
    fireEvent.click(screen.getByRole('button', { name: 'HISTORY' }))
    expect(screen.getByRole('region', { name: 'HISTORY' })).toHaveTextContent('NO ARCHIVED RUNS YET')
    fireEvent.click(screen.getByRole('button', { name: 'Close history' }))
    expect(screen.queryByRole('region', { name: 'HISTORY' })).toBeNull()
  })
})
