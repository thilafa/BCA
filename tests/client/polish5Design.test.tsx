import css from '../../src/client/theme.css?raw'
import { describe, expect, it, vi } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import type { StopDoneRow } from '@core/plan/stopDone'
import { TopBand } from '../../src/client/components/TopBand'
import { PathText, pathTailStart } from '../../src/client/components/PathText'
import { RouteHeader } from '../../src/client/components/route/RouteHeader'
import { StopDonePanel } from '../../src/client/components/route/StopDonePanel'
import { StartRow } from '../../src/client/components/route/StartRow'
import { ConflictList } from '../../src/client/components/manifest/ConflictList'
import { FinishedContracts } from '../../src/client/components/manifest/FinishedContracts'
import { contract, LOCATIONS, planView } from './bcaFixtures'

// Polish 5 design pass (.superpowers/sdd/polish-5-design-audit.md). jsdom does no layout: these pin the rules and
// the structure behind each fix; the controller checks the result in a real browser at 1280×800 and 800×1280.

const noComments = css.replace(/\/\*[\s\S]*?\*\//g, '')
/** the CSS outside every @media / @container block */
const topLevel = noComments.replace(/@(?:media|container)[^{]*\{(?:[^{}]*\{[^}]*\})*\s*\}/g, '')

/** the declarations of every top-level rule whose selector list includes exactly `selector`, merged in order */
function decls(selector: string, source = topLevel): Record<string, string> {
  const out: Record<string, string> = {}
  const re = /([^{}]+)\{([^}]*)\}/g
  for (let m = re.exec(source); m; m = re.exec(source)) {
    if (!m[1]!.split(',').some((s) => s.trim() === selector)) continue
    for (const decl of m[2]!.split(';')) {
      const [prop, ...value] = decl.split(':')
      if (prop && value.length > 0) out[prop.trim()] = value.join(':').trim()
    }
  }
  return out
}

/** the body of the at-rule block that starts with `head` (brace-matched) */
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

const locations = new Map(LOCATIONS.map((l) => [l.id, l]))

describe('P1: the top band shares one control height', () => {
  it('declares one control-height token, never under the touch size', () => {
    expect(decls(':root')['--control-h']).toBe('var(--touch)')
  })

  it('gives every top-band control and status chip that height, so their labels share one baseline', () => {
    expect(decls('.top-band button').height).toBe('var(--control-h)')
    expect(decls('.top-band .chip').height).toBe('var(--control-h)')
    // the short-viewport band is no shorter than its controls
    expect(decls('.top-band', atBlock('@media (max-height: 820px)'))['min-height']).toBe('var(--control-h)')
  })

  it('ellipsizes the ship and LOG chip text inside the chip (full text in the title), never scrolling it', () => {
    render(<TopBand active="route" log={{ connected: false, path: null, error: 'Game.log not found' }} ship="Crusader C2 Hercules Starlifter" />)
    const ship = screen.getByTestId('ship-chip')
    expect(ship).toHaveAttribute('title', 'Crusader C2 Hercules Starlifter')
    expect(ship.querySelector('.ellipsis')).toHaveTextContent('Crusader C2 Hercules Starlifter')
    const log = screen.getByTestId('log-chip')
    expect(log).toHaveAttribute('title', 'LOG · Game.log not found')
    expect(log.querySelector('.ellipsis')).toHaveTextContent('LOG · Game.log not found')
    expect(decls('.ellipsis')).toMatchObject({ 'min-width': '0', overflow: 'hidden', 'white-space': 'nowrap', 'text-overflow': 'ellipsis' })
  })
})

describe('P1: STOP DONE centres its label', () => {
  const row: StopDoneRow = {
    key: 'pick:M:0~p0', side: 'pick', objectiveId: 'M:0', legId: 'M:0~p0', contractId: 'M', title: 'MULTI-1', commodity: 'Gold',
    planned: 16, boxes: [16], estimated: false, initial: 16, legAmount: false, max: 16, maxText: '', sizes: [16, 8, 4, 2, 1]
  }

  it('the header button and the STOP DONE panel share no class (the panel styles made the button a padded grid)', () => {
    render(<RouteHeader plan={planView()} locationById={locations} manual={false} busy={false} emptyText="" onStopDone={vi.fn()} onAuto={vi.fn()} onManual={vi.fn()} />)
    const button = screen.getByRole('button', { name: 'STOP DONE' })
    render(<StopDonePanel place="Port Tressler" rows={[row]} busy={false} onConfirm={vi.fn()} onCancel={vi.fn()} />)
    const panel = screen.getByRole('dialog', { name: 'STOP DONE' })
    expect(panel).toHaveClass('stop-done-panel')
    const shared = [...button.classList].filter((c) => panel.classList.contains(c))
    expect(shared).toEqual([])
  })

  it('the button rule centres the label in the control height and lays out nothing else', () => {
    const button = decls('.stop-done')
    expect(button).toMatchObject({ display: 'inline-flex', 'align-items': 'center', 'justify-content': 'center', height: 'var(--control-h)' })
    for (const prop of ['padding', 'gap', 'border', 'max-height', 'overflow-y']) expect(button[prop], prop).toBeUndefined()
    expect(decls('.stop-done-panel')).toMatchObject({ display: 'grid', border: '1px solid var(--cyan)' })
  })
})

describe('P2: no text cut mid-word or pushing its container wide', () => {
  it('single-column grids holding one-line text use a minmax(0, 1fr) track (an auto track grows to the unwrapped text)', () => {
    for (const sel of ['.start-row', '.picker-list', '.group-text']) expect(decls(sel)['grid-template-columns'], sel).toBe('minmax(0, 1fr)')
  })

  it('the START row line carries its full text as a title and keeps its button whole', () => {
    render(<StartRow current="tressler" locations={LOCATIONS} onChange={async () => true} set={{ origin: 'user', at: '2026-11-26T10:00:00.000Z' }} />)
    const row = within(screen.getByRole('region', { name: 'START' }))
    // on the place, not on the line: the START tip's anchor sits in the line, and a native title there showed too
    expect(row.getByTitle('START · Port Tressler · SET BY YOU')).toHaveClass('start-place')
    expect(row.getByText('START').closest('[title]')).toBeNull()
    expect(decls('.start-row-line > button').flex).toBe('none')
  })

  it('M2: the clipped START line and MAX BOX line leave room under the text for a tip underline, at the same size', () => {
    // .has-tip draws its dotted underline 4 px under the baseline: about 5 px with its thickness, past a 14 px
    // label's descent (about 3 px), so an overflow: hidden line clipped it. 4 px more of padding box, given back
    // by the margin, keeps the line's box and the row's height as they were.
    for (const sel of ['.start-row-line .label', '.ship-meta']) {
      expect(decls(sel).overflow, sel).toBe('hidden')
      expect(decls(sel)['padding-bottom'], sel).toBe('4px')
      expect(decls(sel)['margin-bottom'], sel).toBe('-4px')
    }
    expect(decls('.has-tip')['text-underline-offset']).toBe('4px')
  })

  it('NOT SET carries the line as its title too', () => {
    render(<StartRow current={null} locations={LOCATIONS} onChange={async () => true} />)
    expect(within(screen.getByRole('region', { name: 'START' })).getByTitle('START · NOT SET')).toHaveTextContent('NOT SET')
  })

  it('the NEXT STOP name, FROM line and chips carry their full text as a title', () => {
    render(
      <RouteHeader
        plan={planView()}
        locationById={locations}
        manual={false}
        busy={false}
        emptyText=""
        onStopDone={vi.fn()}
        onAuto={vi.fn()}
        onManual={vi.fn()}
        start={{ name: 'Everus Harbor', set: { origin: 'user', at: '2026-11-26T10:00:00.000Z' } }}
      />
    )
    const header = document.querySelector('.route-header')!
    expect(header.querySelector('.next-name')).toHaveAttribute('title')
    expect(header.querySelector('.next-from')).toHaveAttribute('title', 'FROM EVERUS HARBOR · SET BY YOU')
    expect(header.querySelector('.chip-pick')?.getAttribute('title')).toMatch(/^PICK \d+ \(\d+ SCU\)$/)
  })

  it('the earnings cards are equal grid columns: five fit one row of the PC Manifest (~810 px)', () => {
    const cards = decls('.earn-cards')
    expect(cards.display).toBe('grid')
    const min = /repeat\(auto-fit, minmax\((\d+)px, 1fr\)\)/.exec(cards['grid-template-columns']!)
    expect(min).not.toBeNull()
    expect(5 * Number(min![1]) + 4 * parseFloat(cards.gap!)).toBeLessThanOrEqual(810)
  })

  it('a finished contract title ellipsizes on one line with the title as its tooltip', () => {
    const c = contract({ id: 'F', title: 'A Very Long Finished Contract Title That Overflows The Row', status: 'completed', endedAt: '2026-11-26T12:00:00.000Z' })
    render(<FinishedContracts contracts={[c]} onOpen={vi.fn()} onRestore={vi.fn()} onRemove={vi.fn()} />)
    const title = screen.getByTitle('A Very Long Finished Contract Title That Overflows The Row')
    expect(title).toHaveClass('ellipsis', 'finished-title')
    expect(decls('.finished-row')['grid-template-columns']).toBe('minmax(0, 1fr) auto auto')
  })

  it('a reward in a conflict reads like every aUEC amount (thousands separators)', () => {
    const c = contract({ conflicts: [{ path: 'reward', current: 210000, incoming: 1500, origin: 'reader', at: 'x' }] })
    render(<ConflictList contract={c} locations={locations} disabled={false} onResolve={vi.fn()} />)
    expect(screen.getByText('MINE 210,000 · READER 1,500')).toBeInTheDocument()
  })
})

describe('P2: Settings paths on one line, as written', () => {
  it('keeps the last two segments whole and ellipsizes the middle; the full path is the title', () => {
    const path = 'C:\\Program Files\\Roberts Space Industries\\StarCitizen\\LIVE\\Game.log'
    expect(path.slice(pathTailStart(path))).toBe('\\LIVE\\Game.log')
    const { container } = render(<PathText path={path} />)
    const text = container.querySelector('.path-text')!
    expect(text).toHaveAttribute('title', path)
    expect(text).toHaveTextContent(path)
    expect(text.querySelector('.path-head')).toHaveTextContent('C:\\Program Files\\Roberts Space Industries\\StarCitizen')
    expect(text.querySelector('.path-tail')).toHaveTextContent('\\LIVE\\Game.log')
  })

  it('a path keeps its case, stays on one line, and only its head ellipsizes', () => {
    expect(decls('.path-text')).toMatchObject({ 'white-space': 'nowrap', 'text-transform': 'none', 'min-width': '0' })
    expect(decls('.path-head')).toMatchObject({ 'min-width': '0', overflow: 'hidden', 'text-overflow': 'ellipsis' })
    expect(decls('.path-tail').flex).toBe('none')
  })

  it('a settings row gives its field the room and its buttons one line (USE PATH, CLEAR)', () => {
    expect(decls('.settings-row > .field-input')).toMatchObject({ flex: '1 1 auto', 'min-width': '0' })
    expect(decls('.settings-row > button')).toMatchObject({ flex: 'none', 'white-space': 'nowrap' })
  })
})

describe('P2: the Route screen on the portrait tablet', () => {
  it('gives the map about a third of the viewport and the list the rest; the stop takes the header width', () => {
    const portrait = atBlock('@media (max-width: 899px)')
    const rows = decls('.route-body', portrait)['grid-template-rows']!
    const vh = /minmax\(\d+px, (\d+)vh\)/.exec(rows)
    expect(vh).not.toBeNull()
    expect(Number(vh![1])).toBeLessThanOrEqual(34)
    expect(rows).toMatch(/minmax\(0, 1fr\)$/)
    expect(decls('.next-stop', portrait)['flex-basis']).toBe('100%')
  })
})

describe('P3: shared tokens and states', () => {
  it('one panel gap for every screen (the route screen closes it up when short)', () => {
    expect(decls(':root')['--gap-panel']).toBe('16px')
    for (const sel of ['.manifest', '.route-screen', '.route-body', '.route-side', '.hold-screen', '.hold-body', '.hold-side', '.settings', '.settings-col', '.contract-cards']) {
      expect(decls(sel).gap, sel).toBe('var(--gap-panel)')
    }
    expect(decls('.route-screen', atBlock('@media (max-height: 820px)'))['--gap-panel']).toBe('8px')
  })

  it('no literal 56 px outside the touch token', () => {
    expect(noComments.match(/\b56px/g)).toEqual(['56px'])
  })

  it('a narrow contract card re-lays its rows (place | SCU, commodity | progress), never overlapping them', () => {
    expect(decls('.contract-cards')['container-type']).toBe('inline-size')
    const narrow = atBlock('@container (max-width: 640px)')
    expect(decls('.contract-row', narrow)['grid-template-columns']).toBe('minmax(0, 1fr) auto')
    expect(decls('.contract-row', narrow)['grid-template-areas']).toMatch(/'place scu'\s+'commodity progress'/)
    expect(decls('.cr-place')).toMatchObject({ display: 'flex', 'min-width': '0' })
  })

  it("a hold-load segment too narrow for its number shows the colour alone (no digits spilling into the next)", () => {
    expect(decls('.load-seg')).toMatchObject({ overflow: 'hidden', 'container-type': 'inline-size' })
    expect(decls('.load-seg-text', atBlock('@container (max-width: 40px)')).visibility).toBe('hidden')
  })

  it('fields show the same cyan focus ring as buttons', () => {
    expect(decls('button:focus-visible').outline).toBe('2px solid var(--cyan)')
    for (const sel of ['input:focus-visible', 'select:focus-visible', 'textarea:focus-visible']) expect(decls(sel).outline, sel).toBe('2px solid var(--cyan)')
  })
})

describe('fix round 1: the tablet (800×1280)', () => {
  const portrait = atBlock('@media (max-width: 899px)')

  it('top band: one line per chip, the ship name keeps ~120 px (100 below 900 px), and no UPDATE READY chip below 900 px', () => {
    expect(decls('.top-band .chip')['white-space']).toBe('nowrap')
    expect(parseFloat(decls('.top-band .chip-ship')['min-width']!)).toBeGreaterThanOrEqual(120)
    // only the LOG chip keeps its size; the update chip gives way with the others
    expect(decls('.top-band .chip-log.ok').flex).toBe('none')
    expect(decls('.top-band .chip.ok')).toEqual({})
    expect(decls('.top-band .chip-update', portrait).display).toBe('none')
    // a status dot never gives way, and the LOG chip keeps room for it (first-run guide fix round 1)
    expect(decls('.top-band .chip .dot').flex).toBe('none')
    expect(decls('.top-band .chip-log')['min-width']).toBe('44px')
    // below 900 px too a connected LOG chip never shrinks: a 0.01 share still cost it a fraction of a pixel and the
    // ellipsis whenever the band was short at all (flight slice 2)
    expect(decls('.top-band .chip-log.ok', portrait).flex).toBeUndefined()
    // 800 px holds with the guide's "?" and the FLIGHT tab (measured in the flight preview at 800 px, 2026-12-05):
    // wordmark 48, the five tabs at 15 px / 0.04em and 4 px a side ~319 (HOLD held at 56), SCAN and the ship at
    // their minimums, full screen 56, "?" 56, a full LOG chip ~76 (12 + 1 + dot 10 + 8 + LOG ~32 + 1 + 12), five
    // band gaps of 6, the chips' gap of 6 and the band's 2 x 10 padding. The TLM chip is not there below 900 px:
    // GAME TELEMETRY is a PC-only setting and Settings › FLIGHT says its state in words (flight slice 2)
    expect(decls('.tab', portrait).padding).toBe('0 4px')
    expect(decls('.tab', portrait)['font-size']).toBe('15px')
    expect(decls('.tab', portrait)['letter-spacing']).toBe('0.04em')
    expect(decls('.top-band', portrait).gap).toBe('6px')
    expect(decls('.top-band .chip-tlm', portrait).display).toBe('none')
    const scan = parseFloat(decls('.top-band .scan-btn', portrait)['min-width']!)
    const ship = parseFloat(decls('.top-band .chip-ship', portrait)['min-width']!)
    expect(48 + 319 + scan + 56 + 56 + 76 + ship + 5 * 6 + 6 + 2 * 10).toBeLessThanOrEqual(800)
  })

  it('Manifest: one column, HOLD LOAD and ROUTE AHEAD side by side on top, the earnings cards 3 + 2', () => {
    expect(decls('.manifest', portrait)['grid-template-columns']).toBe('minmax(0, 1fr)')
    expect(decls('.manifest-side', portrait)).toMatchObject({ order: '-1', display: 'grid', 'grid-template-columns': 'repeat(2, minmax(0, 1fr))' })
    // more specific than the base .earn-cards rule, which comes later in the file
    expect(decls('.earn-summary .earn-cards', portrait)['grid-template-columns']).toBe('repeat(3, minmax(0, 1fr))')
  })

  it('Route: the totals and STOP DONE, AUTO-ORDER and MANUAL share the row under the stop', () => {
    expect(decls('.stop-done', portrait)).toMatchObject({ 'min-width': '128px' })
    // the help tip's anchor wraps STOP DONE, so the push to the right sits on the anchor
    expect(decls('.tip-anchor:has(> .stop-done)', portrait)).toMatchObject({ 'margin-left': 'auto' })
    expect(decls('.total-value', portrait)['font-size']).toBe('20px')
    expect(decls('.route-header', atBlock('@media (max-width: 899px) and (min-height: 821px)'))).toMatchObject({ gap: '10px 16px', padding: '10px 16px' })
  })
})

describe('fix round 2', () => {
  const portrait = atBlock('@media (max-width: 899px)')

  it('a short narrow window (800×700) gets the two-row header too, with the short type', () => {
    // the short block sets the one-row header; the narrow block comes after it in the file and wraps it again
    expect(decls('.route-header', atBlock('@media (max-height: 820px)'))['flex-wrap']).toBe('nowrap')
    expect(noComments.indexOf('@media (max-width: 899px) {')).toBeGreaterThan(noComments.indexOf('@media (max-height: 820px) {'))
    expect(decls('.route-header', portrait)['flex-wrap']).toBe('wrap')
    expect(decls('.next-stop', portrait)['flex-basis']).toBe('100%')
    // the large name and roomy header only where the height allows; short keeps its 28 px name
    expect(decls('.next-name', portrait)['font-size']).toBeUndefined()
    expect(decls('.next-name', atBlock('@media (max-width: 899px) and (min-height: 821px)'))['font-size']).toBe('36px')
    expect(decls('.next-name', atBlock('@media (max-height: 820px)'))['font-size']).toBe('28px')
    expect(decls('.route-header', atBlock('@media (max-width: 899px) and (max-height: 820px)'))['row-gap']).toBe('4px')
  })

  it('Manifest below 900 px: a lone side panel (no ship, no HOLD LOAD) spans both columns', () => {
    expect(decls('.manifest-side > :only-child', portrait)['grid-column']).toBe('1 / -1')
  })
})
