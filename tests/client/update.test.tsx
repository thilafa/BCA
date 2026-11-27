import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { UPDATE_RESTART_FAILED, type UpdateStatus } from '@shared/protocol'
import { App } from '../../src/client/App'
import { useBca } from '../../src/client/BcaProvider'
import { TopBand } from '../../src/client/components/TopBand'
import { bcaApi } from './bcaFixtures'

vi.mock('../../src/client/BcaProvider', async () => ({
  useBca: vi.fn(),
  BcaProvider: ({ children }: { children: React.ReactNode }) => children
}))
vi.mock('../../src/client/screens/ManifestScreen', () => ({ ManifestScreen: () => <div>MANIFEST SCREEN</div> }))

const update = (state: UpdateStatus['state'], over: Partial<UpdateStatus> = {}): UpdateStatus => ({ state, version: null, error: null, ...over })
const withUpdate = (u: UpdateStatus, over: Partial<ReturnType<typeof bcaApi>> = {}) =>
  bcaApi({
    status: { type: 'status', log: { connected: true, path: 'p' }, lanUrl: null, pairingCode: null, lanQr: null, codeRotated: false, lanError: null, lanHttps: { state: 'off', reason: null, setupUrl: null, setupQr: null, caName: null, caFingerprint: null, caReplaced: false, caExpiresSoon: false }, installs: [], hotkeyError: null, keys: { claude: 'none', openai: 'none' }, keysUnreadable: { claude: false, openai: false }, stateError: null, warnings: [], update: u, appVersion: '0.1.0' },
    ...over
  })

beforeEach(() => vi.mocked(useBca).mockReset())

describe('TopBand update chip', () => {
  const chip = () => screen.queryByTestId('update-chip')
  it('shows nothing while disabled, checking or up to date', () => {
    for (const state of ['disabled', 'checking', 'none'] as const) {
      const { unmount } = render(<TopBand active="manifest" log={null} ship={null} update={update(state)} />)
      expect(chip()).toBeNull()
      unmount()
    }
  })

  it('shows a download chip with the version, and a ready chip', () => {
    const { rerender } = render(<TopBand active="manifest" log={null} ship={null} update={update('downloading', { version: '1.2.0' })} />)
    expect(chip()).toHaveTextContent('UPDATE 1.2.0 DOWNLOADING')
    rerender(<TopBand active="manifest" log={null} ship={null} update={update('ready', { version: '1.2.0' })} />)
    expect(chip()).toHaveTextContent('UPDATE READY')
    expect(chip()).toHaveClass('ok')
  })

  it('shows an amber UPDATES UNAVAILABLE chip whose popover says the app works normally', () => {
    render(<TopBand active="manifest" log={null} ship={null} update={update('unavailable', { error: 'UPDATES UNAVAILABLE' })} />)
    expect(chip()).toHaveTextContent('UPDATES UNAVAILABLE')
    expect(chip()).toHaveClass('amber')
    fireEvent.mouseEnter(chip()!)
    expect(screen.getByRole('tooltip')).toHaveTextContent('BCA WORKS NORMALLY')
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
