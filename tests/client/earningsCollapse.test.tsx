// Polish 6: the Manifest's EARNINGS collapses to one THIS RUN line (remembered per device), and its labels and
// controls explain themselves.
import css from '../../src/client/theme.css?raw'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { emptyState, type AppState, type RunSummary } from '@core/model/types'
import { EARN_COLLAPSED_KEY, EarningsSummary, RUN_ARCHIVED_BANNER_MS, type EarningsSummaryProps } from '../../src/client/components/manifest/EarningsSummary'
import { HELP } from '../../src/client/help/helpText'
import { OPEN_DELAY_MS } from '../../src/client/help/Tip'
import { contract } from './bcaFixtures'

const NOW = Date.parse('2026-11-28T15:00:00.000Z')
const clock = { now: NOW, openedAt: NOW - 3_600_000, dayStart: NOW - 10 * 3_600_000 }

/** THIS RUN earned 12,000 (paid); an archived run earned 5,000, so ALL TIME is 17,000 */
const paid = contract({ id: 'P', status: 'completed', reward: 10_000, awarded: { amount: 12_000, at: new Date(NOW - 600_000).toISOString() }, endedAt: new Date(NOW - 600_000).toISOString() })
const runState = (): AppState => ({
  ...emptyState(),
  contracts: { P: paid },
  run: { id: 'r', startedAt: new Date(NOW - 2 * 3_600_000).toISOString(), stops: [], contractIds: ['P'] }
})
const OLD: RunSummary = {
  id: 'old',
  startedAt: '2026-11-26T09:00:00.000Z',
  endedAt: '2026-11-26T10:00:00.000Z',
  systems: ['stanton'],
  totals: { earned: 5_000, earnedEstimated: 0, scu: 0, boxes: 0, ms: 3_600_000, gm: 0, stops: 0, contracts: 1 }
}

const renderSummary = (over: Partial<EarningsSummaryProps> = {}): ReturnType<typeof render> =>
  render(
    <EarningsSummary
      state={runState()}
      index={[]}
      undoableArchive={false}
      clock={clock}
      qt={null}
      onArchive={async () => null}
      onUndo={() => {}}
      onOpenHistory={() => {}}
      {...over}
    />
  )

const noComments = css.replace(/\/\*[\s\S]*?\*\//g, '')
/** the body of the at-rule block that starts with `head` (brace-matched); '' when there is none */
function atBlock(head: string): string {
  const start = noComments.indexOf(`${head} {`)
  if (start < 0) return ''
  const open = noComments.indexOf('{', start)
  let depth = 0
  for (let i = open; i < noComments.length; i++) {
    if (noComments[i] === '{') depth++
    else if (noComments[i] === '}' && --depth === 0) return noComments.slice(open + 1, i)
  }
  return ''
}
/** the CSS outside every @media / @container block */
const topLevel = noComments.replace(/@(?:media|container)[^{]*\{(?:[^{}]*\{[^}]*\})*\s*\}/g, '')
/** the declarations of every rule in `source` whose selector list includes exactly `selector`, merged in order */
function decls(selector: string, source = topLevel): Record<string, string> {
  const out: Record<string, string> = {}
  const re = /([^{}]+)\{([^}]*)\}/g
  for (let m = re.exec(source); m; m = re.exec(source)) {
    if (!m[1]!.split(',').some((x) => x.trim() === selector)) continue
    for (const decl of m[2]!.split(';')) {
      const [prop, ...value] = decl.split(':')
      if (prop && value.length > 0) out[prop.trim()] = value.join(':').trim()
    }
  }
  return out
}

const summary = (): HTMLElement => screen.getByRole('region', { name: 'EARNINGS' })
const bar = (): HTMLElement => summary().querySelector('.earn-bar') as HTMLElement

beforeEach(() => {
  localStorage.removeItem(EARN_COLLAPSED_KEY)
  localStorage.removeItem('bca.earnScope')
})
afterEach(() => {
  vi.restoreAllMocks()
  vi.useRealTimers()
})

describe('EARNINGS collapse', () => {
  it('starts collapsed', () => {
    expect(EARN_COLLAPSED_KEY).toBe('bca.earnCollapsed')
    renderSummary()
    const toggle = screen.getByRole('button', { name: 'EXPAND EARNINGS' })
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    expect(toggle).toHaveTextContent('▾')
    expect(summary()).toHaveClass('collapsed')
    for (const text of ['THIS RUN', 'EARNED', 'TIME', 'FLOWN']) expect(bar()).toHaveTextContent(text)
    expect(bar()).toHaveTextContent('12,000')
    expect(screen.queryByRole('button', { name: 'ARCHIVE RUN' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'HISTORY' })).toBeNull()
    expect(screen.queryByRole('group', { name: 'EARNINGS SCOPE' })).toBeNull()
  })

  it('the toggle expands, collapses and remembers', () => {
    const view = renderSummary()
    fireEvent.click(screen.getByRole('button', { name: 'EXPAND EARNINGS' }))
    expect(screen.getByRole('group', { name: 'EARNINGS SCOPE' })).toBeInTheDocument()
    expect(localStorage.getItem(EARN_COLLAPSED_KEY)).toBe('0')
    const toggle = screen.getByRole('button', { name: 'COLLAPSE EARNINGS' })
    expect(toggle).toHaveAttribute('aria-expanded', 'true')
    expect(toggle).toHaveTextContent('▴')
    // it comes after ARCHIVE RUN
    expect(screen.getByRole('button', { name: 'ARCHIVE RUN' }).compareDocumentPosition(toggle) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    fireEvent.click(toggle)
    expect(localStorage.getItem(EARN_COLLAPSED_KEY)).toBe('1')
    expect(screen.queryByRole('group', { name: 'EARNINGS SCOPE' })).toBeNull()
    // this device remembers it
    view.unmount()
    localStorage.setItem(EARN_COLLAPSED_KEY, '0')
    renderSummary()
    expect(screen.getByRole('button', { name: 'COLLAPSE EARNINGS' })).toBeInTheDocument()
  })

  it('the whole line expands it, and the toggle in it toggles once', () => {
    renderSummary()
    fireEvent.click(bar().querySelector('.earn-stat') as HTMLElement)
    expect(screen.getByRole('button', { name: 'COLLAPSE EARNINGS' })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'COLLAPSE EARNINGS' }))
    fireEvent.click(screen.getByRole('button', { name: 'EXPAND EARNINGS' }))
    expect(screen.getByRole('button', { name: 'COLLAPSE EARNINGS' })).toBeInTheDocument()
  })

  it('the toggle sits outside the line part that may be clipped', () => {
    renderSummary()
    const line = bar().querySelector('.earn-bar-line') as HTMLElement
    expect(line).not.toBeNull()
    expect(line.querySelectorAll('.earn-stat')).toHaveLength(3)
    const toggle = screen.getByRole('button', { name: 'EXPAND EARNINGS' })
    expect(line.contains(toggle)).toBe(false)
    expect(toggle.closest('.tip-anchor')?.parentElement).toBe(bar())
  })

  it('I2: THIS RUN, then the stats line, which drops a stat whole (FLOWN first, then TIME) rather than cut a number', () => {
    renderSummary({ state: { ...emptyState(), run: null }, index: [OLD] })
    const run = bar().querySelector('.earn-bar-run') as HTMLElement
    expect(run).toHaveTextContent(/^THIS RUN$/)
    expect(run.parentElement).toBe(bar())
    // the between-runs text is the part that ellipsizes, and carries the whole line as its title
    const between = bar().querySelector('.earn-bar-between') as HTMLElement
    expect(between.parentElement).toBe(bar())
    expect(between.textContent).toMatch(/^ · LAST RUN · /)
    expect(between).toHaveAttribute('title', `THIS RUN${between.textContent!.replace(' ', ' ')}`)
    const line = bar().querySelector('.earn-bar-line') as HTMLElement
    expect(run.compareDocumentPosition(between) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(between.compareDocumentPosition(line) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    // DOM order is drop order from the end: a stat that does not fit wraps to the hidden second row
    expect([...line.querySelectorAll('.earn-stat > .label')].map((l) => l.textContent)).toEqual(['EARNED', 'TIME', 'FLOWN'])
  })

  it('I2: the line rules: one 56 px row that wraps what does not fit out of sight; THIS RUN never shrinks', () => {
    expect(decls('.earn-bar-line')).toMatchObject({
      display: 'flex',
      'flex-wrap': 'wrap',
      'align-content': 'flex-start',
      height: 'var(--touch)',
      overflow: 'hidden',
      'min-width': '0',
      flex: '0 1 auto'
    })
    expect(decls('.earn-stat')).toMatchObject({ flex: 'none', height: 'var(--touch)' })
    expect(decls('.earn-bar-run').flex).toBe('none')
    // the between text takes only the room left (basis 0) and never more than its own width
    expect(decls('.earn-bar-between')).toMatchObject({ flex: '1 1 0', 'min-width': '0', 'max-width': 'max-content', overflow: 'hidden', 'text-overflow': 'ellipsis' })
    // a panel up to 760 px: each stat stacks its label over its value
    const compact = atBlock('@container (max-width: 760px)')
    expect(decls('.earn-stat', compact)).toMatchObject({ 'flex-direction': 'column', padding: '0 12px' })
    expect(parseFloat(decls('.earn-stat .label', compact)['font-size']!)).toBeLessThanOrEqual(12)
    expect(parseFloat(decls('.earn-stat-value', compact)['font-size']!)).toBeGreaterThanOrEqual(16)
    // no aUEC / Gm unit up to 800 px, so the stacked layout never shows one
    expect(decls('.earn-bar .unit', atBlock('@container (max-width: 800px)')).display).toBe('none')
  })

  it('the collapsed line always shows THIS RUN', () => {
    localStorage.setItem('bca.earnScope', 'all')
    localStorage.setItem(EARN_COLLAPSED_KEY, '1')
    renderSummary({ index: [OLD] })
    expect(bar()).toHaveTextContent('THIS RUN')
    expect(bar()).toHaveTextContent('12,000')
    expect(bar()).not.toHaveTextContent('17,000')
    expect(within(bar()).getByText('12,000')).toHaveClass('paid')
    // expanded, the remembered scope is back
    fireEvent.click(screen.getByRole('button', { name: 'EXPAND EARNINGS' }))
    expect(screen.getByRole('button', { name: 'ALL TIME' })).toHaveAttribute('aria-pressed', 'true')
    expect(within(summary()).getByRole('group', { name: 'EARNED' })).toHaveTextContent('17,000 aUEC')
  })

  it('between runs the line says so', () => {
    const between = { ...emptyState(), run: null }
    const view = renderSummary({ state: between, index: [] })
    expect(bar()).toHaveTextContent('THIS RUN · NO RUN YET')
    view.unmount()
    // whatever scope the expanded view had
    localStorage.setItem('bca.earnScope', 'today')
    renderSummary({ state: between, index: [OLD] })
    expect(bar()).toHaveTextContent('THIS RUN · LAST RUN ·')
    expect(bar()).toHaveTextContent('5,000')
  })

  it('the UNDO after an archive survives a collapse', async () => {
    const onUndo = vi.fn()
    renderSummary({ onArchive: async () => null, undoableArchive: true, onUndo })
    fireEvent.click(screen.getByRole('button', { name: 'EXPAND EARNINGS' }))
    fireEvent.click(screen.getByRole('button', { name: 'ARCHIVE RUN' }))
    fireEvent.click(within(screen.getByRole('alertdialog', { name: 'ARCHIVE RUN' })).getByRole('button', { name: 'ARCHIVE' }))
    await screen.findByText('RUN ARCHIVED')
    fireEvent.click(screen.getByRole('button', { name: 'COLLAPSE EARNINGS' }))
    expect(screen.getByText('RUN ARCHIVED')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'UNDO' }))
    expect(onUndo).toHaveBeenCalledTimes(1)
  })

  describe('the RUN ARCHIVED banner hides itself', () => {
    afterEach(() => vi.useRealTimers())
    const archiveNow = async (onUndo = vi.fn()): Promise<void> => {
      renderSummary({ onArchive: async () => null, undoableArchive: true, onUndo })
      fireEvent.click(screen.getByRole('button', { name: 'EXPAND EARNINGS' }))
      fireEvent.click(screen.getByRole('button', { name: 'ARCHIVE RUN' }))
      await act(async () => {
        fireEvent.click(within(screen.getByRole('alertdialog', { name: 'ARCHIVE RUN' })).getByRole('button', { name: 'ARCHIVE' }))
      })
    }

    it('goes after RUN_ARCHIVED_BANNER_MS, not before', async () => {
      vi.useFakeTimers()
      expect(RUN_ARCHIVED_BANNER_MS).toBe(10_000)
      await archiveNow()
      expect(screen.getByText('RUN ARCHIVED')).toBeInTheDocument()
      act(() => {
        vi.advanceTimersByTime(RUN_ARCHIVED_BANNER_MS - 1)
      })
      expect(screen.getByText('RUN ARCHIVED')).toBeInTheDocument()
      act(() => {
        vi.advanceTimersByTime(1)
      })
      expect(screen.queryByText('RUN ARCHIVED')).toBeNull()
    })

    it('its UNDO before the timeout still calls onUndo', async () => {
      vi.useFakeTimers()
      const onUndo = vi.fn()
      await archiveNow(onUndo)
      act(() => {
        vi.advanceTimersByTime(RUN_ARCHIVED_BANNER_MS - 1)
      })
      fireEvent.click(screen.getByRole('button', { name: 'UNDO' }))
      expect(onUndo).toHaveBeenCalledTimes(1)
    })
  })

  it('T3: a keyboard toggle keeps the focus on the toggle, collapsed and expanded', () => {
    renderSummary()
    const expand = screen.getByRole('button', { name: 'EXPAND EARNINGS' })
    act(() => expand.focus())
    fireEvent.click(expand)
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'COLLAPSE EARNINGS' }))
    fireEvent.click(document.activeElement!)
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'EXPAND EARNINGS' }))
  })

  it('T3: a click on the line elsewhere does not move the focus to the toggle', () => {
    renderSummary()
    fireEvent.click(bar().querySelector('.earn-stat') as HTMLElement)
    expect(screen.getByRole('button', { name: 'COLLAPSE EARNINGS' })).not.toBe(document.activeElement)
  })

  it('works when localStorage throws', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('denied')
    })
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('denied')
    })
    renderSummary()
    fireEvent.click(screen.getByRole('button', { name: 'EXPAND EARNINGS' }))
    expect(screen.getByRole('group', { name: 'EARNINGS SCOPE' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'COLLAPSE EARNINGS' })).toHaveAttribute('aria-expanded', 'true')
  })

  it('card labels explain themselves', () => {
    localStorage.setItem(EARN_COLLAPSED_KEY, '0')
    vi.useFakeTimers()
    renderSummary()
    const label = within(within(summary()).getByRole('group', { name: 'EARNED' })).getByText('EARNED')
    fireEvent.pointerEnter(label, { pointerType: 'mouse' })
    act(() => void vi.advanceTimersByTime(OPEN_DELAY_MS))
    const tip = screen.getByRole('tooltip')
    expect(within(tip).getByText('EARNED')).toBeInTheDocument()
    expect(within(tip).getByText(HELP['earn.earned'].body)).toBeInTheDocument()
  })

  it('the scope buttons, HISTORY, ARCHIVE RUN and the toggle carry their tips', () => {
    localStorage.setItem(EARN_COLLAPSED_KEY, '0')
    renderSummary()
    const helpOf = (name: string): string | null => screen.getByRole('button', { name }).closest('.tip-anchor')?.getAttribute('data-help') ?? null
    expect(helpOf('THIS RUN')).toBe('earn.scope.run')
    expect(helpOf('SINCE BCA OPENED')).toBe('earn.scope.opened')
    expect(helpOf('TODAY')).toBe('earn.scope.today')
    expect(helpOf('ALL TIME')).toBe('earn.scope.all')
    expect(helpOf('HISTORY')).toBe('earn.history')
    expect(helpOf('ARCHIVE RUN')).toBe('earn.archive')
    expect(helpOf('COLLAPSE EARNINGS')).toBe('earn.toggle')
    const cardHelp = (name: string): string | null => within(summary()).getByRole('group', { name }).querySelector('.tip-anchor')?.getAttribute('data-help') ?? null
    expect(['EARNED', 'STILL TO EARN', 'DELIVERED', 'TIME', 'FLOWN'].map(cardHelp)).toEqual(['earn.earned', 'earn.toEarn', 'earn.delivered', 'earn.time', 'earn.flown'])
  })
})
