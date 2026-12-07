// The shutter plays in this PC's window when the PC takes a capture (spec 2026-11-29 §3.2).
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { render } from '@testing-library/react'
import { DEFAULT_COSTS } from '@core/plan/travel'
import type { PublicSettings } from '@shared/protocol'
import { App } from '../../src/client/App'
import { useBca, type BcaApi } from '../../src/client/BcaProvider'
import { CaptureShutter } from '../../src/client/components/CaptureShutter'
import { playShutter } from '../../src/client/shutter'
import { bcaApi, FLIGHT_SETTINGS, OVERLAY_SETTINGS } from './bcaFixtures'

vi.mock('../../src/client/BcaProvider', async () => ({
  useBca: vi.fn(),
  BcaProvider: ({ children }: { children: React.ReactNode }) => children
}))
vi.mock('../../src/client/shutter', () => ({ playShutter: vi.fn() }))
vi.mock('../../src/client/screens/ManifestScreen', () => ({ ManifestScreen: () => <div>MANIFEST SCREEN</div> }))

const settings = (shutterSound: boolean): PublicSettings => ({
  logPath: null,
  channel: 'LIVE',
  costs: { ...DEFAULT_COSTS },
  lanEnabled: false,
  lanHttps: true,
  lanPort: 4787,
  capture: { displayId: null, crop: null, freightCrop: null, hotkey: 'Ctrl+Shift+F9', storeCaptures: true, autoAddClean: true, autoScanOnAccept: true, shutterSound },
  reader: { provider: 'ocr', claudeModel: 'm', claudeWorkspaceIdSet: false, openaiModel: null },
  logConfirm: 'ask',
  guideShown: true, overlay: OVERLAY_SETTINGS, flight: FLIGHT_SETTINGS
})

const api = (over: Partial<BcaApi>): BcaApi => {
  const a = bcaApi({ settings: settings(true), local: true, captures: 0, ...over })
  vi.mocked(useBca).mockReturnValue(a)
  return a
}

beforeEach(() => {
  vi.mocked(useBca).mockReset()
  vi.mocked(playShutter).mockReset()
})

describe('capture shutter', () => {
  it('plays once per capture the PC takes, in a local client with CAPTURE SOUND on', () => {
    api({ captures: 3 })
    const { rerender } = render(<CaptureShutter />)
    // captures taken before this window opened make no sound
    expect(playShutter).not.toHaveBeenCalled()
    api({ captures: 4 })
    rerender(<CaptureShutter />)
    expect(playShutter).toHaveBeenCalledTimes(1)
    // a re-render without a new capture is silent
    api({ captures: 4, connected: false })
    rerender(<CaptureShutter />)
    expect(playShutter).toHaveBeenCalledTimes(1)
  })

  it('is silent with CAPTURE SOUND off', () => {
    api({ settings: settings(false) })
    const { rerender } = render(<CaptureShutter />)
    api({ settings: settings(false), captures: 1 })
    rerender(<CaptureShutter />)
    expect(playShutter).not.toHaveBeenCalled()
  })

  it('is silent on a tablet (a LAN client)', () => {
    api({ local: false })
    const { rerender } = render(<CaptureShutter />)
    api({ local: false, captures: 1 })
    rerender(<CaptureShutter />)
    expect(playShutter).not.toHaveBeenCalled()
  })

  it('the app plays it: a capture.taken from the PC rings in the window', () => {
    api({})
    const { rerender } = render(<App />)
    api({ captures: 1 })
    rerender(<App />)
    expect(playShutter).toHaveBeenCalledTimes(1)
  })
})
