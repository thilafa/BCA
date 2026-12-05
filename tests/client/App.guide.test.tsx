import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { emptyState, type AppState } from '@core/model/types'
import { DEFAULT_COSTS } from '@core/plan/travel'
import { App } from '../../src/client/App'
import { useBca } from '../../src/client/BcaProvider'
import { GUIDE } from '../../src/client/guide/guideText'
import { bcaApi, FLIGHT_SETTINGS, OVERLAY_SETTINGS, contract } from './bcaFixtures'

vi.mock('../../src/client/BcaProvider', async () => ({
  useBca: vi.fn(),
  BcaProvider: ({ children }: { children: React.ReactNode }) => children
}))
vi.mock('../../src/client/screens/ManifestScreen', () => ({ ManifestScreen: () => <div>MANIFEST SCREEN</div> }))

const SETTINGS = {
  logPath: null,
  channel: 'LIVE',
  costs: { ...DEFAULT_COSTS },
  lanEnabled: false,
  lanHttps: true,
  lanPort: 4787,
  capture: { displayId: null, crop: null, freightCrop: null, hotkey: 'Ctrl+Shift+F9', storeCaptures: true, autoAddClean: true, autoScanOnAccept: true, shutterSound: true },
  reader: { provider: 'ocr' as const, claudeModel: 'm', claudeWorkspaceIdSet: false, openaiModel: null },
  logConfirm: 'ask' as const,
  guideShown: false, overlay: OVERLAY_SETTINGS, flight: FLIGHT_SETTINGS
}
const FRESH: Partial<AppState> = { ...emptyState(), contracts: {} }

const scrolled = vi.fn()
const realScroll = HTMLElement.prototype.scrollIntoView
beforeEach(() => {
  vi.mocked(useBca).mockReset()
  scrolled.mockClear()
  HTMLElement.prototype.scrollIntoView = function (this: HTMLElement) {
    scrolled(this.getAttribute('aria-label'))
  }
})
afterEach(() => {
  HTMLElement.prototype.scrollIntoView = realScroll
})

const guide = (): HTMLElement | null => screen.queryByRole('dialog', { name: GUIDE.title })
const goOn = (title: string): void => {
  fireEvent.click(within(screen.getByRole('listitem', { name: title })).getByRole('button', { name: GUIDE.go }))
}
/** a promise that records whether a rejection handler was attached (a jsdom test run reports no unhandled rejection) */
class Tracked<T> extends Promise<T> {
  static handled = false
  override then<A = T, B = never>(
    onFulfilled?: ((value: T) => A | PromiseLike<A>) | null,
    onRejected?: ((reason: unknown) => B | PromiseLike<B>) | null
  ): Promise<A | B> {
    if (onRejected) Tracked.handled = true
    return super.then(onFulfilled, onRejected)
  }
}

describe('guide auto-open', () => {
  it('opens on a fresh install and marks it shown', () => {
    const api = bcaApi({ settings: SETTINGS }, FRESH)
    vi.mocked(useBca).mockReturnValue(api)
    render(<App />)
    expect(guide()).toBeInTheDocument()
    expect(api.updateSettings).toHaveBeenCalledTimes(1)
    expect(api.updateSettings).toHaveBeenCalledWith({ guideShown: true })
  })

  // a used install has a ship or a history run; contracts alone do not count (the log adds them within seconds)
  const used: [string, Partial<AppState>][] = [
    ['a ship', { ...FRESH, shipName: 'C2 Hercules' }],
    ['a history run', { ...FRESH, history: [{} as never] }]
  ]
  for (const [what, state] of used) {
    it(`does not open for a used install (${what})`, () => {
      const api = bcaApi({ settings: SETTINGS }, state)
      vi.mocked(useBca).mockReturnValue(api)
      render(<App />)
      expect(guide()).toBeNull()
      expect(api.updateSettings).not.toHaveBeenCalled()
    })
  }

  it('opens when only the log has added contracts (no ship, no history)', () => {
    const api = bcaApi({ settings: SETTINGS }, { ...FRESH, contracts: { C1: contract({ origin: 'log' }) } })
    vi.mocked(useBca).mockReturnValue(api)
    render(<App />)
    expect(guide()).toBeInTheDocument()
    expect(api.updateSettings).toHaveBeenCalledWith({ guideShown: true })
  })

  it('does not open once shown', () => {
    const api = bcaApi({ settings: { ...SETTINGS, guideShown: true } }, FRESH)
    vi.mocked(useBca).mockReturnValue(api)
    render(<App />)
    expect(guide()).toBeNull()
    expect(api.updateSettings).not.toHaveBeenCalled()
  })

  it('waits for both state and settings, then decides once per page load', () => {
    const waiting = bcaApi({ settings: null }, FRESH)
    vi.mocked(useBca).mockReturnValue(waiting)
    const { rerender } = render(<App />)
    expect(guide()).toBeNull()
    // first decision: a used install
    const used = bcaApi({ settings: SETTINGS }, { ...FRESH, shipName: 'C2 Hercules' })
    vi.mocked(useBca).mockReturnValue(used)
    rerender(<App />)
    expect(guide()).toBeNull()
    // a fresh snapshot later (the ship cleared) does not bring it up
    const fresh = bcaApi({ settings: SETTINGS }, FRESH)
    vi.mocked(useBca).mockReturnValue(fresh)
    rerender(<App />)
    expect(guide()).toBeNull()
    expect(fresh.updateSettings).not.toHaveBeenCalled()
  })

  it('opens even when saving the flag fails', () => {
    Tracked.handled = false
    const failed = Tracked.reject(new Error('offline')) as Promise<void>
    // a plain function: a vi.fn() attaches its own handlers to the promises it returns (settledResults)
    const patches: unknown[] = []
    const updateSettings = (patch: unknown): Promise<void> => {
      patches.push(patch)
      return failed
    }
    vi.mocked(useBca).mockReturnValue(bcaApi({ settings: SETTINGS, updateSettings }, FRESH))
    render(<App />)
    expect(guide()).toBeInTheDocument()
    expect(patches).toEqual([{ guideShown: true }])
    // the failure is caught: no unhandled rejection
    expect(Tracked.handled).toBe(true)
  })
})

describe('the "?" button and GO', () => {
  it('"?" opens it on any screen', () => {
    vi.mocked(useBca).mockReturnValue(bcaApi({ settings: { ...SETTINGS, guideShown: true } }, FRESH))
    render(<App />)
    expect(guide()).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'SETTINGS' }))
    const btn = screen.getByRole('button', { name: 'Getting started' })
    expect(btn).toHaveTextContent('?')
    fireEvent.click(btn)
    expect(guide()).toBeInTheDocument()
    fireEvent.click(within(guide()!).getByRole('button', { name: GUIDE.close }))
    expect(guide()).toBeNull()
  })

  it('Escape closes the guide and goes no further: window listeners (the map card, the hold pin) never see it', () => {
    vi.mocked(useBca).mockReturnValue(bcaApi({ settings: SETTINGS }, FRESH))
    const onWindowKey = vi.fn()
    window.addEventListener('keydown', onWindowKey)
    try {
      render(<App />)
      expect(guide()).toBeInTheDocument()
      const notCancelled = fireEvent.keyDown(document.activeElement!, { key: 'Escape' })
      expect(guide()).toBeNull()
      expect(notCancelled).toBe(false)
      expect(onWindowKey).not.toHaveBeenCalled()
      // with the guide closed, Escape reaches them again
      fireEvent.keyDown(document.body, { key: 'Escape' })
      expect(onWindowKey).toHaveBeenCalledTimes(1)
    } finally {
      window.removeEventListener('keydown', onWindowKey)
    }
  })

  it('a section request is for one visit: Settings opened again from its tab starts at its top', () => {
    vi.mocked(useBca).mockReturnValue(bcaApi({ settings: SETTINGS }, FRESH))
    render(<App />)
    goOn(GUIDE.steps.log.title)
    expect(scrolled.mock.calls).toEqual([['LOG']])
    fireEvent.click(screen.getByRole('button', { name: 'MANIFEST' }))
    fireEvent.click(screen.getByRole('button', { name: 'SETTINGS' }))
    expect(screen.getByRole('region', { name: 'LOG' })).toBeInTheDocument()
    expect(scrolled.mock.calls).toEqual([['LOG']])
  })

  it('the ship chip request too: a later visit from the tab does not focus the ship search', () => {
    vi.mocked(useBca).mockReturnValue(bcaApi({ settings: { ...SETTINGS, guideShown: true } }, FRESH))
    render(<App />)
    fireEvent.click(screen.getByTestId('ship-chip'))
    expect(within(screen.getByRole('region', { name: 'SHIP' })).getByRole('searchbox', { name: 'Search ships' })).toHaveFocus()
    fireEvent.click(screen.getByRole('button', { name: 'MANIFEST' }))
    fireEvent.click(screen.getByRole('button', { name: 'SETTINGS' }))
    expect(within(screen.getByRole('region', { name: 'SHIP' })).getByRole('searchbox', { name: 'Search ships' })).not.toHaveFocus()
    expect(scrolled.mock.calls).toEqual([['SHIP']])
  })

  it('GO navigates: closes the guide, opens Settings and scrolls to the section', () => {
    vi.mocked(useBca).mockReturnValue(bcaApi({ settings: SETTINGS }, FRESH))
    render(<App />)
    expect(screen.getByText('MANIFEST SCREEN')).toBeInTheDocument()
    goOn(GUIDE.steps.log.title)
    expect(guide()).toBeNull()
    expect(screen.getByRole('region', { name: 'LOG' })).toBeInTheDocument()
    expect(scrolled).toHaveBeenCalledWith('LOG')
  })

  it('GO to the ship focuses its search, as the ship chip does', () => {
    vi.mocked(useBca).mockReturnValue(bcaApi({ settings: SETTINGS }, FRESH))
    render(<App />)
    goOn(GUIDE.steps.ship.title)
    const ship = screen.getByRole('region', { name: 'SHIP' })
    expect(within(ship).getByRole('searchbox', { name: 'Search ships' })).toHaveFocus()
    expect(scrolled).toHaveBeenCalledWith('SHIP')
  })

  it('GO to the first contract opens the Manifest', () => {
    vi.mocked(useBca).mockReturnValue(bcaApi({ settings: SETTINGS }, FRESH))
    render(<App />)
    fireEvent.click(screen.getByRole('button', { name: 'SETTINGS' }))
    fireEvent.click(screen.getByRole('button', { name: 'Getting started' }))
    goOn(GUIDE.steps.contract.title)
    expect(guide()).toBeNull()
    expect(screen.getByText('MANIFEST SCREEN')).toBeInTheDocument()
  })

  it('GO scrolls the section again when Settings is open', () => {
    vi.mocked(useBca).mockReturnValue(bcaApi({ settings: { ...SETTINGS, guideShown: true } }, FRESH))
    render(<App />)
    fireEvent.click(screen.getByRole('button', { name: 'SETTINGS' }))
    for (let i = 0; i < 2; i++) {
      fireEvent.click(screen.getByRole('button', { name: 'Getting started' }))
      goOn(GUIDE.steps.scan.title)
      expect(guide()).toBeNull()
    }
    expect(scrolled.mock.calls.filter(([label]) => label === 'CAPTURE')).toHaveLength(2)
  })

  it('the SECOND SCREEN explainer GO scrolls Settings to SECOND SCREEN', () => {
    vi.mocked(useBca).mockReturnValue(bcaApi({ settings: { ...SETTINGS, guideShown: true } }, FRESH))
    render(<App />)
    fireEvent.click(screen.getByRole('button', { name: 'Getting started' }))
    fireEvent.click(within(guide()!).getByRole('button', { name: 'SECOND SCREEN' }))
    fireEvent.click(within(guide()!).getByRole('button', { name: GUIDE.go }))
    expect(guide()).toBeNull()
    expect(scrolled).toHaveBeenCalledWith('SECOND SCREEN')
  })
})
