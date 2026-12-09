import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { UPDATE_RESTART_FAILED, type UpdateStatus } from '@shared/protocol'
import { App } from '../../src/client/App'
import { useBca } from '../../src/client/BcaProvider'
import { UpdateChip } from '../../src/client/components/UpdateChip'
import { bcaApi } from './bcaFixtures'

vi.mock('../../src/client/BcaProvider', async () => ({
  useBca: vi.fn(),
  BcaProvider: ({ children }: { children: React.ReactNode }) => children
}))
vi.mock('../../src/client/screens/ManifestScreen', () => ({ ManifestScreen: () => <div>MANIFEST SCREEN</div> }))

const update = (state: UpdateStatus['state'], over: Partial<UpdateStatus> = {}): UpdateStatus => ({ state, version: null, error: null, ...over })
const withUpdate = (u: UpdateStatus, over: Partial<ReturnType<typeof bcaApi>> = {}) =>
  bcaApi({
    status: { type: 'status', log: { connected: true, path: 'p' }, lanUrl: null, pairingCode: null, lanQr: null, codeRotation: null, lanError: null, lanHttps: { state: 'off', reason: null, setupUrl: null, setupQr: null, caName: null, caFingerprint: null, caReplaced: false, caExpiresSoon: false }, installs: [], hotkeyError: null, keys: { claude: 'none', openai: 'none' }, keysUnreadable: { claude: false, openai: false }, stateError: null, warnings: [], update: u, appVersion: '0.1.0' },
    ...over
  })

beforeEach(() => vi.mocked(useBca).mockReset())

describe('update chip (the BCA menu)', () => {
  const chip = () => screen.queryByTestId('update-chip')
  it('shows nothing while disabled, checking or up to date', () => {
    for (const state of ['disabled', 'checking', 'none'] as const) {
      const { unmount } = render(<UpdateChip update={update(state)} />)
      expect(chip()).toBeNull()
      unmount()
    }
  })

  // Polish 5 fix round 1: the chip shows only the state that asks something of the owner; downloading and
  // unavailable are passive and SETTINGS > ABOUT says them (About.test.tsx)
  it('shows no chip while an update downloads or updates are unavailable', () => {
    for (const u of [update('downloading', { version: '1.2.0' }), update('unavailable', { error: 'UPDATES UNAVAILABLE' })]) {
      const { unmount } = render(<UpdateChip update={u} />)
      expect(chip()).toBeNull()
      unmount()
    }
  })

  it('shows a one-line ready chip (text ellipsized, full text in its title) whose popover says to restart', () => {
    render(<UpdateChip update={update('ready', { version: '1.2.0' })} />)
    expect(chip()).toHaveTextContent('UPDATE READY')
    expect(chip()).toHaveClass('ok', 'chip-update')
    expect(chip()).toHaveAttribute('title', 'UPDATE READY')
    expect(chip()!.querySelector('.ellipsis')).toHaveTextContent('UPDATE READY')
    fireEvent.mouseEnter(chip()!)
    expect(screen.getByRole('tooltip')).toHaveTextContent('RESTART BCA ON THE PC')
  })

  it('is a button, so a keyboard reaches it and its click opens the label', () => {
    render(<UpdateChip update={update('ready', { version: '1.2.0' })} />)
    expect(chip()!.tagName).toBe('BUTTON')
    expect(chip()).toHaveAttribute('type', 'button')
    fireEvent.click(chip()!)
    expect(screen.getByRole('tooltip')).toHaveTextContent('RESTART BCA ON THE PC')
  })
})

describe('update banner', () => {
  it('shows UPDATE READY — RESTART TO APPLY with a RESTART button that installs, on this PC', async () => {
    const api = withUpdate(update('ready', { version: '1.2.0' }))
    vi.mocked(useBca).mockReturnValue(api)
    render(<App />)
    expect(screen.getByRole('status', { name: 'Update ready' })).toHaveTextContent('UPDATE READY — RESTART TO APPLY')
    fireEvent.click(screen.getByRole('button', { name: 'RESTART' }))
    await waitFor(() => expect(api.installUpdate).toHaveBeenCalledTimes(1))
  })

  it('shows a refusal from the PC', async () => {
    const api = withUpdate(update('ready', { version: '1.2.0' }), { installUpdate: vi.fn().mockResolvedValue({ ok: false, error: 'NO UPDATE IS READY' }) })
    vi.mocked(useBca).mockReturnValue(api)
    render(<App />)
    fireEvent.click(screen.getByRole('button', { name: 'RESTART' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('NO UPDATE IS READY')
  })

  it('shows RESTART FAILED when the PC says the restart did not happen, keeping RESTART to try again', () => {
    vi.mocked(useBca).mockReturnValue(withUpdate(update('ready', { version: '1.2.0', error: UPDATE_RESTART_FAILED })))
    render(<App />)
    expect(screen.getByRole('alert')).toHaveTextContent('RESTART FAILED')
    expect(screen.getByRole('button', { name: 'RESTART' })).toBeEnabled()
  })

  it('offers no RESTART on a tablet: the PC restarts', () => {
    vi.mocked(useBca).mockReturnValue(withUpdate(update('ready', { version: '1.2.0' }), { local: false }))
    render(<App />)
    expect(screen.getByRole('status', { name: 'Update ready' })).toHaveTextContent('RESTART BCA ON THE PC TO APPLY')
    expect(screen.queryByRole('button', { name: 'RESTART' })).toBeNull()
  })

  it('a dismissal holds for that version only: a newer ready update shows the banner again', () => {
    vi.mocked(useBca).mockReturnValue(withUpdate(update('ready', { version: '1.2.0' })))
    const { rerender } = render(<App />)
    fireEvent.click(screen.getByRole('button', { name: 'DISMISS UPDATE NOTICE' }))
    expect(screen.queryByRole('status', { name: 'Update ready' })).toBeNull()
    rerender(<App />)
    expect(screen.queryByRole('status', { name: 'Update ready' })).toBeNull()
    // the tablet stayed open while the PC installed 1.2.0, restarted and downloaded 1.3.0
    vi.mocked(useBca).mockReturnValue(withUpdate(update('ready', { version: '1.3.0' })))
    rerender(<App />)
    expect(screen.getByRole('status', { name: 'Update ready' })).toHaveTextContent('1.3.0')
  })

  it('can be dismissed, and is absent for other states', () => {
    vi.mocked(useBca).mockReturnValue(withUpdate(update('ready', { version: '1.2.0' })))
    const { unmount } = render(<App />)
    fireEvent.click(screen.getByRole('button', { name: 'DISMISS UPDATE NOTICE' }))
    expect(screen.queryByRole('status', { name: 'Update ready' })).toBeNull()
    unmount()
    vi.mocked(useBca).mockReturnValue(withUpdate(update('downloading', { version: '1.2.0' })))
    render(<App />)
    expect(screen.queryByRole('status', { name: 'Update ready' })).toBeNull()
  })
})
