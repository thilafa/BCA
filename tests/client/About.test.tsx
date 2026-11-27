import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, within } from '@testing-library/react'
import type { UpdateStatus } from '@shared/protocol'
import { AboutSection } from '../../src/client/components/AboutSection'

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
    expect(about()).toHaveTextContent('BCA — Beskar Cargo Assistant')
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
})
