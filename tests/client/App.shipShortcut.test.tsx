import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { App } from '../../src/client/App'
import { useBca } from '../../src/client/BcaProvider'
import { DEFAULT_COSTS } from '@core/plan/travel'
import { bcaApi, FLIGHT_SETTINGS, OVERLAY_SETTINGS } from './bcaFixtures'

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
  logConfirm: 'ask' as const, guideShown: false, overlay: OVERLAY_SETTINGS, flight: FLIGHT_SETTINGS
}
const SHIPS = [{ name: 'Drake Caterpillar', scu: 576, containerSizes: [1, 2, 4, 8, 16, 24, 32] }]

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

describe('ship chip shortcut', () => {
  for (const [shipName, label] of [
    [null, 'NO SHIP'],
    ['Drake Caterpillar', 'Drake Caterpillar']
  ] as const) {
    it(`${label}: opens Settings scrolled to SHIP with the ship search focused`, () => {
      vi.mocked(useBca).mockReturnValue(bcaApi({ settings: SETTINGS, ships: SHIPS }, { shipName }))
      render(<App />)
      expect(screen.getByText('MANIFEST SCREEN')).toBeInTheDocument()
      const chip = screen.getByTestId('ship-chip')
      expect(chip.tagName).toBe('BUTTON')
      expect(chip).toHaveTextContent(label)
      fireEvent.click(chip)
      const ship = screen.getByRole('region', { name: 'SHIP' })
      expect(within(ship).getByRole('searchbox', { name: 'Search ships' })).toHaveFocus()
      expect(scrolled).toHaveBeenCalledWith('SHIP')
    })
  }

  it('on Settings already, a second click focuses the search again', () => {
    vi.mocked(useBca).mockReturnValue(bcaApi({ settings: SETTINGS, ships: SHIPS }))
    render(<App />)
    fireEvent.click(screen.getByTestId('ship-chip'))
    const search = within(screen.getByRole('region', { name: 'SHIP' })).getByRole('searchbox', { name: 'Search ships' })
    search.blur()
    expect(search).not.toHaveFocus()
    fireEvent.click(screen.getByTestId('ship-chip'))
    expect(search).toHaveFocus()
    expect(scrolled).toHaveBeenCalledTimes(2)
  })

  it('works the same on a tablet (its own client)', () => {
    vi.mocked(useBca).mockReturnValue(bcaApi({ local: false, settings: SETTINGS, ships: SHIPS }))
    render(<App />)
    fireEvent.click(screen.getByTestId('ship-chip'))
    expect(within(screen.getByRole('region', { name: 'SHIP' })).getByRole('searchbox', { name: 'Search ships' })).toHaveFocus()
  })
})
