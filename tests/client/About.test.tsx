import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import type { UpdateStatus } from '@shared/protocol'
import { AboutSection } from '../../src/client/components/AboutSection'
import css from '../../src/client/theme.css?raw'

const NOTICE = 'BCA is an unofficial Star Citizen community tool, not endorsed by or affiliated with Cloud Imperium Games or Roberts Space Industries.'
const update = (state: UpdateStatus['state'], over: Partial<UpdateStatus> = {}): UpdateStatus => ({ state, version: null, error: null, ...over })

const fetchMock = vi.fn()
beforeEach(() => {
  fetchMock.mockReset()
  vi.stubGlobal('fetch', fetchMock)
})
afterEach(() => vi.unstubAllGlobals())

const about = (): HTMLElement => screen.getByRole('region', { name: 'ABOUT' })

describe('AboutSection', () => {
  it('shows the product, version, license, repository and the unofficial notice verbatim', () => {
    render(<AboutSection appVersion="0.1.0" update={update('none')} />)
    expect(about()).toHaveTextContent('BCA — Beskar Companion App')
    expect(about()).toHaveTextContent('VERSION 0.1.0')
    expect(about()).toHaveTextContent('MIT LICENSE')
    expect(about()).toHaveTextContent('github.com/thilafa/BCA')
    expect(within(about()).queryByRole('link')).toBeNull()
    expect(within(about()).getByText(NOTICE)).toBeInTheDocument()
  })

  it('shows a dash while the version is not known yet', () => {
    render(<AboutSection appVersion={null} update={null} />)
    expect(about()).toHaveTextContent('VERSION —')
  })

  it.each([
    [update('disabled'), 'NO UPDATE CHANNEL'],
    [update('none'), 'UP TO DATE'],
    [update('checking'), 'CHECKING FOR UPDATES'],
    [update('downloading', { version: '0.2.0' }), 'UPDATE 0.2.0 DOWNLOADING'],
    [update('ready', { version: '0.2.0' }), 'UPDATE READY'],
    [update('unavailable'), 'UPDATES UNAVAILABLE'],
    [update('unavailable', { error: 'UPDATES UNAVAILABLE (OFFLINE)' }), 'UPDATES UNAVAILABLE (OFFLINE)']
  ])('words the update state %j as %s', (u, words) => {
    render(<AboutSection appVersion="0.1.0" update={u} />)
    expect(about()).toHaveTextContent(words)
  })

  it('the notices button is a 56 px cyan action and opens a panel with the fetched text', async () => {
    fetchMock.mockResolvedValue({ ok: true, text: async () => 'THE NOTICES\nreact@19 — MIT' })
    render(<AboutSection appVersion="0.1.0" update={update('none')} />)
    const button = within(about()).getByRole('button', { name: 'THIRD-PARTY NOTICES' })
    expect(button).toHaveClass('touch-target', 'primary')
    expect(screen.queryByRole('dialog')).toBeNull()
    fireEvent.click(button)
    expect(screen.getByRole('dialog', { name: 'THIRD-PARTY NOTICES' })).toHaveTextContent('LOADING NOTICES…')
    const text = await screen.findByText(/THE NOTICES/)
    expect(text).toHaveTextContent('react@19 — MIT')
    expect(fetchMock).toHaveBeenCalledWith('/notices', expect.objectContaining({ credentials: 'same-origin' }))
  })

  it('says NOTICES UNAVAILABLE when the request fails or answers an error', async () => {
    fetchMock.mockRejectedValueOnce(new Error('offline'))
    const { unmount } = render(<AboutSection appVersion="0.1.0" update={update('none')} />)
    fireEvent.click(screen.getByRole('button', { name: 'THIRD-PARTY NOTICES' }))
    expect(await screen.findByText('NOTICES UNAVAILABLE')).toBeInTheDocument()
    unmount()

    fetchMock.mockResolvedValueOnce({ ok: false, text: async () => 'Unauthorized' })
    render(<AboutSection appVersion="0.1.0" update={update('none')} />)
    fireEvent.click(screen.getByRole('button', { name: 'THIRD-PARTY NOTICES' }))
    expect(await screen.findByText('NOTICES UNAVAILABLE')).toBeInTheDocument()
    expect(screen.queryByText('Unauthorized')).toBeNull()
  })

  it('CLOSE and Escape close the panel; opening it again fetches again', async () => {
    fetchMock.mockResolvedValue({ ok: true, text: async () => 'TEXT' })
    render(<AboutSection appVersion="0.1.0" update={update('none')} />)
    const open = () => fireEvent.click(screen.getByRole('button', { name: 'THIRD-PARTY NOTICES' }))
    open()
    await screen.findByText('TEXT')
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'CLOSE' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    open()
    await screen.findByText('TEXT')
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('holds the focus while open (Tab wraps on CLOSE) and gives it back to NOTICES on close', async () => {
    fetchMock.mockResolvedValue({ ok: true, text: async () => 'TEXT' })
    render(<AboutSection appVersion="0.1.0" update={update('none')} />)
    const opener = screen.getByRole('button', { name: 'THIRD-PARTY NOTICES' })
    opener.focus()
    fireEvent.click(opener)
    const close = within(screen.getByRole('dialog')).getByRole('button', { name: 'CLOSE' })
    expect(close).toHaveFocus()
    // CLOSE is the dialog's only control: Tab and Shift+Tab stay on it
    expect(fireEvent.keyDown(close, { key: 'Tab' })).toBe(false)
    expect(fireEvent.keyDown(close, { key: 'Tab', shiftKey: true })).toBe(false)
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(opener).toHaveFocus()
    await act(async () => {})
  })
})

describe('CHECK FOR UPDATES', () => {
  const button = (): HTMLElement => within(about()).getByRole('button', { name: 'CHECK FOR UPDATES' })
  const words = (): HTMLElement => screen.getByTestId('update-words')

  it('is a 56 px button beside the status line, enabled on this PC while up to date or unavailable', () => {
    const onCheckUpdate = vi.fn(async () => ({ ok: true }))
    const { rerender } = render(<AboutSection appVersion="0.1.0" update={update('none')} onCheckUpdate={onCheckUpdate} />)
    expect(button()).toHaveClass('touch-target')
    expect(button().parentElement).toBe(words().parentElement)
    expect(button()).toBeEnabled()
    expect(about()).not.toHaveTextContent('CHANGE ON THE PC')
    rerender(<AboutSection appVersion="0.1.0" update={update('unavailable')} onCheckUpdate={onCheckUpdate} />)
    expect(button()).toBeEnabled()
    expect(rule('.about-update > button')['min-height']).toBe('var(--control-h)')
  })

  it.each(['checking', 'downloading', 'ready'] as const)('is aria-disabled (still focusable) while %s, and a click does nothing', (state) => {
    const onCheckUpdate = vi.fn(async () => ({ ok: true }))
    render(<AboutSection appVersion="0.1.0" update={update(state, { version: '0.2.0' })} onCheckUpdate={onCheckUpdate} />)
    expect(button()).not.toBeDisabled()
    expect(button()).toHaveAttribute('aria-disabled', 'true')
    fireEvent.click(button())
    expect(onCheckUpdate).not.toHaveBeenCalled()
  })

  it('is disabled when updates are off in this build, and says so beside it', () => {
    const onCheckUpdate = vi.fn(async () => ({ ok: true }))
    render(<AboutSection appVersion="0.1.0" update={update('disabled')} onCheckUpdate={onCheckUpdate} />)
    expect(button()).toBeDisabled()
    expect(about()).toHaveTextContent('UPDATES ARE OFF IN THIS BUILD')
  })

  it('keeps the focus through a click and the check that follows', async () => {
    let finish!: (r: { ok: boolean }) => void
    const onCheckUpdate = vi.fn(() => new Promise<{ ok: boolean }>((r) => (finish = r)))
    const { rerender } = render(<AboutSection appVersion="0.1.0" update={update('none')} onCheckUpdate={onCheckUpdate} />)
    button().focus()
    fireEvent.click(button())
    expect(button()).toHaveFocus()
    expect(button()).toHaveAttribute('aria-disabled', 'true')
    expect(button()).not.toBeDisabled()
    await act(async () => finish({ ok: true }))
    rerender(<AboutSection appVersion="0.1.0" update={update('checking')} onCheckUpdate={onCheckUpdate} />)
    expect(button()).toHaveFocus()
    rerender(<AboutSection appVersion="0.1.0" update={update('none')} onCheckUpdate={onCheckUpdate} />)
    expect(button()).toHaveFocus()
    expect(button()).not.toHaveAttribute('aria-disabled')
  })

  it('the status line is a polite live region', () => {
    render(<AboutSection appVersion="0.1.0" update={update('none')} onCheckUpdate={vi.fn(async () => ({ ok: true }))} />)
    expect(words()).toHaveAttribute('aria-live', 'polite')
  })

  it('CSS: aria-disabled looks like disabled and gets no hover', () => {
    expect(css).toMatch(/button:disabled,\s*button\[aria-disabled='true'\]\s*\{/)
    expect(css).toMatch(/button:hover:not\(:disabled\):not\(\[aria-disabled='true'\]\)/)
  })

  it('a check whose checking is never seen does not label a later passive check', async () => {
    const onCheckUpdate = vi.fn(async () => ({ ok: true }))
    const { rerender } = render(<AboutSection appVersion="0.1.0" update={update('none')} onCheckUpdate={onCheckUpdate} />)
    fireEvent.click(button())
    await waitFor(() => expect(button()).not.toHaveAttribute('aria-disabled'))
    // the PC answers none again with no checking in between
    rerender(<AboutSection appVersion="0.1.0" update={update('none')} onCheckUpdate={onCheckUpdate} />)
    // later, the 6 h check runs and finds nothing
    rerender(<AboutSection appVersion="0.1.0" update={update('checking')} onCheckUpdate={onCheckUpdate} />)
    rerender(<AboutSection appVersion="0.1.0" update={update('none')} onCheckUpdate={onCheckUpdate} />)
    expect(words()).toHaveTextContent(/^UP TO DATE$/)
  })

  it('a refusal banner goes when the update state changes', async () => {
    const onCheckUpdate = vi.fn(async () => ({ ok: false, error: 'CANNOT CHECK FOR UPDATES YET' }))
    const { rerender } = render(<AboutSection appVersion="0.1.0" update={update('none')} onCheckUpdate={onCheckUpdate} />)
    fireEvent.click(button())
    expect(await screen.findByRole('alert')).toHaveTextContent('CANNOT CHECK FOR UPDATES YET')
    rerender(<AboutSection appVersion="0.1.0" update={update('checking')} onCheckUpdate={onCheckUpdate} />)
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('is disabled with no update channel known yet', () => {
    render(<AboutSection appVersion="0.1.0" update={null} onCheckUpdate={vi.fn(async () => ({ ok: true }))} />)
    expect(button()).toBeDisabled()
  })

  it('on a tablet (no onCheckUpdate) it is disabled and says CHANGE ON THE PC', () => {
    render(<AboutSection appVersion="0.1.0" update={update('none')} />)
    expect(button()).toBeDisabled()
    expect(about()).toHaveTextContent('CHANGE ON THE PC')
  })

  it('says BCA IS UP TO DATE after a manual check that finds nothing, until the state changes again', async () => {
    const onCheckUpdate = vi.fn(async () => ({ ok: true }))
    const { rerender } = render(<AboutSection appVersion="0.1.0" update={update('none')} onCheckUpdate={onCheckUpdate} />)
    expect(words()).toHaveTextContent(/^UP TO DATE$/)
    fireEvent.click(button())
    await waitFor(() => expect(onCheckUpdate).toHaveBeenCalledTimes(1))
    // not before the check has run
    expect(words()).toHaveTextContent(/^UP TO DATE$/)
    rerender(<AboutSection appVersion="0.1.0" update={update('checking')} onCheckUpdate={onCheckUpdate} />)
    expect(words()).toHaveTextContent('CHECKING FOR UPDATES')
    rerender(<AboutSection appVersion="0.1.0" update={update('none')} onCheckUpdate={onCheckUpdate} />)
    expect(words()).toHaveTextContent('BCA IS UP TO DATE')
    // the next passive check clears it
    rerender(<AboutSection appVersion="0.1.0" update={update('checking')} onCheckUpdate={onCheckUpdate} />)
    rerender(<AboutSection appVersion="0.1.0" update={update('none')} onCheckUpdate={onCheckUpdate} />)
    expect(words()).toHaveTextContent(/^UP TO DATE$/)
  })

  it('a passive check alone never says BCA IS UP TO DATE', () => {
    const { rerender } = render(<AboutSection appVersion="0.1.0" update={update('none')} onCheckUpdate={vi.fn(async () => ({ ok: true }))} />)
    rerender(<AboutSection appVersion="0.1.0" update={update('checking')} onCheckUpdate={vi.fn(async () => ({ ok: true }))} />)
    rerender(<AboutSection appVersion="0.1.0" update={update('none')} onCheckUpdate={vi.fn(async () => ({ ok: true }))} />)
    expect(words()).toHaveTextContent(/^UP TO DATE$/)
  })

  it('a manual check that finds an update shows the download, not BCA IS UP TO DATE', async () => {
    const onCheckUpdate = vi.fn(async () => ({ ok: true }))
    const { rerender } = render(<AboutSection appVersion="0.1.0" update={update('none')} onCheckUpdate={onCheckUpdate} />)
    fireEvent.click(button())
    await waitFor(() => expect(onCheckUpdate).toHaveBeenCalled())
    rerender(<AboutSection appVersion="0.1.0" update={update('checking')} onCheckUpdate={onCheckUpdate} />)
    rerender(<AboutSection appVersion="0.1.0" update={update('downloading', { version: '0.2.0' })} onCheckUpdate={onCheckUpdate} />)
    expect(words()).toHaveTextContent('UPDATE 0.2.0 DOWNLOADING')
  })

  it('shows the refusal of a check that did not start', async () => {
    const onCheckUpdate = vi.fn(async () => ({ ok: false, error: 'ALREADY CHECKING' }))
    render(<AboutSection appVersion="0.1.0" update={update('none')} onCheckUpdate={onCheckUpdate} />)
    fireEvent.click(button())
    expect(await screen.findByRole('alert')).toHaveTextContent('ALREADY CHECKING')
    expect(words()).toHaveTextContent(/^UP TO DATE$/)
  })
})

/** the declarations of the rule whose selector is exactly `selector`, as a property map */
function rule(selector: string): Record<string, string> {
  const re = new RegExp(`(?:^|\\})\\s*${selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*\\{([^}]*)\\}`, 'm')
  const body = re.exec(css)?.[1] ?? ''
  const out: Record<string, string> = {}
  for (const decl of body.replace(/\/\*[\s\S]*?\*\//g, '').split(';')) {
    const [prop, ...value] = decl.split(':')
    if (prop && value.length > 0) out[prop.trim()] = value.join(':').trim()
  }
  return out
}

// The settings sections are clipped panels (clip-path, isolation): a dialog inside one is cut to the section's box
// and painted under the rest of the page. The notices modal lives in <body>. jsdom does no layout, so the sizes are
// checked as CSS rules.
describe('third-party notices modal', () => {
  const openNotices = async (text = 'THE NOTICES'): Promise<HTMLElement> => {
    fetchMock.mockResolvedValue({ ok: true, text: async () => text })
    render(<AboutSection appVersion="0.1.0" update={update('none')} />)
    fireEvent.click(screen.getByRole('button', { name: 'THIRD-PARTY NOTICES' }))
    await screen.findByText(text.split('\n')[0]!, { exact: false })
    return screen.getByRole('dialog', { name: 'THIRD-PARTY NOTICES' })
  }

  it('is rendered into <body>, outside the clipped ABOUT panel, over a backdrop', async () => {
    const dialog = await openNotices()
    expect(about()).not.toContainElement(dialog)
    const backdrop = dialog.parentElement!
    expect(backdrop).toHaveClass('notices-backdrop')
    expect(backdrop.parentElement).toBe(document.body)
    expect(dialog).toHaveClass('notices-dialog')
    expect(dialog).toHaveAttribute('aria-modal', 'true')
  })

  it('has a header with the title and a 56 px CLOSE, and the text in its own scrolling body', async () => {
    const dialog = await openNotices('line one\nline two')
    const head = dialog.querySelector('.notices-head')!
    expect(within(head as HTMLElement).getByRole('heading', { name: 'THIRD-PARTY NOTICES' })).toBeInTheDocument()
    const close = within(head as HTMLElement).getByRole('button', { name: 'CLOSE' })
    expect(close).toHaveClass('touch-target', 'notices-close')
    expect(close).toHaveFocus()
    const body = dialog.querySelector('.notices-body')!
    const pre = within(body as HTMLElement).getByText(/line one/)
    expect(pre.tagName).toBe('PRE')
    expect(pre).toHaveClass('notices-text', 'mono')
    expect(pre.textContent).toBe('line one\nline two')
  })

  it('a click on the backdrop closes it; a click inside does not', async () => {
    const dialog = await openNotices()
    fireEvent.click(dialog.querySelector('.notices-body')!)
    fireEvent.click(dialog)
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    fireEvent.click(dialog.parentElement!)
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('CSS: a fixed, dimmed backdrop over everything, centring the dialog', () => {
    const r = rule('.notices-backdrop')
    expect(r['position']).toBe('fixed')
    expect(r['inset']).toBe('0')
    expect(Number(r['z-index'])).toBeGreaterThan(70)
    expect(r['display']).toBe('flex')
    expect(r['align-items']).toBe('center')
    expect(r['justify-content']).toBe('center')
    expect(r['background']).toMatch(/^rgb\(0 0 0 \/ \d+%\)$/)
  })

  it('CSS: an opaque dialog at most 900 px wide and 85vh tall that never leaves the viewport', () => {
    const r = rule('.notices-dialog')
    expect(r['display']).toBe('flex')
    expect(r['flex-direction']).toBe('column')
    expect(r['width']).toBe('min(900px, 100%)')
    expect(r['max-height']).toBe('min(85vh, 100%)')
    expect(r['background']).toBe('var(--panel)')
    expect(r['overflow']).toBe('hidden')
  })

  it('CSS: the header never shrinks; CLOSE is at least 56 px; only the body scrolls', () => {
    expect(rule('.notices-head')['flex']).toBe('none')
    expect(rule('.notices-close')['min-width']).toBe('var(--touch)')
    expect(rule('.notices-close')['min-height']).toBe('var(--touch)')
    expect(css).toMatch(/--touch:\s*56px/)
    const body = rule('.notices-body')
    expect(body['flex']).toBe('1 1 auto')
    expect(body['min-height']).toBe('0')
    expect(body['overflow']).toBe('auto')
    expect(body['overscroll-behavior']).toBe('contain')
  })

  it('CSS: monospace text that wraps long lines instead of running past the edge', () => {
    const r = rule('.notices-text')
    expect(r['white-space']).toBe('pre-wrap')
    expect(r['overflow-wrap']).toBe('anywhere')
    expect(r['margin']).toBe('0')
    expect(rule('.mono')['font-family']).toBe('var(--font-mono)')
  })
})
