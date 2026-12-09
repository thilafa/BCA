// The CARGO strip and + CONTRACT (spec §6, §7a, Task 4): the key, CARGO › VIEW, the next stop with its pick/drop
// summary, MANIFEST / ROUTE / HOLD, and + CONTRACT, whose chooser replaces the top band's SCAN.
import navCss from '../../src/client/nav/nav.css?raw'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { App } from '../../src/client/App'
import { useBca } from '../../src/client/BcaProvider'
import { CargoStrip } from '../../src/client/nav/CargoStrip'
import { bcaApi, goTo, line, planView, startAt } from './bcaFixtures'

vi.mock('../../src/client/BcaProvider', () => ({
  useBca: vi.fn(),
  BcaProvider: ({ children }: { children: React.ReactNode }) => children
}))
vi.mock('../../src/client/components/hold/LazyHoldCanvas', () => ({ LazyHoldCanvas: () => <div data-testid="hold-canvas" /> }))

const stop = (locationId: string, over: Partial<ReturnType<typeof planView>['stops'][number]> = {}) => ({
  locationId, picks: [], drops: [], loadAfter: 0, loadRange: { min: 0, max: 0 }, mayNotFit: false, loadPct: 0, hasElevator: true, legGm: 1, flags: [], ...over
})

/** the next stop, Port Tressler, picks two lines (192 SCU) and drops one (64 SCU) */
const PLAN = planView({
  stops: [
    stop('tressler', { picks: [line({ scu: 128 }), line({ objectiveId: 'C1:1', scu: 64 })], drops: [line({ scu: 64 })] }),
    stop('seraphim', { drops: [line()] })
  ]
})

const strip = (): HTMLElement => screen.getByTestId('view-label').parentElement!

beforeEach(() => {
  vi.mocked(useBca).mockReset()
  vi.mocked(useBca).mockReturnValue(bcaApi({ plan: PLAN }))
})

describe('the CARGO strip', () => {
  it('shows CARGO › VIEW, the next stop and its pick/drop summary as the Route header computes them', () => {
    render(<CargoStrip view="cargo/route" onGo={() => {}} onAddContract={() => {}} />)
    expect(screen.getByTestId('view-label')).toHaveTextContent('CARGO › ROUTE')
    expect(strip()).toHaveTextContent('NEXT STOP')
    expect(strip()).toHaveTextContent('Port Tressler')
    expect(strip()).toHaveTextContent('PICK 2 (192 SCU) · DROP 1 (64 SCU)')
  })

  it('shows no stop name nor summary when the plan has no next stop', () => {
    vi.mocked(useBca).mockReturnValue(bcaApi({ plan: planView({ stops: [] }) }))
    render(<CargoStrip view="cargo/hold" onGo={() => {}} onAddContract={() => {}} />)
    expect(strip()).toHaveTextContent('NEXT STOP')
    expect(strip()).not.toHaveTextContent('PICK')
  })

  it('MANIFEST / ROUTE / HOLD: the current view is pressed and a press goes to that view', () => {
    const onGo = vi.fn()
    render(<CargoStrip view="cargo/route" onGo={onGo} onAddContract={() => {}} />)
    const views = screen.getByRole('navigation', { name: 'Cargo views' })
    expect(within(views).getByRole('button', { name: 'ROUTE' })).toHaveAttribute('aria-pressed', 'true')
    expect(within(views).getByRole('button', { name: 'MANIFEST' })).toHaveAttribute('aria-pressed', 'false')
    fireEvent.click(within(views).getByRole('button', { name: 'HOLD' }))
    expect(onGo).toHaveBeenCalledWith('cargo/hold')
  })

  it('the segmented control switches the shell between the CARGO views', async () => {
    startAt('cargo/manifest')
    render(<App />)
    fireEvent.click(within(screen.getByRole('navigation', { name: 'Cargo views' })).getByRole('button', { name: 'ROUTE' }))
    expect(screen.getByTestId('view-label')).toHaveTextContent('CARGO › ROUTE')
    fireEvent.click(within(screen.getByRole('navigation', { name: 'Cargo views' })).getByRole('button', { name: 'HOLD' }))
    expect(screen.getByTestId('view-label')).toHaveTextContent('CARGO › HOLD')
  })
})

describe('+ CONTRACT', () => {
  it('opens a chooser; CAPTURE SCREEN reads the game screen once, shows READING… meanwhile and closes when done', async () => {
    let finish: (ack: { ok: boolean }) => void = () => {}
    const api = bcaApi({ plan: PLAN, readNow: vi.fn(() => new Promise<{ ok: boolean }>((r) => (finish = r))) })
    vi.mocked(useBca).mockReturnValue(api)
    startAt('cargo/route')
    render(<App />)
    fireEvent.click(within(strip()).getByRole('button', { name: '+ CONTRACT' }))
    const chooser = screen.getByRole('dialog', { name: 'Add a contract' })
    expect(chooser).toHaveAttribute('aria-modal', 'true')
    fireEvent.click(within(chooser).getByRole('button', { name: 'CAPTURE SCREEN' }))
    expect(api.readNow).toHaveBeenCalledTimes(1)
    expect(within(chooser).getByRole('button', { name: 'READING…' })).toBeDisabled()
    finish({ ok: true })
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Add a contract' })).toBeNull())
    expect(api.readNow).toHaveBeenCalledTimes(1)
  })

  it('ENTER BY HAND opens the NEW CONTRACT form in place of the chooser', () => {
    startAt('cargo/hold')
    render(<App />)
    fireEvent.click(within(strip()).getByRole('button', { name: '+ CONTRACT' }))
    fireEvent.click(screen.getByRole('button', { name: 'ENTER BY HAND' }))
    expect(screen.getByRole('dialog', { name: 'New contract' })).toBeInTheDocument()
    expect(screen.queryByRole('dialog', { name: 'Add a contract' })).toBeNull()
  })

  it("the Manifest's own + CONTRACT opens the same chooser", () => {
    startAt('cargo/manifest')
    render(<App />)
    fireEvent.click(within(screen.getByRole('main')).getByRole('button', { name: '+ CONTRACT' }))
    expect(screen.getByRole('dialog', { name: 'Add a contract' })).toBeInTheDocument()
    expect(screen.queryByRole('dialog', { name: 'New contract' })).toBeNull()
  })

  it('Esc and CLOSE close the chooser; Esc does not open the BCA menu over it', () => {
    startAt('cargo/route')
    render(<App />)
    fireEvent.click(within(strip()).getByRole('button', { name: '+ CONTRACT' }))
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('dialog', { name: 'Add a contract' })).toBeNull()
    expect(screen.queryByRole('dialog', { name: 'BCA menu' })).toBeNull()
    fireEvent.click(within(strip()).getByRole('button', { name: '+ CONTRACT' }))
    fireEvent.click(screen.getByRole('button', { name: 'Close' }))
    expect(screen.queryByRole('dialog', { name: 'Add a contract' })).toBeNull()
  })

  it('takes the focus on open, keeps Tab inside, and gives it back to + CONTRACT on close (M1)', () => {
    startAt('cargo/route')
    render(<App />)
    const add = within(strip()).getByRole('button', { name: '+ CONTRACT' })
    add.focus()
    fireEvent.click(add)
    const chooser = screen.getByRole('dialog', { name: 'Add a contract' })
    const close = within(chooser).getByRole('button', { name: 'Close' })
    const capture = within(chooser).getByRole('button', { name: 'CAPTURE SCREEN' })
    const byHand = within(chooser).getByRole('button', { name: 'ENTER BY HAND' })
    expect(document.activeElement).toBe(capture)
    // Tab past the last choice wraps to the first control, Shift+Tab before the first wraps to the last
    byHand.focus()
    fireEvent.keyDown(byHand, { key: 'Tab' })
    expect(document.activeElement).toBe(close)
    fireEvent.keyDown(close, { key: 'Tab', shiftKey: true })
    expect(document.activeElement).toBe(byHand)
    // Tab between the inner controls is left to the browser (not prevented)
    capture.focus()
    expect(fireEvent.keyDown(capture, { key: 'Tab' })).toBe(true)
    // Esc closes and the focus returns to the button that opened it
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('dialog', { name: 'Add a contract' })).toBeNull()
    expect(document.activeElement).toBe(within(strip()).getByRole('button', { name: '+ CONTRACT' }))
    // and after ×, from the Manifest's own + CONTRACT
    goTo('MANIFEST')
    const own = within(screen.getByRole('main')).getByRole('button', { name: '+ CONTRACT' })
    own.focus()
    fireEvent.click(own)
    fireEvent.click(within(screen.getByRole('dialog', { name: 'Add a contract' })).getByRole('button', { name: 'Close' }))
    expect(document.activeElement).toBe(within(screen.getByRole('main')).getByRole('button', { name: '+ CONTRACT' }))
  })

  it('with CAPTURE SCREEN off (the PC unreachable) the focus goes to the first control that can take it', () => {
    vi.mocked(useBca).mockReturnValue(bcaApi({ plan: PLAN, connected: false }))
    startAt('cargo/route')
    render(<App />)
    fireEvent.click(within(strip()).getByRole('button', { name: '+ CONTRACT' }))
    const chooser = screen.getByRole('dialog', { name: 'Add a contract' })
    expect(within(chooser).getByRole('button', { name: 'CAPTURE SCREEN' })).toBeDisabled()
    expect(chooser.contains(document.activeElement)).toBe(true)
  })

  it('there is no SCAN button on any CARGO view', () => {
    startAt('cargo/manifest')
    render(<App />)
    for (const v of ['MANIFEST', 'ROUTE', 'HOLD']) {
      goTo(v)
      expect(screen.queryByRole('button', { name: 'SCAN' })).toBeNull()
      expect(within(strip()).getByRole('button', { name: '+ CONTRACT' })).toBeInTheDocument()
    }
  })
})

describe('the narrow CARGO strip (CSS)', () => {
  // CRLF checkouts (CI, autocrlf): selectors below are written with \n
  const noComments = navCss.replace(/\r\n/g, '\n').replace(/\/\*[\s\S]*?\*\//g, '')
  /** the declarations of the first top-level rule for exactly `selector` */
  const rule = (selector: string): string => {
    const at = noComments.search(new RegExp(`(^|\\})\\s*${selector.replace(/\./g, '\\.')}\\s*\\{`))
    if (at < 0) return ''
    const open = noComments.indexOf('{', at + 1)
    return noComments.slice(open + 1, noComments.indexOf('}', open))
  }

  it('never cuts the stop name to a few letters: it keeps 8ch, and the whole next stop drops below 880 px', () => {
    // measured in the preview: at 8ch, CARGO › MANIFEST overflows the strip by ~40 px at 800 px wide, fits from ~840
    expect(rule('.cargo-nav-name')).toMatch(/min-width:\s*8ch/)
    const narrow = /@media \(max-width: (\d+)px\) \{([^@]*)\}\s*\}/.exec(noComments)
    expect(narrow).not.toBeNull()
    expect(Number(narrow![1])).toBeGreaterThanOrEqual(880)
    for (const sel of ['.cargo-nav-next', '.cargo-nav-name', '.cargo-nav-moves']) expect(narrow![2]).toContain(sel)
  })

  it("lets the views' 56 px hit areas out of the strip up and down (still cut sideways), stacked above the screen", () => {
    const strip = rule('.view-strip')
    // measured in the packaged build: `overflow: hidden` clipped the 57 px areas to the 42 px inside the strip
    expect(strip).not.toMatch(/(^|[\s;])overflow:\s*hidden/)
    expect(strip).toMatch(/overflow-x:\s*clip/)
    expect(strip).toMatch(/overflow-y:\s*visible/)
    expect(strip).toMatch(/position:\s*relative/)
    expect(strip).toMatch(/z-index:\s*[1-9]/)
    const area = rule('.cargo-nav .cargo-nav-views button::before,\n.cargo-nav .cargo-nav-add::before')
    const top = Number(/inset:\s*-(\d+)px/.exec(area)?.[1])
    // the buttons draw ~27 px: 2 x 15 more is 57
    expect(27 + 2 * top).toBeGreaterThanOrEqual(56)
  })

  it('the menu: the ship chip and the views have a hit area of 56 px or more, never reaching a neighbour', () => {
    const inset = (sel: string): number => Number(/inset:\s*-(\d+)px/.exec(rule(sel))?.[1])
    const ship = inset('.bca-menu .chip-ship::after')
    expect(28 + 2 * ship).toBeGreaterThanOrEqual(56)
    // the room above and below the chips: the head's 6 px margin / HOME, the drawer's 6 px gap, the row's margins
    const chips = rule('.bca-menu-chips')
    expect(6 + 6 + Number(/margin-top:\s*(\d+)px/.exec(chips)?.[1])).toBeGreaterThanOrEqual(ship)
    expect(6 + Number(/margin-bottom:\s*(\d+)px/.exec(chips)?.[1])).toBeGreaterThanOrEqual(ship)
    const item = inset('.bca-menu-item::after')
    expect(40 + 2 * item).toBeGreaterThanOrEqual(56)
    // two views: the module's 6 px gap plus the margin between them holds both areas
    const between = /\.bca-menu-item \+ \.bca-menu-item\s*\{[^}]*margin-top:\s*(\d+)px/.exec(noComments)
    expect(6 + Number(between?.[1])).toBeGreaterThanOrEqual(2 * item)
  })
})
